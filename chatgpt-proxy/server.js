const express = require('express');
const puppeteer = require('puppeteer');
const cors = require('cors');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(cors());

let browser;
let page;

function getBrowserExecutable() {
    const candidates = [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ];
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    throw new Error("No Chrome or Edge browser executable found on your computer.");
}

async function initBrowser() {
    console.log("Launching browser...");
    const executablePath = getBrowserExecutable();
    
    browser = await puppeteer.launch({
        executablePath,
        headless: false, 
        userDataDir: './user_data',
        defaultViewport: null,
        args: ['--start-maximized']
    });
    
    const pages = await browser.pages();
    page = pages.length > 0 ? pages[0] : await browser.newPage();
    
    console.log("Navigating to ChatGPT...");
    await page.goto('https://chatgpt.com', { waitUntil: 'networkidle2' });
    console.log("=========================================");
    console.log("Browser ready!");
    console.log("If you are not logged in, please log in manually in the Chrome window now.");
    console.log("The server is waiting for API requests...");
    console.log("=========================================");
}

// Support both standard routes and OpenAI-SDK appended routes
app.post(['/api/chat', '/v1/chat/completions', '/api/chat/v1/chat/completions'], async (req, res) => {
    let prompt = req.body.prompt;
    
    // Preserve all OpenAI-style messages, especially the system instructions.
    if (req.body.messages && Array.isArray(req.body.messages)) {
        prompt = req.body.messages
            .filter(message => message && typeof message.content === 'string')
            .map(message => `[${String(message.role || 'user').toUpperCase()} MESSAGE]\n${message.content}`)
            .join('\n\n');
    }

    if (!prompt) return res.status(400).json({ error: { message: "No prompt provided." } });
    if (!page) return res.status(503).json({ error: { message: "Browser not initialized yet" } });

    try {
        console.log(`\n[API] Received prompt:\n${prompt}\n`);
        
        // Refresh page reference in case login opened a new tab
        const pages = await browser.pages();
        for (const p of pages) {
            const url = p.url();
            if (url.includes('chatgpt.com')) {
                page = p;
                break;
            }
        }
        
        await page.bringToFront();

        // 1. Wait for a visible input element (supports both textarea and contenteditable)
        console.log("[API] Finding ChatGPT input box...");
        try {
            await page.waitForFunction(() => {
                const candidates = Array.from(document.querySelectorAll(
                    'textarea, [contenteditable="true"], #prompt-textarea, #mobile-composer-prompt'
                ));
                for (const el of candidates) {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 50 && rect.height > 10) {
                        return true;
                    }
                }
                return false;
            }, { timeout: 25000 });
        } catch (e) {
            await page.screenshot({ path: 'error_screenshot.png' });
            throw new Error(`Could not find the ChatGPT input box. Saved a screenshot to error_screenshot.png. URL was: ${page.url()}`);
        }

        // 2. Focus and enter prompt into the input
        console.log("[API] Entering prompt into ChatGPT...");
        await page.evaluate((text) => {
            const candidates = Array.from(document.querySelectorAll(
                'textarea, [contenteditable="true"], #prompt-textarea, #mobile-composer-prompt'
            ));
            let target = null;
            for (const el of candidates) {
                const rect = el.getBoundingClientRect();
                const style = window.getComputedStyle(el);
                if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 50 && rect.height > 10) {
                    target = el;
                    break;
                }
            }
            if (!target) throw new Error("Prompt input element not found in DOM");

            target.focus();
            if (target.tagName.toLowerCase() === 'textarea') {
                const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
                nativeInputValueSetter.call(target, text);
                target.dispatchEvent(new Event('input', { bubbles: true }));
                target.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                document.execCommand('selectAll', false, null);
                document.execCommand('delete', false, null);
                const escapeHTML = (str) => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const htmlText = escapeHTML(text).replace(/\r?\n/g, '<br>');
                document.execCommand('insertHTML', false, htmlText);
                target.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }, prompt);

        // Wait a moment for React state to process input
        await new Promise(r => setTimeout(r, 600));

        // 3. Click send button or press Enter
        console.log("[API] Submitting prompt...");
        const clicked = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('button'));
            const sendBtn = btns.find(b => {
                const aria = (b.getAttribute('aria-label') || '').toLowerCase();
                const testId = (b.getAttribute('data-testid') || '').toLowerCase();
                return (aria.includes('send') || testId.includes('send')) && !b.disabled;
            });
            if (sendBtn) {
                sendBtn.click();
                return true;
            }
            return false;
        });

        if (!clicked) {
            await page.keyboard.press('Enter');
        }

        console.log("[API] Prompt sent. Waiting for ChatGPT to finish generating response...");
        
        // 4. Wait for generation to finish by monitoring stop button and text stability
        await new Promise(r => setTimeout(r, 2000));
        let lastLength = 0;
        let stableCount = 0;
        const startTime = Date.now();
        const timeoutMs = 150000; // 2.5 minutes max

        while (Date.now() - startTime < timeoutMs) {
            await new Promise(r => setTimeout(r, 1500));
            const status = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const isGenerating = btns.some(b => {
                    const aria = (b.getAttribute('aria-label') || '').toLowerCase();
                    const testId = (b.getAttribute('data-testid') || '').toLowerCase();
                    return aria.includes('stop') || testId.includes('stop');
                });
                return {
                    isGenerating,
                    bodyLength: (document.body.innerText || '').length
                };
            });

            if (!status.isGenerating && status.bodyLength > 100) {
                if (status.bodyLength === lastLength) {
                    stableCount++;
                    if (stableCount >= 2) {
                        break;
                    }
                } else {
                    stableCount = 0;
                    lastLength = status.bodyLength;
                }
            }
        }

        // 5. Extract response text cleanly
        const responseText = await page.evaluate(() => {
            const bodyText = document.body.innerText || '';
            
            // Check for JSON with "stem" (design canvas schema)
            const stemIdx = bodyText.lastIndexOf('"stem"');
            if (stemIdx !== -1) {
                const braceIdx = bodyText.lastIndexOf('{', stemIdx);
                if (braceIdx !== -1) {
                    let depth = 0;
                    let inString = false;
                    let escape = false;
                    let endIdx = -1;
                    for (let i = braceIdx; i < bodyText.length; i++) {
                        const char = bodyText[i];
                        if (escape) { escape = false; continue; }
                        if (char === '\\') { escape = true; continue; }
                        if (char === '"') { inString = !inString; continue; }
                        if (!inString) {
                            if (char === '{') depth++;
                            else if (char === '}') {
                                depth--;
                                if (depth === 0) {
                                    endIdx = i + 1;
                                    break;
                                }
                            }
                        }
                    }
                    if (endIdx !== -1) return bodyText.slice(braceIdx, endIdx);
                    return bodyText.slice(braceIdx);
                }
            }

            // Extract from "ChatGPT said:\n\n<content>"
            const parts = bodyText.split(/ChatGPT said:\s*\n+/i);
            if (parts.length > 1) {
                let answer = parts[parts.length - 1];
                answer = answer.replace(/\n+(?:ChatGPT is AI and can make mistakes|ChatGPT can make mistakes)[\s\S]*$/i, '');
                answer = answer.replace(/\n+(?:You said:|Log in|Sign up)[\s\S]*$/i, '');
                if (answer.trim()) return answer.trim();
            }

            // Fallback to assistant message selector
            const messages = document.querySelectorAll('div[data-message-author-role="assistant"], .markdown.prose, [class*="agent-turn"], article, .markdown');
            if (messages.length > 0) {
                return messages[messages.length - 1].innerText;
            }

            return "No response found";
        });

        if (!responseText || responseText.trim() === "No response found") {
            return res.status(502).json({
                error: {
                    message: "No ChatGPT answer was detected. Sign in in the browser window and retry after the answer finishes."
                }
            });
        }

        console.log("[API] Response retrieved successfully.");
        res.json({
            id: "chatcmpl-local",
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            choices: [{
                index: 0,
                message: {
                    role: "assistant",
                    content: responseText
                },
                finish_reason: "stop"
            }]
        });
    } catch (error) {
        console.error("[API] Error during automation:", error);
        res.status(500).json({ error: { message: error.message } });
    }
});

const PORT = 4000;
app.listen(PORT, async () => {
    console.log(`=========================================`);
    console.log(`ChatGPT Local Automation API started on http://localhost:${PORT}`);
    console.log(`Endpoint: POST http://localhost:${PORT}/api/chat`);
    console.log(`=========================================`);
    await initBrowser();
});
