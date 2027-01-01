import { Router, Request, Response, NextFunction } from "express";
import { requireAuth, simpleDecrypt } from "../lib/auth.js";
import { firestore, snapshotToArr } from "@workspace/db";
import { callAIWithTokens, parseJSON, repairJsonWithLatex } from "../lib/pipeline.js";

const router = Router();

export const LANG_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi", gu: "Gujarati", mr: "Marathi", ta: "Tamil",
  te: "Telugu", bn: "Bengali", fr: "French", de: "German",
  es: "Spanish", ar: "Arabic", zh: "Chinese (Simplified)",
  ja: "Japanese", ko: "Korean", ur: "Urdu", pa: "Punjabi",
};

interface ResolvedTranslationAI {
  token: string;
  model: string;
  providerType: string;
  baseUrl?: string;
}

function normalizeTranslationModel(model: string | undefined, providerType: string): string {
  let clean = (model || "").replace(/^models\//, "").trim();
  if (providerType === "gemini") {
    if (
      !clean ||
      clean === "Gemini" ||
      clean === "gemini" ||
      clean === "Gemini Web" ||
      clean === "Gemini Flash" ||
      /gemini-(1\.0|1\.5|2\.0)/i.test(clean)
    ) {
      return "gemini-3.5-flash-lite";
    }
  }
  return clean || "gemini-3.5-flash-lite";
}

export async function resolveTranslationAI(preferredProviderId?: string | number, preferredModel?: string): Promise<ResolvedTranslationAI> {
  let provider: any = null;

  if (preferredProviderId) {
    const pDoc = await firestore.collection("aiProviders").doc(String(preferredProviderId)).get();
    if (pDoc.exists) provider = pDoc.data();
  }

  if (!provider) {
    const activeSnap = await firestore.collection("aiProviders").where("isActive", "==", true).get();
    const activeList = snapshotToArr(activeSnap) as any[];
    provider =
      activeList.find((p) => p.providerType !== "local_stealth" && p.providerType !== "browser_web" && (p.encryptedToken || p.apiKey || p.accessToken)) ||
      activeList.find((p) => p.encryptedToken || p.apiKey || p.accessToken || p.providerType === "custom_local") ||
      activeList[0];
  }

  if (!provider) {
    const anySnap = await firestore.collection("aiProviders").limit(10).get();
    const anyList = snapshotToArr(anySnap) as any[];
    provider =
      anyList.find((p) => p.providerType !== "local_stealth" && p.providerType !== "browser_web" && (p.encryptedToken || p.apiKey || p.accessToken)) ||
      anyList[0];
  }

  if (!provider) {
    throw new Error("No active AI provider configured");
  }

  const providerType: string = provider.providerType || "gemini";
  const rawToken = provider.encryptedToken
    ? simpleDecrypt(provider.encryptedToken as string)
    : (provider.apiKey || provider.accessToken || "");
  const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");
  const rawModel = preferredModel || provider.defaultModel || provider.availableModels?.[0];
  const model = normalizeTranslationModel(rawModel, providerType);

  return { token, model, providerType, baseUrl: provider.baseUrl };
}

function extractTranslatedArray(rawContent: string): any[] | null {
  let parsed: any = null;
  try {
    parsed = parseJSON<any>(rawContent);
  } catch {
    try {
      parsed = JSON.parse(repairJsonWithLatex(rawContent));
    } catch {
      const objMatch = rawContent.match(/\{[\s\S]*\}/);
      const arrMatch = rawContent.match(/\[[\s\S]*\]/);
      const candidate = objMatch?.[0] || arrMatch?.[0];
      if (candidate) {
        parsed = JSON.parse(repairJsonWithLatex(candidate));
      }
    }
  }

  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    if (Array.isArray(parsed.items)) return parsed.items;
    if (Array.isArray(parsed.translations)) return parsed.translations;
    const arrayKey = Object.keys(parsed).find((k) => Array.isArray(parsed[k]));
    if (arrayKey) return parsed[arrayKey];
    // Handle numeric string keys like { "0": "...", "1": "..." }
    const numericKeys = Object.keys(parsed).filter((k) => /^\d+$/.test(k));
    if (numericKeys.length > 0) {
      return numericKeys.sort((a, b) => Number(a) - Number(b)).map((k) => parsed[k]);
    }
  }
  return null;
}

