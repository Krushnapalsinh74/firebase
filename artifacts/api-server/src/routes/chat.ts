import { Router, Request, Response } from "express";
import { requireAuth } from "../lib/auth.js";
import {
  callAIWithTokens,
  callVisionPageWithTokens,
  discoverLiveGeminiModels,
  streamAIWithTokens,
} from "../lib/pipeline.js";
import {
  evaluateStudentAiAccess,
  recordStudentAiUsage,
  resolveControlledStudentAiProviders,
} from "../lib/studentAiControl.js";

const router = Router();

interface IncomingHistoryTurn {
  role?: string;
  content?: string;
}

function formatConversationPrompt(
  message: string,
  history?: IncomingHistoryTurn[],
): string {
  if (!Array.isArray(history) || history.length === 0) return message;
  const turns = history
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .slice(-6)
    .map((m) => {
      const label = m.role === "assistant" ? "Tutor" : "Student";
      const text = String(m.content).trim().slice(0, 1400);
      return `${label}: ${text}`;
    });
  if (turns.length === 0) return message;
  return `Conversation History:\n${turns.join("\n\n")}\n\nCurrent Student Message:\n${message}`;
}

async function callGeminiVisionChat(opts: {
  token: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  mimeType: string;
  base64Data: string;
  maxTokens: number;
}): Promise<{ text: string; promptTokens: number; completionTokens: number }> {
  const cleanToken = opts.token.trim().replace(/^["']|["']$/g, "");
  const initialModel = (opts.model || "gemini-3.5-flash-lite").replace(/^models\//, "").trim();
  const candidates = Array.from(
    new Set([initialModel, ...(await discoverLiveGeminiModels(cleanToken)), "gemini-3.5-flash-lite"]),
  ).slice(0, 3);

  let lastErr: any = null;
  for (const m of candidates) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(cleanToken)}`;
      const body: any = {
        contents: [
          {
            role: "user",
            parts: [
              { text: opts.userPrompt },
              { inlineData: { mimeType: opts.mimeType, data: opts.base64Data } },
            ],
          },
        ],
        generationConfig: { temperature: 0.55, maxOutputTokens: Math.max(1024, opts.maxTokens) },
      };
      if (opts.systemPrompt) {
        body.systemInstruction = { parts: [{ text: opts.systemPrompt }] };
      }
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cleanToken },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => "");
        throw new Error(`Gemini vision HTTP ${res.status} (${m}): ${errTxt.slice(0, 240)}`);
      }
      const data: any = await res.json();
      const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
      const text = parts
        .filter((p) => !p?.thought && typeof p?.text === "string")
        .map((p) => p.text)
        .join("")
        .trim();
      if (text) {
        return {
          text,
          promptTokens: Number(data?.usageMetadata?.promptTokenCount || 0),
          completionTokens: Number(data?.usageMetadata?.candidatesTokenCount || 0),
        };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gemini vision chat returned empty output");
}

router.post("/chat", requireAuth, async (req: Request, res: Response) => {
  try {
    const {
      message,
      systemPrompt = "You are a helpful AI assistant.",
      history,
      imageUrl,
    } = (req.body || {}) as {
      message?: string;
      systemPrompt?: string;
      history?: IncomingHistoryTurn[];
      imageUrl?: string;
    };

    const cleanMessage = typeof message === "string" ? message.trim() : "";
    if (!cleanMessage) {
      res.status(400).json({ error: "Missing 'message' in request body" });
      return;
    }

    const imageMatch =
      typeof imageUrl === "string"
        ? imageUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s)
        : null;

    const caller = (req as any).user;
    const [accessStatus, { settings, candidates }] = await Promise.all([
      evaluateStudentAiAccess(caller, { action: imageMatch ? "vision" : "chat" }),
      resolveControlledStudentAiProviders(),
    ]);

    if (!accessStatus.allowed) {
      const httpStatus = accessStatus.code === "AI_PREMIUM_REQUIRED" ? 402 : 403;
      res.status(httpStatus).json({
        error: accessStatus.reason || "AI access is restricted by administrator.",
        code: accessStatus.code,
        aiStatus: accessStatus,
      });
      return;
    }

    if (candidates.length === 0) {
      res.status(500).json({ error: "No active AI provider with API key is configured" });
      return;
    }

    const userPrompt = formatConversationPrompt(cleanMessage, history);
    const maxTokens = Math.min(8192, Math.max(500, settings.maxTokens || 3000));

    let lastErr: any = null;
    for (const candidate of candidates) {
      try {
        let replyText = "";
        let promptTokens = 0;
        let completionTokens = 0;

        if (imageMatch) {
          const [, mimeType, base64Data] = imageMatch;
          if (candidate.providerType === "gemini") {
            const gemRes = await callGeminiVisionChat({
              token: candidate.token,
              model: candidate.model,
              systemPrompt,
              userPrompt,
              mimeType,
              base64Data,
              maxTokens,
            });
            replyText = gemRes.text;
            promptTokens = gemRes.promptTokens;
            completionTokens = gemRes.completionTokens;
          } else {
            const visionModel =
              candidate.providerType === "groq" && !/vision|scout|maverick|qwen/i.test(candidate.model)
                ? "meta-llama/llama-4-scout-17b-16e-instruct"
                : candidate.model;
            const visionRes = await callVisionPageWithTokens({
              token: candidate.token,
              model: visionModel,
              providerType: candidate.providerType,
              base64Image: base64Data,
              systemPrompt,
              userPrompt,
              temperature: 0.6,
              maxTokens,
              jsonMode: false,
              customBaseUrl: candidate.customBaseUrl,
            });
            replyText = String(visionRes?.content || "").trim();
            promptTokens = Number(visionRes?.promptTokens || 0);
            completionTokens = Number(visionRes?.completionTokens || 0);
          }
        } else {
          const result = await callAIWithTokens(
            candidate.token,
            candidate.model,
            candidate.providerType,
            systemPrompt,
            userPrompt,
            0.65,
            maxTokens,
            false,
            candidate.customBaseUrl,
          );
          replyText = String(result?.content || "").trim();
          promptTokens = Number(result?.promptTokens || 0);
          completionTokens = Number(result?.completionTokens || 0);
        }

        if (replyText) {
          await recordStudentAiUsage({
            caller,
            action: imageMatch ? "vision" : "chat",
            providerId: candidate.id,
            providerType: candidate.providerType,
            model: candidate.model,
            promptTokens,
            completionTokens,
            hasImage: Boolean(imageMatch),
          });

          const dailyUsedAfter = accessStatus.dailyUsed + 1;
          const dailyRemainingAfter =
            accessStatus.dailyLimit !== null
              ? Math.max(0, accessStatus.dailyLimit - dailyUsedAfter)
              : null;

          res.json({
            reply: replyText,
            response: replyText,
            usage: {
              dailyLimit: accessStatus.dailyLimit,
              dailyUsed: dailyUsedAfter,
              dailyRemaining: dailyRemainingAfter,
            },
          });
          return;
        }
      } catch (err: any) {
        lastErr = err;
        req.log?.warn?.(
          { providerId: candidate.id, providerType: candidate.providerType, err: err?.message },
          "Chat provider attempt failed, trying next candidate",
        );
      }
    }

    throw lastErr || new Error("All configured AI providers failed to respond");
  } catch (error: any) {
    req.log?.error({ err: error }, "AI chat error");
    res.status(500).json({ error: "AI chat failed", details: error.message });
  }
});

// ── POST /chat/stream (real-time SSE token streaming — never leaks raw JSON) ─
router.post("/chat/stream", requireAuth, async (req: Request, res: Response) => {
  try {
    const {
      message,
      systemPrompt = "You are a helpful AI assistant.",
      history,
      imageUrl,
    } = (req.body || {}) as {
      message?: string;
      systemPrompt?: string;
      history?: IncomingHistoryTurn[];
      imageUrl?: string;
    };

    const cleanMessage = typeof message === "string" ? message.trim() : "";
    if (!cleanMessage) {
      res.status(400).json({ error: "Missing 'message' in request body" });
      return;
    }

    const imageMatch =
      typeof imageUrl === "string"
        ? imageUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s)
        : null;

    const caller = (req as any).user;
    const [accessStatus, { settings, candidates }] = await Promise.all([
      evaluateStudentAiAccess(caller, { action: imageMatch ? "vision" : "chat" }),
      resolveControlledStudentAiProviders(),
    ]);

    if (!accessStatus.allowed) {
      const httpStatus = accessStatus.code === "AI_PREMIUM_REQUIRED" ? 402 : 403;
      res.status(httpStatus).json({
        error: accessStatus.reason || "AI access is restricted by administrator.",
        code: accessStatus.code,
        aiStatus: accessStatus,
      });
      return;
    }

    if (candidates.length === 0) {
      res.status(500).json({ error: "No active AI provider with API key is configured" });
      return;
    }

    const userPrompt = formatConversationPrompt(cleanMessage, history);
    const maxTokens = Math.min(8192, Math.max(500, settings.maxTokens || 3000));

    // Configure anti-buffering SSE headers so chunks arrive instantly
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const abortController = new AbortController();
    let clientClosed = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    const writeEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      if (typeof (res as any).flush === "function") {
        try { (res as any).flush(); } catch {}
      }
    };

    let lastErr: any = null;
    for (const candidate of candidates) {
      if (clientClosed) return;
      let emittedAny = false;
      try {
        const result = await streamAIWithTokens({
          token: candidate.token,
          model: candidate.model,
          providerType: candidate.providerType,
          systemPrompt,
          userPrompt,
          temperature: 0.65,
          maxTokens,
          customBaseUrl: candidate.customBaseUrl,
          imageMimeType: imageMatch?.[1],
          imageBase64Data: imageMatch?.[2],
          signal: abortController.signal,
          onChunk: (text) => {
            if (!text || clientClosed) return;
            emittedAny = true;
            writeEvent({ delta: text });
          },
        });

        const replyText = String(result?.content || "").trim();
        if (replyText) {
          const dailyUsedAfter = accessStatus.dailyUsed + 1;
          const dailyRemainingAfter =
            accessStatus.dailyLimit !== null
              ? Math.max(0, accessStatus.dailyLimit - dailyUsedAfter)
              : null;

          // Send completion event before recording analytics so UI finishes immediately
          writeEvent({
            done: true,
            usage: {
              dailyLimit: accessStatus.dailyLimit,
              dailyUsed: dailyUsedAfter,
              dailyRemaining: dailyRemainingAfter,
            },
          });
          res.end();

          recordStudentAiUsage({
            caller,
            action: imageMatch ? "vision" : "chat",
            providerId: candidate.id,
            providerType: candidate.providerType,
            model: result.modelUsed || candidate.model,
            promptTokens: Number(result.promptTokens || 0),
            completionTokens: Number(result.completionTokens || 0),
            hasImage: Boolean(imageMatch),
          }).catch(() => {});
          return;
        }
      } catch (err: any) {
        lastErr = err;
        if (clientClosed) return;
        if (emittedAny) {
          // Avoid mixing output from two providers after text has already streamed
          writeEvent({ done: true, partial: true });
          res.end();
          return;
        }
        req.log?.warn?.(
          { providerId: candidate.id, providerType: candidate.providerType, err: err?.message },
          "Streaming chat provider attempt failed, trying next candidate",
        );
      }
    }

    writeEvent({
      error: lastErr?.message || "All configured AI providers failed to respond",
      code: "AI_STREAM_FAILED",
    });
    res.end();
  } catch (error: any) {
    req.log?.error({ err: error }, "AI chat stream error");
    if (!res.headersSent) {
      res.status(500).json({ error: "AI chat stream failed", details: error.message });
    } else if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ error: error?.message || "AI chat stream failed" })}\n\n`);
      res.end();
    }
  }
});

export default router;
