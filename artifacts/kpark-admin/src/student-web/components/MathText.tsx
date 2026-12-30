import React, { useEffect, useRef } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import DOMPurify from 'dompurify';
import SmilesDrawer from 'smiles-drawer';
import { KATEX_BASE_OPTIONS, normalizeMathEnvironment, preprocessLatexText } from '@/lib/latex-utils';

// ── LaTeX pattern ─────────────────────────────────────────────────────────
const PATTERN =
  /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?<!\\)\$(?!\$)(?:[^$\r\n\\]|\\.)+?(?<!\\)\$|\\\([\s\S]*?\\\))/g;

// ── Diagram extractor (SVG, Image URL, SMILES) ───────────────────────────
const DIAGRAM_RE = /<diagram[^>]*type=["'](svg|image|smiles)["'](?:[^>]*url=["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/diagram>/gi;

function normalizeSvgForWhitePaper(rawSvg: string): string {
  const unescaped = String(rawSvg || '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
  const hasDarkBg = /<rect[^>]*fill=["'](?:#0|#1|#2|rgb\s*\(\s*[0-4]\d|black|slate)/i.test(unescaped);
  if (hasDarkBg) return unescaped;
  return unescaped
    .replace(/\bstroke=(["'])(?:#fff|#ffffff|white)\1/gi, 'stroke=$1#111827$1')
    .replace(/(<text[^>]*\bfill=)(["'])(?:#fff|#ffffff|white)\2/gi, '$1$2#111827$2');
}

function extractDiagrams(text: string): { text: string; diagrams: string[] } {
  const diagrams: string[] = [];
  const out = text.replace(DIAGRAM_RE, (_match, rawType: string, urlAttr: string | undefined, innerContent: string) => {
    const dtype = String(rawType || '').toLowerCase();
    let html = '';
    if (dtype === 'image' && urlAttr) {
      const safeUrl = urlAttr.replace(/"/g, '&quot;');
      html = `<div style="margin:12px 0;text-align:center;"><img src="${safeUrl}" alt="Diagram" style="max-width:100%;max-height:240px;object-fit:contain;border-radius:10px;border:1px solid #e2e8f0;background:#ffffff;" /></div>`;
    } else if (dtype === 'smiles') {
      const safeSmiles = String(innerContent || '').trim().replace(/"/g, '&quot;');
      html = `<div style="margin:12px 0;padding:12px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow-x:auto;text-align:center;"><svg data-smiles="${safeSmiles}" style="max-width:100%;height:auto;"></svg></div>`;
    } else {
      const sanitizedSvg = DOMPurify.sanitize(normalizeSvgForWhitePaper(innerContent), {
        USE_PROFILES: { svg: true, svgFilters: true },
        ADD_TAGS: ['foreignObject'],
        ADD_ATTR: ['xmlns', 'requiredFeatures'],
      });
      html = `<div style="margin:12px 0;padding:12px;background:#ffffff;color:#111827;border:1px solid #e2e8f0;border-radius:10px;overflow-x:auto;text-align:center;">${sanitizedSvg}</div>`;
    }
    const idx = diagrams.length;
    diagrams.push(html);
    return `\x00DIAG${idx}\x00`;
  });
  return { text: out, diagrams };
}

// ── HTML escape ───────────────────────────────────────────────────────────
function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function readBracedArg(src: string, openIdx: number): { inner: string; endIdx: number } | null {
  if (src[openIdx] !== '{') return null;
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { inner: src.slice(openIdx + 1, i), endIdx: i + 1 };
    }
    i++;
  }
  return null;
}

function findEnvClose(src: string, startIdx: number, envName: 'enumerate' | 'itemize'): { bodyEnd: number; closeEnd: number } | null {
  const beginTok = `\\begin{${envName}}`;
  const endTok = `\\end{${envName}}`;
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const nextBegin = src.indexOf(beginTok, i);
    const nextEnd = src.indexOf(endTok, i);
    if (nextEnd === -1) return null;
    if (nextBegin !== -1 && nextBegin < nextEnd) {
      depth++;
      i = nextBegin + beginTok.length;
    } else {
      depth--;
      if (depth === 0) return { bodyEnd: nextEnd, closeEnd: nextEnd + endTok.length };
      i = nextEnd + endTok.length;
    }
  }
  return null;
}

function splitListItems(body: string): string[] {
  const items: string[] = [];
  let enumDepth = 0;
  let itemizeDepth = 0;
  let lastSplit = -1;
  let i = 0;
  while (i < body.length) {
    if (body.startsWith('\\begin{enumerate}', i)) { enumDepth++; i += 17; continue; }
    if (body.startsWith('\\end{enumerate}', i)) { enumDepth = Math.max(0, enumDepth - 1); i += 15; continue; }
    if (body.startsWith('\\begin{itemize}', i)) { itemizeDepth++; i += 15; continue; }
    if (body.startsWith('\\end{itemize}', i)) { itemizeDepth = Math.max(0, itemizeDepth - 1); i += 13; continue; }
    if (enumDepth === 0 && itemizeDepth === 0 && /^\\item(?![a-zA-Z])/.test(body.slice(i))) {
      if (lastSplit !== -1) items.push(body.slice(lastSplit, i).trim());
      let nextPos = i + 5;
      const optMatch = body.slice(nextPos).match(/^\s*\[[^\]]*\]/);
      if (optMatch) nextPos += optMatch[0].length;
      while (nextPos < body.length && (body[nextPos] === ' ' || body[nextPos] === '\t')) nextPos++;
      lastSplit = nextPos;
      i = nextPos;
      continue;
    }
    i++;
  }
  if (lastSplit !== -1) items.push(body.slice(lastSplit).trim());
  else if (body.trim()) items.push(body.trim());
  return items.filter(Boolean);
}

function renderProseLatexHtml(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const envMatch = src.slice(i).match(/^\\begin\{(enumerate|itemize)\}(?:\s*\[[^\]]*\])?/);
    if (envMatch) {
      const envName = envMatch[1] as 'enumerate' | 'itemize';
      const closed = findEnvClose(src, i + envMatch[0].length, envName);
      if (closed) {
        const items = splitListItems(src.slice(i + envMatch[0].length, closed.bodyEnd));
        const tag = envName === 'enumerate' ? 'ol' : 'ul';
        const style = envName === 'enumerate'
          ? 'margin:8px 0;padding-left:24px;list-style-type:decimal;'
          : 'margin:8px 0;padding-left:24px;list-style-type:disc;';
        out += `<${tag} style="${style}">${items.map((it) => `<li style="margin:4px 0;">${renderProseLatexHtml(it)}</li>`).join('')}</${tag}>`;
        i = closed.closeEnd;
        if (src[i] === '\r') i++;
        if (src[i] === '\n') i++;
        continue;
      }
    }

    const macroMatch = src.slice(i).match(/^\\(textit|emph|textbf|underline|texttt|textrm|textsf|text|textsc|textsuperscript|textsubscript)\s*\{/);
    if (macroMatch) {
      const cmd = macroMatch[1];
      const arg = readBracedArg(src, i + macroMatch[0].length - 1);
      if (arg) {
        const inner = renderProseLatexHtml(arg.inner);
        if (cmd === 'textit' || cmd === 'emph') out += `<em>${inner}</em>`;
        else if (cmd === 'textbf') out += `<strong>${inner}</strong>`;
        else if (cmd === 'underline') out += `<u>${inner}</u>`;
        else if (cmd === 'texttt') out += `<code>${inner}</code>`;
        else if (cmd === 'textsc') out += `<span style="font-variant:small-caps">${inner}</span>`;
        else if (cmd === 'textsuperscript') out += `<sup>${inner}</sup>`;
        else if (cmd === 'textsubscript') out += `<sub>${inner}</sub>`;
        else out += inner;
        i = arg.endIdx;
        continue;
      }
    }

    const looseItem = src.slice(i).match(/^\\item(?![a-zA-Z])(?:\s*\[[^\]]*\])?\s*/);
    if (looseItem) {
      out += '• ';
      i += looseItem[0].length;
      continue;
    }

    if (src.startsWith('\\\\', i)) {
      out += '<br/>';
      i += 2;
      continue;
    }

    const escMatch = src.slice(i).match(/^\\([%&#_{}$])/);
    if (escMatch) {
      out += escapeHtml(escMatch[1]);
      i += escMatch[0].length;
      continue;
    }

    out += src[i] === '\n' ? '<br/>' : escapeHtml(src[i]);
    i++;
  }
  return out;
}

// ── LaTeX + SVG renderer ──────────────────────────────────────────────────
function renderLatex(text: string): string {
  if (!text) return '';

  // Extract SVG diagram blocks before any HTML-escaping, and preprocess unwrapped LaTeX
  const { text: safeTextRaw, diagrams } = extractDiagrams(text);
  const safeText = preprocessLatexText(safeTextRaw);

  const mathHtml: string[] = [];
  let tokenized = '';
  let lastIndex = 0;

  for (const match of safeText.matchAll(PATTERN)) {
    tokenized += safeText.slice(lastIndex, match.index);
    const raw = match[0];
    const isDisplay = raw.startsWith('$$') || raw.startsWith('\\[');
    let inner = raw;
    if (raw.startsWith('$$'))       inner = raw.slice(2, -2);
    else if (raw.startsWith('\\[')) inner = raw.slice(2, -2);
    else if (raw.startsWith('$'))   inner = raw.slice(1, -1);
    else if (raw.startsWith('\\(')) inner = raw.slice(2, -2);
    let rendered = '';
    try {
      rendered = katex.renderToString(normalizeMathEnvironment(inner.trim()), {
        ...KATEX_BASE_OPTIONS,
        displayMode: isDisplay,
        output: 'html',
      });
    } catch { rendered = escapeHtml(raw); }
    const idx = mathHtml.push(rendered) - 1;
    tokenized += `\x00MATH${idx}\x00`;
    lastIndex = match.index! + raw.length;
  }
  tokenized += safeText.slice(lastIndex);

  let result = renderProseLatexHtml(tokenized);

  if (mathHtml.length) {
    result = result.replace(/\x00MATH(\d+)\x00/g, (_, i) => mathHtml[+i]);
  }

  // Restore SVG diagram blocks
  if (diagrams.length) {
    result = result.replace(/\x00DIAG(\d+)\x00/g, (_, i) => diagrams[+i]);
  }

  // Convert basic markdown-like bold/italic (optional but helpful for AI responses)
  result = result.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  result = result.replace(/\*(.*?)\*/g, '<em>$1</em>');

  return result;
}

// ── Component types ───────────────────────────────────────────────────────
interface MathTextProps {
  text: string;
  style?: React.CSSProperties;
  className?: string;
}

export function MathText({ text, style, className }: MathTextProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const svgNodes = root.querySelectorAll<SVGSVGElement>('svg[data-smiles]');
    svgNodes.forEach((svgEl) => {
      const smiles = (svgEl.getAttribute('data-smiles') || '').trim();
      if (!smiles) return;
      svgEl.innerHTML = '';
      try {
        const drawer = new SmilesDrawer.SvgDrawer({ width: 340, height: 210, bondThickness: 1.4 });
        SmilesDrawer.parse(
          smiles,
          (tree: any) => {
            drawer.draw(tree, svgEl, 'light');
          },
          () => {
            svgEl.innerHTML = '';
          }
        );
      } catch {
        // ignore invalid smiles
      }
    });
  }, [text]);

  if (!text) return null;

  return (
    <div
      ref={rootRef}
      className={className}
      style={{
        wordBreak: 'break-word',
        ...style
      }}
      dangerouslySetInnerHTML={{ __html: renderLatex(text) }}
    />
  );
}