// ── Helper to process translations with math placeholders ──
export async function protectMathAndTranslate(
  texts: string[],
  langName: string,
  token: string,
  model: string,
  providerType: string,
  baseUrl?: string
): Promise<string[]> {
  const stringTexts = texts.map((s) => (typeof s === "string" ? s : String(s ?? "")));
  if (stringTexts.every((s) => !s.trim())) {
    return stringTexts;
  }

  const mathBlocks: string[] = [];

  const protectMath = (s: string) => {
    if (!s) return s;
    return s.replace(/<diagram\b[\s\S]*?<\/diagram>|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\$([^$\r\n]+?)\$|\\\(([\s\S]*?)\\\)/gi, (match) => {
      mathBlocks.push(match);
      return `{{EQ${mathBlocks.length - 1}}}`;
    });
  };

  const protectedTexts = stringTexts.map(protectMath);

  let systemPrompt = `You are a specialized educational content translator for competitive school and college exams (JEE/NEET/CBSE/NCERT/State Boards).
Translate every string in the given "items" array into ${langName} (automatically detect the source language of each item — e.g. English, Gujarati, Hindi, Marathi, etc.; if an item is already in ${langName}, keep it natural in ${langName}).

CRITICAL RULES:
1. TRANSLATE ONLY THE NATURAL LANGUAGE PROSE into ${langName}.
2. DO NOT modify, translate, or transliterate ANY mathematical symbols, variables (e.g., x, y, P₁, θ, r⃗, cosθ, α, β), numbers, formulas, equations, chemical formulas, or coordinate points. Keep them EXACTLY as they appear, including all Unicode subscripts/superscripts and vector symbols.
3. DO NOT duplicate equations. If an equation or mathematical expression appears once in the source, output it exactly once.
4. Do NOT modify or translate any placeholders like {{EQ0}}, {{EQ1}}, etc. Preserve them exactly as they are.
5. Output ONLY a valid JSON object of the exact form: { "items": [ ... ] } where "items" has the EXACT SAME length (${protectedTexts.length}) and order as the input array.
6. Keep empty strings as "". Return ONLY JSON, no markdown or explanation.`;

  if (langName.toLowerCase() === "gujarati") {
    systemPrompt += `
- Terminology constraints for physics/math:
  - Position vector -> સ્થિતિ સદિશ
  - Displacement vector -> વિસ્થાપન સદિશ
  - Dot product -> ડોટ ગુણાકાર
  - Magnitude -> પરિમાણ
  - Projection -> પ્રક્ષેપ
  - Perpendicular -> લંબ
  - Parallel -> સમાન્તર
  - Hypotenuse -> કર્ણ
  - Remainder -> શેષ
  - Divisor -> ભાજક
  - Quotient -> ભાગફળ`;
  }

  const userPrompt = JSON.stringify({ items: protectedTexts });
  const resolvedModel = normalizeTranslationModel(model, providerType);

  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = await callAIWithTokens(
        token,
        resolvedModel,
        providerType,
        systemPrompt,
        userPrompt,
        attempt === 1 ? 0.2 : 0.1,
        8192,
        true,
        baseUrl
      );

      const translatedArr = extractTranslatedArray(result.content);
      if (!translatedArr || translatedArr.length === 0) {
        throw new Error("AI did not return a valid translated array");
      }

      if (translatedArr.length !== stringTexts.length) {
        throw new Error(`Translation count mismatch: expected ${stringTexts.length}, got ${translatedArr.length}`);
      }

      const restoreMath = (s: string) => {
        if (!s) return s;
        let restored = s;
        for (let i = 0; i < mathBlocks.length; i++) {
          const regex = new RegExp(`\\{\\{\\s*EQ${i}\\s*\\}\\}`, "g");
          restored = restored.replace(regex, () => mathBlocks[i]);
        }
        return restored;
      };

      return translatedArr.map((val, idx) => {
        if (val == null) return stringTexts[idx];
        return restoreMath(String(val));
      });
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      console.warn(`[protectMathAndTranslate] Attempt ${attempt} failed (${resolvedModel}/${providerType}): ${lastErr.message}`);
    }
  }

  throw lastErr || new Error("Translation failed");
}

// ── AI-powered translation (uses the stored AI provider, no external API key needed) ──
router.post("/ai-translate", requireAuth, async (req: Request, res: Response) => {
  try {
    const { texts, targetLanguage } = req.body as { texts: string[]; targetLanguage: string };
    if (!texts?.length || !targetLanguage) {
      res.status(400).json({ error: "Missing 'texts' or 'targetLanguage'" });
      return;
    }

    const langName = LANG_NAMES[targetLanguage] ?? targetLanguage;

    const { token, model, providerType, baseUrl } = await resolveTranslationAI();

    const translated = await protectMathAndTranslate(texts, langName, token, model, providerType, baseUrl);
    res.json({ translations: translated });
  } catch (error: any) {
    req.log?.error({ err: error }, "AI translate error");
    res.status(500).json({ error: "AI translation failed", details: error.message });
  }
});

// ── Batch Question Translation (with chunking, LaTeX math protection, and option alignment) ──
router.post("/ai/batch-translate-questions", requireAuth, async (req: Request, res: Response) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);
  try {
    const { questions, targetLanguage, providerId, model } = req.body as {
      questions: Array<{
        id?: string;
        question: string;
        options?: Array<{ id: string; text: string }> | string[] | null;
        explanation?: string;
        correctAnswer?: string;
        translations?: Record<string, any>;
      }>;
      targetLanguage: string;
      providerId?: string | number;
      model?: string;
    };

    if (!questions?.length || !targetLanguage) {
      res.status(400).json({ error: "Missing 'questions' or 'targetLanguage'" });
      return;
    }

    const langName = LANG_NAMES[targetLanguage] ?? targetLanguage;

    const { token, model: selectedModel, providerType, baseUrl } = await resolveTranslationAI(providerId, model);

    // Process questions in small chunks of 3-4 items concurrently with Promise.all
    const CHUNK_SIZE = 4;
    const translatedMap = new Map<number, any>();
    const chunkPromises: Promise<void>[] = [];

    const systemPrompt = `You are an elite educational translator specializing in STEM and competitive exams (JEE/NEET/CBSE/NCERT/State Boards).
Your task is to translate questions accurately from their source language/script (whether English, Gujarati, Hindi, or another script) into ${langName}.

CRITICAL INSTRUCTIONS:
1. Preserve all mathematical formulas, LaTeX notation ($...$, $$...$$, \\(...\\), \\[...\\]), inline <diagram>...</diagram> SVG/image blocks, Markdown table pipes, numbers, option labels (A, B, C, D), variables, chemical equations, and code EXACTLY as they are.
2. Translate natural language text (including question stems, options, table headers/labels, and explanations) accurately and academically for school/college students in ${langName}.
3. Maintain the exact same JSON structure and number of questions.
4. Output 100% valid JSON array.`;

    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const chunk = questions.slice(i, i + CHUNK_SIZE);
      const chunkIndex = i;

      chunkPromises.push((async () => {
        const itemsToTranslate = chunk.map((q, cIdx) => ({
          index: chunkIndex + cIdx,
          id: q.id,
          question: q.question,
          options: q.options,
          explanation: q.explanation || "",
          correctAnswer: q.correctAnswer || "",
        }));

        const userPrompt = `Translate these ${itemsToTranslate.length} questions into ${langName}:
${JSON.stringify(itemsToTranslate, null, 2)}

Return JSON array in this format:
[
  {
    "index": ${chunkIndex},
    "question": "Translated question text in ${langName}",
    "options": [
      { "id": "A", "text": "Translated Option A" },
      { "id": "B", "text": "Translated Option B" }
    ],
    "explanation": "Translated step-by-step solution in ${langName}"
  }
]`;

        try {
          const aiResult = await callAIWithTokens(
            token,
            selectedModel,
            providerType,
            systemPrompt,
            userPrompt,
            0.2,
            8192,
            true,
            baseUrl
          );

          let chunkList: any[] = [];
          try {
            chunkList = parseJSON<any[]>(aiResult.content);
          } catch {
            try {
              chunkList = JSON.parse(repairJsonWithLatex(aiResult.content));
            } catch {
              const match = aiResult.content.match(/\[[\s\S]*\]/);
              if (match) {
                chunkList = JSON.parse(repairJsonWithLatex(match[0]));
              }
            }
          }

          if (Array.isArray(chunkList) && chunkList.length > 0) {
            chunkList.forEach((t, tIdx) => {
              const globalIdx = typeof t.index === "number" ? t.index : (chunkIndex + tIdx);
              translatedMap.set(globalIdx, t);
            });
            return;
          }
          throw new Error("Invalid chunk response shape");
        } catch (chunkErr: any) {
          req.log?.warn?.({ err: chunkErr, chunkIndex }, `Batch translation chunk ${chunkIndex} failed, attempting per-item fallback`);
          
          // Fallback: translate items in this chunk individually via protectMathAndTranslate
          for (let cIdx = 0; cIdx < chunk.length; cIdx++) {
            const globalIdx = chunkIndex + cIdx;
            const q = chunk[cIdx];
            try {
              const textsToTranslate: string[] = [q.question || ""];
              const optList = Array.isArray(q.options) ? q.options : [];
              optList.forEach((opt: any) => {
                textsToTranslate.push(typeof opt === "string" ? opt : (opt.text || ""));
              });
              if (q.explanation) {
                textsToTranslate.push(q.explanation);
              }

              const transTexts = await protectMathAndTranslate(
                textsToTranslate,
                langName,
                token,
                selectedModel,
                providerType,
                baseUrl
              );

              const translatedQ = transTexts[0] || q.question;
              let currentTextIdx = 1;
              const translatedOpts = optList.map((opt: any, optIdx: number) => {
                const letter = typeof opt === "string" ? String.fromCharCode(65 + optIdx) : (opt.id || String.fromCharCode(65 + optIdx));
                const tText = transTexts[currentTextIdx++] || (typeof opt === "string" ? opt : (opt.text || ""));
                return { id: letter, text: tText };
              });
              const translatedExpl = q.explanation ? (transTexts[currentTextIdx] || q.explanation) : "";

              translatedMap.set(globalIdx, {
                index: globalIdx,
                question: translatedQ,
                options: translatedOpts,
                explanation: translatedExpl,
              });
            } catch {
              // Keep original if all else fails
              translatedMap.set(globalIdx, {
                index: globalIdx,
                question: q.question,
                options: q.options,
                explanation: q.explanation,
              });
            }
          }
        }
      })());
    }

    await Promise.all(chunkPromises);

    // Merge translations into each question
    const updatedQuestions = questions.map((q, idx) => {
      const trans = translatedMap.get(idx);
      if (!trans) return q;

      let options = trans.options;
      if (Array.isArray(options)) {
        options = options.map((opt: any, optIdx: number) => {
          if (typeof opt === "string") {
            const letter = String.fromCharCode(65 + optIdx);
            return { id: letter, text: opt };
          }
          return {
            id: String(opt.id || String.fromCharCode(65 + optIdx)),
            text: String(opt.text || opt.value || ""),
          };
        });
      } else if (q.options && Array.isArray(q.options)) {
        options = q.options;
      } else {
        options = null;
      }

      const existingTranslations = (q as any).translations || {};
      return {
        ...q,
        translations: {
          ...existingTranslations,
          [targetLanguage]: {
            question: String(trans.question || q.question).trim(),
            options,
            explanation: String(trans.explanation || q.explanation || "").trim(),
            correctAnswer: q.correctAnswer,
          },
        },
      };
    });

    res.json({
      success: true,
      targetLanguage,
      langName,
      questions: updatedQuestions,
    });
  } catch (error: any) {
    req.log?.error({ err: error }, "Batch question translate error");
    // Return fallback with original questions instead of failing with 500/502
    res.json({
      success: false,
      targetLanguage: req.body?.targetLanguage || "unknown",
      langName: req.body?.targetLanguage || "unknown",
      questions: req.body?.questions || [],
      error: error.message || "Translation completed with fallback",
    });
  }
});

function detectLangFromQuestionText(text: string, hint?: unknown): string {
  const s = String(text || "");
  if (/[\u0A80-\u0AFF]/.test(s)) return "gu";
  if (/[\u0900-\u097F]/.test(s)) return "hi";
  if (/[\u0980-\u09FF]/.test(s)) return "bn";
  if (/[\u0B80-\u0BFF]/.test(s)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(s)) return "te";
  if (/[\u0C80-\u0CFF]/.test(s)) return "kn";
  if (/[\u0D00-\u0D7F]/.test(s)) return "ml";
  if (/[\u0A00-\u0A7F]/.test(s)) return "pa";
  if (/[\u0600-\u06FF]/.test(s)) return "ur";
  const h = String(hint || "").trim().toLowerCase();
  return h && h.length <= 5 ? h : "en";
}

function normalizeBatchOptionsForQuestion(rawOrigOptions: any, translatedOptions: any): any {
  let orig = rawOrigOptions;
  let wasJsonStr = false;
  if (typeof orig === "string") {
    const t = orig.trim();
    if ((t.startsWith("[") && t.endsWith("]")) || (t.startsWith("{") && t.endsWith("}"))) {
      try {
        orig = JSON.parse(t);
        wasJsonStr = true;
      } catch {}
    }
  }

  let rebuilt: any = orig;
  if (Array.isArray(orig) && Array.isArray(translatedOptions)) {
    rebuilt = orig.map((item: any, idx: number) => {
      const tItem = translatedOptions[idx];
      const nextText =
        tItem != null && typeof tItem === "object"
          ? String(tItem.text ?? tItem.value ?? "")
          : String(tItem ?? "");
      if (item !== null && typeof item === "object") {
        return { ...item, text: nextText || item.text || "" };
      }
      return nextText || String(item ?? "");
    });
  } else if (orig && typeof orig === "object" && !Array.isArray(orig) && Array.isArray(translatedOptions)) {
    const keys = Object.keys(orig);
    const rebuiltObj: Record<string, string> = {};
    keys.forEach((k, idx) => {
      const tItem = translatedOptions[idx];
      const nextText =
        tItem != null && typeof tItem === "object"
          ? String(tItem.text ?? tItem.value ?? "")
          : String(tItem ?? "");
      rebuiltObj[k] = nextText || String(orig[k] ?? "");
    });
    rebuilt = rebuiltObj;
  }

  return wasJsonStr ? JSON.stringify(rebuilt) : rebuilt;
}

router.post("/translate-questions-batch", requireAuth, async (req: Request, res: Response) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);
  try {
    const { questionIds, targetLanguage, skipSameLanguage = true } = (req.body || {}) as {
      questionIds?: Array<string | number>;
      targetLanguage?: string;
      skipSameLanguage?: boolean;
    };

    const uniqueIds = Array.from(
      new Set((Array.isArray(questionIds) ? questionIds : []).map((id) => String(id).trim()).filter(Boolean))
    ).slice(0, 12);

    if (!uniqueIds.length || !targetLanguage) {
      res.status(400).json({ error: "Missing 'questionIds' or 'targetLanguage'" });
      return;
    }

    const targetCode = String(targetLanguage).trim().toLowerCase();
    const langName = LANG_NAMES[targetCode] ?? targetCode;

    const docs = await Promise.all(
      uniqueIds.map((id) => firestore.collection("questions").doc(id).get().catch(() => null))
    );

    const logs: string[] = [];
    const skippedIds: string[] = [];
    const failedIds: string[] = [];
    const toTranslate: Array<{ docId: string; data: any; optionsArr: Array<{ id: string; text: string }> }> = [];

    docs.forEach((snap, idx) => {
      const reqId = uniqueIds[idx]!;
      if (!snap?.exists) {
        failedIds.push(reqId);
        logs.push(`Q#${reqId}: not found in database`);
        return;
      }
      const q = snap.data() as any;
      const detected = detectLangFromQuestionText(String(q.question || ""), q.detectedLanguage);
      if (skipSameLanguage && detected === targetCode) {
        skippedIds.push(reqId);
        logs.push(`Q#${reqId}: skipped (already in ${langName})`);
        return;
      }

      let rawOpts = q.options;
      if (typeof rawOpts === "string") {
        const t = rawOpts.trim();
        if ((t.startsWith("[") && t.endsWith("]")) || (t.startsWith("{") && t.endsWith("}"))) {
          try { rawOpts = JSON.parse(t); } catch {}
        }
      }
      let optionsArr: Array<{ id: string; text: string }> = [];
      if (Array.isArray(rawOpts)) {
        optionsArr = rawOpts.map((o: any, oi: number) => ({
          id: o && typeof o === "object" && o.id ? String(o.id) : String.fromCharCode(65 + oi),
          text: o && typeof o === "object" ? String(o.text ?? o.value ?? "") : String(o ?? ""),
        }));
      } else if (rawOpts && typeof rawOpts === "object") {
        optionsArr = Object.entries(rawOpts).map(([k, v]) => ({ id: k, text: String(v ?? "") }));
      }
      toTranslate.push({ docId: reqId, data: q, optionsArr });
    });

    if (toTranslate.length === 0) {
      res.json({
        success: true,
        targetLanguage: targetCode,
        langName,
        translatedIds: [],
        skippedIds,
        failedIds,
        logs,
      });
      return;
    }

    const { token, model, providerType, baseUrl } = await resolveTranslationAI();

    const itemsPayload = toTranslate.map((item, idx) => ({
      index: idx,
      id: item.docId,
      question: String(item.data.question || ""),
      options: item.optionsArr,
      explanation: String(item.data.explanation || ""),
    }));

    const systemPrompt = `You are an elite educational translator for JEE/NEET/NCERT/State Board questions.
Translate each item accurately from its original language (Gujarati, Hindi, English, etc.) into ${langName}.
RULES:
1. Preserve LaTeX ($...$, $$...$$, \\(...\\), \\[...\\]), inline <diagram>...</diagram> SVG blocks, Markdown tables (translating only labels/text), option IDs (A,B,C,D), numbers, and symbols EXACTLY.
2. Translate question stems, options, and explanation clearly in ${langName}.
3. Return ONLY a valid JSON array matching all ${itemsPayload.length} items with keys: "index", "question", "options", "explanation".`;

    const userPrompt = `Translate these ${itemsPayload.length} questions into ${langName}:
${JSON.stringify(itemsPayload, null, 2)}`;

    const translatedByIndex = new Map<number, { question: string; options: any; explanation: string }>();
    try {
      const aiResult = await callAIWithTokens(
        token,
        model,
        providerType,
        systemPrompt,
        userPrompt,
        0.2,
        8192,
        true,
        baseUrl
      );
      let list: any[] = [];
      try {
        list = parseJSON<any[]>(aiResult.content);
      } catch {
        try {
          list = JSON.parse(repairJsonWithLatex(aiResult.content));
        } catch {
          const m = aiResult.content.match(/\[[\s\S]*\]/);
          if (m) list = JSON.parse(repairJsonWithLatex(m[0]));
        }
      }
      if (Array.isArray(list)) {
        list.forEach((entry, idx) => {
          const targetIdx = typeof entry?.index === "number" ? entry.index : idx;
          if (targetIdx >= 0 && targetIdx < toTranslate.length && entry?.question) {
            translatedByIndex.set(targetIdx, {
              question: String(entry.question).trim(),
              options: entry.options,
              explanation: String(entry.explanation || "").trim(),
            });
          }
        });
      }
    } catch (batchErr: any) {
      logs.push(`Batch AI call fallback (${batchErr?.message || "parse error"}) — running per-item safeguard...`);
    }

    // Per-item fallback for any item missed by batch JSON
    for (let idx = 0; idx < toTranslate.length; idx++) {
      if (translatedByIndex.has(idx)) continue;
      const item = toTranslate[idx]!;
      try {
        const texts = [
          String(item.data.question || ""),
          String(item.data.explanation || ""),
          ...item.optionsArr.map((o) => o.text),
        ];
        const tr = await protectMathAndTranslate(texts, langName, token, model, providerType, baseUrl);
        translatedByIndex.set(idx, {
          question: tr[0] || String(item.data.question || ""),
          explanation: tr[1] || String(item.data.explanation || ""),
          options: item.optionsArr.map((o, oi) => ({ id: o.id, text: tr[2 + oi] || o.text })),
        });
      } catch (itemErr: any) {
        failedIds.push(item.docId);
        logs.push(`Q#${item.docId}: failed (${itemErr?.message || "translation error"})`);
      }
    }

    const fbBatch = firestore.batch();
    const translatedIds: string[] = [];
    for (let idx = 0; idx < toTranslate.length; idx++) {
      const item = toTranslate[idx]!;
      const tr = translatedByIndex.get(idx);
      if (!tr) continue;

      const finalOpts = normalizeBatchOptionsForQuestion(item.data.options, tr.options);
      const translatedEntry = {
        question: tr.question || String(item.data.question || ""),
        explanation: tr.explanation || String(item.data.explanation || ""),
        options: finalOpts ?? "",
        correctAnswer: item.data.correctAnswer ?? "",
      };
      const detectedSrc = detectLangFromQuestionText(String(item.data.question || ""), item.data.detectedLanguage);
      fbBatch.set(
        firestore.collection("questions").doc(item.docId),
        {
          detectedLanguage: detectedSrc,
          translations: { [targetCode]: translatedEntry },
        },
        { merge: true }
      );
      translatedIds.push(item.docId);
    }

    if (translatedIds.length > 0) {
      await fbBatch.commit();
      logs.push(`✓ Saved ${translatedIds.length} question(s) → ${langName} (${model})`);
    }

    res.json({
      success: true,
      targetLanguage: targetCode,
      langName,
      model,
      translatedIds,
      skippedIds,
      failedIds,
      logs,
    });
  } catch (error: any) {
    req.log?.error?.({ err: error }, "Batch translate questions failed");
    res.status(500).json({ error: "Batch translation failed", details: error.message });
  }
});

router.post("/translate-question", requireAuth, async (req: Request, res: Response) => {
  try {
    const { questionId, targetLanguage } = req.body;
    if (!questionId || !targetLanguage) {
      res.status(400).json({ error: "Missing 'questionId' or 'targetLanguage'" });
      return;
    }

    const qDoc = await firestore.collection("questions").doc(String(questionId)).get();
    if (!qDoc.exists) {
      res.status(404).json({ error: "Question not found" });
      return;
    }
    const q = qDoc.data() as any;

    const langName = LANG_NAMES[targetLanguage] ?? targetLanguage;
    const { token, model, providerType, baseUrl } = await resolveTranslationAI();

    // Unpack options regardless of stored shape (Array<{id,text}>, string[], Record<string,string>, JSON string, or plain string)
    let parsedOptions: any = q.options;
    let optionsWasJsonString = false;
    if (typeof parsedOptions === "string") {
      const trimmedOpts = parsedOptions.trim();
      if ((trimmedOpts.startsWith("[") && trimmedOpts.endsWith("]")) || (trimmedOpts.startsWith("{") && trimmedOpts.endsWith("}"))) {
        try {
          parsedOptions = JSON.parse(trimmedOpts);
          optionsWasJsonString = true;
        } catch {
          // keep as plain string
        }
      }
    }

    const textsToTranslate: string[] = [
      String(q.question || ""),
      String(q.explanation || ""),
    ];

    const rawAnswer = q.correctAnswer != null ? String(q.correctAnswer).trim() : "";
    const isShortOptionOrNumber = !rawAnswer || /^[A-Da-d0-9.\-+\s()]+$/.test(rawAnswer);
    const answerIdx = isShortOptionOrNumber ? -1 : textsToTranslate.push(rawAnswer) - 1;

    type OptionRebuildMode =
      | { kind: "none" }
      | { kind: "string"; idx: number }
      | { kind: "array"; entries: Array<{ idx: number; isObj: boolean; orig: any }> }
      | { kind: "object"; entries: Array<{ key: string; idx: number }> };

    let optMode: OptionRebuildMode = { kind: "none" };
    if (Array.isArray(parsedOptions)) {
      const entries = parsedOptions.map((item: any) => {
        const isObj = item !== null && typeof item === "object";
        const str = isObj ? String(item.text ?? item.value ?? "") : String(item ?? "");
        const idx = textsToTranslate.push(str) - 1;
        return { idx, isObj, orig: item };
      });
      optMode = { kind: "array", entries };
    } else if (parsedOptions && typeof parsedOptions === "object") {
      const entries = Object.entries(parsedOptions).map(([key, val]) => {
        const idx = textsToTranslate.push(String(val ?? "")) - 1;
        return { key, idx };
      });
      optMode = { kind: "object", entries };
    } else if (typeof parsedOptions === "string" && parsedOptions.trim().length > 0) {
      const idx = textsToTranslate.push(parsedOptions) - 1;
      optMode = { kind: "string", idx };
    }

    const translated = await protectMathAndTranslate(
      textsToTranslate,
      langName,
      token,
      model,
      providerType,
      baseUrl
    );

    let translatedOptions: any = q.options ?? "";
    if (optMode.kind === "array") {
      const rebuilt = optMode.entries.map((entry) => {
        const nextText = translated[entry.idx] ?? "";
        if (entry.isObj) {
          return { ...entry.orig, text: nextText };
        }
        return nextText;
      });
      translatedOptions = optionsWasJsonString ? JSON.stringify(rebuilt) : rebuilt;
    } else if (optMode.kind === "object") {
      const rebuiltObj: Record<string, string> = {};
      for (const entry of optMode.entries) {
        rebuiltObj[entry.key] = translated[entry.idx] ?? "";
      }
      translatedOptions = optionsWasJsonString ? JSON.stringify(rebuiltObj) : rebuiltObj;
    } else if (optMode.kind === "string") {
      translatedOptions = translated[optMode.idx] ?? "";
    }

    const translatedEntry = {
      question: translated[0] || String(q.question || ""),
      explanation: translated[1] || String(q.explanation || ""),
      options: translatedOptions,
      correctAnswer: answerIdx >= 0 ? (translated[answerIdx] || rawAnswer) : (q.correctAnswer ?? ""),
    };

    const mergedTranslations = {
      ...(q.translations && typeof q.translations === "object" ? q.translations : {}),
      [targetLanguage]: translatedEntry,
    };

    await firestore
      .collection("questions")
      .doc(String(questionId))
      .set({ translations: { [targetLanguage]: translatedEntry } }, { merge: true });

    res.json({ success: true, translations: mergedTranslations });
  } catch (error: any) {
    req.log?.error({ err: error }, "AI translate question error");
    res.status(500).json({ error: "AI translation failed", details: error.message });
  }
});

router.post("/translate", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const apiKey = process.env.GOOGLE_TRANSLATION_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: "GOOGLE_TRANSLATION_API_KEY is not set" });
      return;
    }

    const { text, targetLanguage } = req.body;

    if (!text || !targetLanguage) {
      res.status(400).json({ error: "Missing 'text' or 'targetLanguage' in request body" });
      return;
    }

    // Protect LaTeX math blocks from translation
    const mathBlocks: string[] = [];
    const protectMath = (s: string) => {
      // Replace $$...$$ and $...$
      // Also catch \( ... \) and \[ ... \] if they exist
      return s.replace(/\$\$(.*?)\$\$|\$(.*?)\$|\\\((.*?)\\\)|\\\[(.*?)\\\]/gs, (match) => {
        mathBlocks.push(match);
        return `___MATH_${mathBlocks.length - 1}___`;
      });
    };

    let protectedText;
    if (Array.isArray(text)) {
      protectedText = text.map(protectMath);
    } else {
      protectedText = protectMath(text);
    }

    const response = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${apiKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q: protectedText,
        target: targetLanguage,
        format: 'text', // use text format to preserve placeholders securely
      })
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Google API returned ${response.status}: ${err}`);
    }

    const data = (await response.json()) as any;
    
    // Restore math blocks
    const restoreMath = (s: string) => {
      let restored = s;
      for (let i = 0; i < mathBlocks.length; i++) {
        // Google Translate sometimes adds spaces around numbers in placeholders like ___ MATH_0 ___
        const regex = new RegExp(`___\\s*MATH_${i}\\s*___`, 'g');
        // Replace using a function so the literal string is used without regex special char issues
        restored = restored.replace(regex, () => mathBlocks[i]);
      }
      return restored;
    };

    if (Array.isArray(protectedText)) {
        const translatedTexts = data.data.translations.map((t: any) => restoreMath(t.translatedText));
        res.json({ translations: translatedTexts });
    } else {
        res.json({ translation: restoreMath(data.data.translations[0].translatedText) });
    }

  } catch (error: any) {
    console.error("Translation error:", error);
    res.status(500).json({ error: "Translation failed", details: error.message });
  }
});

export default router;
