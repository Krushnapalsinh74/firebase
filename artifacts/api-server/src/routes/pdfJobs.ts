import crypto from "node:crypto";
import { Router } from "express";
import { firestore, snapshotToArr } from "@workspace/db";
import { requireAuth, simpleDecrypt } from "../lib/auth.js";
import { callAIWithTokens, callGeminiPdfWithTokens, callVisionPageWithTokens, discoverLiveGeminiModels, extractSuggestedModelFrom404, parseJSON, repairJsonWithLatex } from "../lib/pipeline.js";
import {
  buildOutlinePromptAddonFromSummary,
  buildSegmentPrompts,
  detectQuestionLanguageLabel,
  extractImageRegistryFromText,
  normalizeCanonicalSubjectWithMap,
  normalizeLangCode,
  resolveExtractionSetup,
  runSingleSegmentWithBisect,
  scopeAndNormalizeSegmentQuestions,
  splitTextIntoChunks,
  type ExtractedChapter,
  type ExtractedQuestion,
  type ExtractedTopic,
  type ImgEntry,
  type ResolvedExtractionSetup,
} from "./pdfExtractor.js";
import { LANG_NAMES, protectMathAndTranslate } from "./translate.js";

const router = Router();

const COLLECTION = "aiPdfJobs";
const QUESTIONS_PER_DOC = 25;
const LEASE_DURATION_MS = 90_000;
const STALE_HEARTBEAT_MS = 65_000;
const LOCAL_OCR_HOST_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/i;

export interface ServerPdfJobDoc {
  id: string;
  createdBy: string | number;
  fileName: string;
  fileSize: number;
  pageCount: number;
  doclingApiUrl: string;
  status:
    | "uploading"
    | "ocr_processing"
    | "ocr_ready"
    | "ai_processing"
    | "completed"
    | "failed"
    | "cancelled";
  phase: "upload" | "ocr" | "plan" | "extract" | "solve" | "translate" | "done";
  progress: number;
  statusText: string;
  error: string | null;
  cancelled: boolean;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  lastHeartbeatAt: number;
  extractedTextLength?: number;

  // OCR tracking
  totalOcrBatches: number;
  completedOcrBatches: number;
  nextOcrBatchIdx: number;
  activePixJobId: string | null;
  activePixBatchIdx: number | null;
  ocrBatchAttempts: number;
  ocrEngine?: "auto" | "pix2text" | "ai_vision" | "direct_pdf";
  preferVisionText?: boolean;
  ocrProviderId?: number | null;
  ocrModel?: string | null;
  extractedImages: Array<{
    id: string;
    pageNumber: number;
    dataUrl: string;
    width: number;
    height: number;
    name?: string;
  }>;

  // AI Config & Progress
  autoStartAi?: boolean;
  aiConfig?: {
    boardId: number;
    standardId: number;
    subjectId?: number | null;
    chapterId?: number | null;
    subjectTopics?: Array<{ name: string; chapterName: string; subjectName: string }>;
    mode: "full" | "curriculum" | "questions";
    providerId?: number | null;
    model?: string;
    customPrompt?: string;
    questionTypes?: string[];
    languages?: string[];
  };
  totalSegments: number;
  completedSegments: number;
  nextSegmentIndex: number;
  promptTokens: number;
  completionTokens: number;
  questionsCount: number;
  failedSegmentCount: number;
  lastSegmentError?: string | null;

  chapters: ExtractedChapter[];
  topics: ExtractedTopic[];
  solveCursor: number;
  totalToSolve: number;
  translateLangIndex: number;
  translateItemCursor: number;

  workerLeaseId: string | null;
  workerLeaseExpiresAt: number;

  savedToDbAt?: number | null;
  savedCounts?: {
    subjects?: number;
    chapters?: number;
    topics?: number;
    questions?: number;
  } | null;
  agentLogs?: string | null;
}

function appendLogLines(existing: string | null | undefined, newLines: string | string[]): string {
  const arr = Array.isArray(newLines) ? newLines : [newLines];
  const filtered = arr.map((l) => String(l || "").trimEnd()).filter(Boolean);
  if (filtered.length === 0) return existing || "";
  const combined = existing ? `${existing}\n${filtered.join("\n")}` : filtered.join("\n");
  if (combined.length > 60_000) {
    return "... (older logs trimmed) ...\n" + combined.slice(-55_000);
  }
  return combined;
}

interface DedupStateDoc {
  seenStemKeys: string[];
  seenChapterKeys: string[];
  seenTopicKeys: string[];
  cachedSummaries: Array<{
    cachedId: string;
    sub: string;
    chap: string;
    top: string;
    qNum?: string;
    langs: string[];
    summary: string;
  }>;
  outline: Record<string, Record<string, string[]>>;
  solveTargetIndices?: number[];
}

function isCloudFunctionEnv(): boolean {
  return Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET);
}

function formatSeconds(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  if (safe < 60) return `${safe}s`;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

const COMMON_ENGLISH_WORDS = new Set([
  "the", "be", "to", "of", "and", "a", "in", "that", "have", "i", "it", "for", "not", "on", "with", "he", "as",
  "you", "do", "at", "this", "but", "by", "from", "they", "we", "or", "an", "will", "one", "all", "would",
  "there", "their", "what", "so", "if", "about", "which", "when", "can", "time", "no", "into", "some", "could",
  "them", "other", "than", "then", "only", "its", "over", "also", "after", "two", "how", "first", "work", "any",
  "these", "is", "are", "was", "were", "been", "has", "had", "did", "does", "find", "value", "unit", "units",
  "mass", "force", "ratio", "velocity", "energy", "acceleration", "speed", "length", "distance", "body", "particle",
  "question", "questions", "statement", "assertion", "reason", "column", "match", "true", "false", "correct",
  "incorrect", "between", "given", "where", "each", "same", "following", "respectively", "option", "options",
  "figure", "diagram", "graph", "calculate", "determine", "number", "constant", "equal", "zero", "maximum", "minimum", "total"
]);

function isGarbledPix2TextMarkdown(md: string): boolean {
  const sample = String(md || "").trim();
  if (!sample || sample.length < 30) return true;

  // Pix2Text uses English + Chinese OCR models; Indic/Gujarati/Hindi scripts often get misread as CJK ideographs (e.g. 话电)
  const hasCjkChars = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(sample);
  const hasIndicChars = /[\u0900-\u0DFF]/.test(sample);
  if (hasCjkChars && !hasIndicChars) return true;

  // When a scanned Gujarati/Hindi PDF has no Indic characters recovered, Pix2Text turns Indic glyphs into pseudo-Latin gibberish
  // (e.g., "SauGiaadanndeEHa d dds 5l2Q! onluaui aldi 8. aba usieol- d yo el ngecnaucda") with almost zero real English stopwords.
  const strippedLatex = sample
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\r\n]+?\$/g, " ")
    .replace(/!\[.*?\]\(.*?\)/g, " ");
  const tokens = strippedLatex.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (!hasIndicChars && tokens.length >= 18) {
    const cleanWords = tokens.map((w) => w.replace(/[^A-Za-z]/g, "").toLowerCase()).filter(Boolean);
    const shortWords = cleanWords.filter((w) => w.length <= 2).length;
    const stopwordHits = cleanWords.filter((w) => COMMON_ENGLISH_WORDS.has(w)).length;
    const weirdMixTokens = tokens.filter((w) => /[a-z][A-Z]/.test(w) || /\d[A-Za-z]|[A-Za-z]\d/.test(w)).length;

    const stopwordRatio = stopwordHits / Math.max(1, cleanWords.length);
    const shortRatio = shortWords / Math.max(1, cleanWords.length);
    const weirdRatio = weirdMixTokens / Math.max(1, tokens.length);

    if (shortRatio > 0.38 || stopwordRatio < 0.14 || weirdRatio > 0.14) {
      return true;
    }
  }
  return false;
}

async function runGeminiVisionPdfOcr(
  base64Pdf: string,
  pageStart: number,
  pageEnd: number,
  preferredProviderId?: number | null,
  preferredModel?: string
): Promise<{ markdown: string; modelUsed: string }> {
  const snap = await firestore.collection("aiProviders").get();
  const providers = snapshotToArr(snap) as any[];
  const geminiProviders = providers.filter(
    (p) => (p.providerType || "gemini") === "gemini" && (p.encryptedToken || p.apiKey || p.accessToken)
  );
  const provider =
    (preferredProviderId && geminiProviders.find((p) => String(p.id) === String(preferredProviderId))) ||
    geminiProviders.find((p) => p.isActive) ||
    geminiProviders[0];

  if (!provider) {
    throw new Error("No Gemini AI provider configured for Gujarati/Hindi Vision PDF OCR. Please activate a Gemini provider in AI Providers.");
  }

  const rawToken = provider.encryptedToken
    ? simpleDecrypt(provider.encryptedToken)
    : (provider.apiKey || provider.accessToken || "");
  const cleanToken = (rawToken || "").trim().replace(/^["']|["']$/g, "");
  if (!cleanToken) {
    throw new Error("Configured Gemini provider does not have a valid API key.");
  }

  const liveModels = await discoverLiveGeminiModels(cleanToken);
  const providerModels = Array.isArray(provider.availableModels) ? provider.availableModels : [];
  const rawPreferred = (preferredModel || provider.defaultModel || "").replace(/^models\//, "").trim();
  const hasExplicitPreferred = Boolean(
    rawPreferred && !/^gemini(-flash|-web)?$/i.test(rawPreferred) && !/gemini-(1\.0|1\.5|2\.0)/i.test(rawPreferred)
  );
  // Sort only fallback models; NEVER reorder the user's explicitly selected/configured model behind other models!
  const fallbackCandidates = Array.from(
    new Set(
      [
        ...liveModels,
        ...providerModels
          .map((m: any) => String(m || "").replace(/^models\//, "").trim())
          .filter((m: string) => m && !/gemini-(1\.0|1\.5|2\.0|2\.5)/i.test(m)),
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
      ].filter((m): m is string => Boolean(m) && !/^gemini(-flash|-web)?$/i.test(m) && m !== rawPreferred)
    )
  ).sort((a, b) => {
    const score = (n: string) => {
      let s = 0;
      if (/flash-lite/i.test(n)) s += 40;
      else if (/flash/i.test(n)) s += 30;
      if (/3\.5/.test(n)) s += 20;
      else if (/3\.8/.test(n)) s += 18;
      else if (/3\./.test(n)) s += 16;
      else if (/2\.5/.test(n)) s += 5;
      else if (/2\.0|1\./.test(n)) s -= 20;
      if (/preview|exp/i.test(n)) s -= 2;
      return -s;
    };
    return score(a) - score(b);
  });

  const orderedCandidates = hasExplicitPreferred
    ? [rawPreferred, ...fallbackCandidates]
    : fallbackCandidates;

  const prompt = `Transcribe Pages ${pageStart} to ${pageEnd} of this PDF document VERBATIM into clean Markdown.

CRITICAL OCR RULES:
1. EXACT ORIGINAL LANGUAGE & SCRIPT: Keep ALL text in its exact original language/script (Gujarati, Hindi, Marathi, English, etc.). Do NOT translate or transliterate!
2. COMPLETE TRANSCRIPTION: Include every single heading, instruction, question number, question stem, option (a)/(b)/(c)/(d), answer key, table, and column matching table (use Markdown table syntax | ... | ... |).
3. MATH & SCIENCE FORMULAS: Format mathematical expressions, powers, subscripts, units, and equations using clean LaTeX ($...$ inline, $$...$$ block). Preserve exact numbers and units (e.g., $10^{-10}\\text{ m}$, $6.67 \\times 10^{-11}\\text{ N m}^2\\text{ kg}^{-2}$).
4. DIAGRAMS: Where a figure/diagram appears visually inside a question, insert a brief bracket note like [Diagram in question N].
5. Return ONLY the clean Markdown transcription, with no extra commentary.`;

  const callGeminiOcr = async (modelName: string, temperature = 0.1) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(cleanToken)}`;
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cleanToken },
      signal: AbortSignal.timeout(95_000),
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { inline_data: { mime_type: "application/pdf", data: base64Pdf } },
              { text: prompt },
            ],
          },
        ],
        safetySettings: [
          { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
        ],
        generationConfig: {
          temperature,
          maxOutputTokens: 24576,
        },
      }),
    });
  };

  let activeModel = orderedCandidates[0] || "gemini-3.5-flash-lite";
  const triedModels = new Set<string>([activeModel]);
  let res: Response | null = null;
  let lastFetchErr: any = null;
  let parsedMarkdown = "";
  let lastFinishReason = "";

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      res = await callGeminiOcr(activeModel, attempt === 0 ? 0.1 : 0.25);
      lastFetchErr = null;
    } catch (fetchErr: any) {
      lastFetchErr = fetchErr;
      res = null;
      const nextModel = orderedCandidates.find((m) => !triedModels.has(m));
      if (!nextModel) break;
      activeModel = nextModel;
      triedModels.add(activeModel);
      continue;
    }

    if (res.ok) {
      const data = (await res.json()) as any;
      const candidate = data?.candidates?.[0];
      lastFinishReason = String(candidate?.finishReason || "");
      const parts: any[] = candidate?.content?.parts || [];
      const md = parts
        .filter((p) => !p?.thought && typeof p?.text === "string")
        .map((p) => p.text)
        .join("")
        .trim();
      if (md) {
        parsedMarkdown = md;
        break;
      }
      // If Gemini returned empty text (e.g., RECITATION, SAFETY, or thought-only), retry with next model
      const nextModel = orderedCandidates.find((m) => !triedModels.has(m));
      if (!nextModel) break;
      activeModel = nextModel;
      triedModels.add(activeModel);
      continue;
    }

    if (res.status === 404) {
      const errTxt = await res.clone().text().catch(() => "");
      const suggested = extractSuggestedModelFrom404(errTxt);
      const nextModel =
        (suggested && !triedModels.has(suggested) ? suggested : null) ||
        orderedCandidates.find((m) => !triedModels.has(m));
      if (!nextModel) break;
      activeModel = nextModel;
      triedModels.add(activeModel);
      continue;
    }
    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 2000));
      const nextModel = orderedCandidates.find((m) => !triedModels.has(m)) || activeModel;
      activeModel = nextModel;
      triedModels.add(activeModel);
      continue;
    }
    break;
  }

  if (!res) {
    throw new Error(`Gemini Vision OCR (${activeModel}) failed: ${lastFetchErr?.message || "request timed out"}`);
  }

  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    throw new Error(`Gemini Vision OCR HTTP ${res.status} (${activeModel}): ${errTxt.slice(0, 220)}`);
  }

  if (!parsedMarkdown) {
    // Allow truly blank/title separator pages to continue instead of aborting the whole 88-batch job
    if (lastFinishReason === "STOP") {
      return { markdown: `<!-- Page ${pageStart}-${pageEnd}: Blank or cover page -->`, modelUsed: activeModel };
    }
    throw new Error(`Gemini Vision OCR returned empty text for this PDF batch (${lastFinishReason || "empty"}).`);
  }
  return { markdown: parsedMarkdown, modelUsed: activeModel };
}

function elapsedLabel(job: ServerPdfJobDoc): string {
  if (!job.startedAt) return "";
  const secs = Math.floor((Date.now() - job.startedAt) / 1000);
  return secs > 0 ? ` (${formatSeconds(secs)} elapsed)` : "";
}

function normalizeStem(t: string): string {
  return String(t || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .slice(0, 1200);
}

function hashStemKey(stemKey: string): string {
  return crypto.createHash("sha1").update(stemKey).digest("hex").slice(0, 20);
}

function extractFormulaSig(txt: string, qNum?: string): string {
  const nums = (String(txt || "").match(/\d+(?:\.\d+)?/g) || []).join(",");
  const cleanNum = String(qNum || "").replace(/[^\d]/g, "");
  return `${cleanNum}|${nums}`;
}

function buildFingerTokens(txt: string): Set<string> {
  return new Set(
    String(txt || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(
        (w) =>
          w.length > 2 &&
          !["the", "and", "for", "with", "that", "this", "from", "are", "was", "find", "what", "which", "calculate", "value"].includes(w)
      )
  );
}

function jaccardSim(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

function buildOutlineLinesFromRecord(outline: Record<string, Record<string, string[]>>): string[] {
  const lines: string[] = [];
  let topicCount = 0;
  for (const [sub, chapMap] of Object.entries(outline || {})) {
    const chapParts: string[] = [];
    for (const [chap, tops] of Object.entries(chapMap || {})) {
      const topArr = Array.isArray(tops) ? tops.slice(0, 12) : [];
      topicCount += topArr.length;
      chapParts.push(
        topArr.length > 0
          ? `  - Chapter "${chap}": ${topArr.map((t) => `"${t}"`).join(", ")}`
          : `  - Chapter "${chap}"`
      );
      if (topicCount >= 80) break;
    }
    lines.push(`Subject "${sub}":\n${chapParts.join("\n")}`);
    if (topicCount >= 80) break;
  }
  return lines;
}

function sanitizeForFirestore<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

async function assembleOcrMarkdown(jobId: string): Promise<string> {
  const snap = await firestore.collection(COLLECTION).doc(jobId).collection("ocrOutputs").get();
  const docs = snap.docs
    .map((d) => d.data() as { idx: number; pageStart?: number; markdown: string })
    .sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
  return docs
    .map((d) => (d.pageStart && !String(d.markdown || "").trimStart().startsWith("<!-- page")
      ? `<!-- page ${d.pageStart} -->\n${String(d.markdown || "").trim()}`
      : String(d.markdown || "")))
    .filter((s) => s.trim().length > 0)
    .join("\n\n");
}

async function loadAllQuestionsFromChunks(jobId: string): Promise<ExtractedQuestion[]> {
  const snap = await firestore.collection(COLLECTION).doc(jobId).collection("questionsChunks").get();
  const chunks = snap.docs
    .map((d) => d.data() as { chunkIdx: number; items: ExtractedQuestion[] })
    .sort((a, b) => (a.chunkIdx ?? 0) - (b.chunkIdx ?? 0));
  const all: ExtractedQuestion[] = [];
  for (const c of chunks) {
    if (Array.isArray(c.items)) all.push(...c.items);
  }
  return all;
}

async function saveQuestionsSliceToChunks(jobId: string, allQuestions: ExtractedQuestion[], touchedChunkIndices?: Set<number>): Promise<void> {
  const jobRef = firestore.collection(COLLECTION).doc(jobId);
  const totalChunks = Math.ceil(allQuestions.length / QUESTIONS_PER_DOC);
  const writes: Array<Promise<any>> = [];
  for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
    if (touchedChunkIndices && !touchedChunkIndices.has(cIdx)) continue;
    const slice = allQuestions.slice(cIdx * QUESTIONS_PER_DOC, (cIdx + 1) * QUESTIONS_PER_DOC);
    writes.push(
      jobRef.collection("questionsChunks").doc(`chunk_${String(cIdx).padStart(4, "0")}`).set({
        chunkIdx: cIdx,
        items: sanitizeForFirestore(slice),
      })
    );
  }
  if (writes.length > 0) await Promise.all(writes);
}

async function pix2textFetch(url: string, init?: RequestInit, maxRetries = 3): Promise<Response> {
  let lastErr: any = null;
  const canRetryBody = !(init?.body instanceof FormData);
  const attempts = canRetryBody ? maxRetries : 1;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, init);
    } catch (err: any) {
      lastErr = err;
      const isAbort = err?.name === "AbortError" || err?.name === "TimeoutError";
      if (isAbort || i === attempts - 1) break;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

async function startPix2TextBatchUpload(
  cleanBase: string,
  fileName: string,
  pdfBuffer: Buffer
): Promise<string> {
  const initRes = await pix2textFetch(`${cleanBase}/api/pdf-uploads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: fileName, fileSize: pdfBuffer.length }),
    signal: AbortSignal.timeout(15_000),
  });
  const initData = (await initRes.json()) as any;
  if (!initRes.ok || typeof initData.uploadId !== "string" || typeof initData.chunkSize !== "number") {
    throw new Error(initData.detail || initData.error || `Pix2Text upload init HTTP ${initRes.status}`);
  }

  const chunkSize = Math.max(256 * 1024, initData.chunkSize);
  const totalChunks = Math.ceil(pdfBuffer.length / chunkSize);
  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(pdfBuffer.length, start + chunkSize);
    const slice = pdfBuffer.subarray(start, end);
    let upRes: Response | null = null;
    let lastChunkErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const form = new FormData();
        form.append("chunk", new Blob([slice], { type: "application/pdf" }), "chunk.bin");
        upRes = await fetch(
          `${cleanBase}/api/pdf-uploads/${encodeURIComponent(initData.uploadId)}/chunks/${i}`,
          { method: "POST", body: form, signal: AbortSignal.timeout(25_000) }
        );
        break;
      } catch (err: any) {
        lastChunkErr = err;
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    if (!upRes) throw lastChunkErr || new Error("Chunk upload failed");
    if (!upRes.ok) {
      const errBody = (await upRes.json().catch(() => ({}))) as any;
      throw new Error(errBody.detail || errBody.error || `Pix2Text chunk upload HTTP ${upRes.status}`);
    }
  }

  const completeRes = await pix2textFetch(
    `${cleanBase}/api/pdf-uploads/${encodeURIComponent(initData.uploadId)}/complete`,
    { method: "POST", signal: AbortSignal.timeout(15_000) }
  );
  const completeData = (await completeRes.json()) as any;
  if (!completeRes.ok || !completeData.success || typeof completeData.jobId !== "string") {
    throw new Error(completeData.detail || completeData.error || `Pix2Text complete HTTP ${completeRes.status}`);
  }
  return completeData.jobId;
}

async function extractPix2TextDiagramsBestEffort(
  cleanBase: string,
  batchFileName: string,
  base64Pdf: string,
  pageStart: number,
  existingImgs: ServerPdfJobDoc["extractedImages"]
): Promise<{ nextImages: ServerPdfJobDoc["extractedImages"]; addedUrls: string[] }> {
  const nextImages = [...(existingImgs || [])];
  const seenUrls = new Set(nextImages.map((img) => img.dataUrl));
  const addedUrls: string[] = [];

  if (!cleanBase || LOCAL_OCR_HOST_RE.test(cleanBase) || !base64Pdf) {
    return { nextImages, addedUrls };
  }

  try {
    const pdfBuf = Buffer.from(base64Pdf, "base64");
    const pixId = await startPix2TextBatchUpload(cleanBase, batchFileName, pdfBuf);
    const deadline = Date.now() + 50_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      const pollRes = await pix2textFetch(`${cleanBase}/api/process-pdf/${encodeURIComponent(pixId)}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!pollRes.ok) break;
      const pollData = (await pollRes.json().catch(() => ({}))) as any;
      if (pollData.status === "completed") {
        const files: string[] = Array.isArray(pollData.files) ? pollData.files : [];
        const rawImgs = files.filter((u: string) => /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(u));
        for (const fileUrl of rawImgs) {
          const fullUrl = fileUrl.startsWith("/api/files/") ? `${cleanBase}${fileUrl}` : fileUrl;
          addedUrls.push(fullUrl);
          if (!seenUrls.has(fullUrl)) {
            seenUrls.add(fullUrl);
            const fname = fullUrl.split("/").pop() || `figure_${nextImages.length + 1}.png`;
            nextImages.push({
              id: `docling_fig_${nextImages.length}_${Date.now()}`,
              pageNumber: pageStart,
              dataUrl: fullUrl,
              width: 800,
              height: 600,
              name: `Docling Diagram: ${fname}`,
            });
          }
        }
        break;
      }
      if (pollData.status === "failed" || pollData.status === "error") break;
    }
  } catch {
    // non-fatal: Gemini Vision text still succeeds cleanly even if diagram cropper is busy/offline
  }

  return { nextImages, addedUrls };
}

function appendDiagramMarkdownRefs(md: string, urls: string[], pageStart: number, pageEnd: number): string {
  if (!urls || urls.length === 0) return md;
  const refs = urls
    .map((u) => {
      const fname = u.split("?")[0]!.split("/").pop() || "diagram.png";
      return `![${fname}](${u})`;
    })
    .join(" ");
  return `${md.trim()}\n\n<!-- Extracted Diagrams (Pages ${pageStart}-${pageEnd}): ${refs} -->`;
}

async function resolveJobProvider(aiConfig: NonNullable<ServerPdfJobDoc["aiConfig"]>) {
  let providerDoc: any = null;
  if (aiConfig.providerId) {
    const d = await firestore.collection("aiProviders").doc(String(aiConfig.providerId)).get();
    if (d.exists) providerDoc = d;
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").where("isActive", "==", true).limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }
  if (!providerDoc) throw new Error("No active AI provider configured.");

  const provider = providerDoc.data() as any;
  const pType = provider.providerType || "gemini";
  const rawToken = provider.encryptedToken
    ? simpleDecrypt(provider.encryptedToken)
    : (provider.apiKey || provider.accessToken || "");
  const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");
  const selectedModel = aiConfig.model || provider.defaultModel || provider.availableModels?.[0] || "gemini-3.5-flash-lite";
  return { provider, pType, token, selectedModel };
}

// Acquire worker lease safely via Firestore transaction
async function tryAcquireLease(jobId: string): Promise<{ acquired: boolean; leaseId: string; job: ServerPdfJobDoc | null }> {
  const jobRef = firestore.collection(COLLECTION).doc(jobId);
  const leaseId = `lease_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();

  let acquired = false;
  let snapshotJob: ServerPdfJobDoc | null = null;

  await firestore.runTransaction(async (tx) => {
    const doc = await tx.get(jobRef);
    if (!doc.exists) return;
    const job = doc.data() as ServerPdfJobDoc;
    snapshotJob = job;

    if (
      job.cancelled ||
      job.status === "completed" ||
      job.status === "failed" ||
      job.status === "cancelled" ||
      job.status === "ocr_ready" ||
      job.status === "uploading"
    ) {
      return;
    }

    const leaseActive =
      Boolean(job.workerLeaseId) &&
      (job.workerLeaseExpiresAt || 0) > now &&
      now - (job.lastHeartbeatAt || 0) < STALE_HEARTBEAT_MS;

    if (leaseActive) return;

    acquired = true;
    const updated: Partial<ServerPdfJobDoc> = {
      workerLeaseId: leaseId,
      workerLeaseExpiresAt: now + LEASE_DURATION_MS,
      lastHeartbeatAt: now,
      updatedAt: now,
    };
    tx.set(jobRef, updated, { merge: true });
    snapshotJob = { ...job, ...updated };
  });

  return { acquired, leaseId, job: snapshotJob };
}

async function releaseLease(jobId: string, leaseId: string, extraPatch?: Partial<ServerPdfJobDoc>) {
  const jobRef = firestore.collection(COLLECTION).doc(jobId);
  try {
    await firestore.runTransaction(async (tx) => {
      const doc = await tx.get(jobRef);
      if (!doc.exists) return;
      const cur = doc.data() as ServerPdfJobDoc;
      const patch: Record<string, any> = {
        ...(extraPatch || {}),
        updatedAt: Date.now(),
        lastHeartbeatAt: Date.now(),
      };
      if (cur.workerLeaseId === leaseId) {
        patch.workerLeaseId = null;
        patch.workerLeaseExpiresAt = 0;
      }
      tx.set(jobRef, sanitizeForFirestore(patch), { merge: true });
    });
  } catch {
    // non-fatal
  }
}

async function refreshLease(jobId: string, leaseId: string, patch?: Partial<ServerPdfJobDoc>) {
  const now = Date.now();
  await firestore.collection(COLLECTION).doc(jobId).set(
    sanitizeForFirestore({
      ...(patch || {}),
      workerLeaseId: leaseId,
      workerLeaseExpiresAt: now + LEASE_DURATION_MS,
      lastHeartbeatAt: now,
      updatedAt: now,
    }),
    { merge: true }
  );
}

/**
 * Executes ONE bounded server step (< 30s) for a persistent PDF job.
 * Advances OCR batches, AI planning, AI extraction segments, auto-solving, or translations.
 */
async function executeJobStep(jobId: string): Promise<{ job: ServerPdfJobDoc | null; busy: boolean; done: boolean }> {
  const { acquired, leaseId, job } = await tryAcquireLease(jobId);
  if (!job) return { job: null, busy: false, done: true };
  if (!acquired) return { job, busy: true, done: false };

  const jobRef = firestore.collection(COLLECTION).doc(jobId);
  let workingJob: ServerPdfJobDoc = { ...job };

  try {
    const checkCancelled = async () => {
      const latest = await jobRef.get();
      if (!latest.exists) return true;
      const d = latest.data() as ServerPdfJobDoc;
      if (d.cancelled || d.status === "cancelled") {
        workingJob = d;
        return true;
      }
      return false;
    };

    if (await checkCancelled()) {
      return { job: workingJob, busy: false, done: true };
    }

    // ── PHASE A: SERVER-SIDE OCR BATCHES ──────────────────────────────────────
    if (workingJob.status === "ocr_processing") {
      if (workingJob.nextOcrBatchIdx >= workingJob.totalOcrBatches) {
        const assembled = await assembleOcrMarkdown(jobId);
        const nextStatus = workingJob.autoStartAi && workingJob.aiConfig ? "ai_processing" : "ocr_ready";
        workingJob = {
          ...workingJob,
          status: nextStatus,
          phase: nextStatus === "ai_processing" ? "plan" : "ocr",
          progress: nextStatus === "ai_processing" ? 12 : 100,
          extractedTextLength: assembled.length,
          statusText:
            nextStatus === "ai_processing"
              ? `OCR complete across ${workingJob.pageCount} pages. Planning AI extraction segments...`
              : `Pix2Text OCR complete across all ${workingJob.pageCount} pages!`,
        };
        await releaseLease(jobId, leaseId, workingJob);
        return { job: workingJob, busy: false, done: nextStatus === "ocr_ready" };
      }

      const batchIdx = workingJob.nextOcrBatchIdx;
      const cleanBase = (workingJob.doclingApiUrl || "https://ocr.kparkit.com").trim().replace(/\/+$/, "");
      const ocrEngine = workingJob.ocrEngine || "auto";

      let batchPartsSnap: any = null;
      let batchBase64 = "";
      let pageStart = batchIdx * 5 + 1;
      let pageEnd = Math.min(workingJob.pageCount || pageStart + 4, (batchIdx + 1) * 5);

      try {
        let pixJobId = workingJob.activePixBatchIdx === batchIdx ? workingJob.activePixJobId : null;
        batchPartsSnap = await jobRef
          .collection("pdfBatches")
          .where("batchIdx", "==", batchIdx)
          .get();
        const batchParts = batchPartsSnap.docs
          .map((d: any) => d.data() as any)
          .sort((a: any, b: any) => (a.partIdx ?? 0) - (b.partIdx ?? 0));

        pageStart = batchParts[0]?.pageStart ?? (batchIdx * 5 + 1);
        pageEnd = batchParts[0]?.pageEnd ?? Math.min(workingJob.pageCount || pageStart + 4, (batchIdx + 1) * 5);
        const batchFileName = batchParts[0]?.fileName || `${workingJob.fileName}_p${pageStart}_${pageEnd}.pdf`;

        const commitOcrMarkdownBatch = async (
          markdown: string,
          logLine: string,
          imageUrls: string[] = [],
          updatedImages?: ServerPdfJobDoc["extractedImages"]
        ) => {
          const finalMd = appendDiagramMarkdownRefs(markdown, imageUrls, pageStart, pageEnd);
          await jobRef.collection("ocrOutputs").doc(`batch_${String(batchIdx).padStart(4, "0")}`).set({
            idx: batchIdx,
            pageStart,
            markdown: finalMd,
            imageUrls,
          });

          if (batchPartsSnap.docs.length > 0) {
            const delBatch = firestore.batch();
            for (const d of batchPartsSnap.docs) delBatch.delete(d.ref);
            await delBatch.commit();
          }

          const nextIdx = batchIdx + 1;
          const allOcrDone = nextIdx >= workingJob.totalOcrBatches;
          const assembledLen = (workingJob.extractedTextLength || 0) + finalMd.length;
          const moveToAi = allOcrDone && Boolean(workingJob.autoStartAi && workingJob.aiConfig);

          workingJob = {
            ...workingJob,
            completedOcrBatches: nextIdx,
            nextOcrBatchIdx: nextIdx,
            activePixJobId: null,
            activePixBatchIdx: null,
            ocrBatchAttempts: 0,
            ...(updatedImages ? { extractedImages: updatedImages } : {}),
            extractedTextLength: assembledLen,
            agentLogs: appendLogLines(workingJob.agentLogs, logLine),
            status: moveToAi ? "ai_processing" : (allOcrDone ? "ocr_ready" : "ocr_processing"),
            phase: moveToAi ? "plan" : "ocr",
            progress: moveToAi
              ? 12
              : (allOcrDone ? 100 : Math.max(5, Math.round((nextIdx / Math.max(1, workingJob.totalOcrBatches)) * 95))),
            statusText: moveToAi
              ? `OCR complete across all batches. Planning AI extraction segments...`
              : allOcrDone
              ? `Gemini Vision OCR complete across ${workingJob.totalOcrBatches} batch(es)!`
              : `Gemini Vision completed batch ${nextIdx}/${workingJob.totalOcrBatches} (Pages 1–${pageEnd})${elapsedLabel(workingJob)}...`,
          };
        };

        // Direct Gemini AI Vision PDF OCR mode (also runs when Auto detected non-English text on earlier batch) + parallel Pix2Text diagram cropping!
        if (ocrEngine === "ai_vision" || (ocrEngine === "auto" && workingJob.preferVisionText)) {
          if (batchParts.length === 0) {
            throw new Error(`Uploaded PDF batch ${batchIdx + 1} was missing from server storage.`);
          }
          batchBase64 = batchParts.map((p: any) => String(p.base64Data || "")).join("");
          await refreshLease(jobId, leaseId, {
            statusText: `Gemini AI Vision transcribing batch ${batchIdx + 1}/${workingJob.totalOcrBatches} (Pages ${pageStart}–${pageEnd})${elapsedLabel(workingJob)}...`,
            progress: Math.max(5, Math.round((batchIdx / Math.max(1, workingJob.totalOcrBatches)) * 90)),
          });

          const visionHeartbeat = setInterval(() => {
            void refreshLease(jobId, leaseId).catch(() => {});
          }, 15_000);
          let visionRes: { markdown: string; modelUsed: string };
          let diagRes: { nextImages: ServerPdfJobDoc["extractedImages"]; addedUrls: string[] } = {
            nextImages: workingJob.extractedImages || [],
            addedUrls: [],
          };
          try {
            const [vOut, dOut] = await Promise.all([
              runGeminiVisionPdfOcr(
                batchBase64,
                pageStart,
                pageEnd,
                workingJob.aiConfig?.providerId ?? workingJob.ocrProviderId,
                workingJob.aiConfig?.model ?? workingJob.ocrModel ?? undefined
              ),
              extractPix2TextDiagramsBestEffort(
                cleanBase,
                batchFileName,
                batchBase64,
                pageStart,
                workingJob.extractedImages || []
              ),
            ]);
            visionRes = vOut;
            diagRes = dOut;
          } finally {
            clearInterval(visionHeartbeat);
          }

          await commitOcrMarkdownBatch(
            visionRes.markdown,
            `[OCR Batch ${batchIdx + 1}/${workingJob.totalOcrBatches}] ✓ Gemini Vision (${visionRes.modelUsed}) Pages ${pageStart}–${pageEnd} -> ${visionRes.markdown.length} chars, ${diagRes.addedUrls.length} diagram(s) | preview=${JSON.stringify(visionRes.markdown.replace(/\s+/g, " ").slice(0, 140))}`,
            diagRes.addedUrls,
            diagRes.nextImages
          );
          await releaseLease(jobId, leaseId, workingJob);
          return { job: workingJob, busy: false, done: workingJob.status === "ocr_ready" };
        }

        batchBase64 = batchParts.map((p: any) => String(p.base64Data || "")).join("");

        if (!pixJobId) {
          if (batchParts.length === 0) {
            throw new Error(`Uploaded PDF batch ${batchIdx + 1} was missing from server storage.`);
          }
          const pdfBuf = Buffer.from(batchBase64, "base64");
          await refreshLease(jobId, leaseId, {
            statusText: `Server uploading OCR batch ${batchIdx + 1}/${workingJob.totalOcrBatches} (Pages ${pageStart}–${pageEnd})${elapsedLabel(workingJob)}...`,
            progress: Math.max(5, Math.round((batchIdx / Math.max(1, workingJob.totalOcrBatches)) * 90)),
          });

          pixJobId = await startPix2TextBatchUpload(cleanBase, batchFileName, pdfBuf);
          workingJob.activePixJobId = pixJobId;
          workingJob.activePixBatchIdx = batchIdx;
          await refreshLease(jobId, leaseId, {
            activePixJobId: pixJobId,
            activePixBatchIdx: batchIdx,
            statusText: `Pix2Text OCR batch ${batchIdx + 1}/${workingJob.totalOcrBatches} (Pages ${pageStart}–${pageEnd}) queued...`,
          });
        }

        // Poll Pix2Text for up to 22 seconds inside this step
        const pollDeadline = Date.now() + 22_000;
        let ocrDone = false;
        while (Date.now() < pollDeadline) {
          if (await checkCancelled()) {
            await releaseLease(jobId, leaseId);
            return { job: workingJob, busy: false, done: true };
          }
          const pollRes = await pix2textFetch(`${cleanBase}/api/process-pdf/${encodeURIComponent(pixJobId)}`, {
            signal: AbortSignal.timeout(10_000),
          });
          const pollData = (await pollRes.json().catch(() => ({}))) as any;
          if (!pollRes.ok) {
            if (pollRes.status === 404) {
              throw new Error("Pix2Text worker restarted mid-batch");
            }
            throw new Error(pollData.detail || pollData.error || `Pix2Text status HTTP ${pollRes.status}`);
          }

          if (pollData.status === "completed") {
            const files: string[] = Array.isArray(pollData.files) ? pollData.files : [];
            const imageUrls = files.filter((u: string) => /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(u));
            let md = typeof pollData.markdown === "string" ? pollData.markdown.trim() : "";
            let extraOcrLogs: string[] = [];

            // Auto-switch garbled Pix2Text output (e.g. Gujarati/Hindi PDFs misread as CJK/noise) to Gemini Vision PDF OCR while keeping Pix2Text diagram crops
            if (ocrEngine === "auto" && batchBase64 && isGarbledPix2TextMarkdown(md)) {
              extraOcrLogs.push(
                `[OCR Batch ${batchIdx + 1}/${workingJob.totalOcrBatches}] ⚠ Pix2Text returned garbled/non-English OCR text (${md.length} chars) — auto-retrying batch with Gemini Vision PDF OCR (preserving ${imageUrls.length} diagram(s))...`
              );
              await refreshLease(jobId, leaseId, {
                agentLogs: appendLogLines(workingJob.agentLogs, extraOcrLogs),
                statusText: `Auto-switching batch ${batchIdx + 1}/${workingJob.totalOcrBatches} to Gemini Vision OCR for accurate Gujarati/Hindi text...`,
              });
              workingJob.agentLogs = appendLogLines(workingJob.agentLogs, extraOcrLogs);
              extraOcrLogs = [];
              const visionHeartbeat = setInterval(() => {
                void refreshLease(jobId, leaseId).catch(() => {});
              }, 15_000);
              try {
                const visionRes = await runGeminiVisionPdfOcr(
                  batchBase64,
                  pageStart,
                  pageEnd,
                  workingJob.aiConfig?.providerId ?? workingJob.ocrProviderId,
                  workingJob.aiConfig?.model ?? workingJob.ocrModel ?? undefined
                );
                const fullImgUrls = imageUrls.map((u) => (u.startsWith("/api/files/") ? `${cleanBase}${u}` : u));
                md = appendDiagramMarkdownRefs(visionRes.markdown, fullImgUrls, pageStart, pageEnd);
                // Keep ocrEngine="auto" so Pix2Text still crops diagrams in parallel on remaining batches, while Gemini Vision transcribes text!
                workingJob.preferVisionText = true;
                extraOcrLogs.push(
                  `[OCR Batch ${batchIdx + 1}/${workingJob.totalOcrBatches}] ✓ Gemini Vision (${visionRes.modelUsed}) recovered Pages ${pageStart}–${pageEnd} -> ${md.length} chars (preserving ${imageUrls.length} diagram(s); remaining batches will use Gemini Vision + diagram cropping) | preview=${JSON.stringify(md.replace(/\s+/g, " ").slice(0, 140))}`
                );
              } catch (visErr: any) {
                extraOcrLogs.push(
                  `[OCR Batch ${batchIdx + 1}/${workingJob.totalOcrBatches}] ⚠ Gemini Vision fallback failed (${visErr?.message}); kept Pix2Text text.`
                );
              } finally {
                clearInterval(visionHeartbeat);
              }
            }

            await jobRef.collection("ocrOutputs").doc(`batch_${String(batchIdx).padStart(4, "0")}`).set({
              idx: batchIdx,
              pageStart,
              markdown: md,
              imageUrls,
            });

            // Append newly found images without duplicates
            const existingImgs = [...(workingJob.extractedImages || [])];
            const seenUrls = new Set(existingImgs.map((img) => img.dataUrl));
            const rawImgs = imageUrls.length > 0 ? imageUrls : files.filter((f) => /\.(png|jpe?g|webp|gif|svg)/i.test(f));
            for (const fileUrl of rawImgs) {
              const fullUrl = fileUrl.startsWith("/api/files/") ? `${cleanBase}${fileUrl}` : fileUrl;
              if (!seenUrls.has(fullUrl)) {
                seenUrls.add(fullUrl);
                const fname = fullUrl.split("/").pop() || `figure_${existingImgs.length + 1}.png`;
                existingImgs.push({
                  id: `docling_fig_${existingImgs.length}_${Date.now()}`,
                  pageNumber: pageStart,
                  dataUrl: fullUrl,
                  width: 800,
                  height: 600,
                  name: `Docling Diagram: ${fname}`,
                });
              }
            }

            // Free raw PDF batch chunks from Firestore immediately after OCR succeeds
            if (batchPartsSnap.docs.length > 0) {
              const delBatch = firestore.batch();
              for (const d of batchPartsSnap.docs) delBatch.delete(d.ref);
              await delBatch.commit();
            }

            const nextIdx = batchIdx + 1;
            const allOcrDone = nextIdx >= workingJob.totalOcrBatches;
            const assembledLen = (workingJob.extractedTextLength || 0) + md.length;
            const moveToAi = allOcrDone && Boolean(workingJob.autoStartAi && workingJob.aiConfig);
            const ocrLog = extraOcrLogs.length > 0
              ? extraOcrLogs
              : [`[OCR Batch ${nextIdx}/${workingJob.totalOcrBatches}] ✓ Pages ${pageStart}–${pageEnd} -> ${md.length} chars Markdown, ${rawImgs.length} diagram(s)${md ? ` | preview=${JSON.stringify(md.replace(/\s+/g, " ").slice(0, 140))}` : ""}`];

            workingJob = {
              ...workingJob,
              completedOcrBatches: nextIdx,
              nextOcrBatchIdx: nextIdx,
              activePixJobId: null,
              activePixBatchIdx: null,
              ocrBatchAttempts: 0,
              extractedImages: existingImgs,
              extractedTextLength: assembledLen,
              agentLogs: appendLogLines(workingJob.agentLogs, ocrLog),
              status: moveToAi ? "ai_processing" : (allOcrDone ? "ocr_ready" : "ocr_processing"),
              phase: moveToAi ? "plan" : "ocr",
              progress: moveToAi
                ? 12
                : (allOcrDone ? 100 : Math.max(5, Math.round((nextIdx / Math.max(1, workingJob.totalOcrBatches)) * 95))),
              statusText: moveToAi
                ? `OCR complete across all batches. Planning AI extraction segments...`
                : allOcrDone
                ? `Pix2Text OCR complete across ${workingJob.totalOcrBatches} batch(es)!`
                : `OCR completed batch ${nextIdx}/${workingJob.totalOcrBatches} (Pages 1–${pageEnd})${elapsedLabel(workingJob)}...`,
            };
            ocrDone = true;
            break;
          }

          if (pollData.status === "failed") {
            throw new Error(pollData.error || "Pix2Text batch OCR failed.");
          }

          await refreshLease(jobId, leaseId, {
            statusText: `Pix2Text extracting batch ${batchIdx + 1}/${workingJob.totalOcrBatches} (Pages ${pageStart}–${pageEnd})${elapsedLabel(workingJob)}...`,
          });
          await new Promise((r) => setTimeout(r, 1500));
        }

        if (!ocrDone) {
          workingJob.statusText = `Pix2Text extracting batch ${batchIdx + 1}/${workingJob.totalOcrBatches} (Pages ${pageStart}–${pageEnd})${elapsedLabel(workingJob)}...`;
        }
      } catch (ocrErr: any) {
        // If Pix2Text is unreachable/offline ("fetch failed") in Auto mode, automatically fall back to Gemini Vision PDF OCR so job succeeds cleanly!
        if (ocrEngine === "auto" && batchBase64) {
          try {
            const warnLine = `[OCR Batch ${batchIdx + 1}/${workingJob.totalOcrBatches}] ⚠ Pix2Text unreachable (${ocrErr.message}) — falling back to Gemini Vision PDF OCR...`;
            await refreshLease(jobId, leaseId, {
              agentLogs: appendLogLines(workingJob.agentLogs, warnLine),
              statusText: `Pix2Text unreachable; using Gemini Vision OCR for batch ${batchIdx + 1}/${workingJob.totalOcrBatches}...`,
            });
            workingJob.agentLogs = appendLogLines(workingJob.agentLogs, warnLine);

            const visionHeartbeat = setInterval(() => {
              void refreshLease(jobId, leaseId).catch(() => {});
            }, 15_000);
            let visionRes: { markdown: string; modelUsed: string };
            try {
              visionRes = await runGeminiVisionPdfOcr(
                batchBase64,
                pageStart,
                pageEnd,
                workingJob.aiConfig?.providerId ?? workingJob.ocrProviderId,
                workingJob.aiConfig?.model ?? workingJob.ocrModel ?? undefined
              );
            } finally {
              clearInterval(visionHeartbeat);
            }

            await jobRef.collection("ocrOutputs").doc(`batch_${String(batchIdx).padStart(4, "0")}`).set({
              idx: batchIdx,
              pageStart,
              markdown: visionRes.markdown,
              imageUrls: [],
            });
            if (batchPartsSnap?.docs?.length > 0) {
              const delBatch = firestore.batch();
              for (const d of batchPartsSnap.docs) delBatch.delete(d.ref);
              await delBatch.commit();
            }

            const nextIdx = batchIdx + 1;
            const allOcrDone = nextIdx >= workingJob.totalOcrBatches;
            const assembledLen = (workingJob.extractedTextLength || 0) + visionRes.markdown.length;
            const moveToAi = allOcrDone && Boolean(workingJob.autoStartAi && workingJob.aiConfig);
            const okLine = `[OCR Batch ${nextIdx}/${workingJob.totalOcrBatches}] ✓ Gemini Vision (${visionRes.modelUsed}) transcribed Pages ${pageStart}–${pageEnd} -> ${visionRes.markdown.length} chars | preview=${JSON.stringify(visionRes.markdown.replace(/\s+/g, " ").slice(0, 140))}`;

            workingJob = {
              ...workingJob,
              ocrEngine: "ai_vision",
              completedOcrBatches: nextIdx,
              nextOcrBatchIdx: nextIdx,
              activePixJobId: null,
              activePixBatchIdx: null,
              ocrBatchAttempts: 0,
              extractedTextLength: assembledLen,
              agentLogs: appendLogLines(workingJob.agentLogs, okLine),
              status: moveToAi ? "ai_processing" : (allOcrDone ? "ocr_ready" : "ocr_processing"),
              phase: moveToAi ? "plan" : "ocr",
              progress: moveToAi
                ? 12
                : (allOcrDone ? 100 : Math.max(5, Math.round((nextIdx / Math.max(1, workingJob.totalOcrBatches)) * 95))),
              statusText: moveToAi
                ? `OCR complete across all batches. Planning AI extraction segments...`
                : allOcrDone
                ? `Gemini Vision OCR complete across ${workingJob.totalOcrBatches} batch(es)!`
                : `Gemini Vision completed batch ${nextIdx}/${workingJob.totalOcrBatches} (Pages 1–${pageEnd})${elapsedLabel(workingJob)}...`,
            };
            await releaseLease(jobId, leaseId, workingJob);
            return { job: workingJob, busy: false, done: workingJob.status === "ocr_ready" };
          } catch {
            // Fall through to retry logic below
          }
        }

        const attempts = (workingJob.ocrBatchAttempts || 0) + 1;
        if (attempts <= 2) {
          workingJob = {
            ...workingJob,
            activePixJobId: null,
            activePixBatchIdx: null,
            ocrBatchAttempts: attempts,
            statusText: `OCR batch ${batchIdx + 1} interrupted (${ocrErr.message}). Retrying (${attempts}/2)...`,
          };
        } else {
          workingJob = {
            ...workingJob,
            status: "failed",
            activePixJobId: null,
            activePixBatchIdx: null,
            error: `OCR Batch ${batchIdx + 1} failed: ${ocrErr.message}`,
            statusText: `OCR Failed on batch ${batchIdx + 1}: ${ocrErr.message}`,
          };
        }
      }

      await releaseLease(jobId, leaseId, workingJob);
      return {
        job: workingJob,
        busy: false,
        done: workingJob.status === "ocr_ready" || workingJob.status === "failed",
      };
    }

    // ── PHASE B: AI EXTRACTION ON SERVER ──────────────────────────────────────
    if (workingJob.status === "ai_processing") {
      const aiConfig = workingJob.aiConfig;
      if (!aiConfig || !aiConfig.boardId || !aiConfig.standardId) {
        workingJob.status = "failed";
        workingJob.error = "Board and Standard are required for AI extraction.";
        await releaseLease(jobId, leaseId, workingJob);
        return { job: workingJob, busy: false, done: true };
      }

      // 1) PLAN PHASE
      if (workingJob.phase === "plan") {
        await refreshLease(jobId, leaseId, {
          statusText:
            workingJob.ocrEngine === "direct_pdf"
              ? `Preparing Direct PDF → AI batches & loading syllabus${elapsedLabel(workingJob)}...`
              : `Planning PDF segments & loading syllabus${elapsedLabel(workingJob)}...`,
          progress: 14,
        });

        const setup = await resolveExtractionSetup({
          mode: aiConfig.mode || "full",
          boardId: aiConfig.boardId,
          standardId: aiConfig.standardId,
          subjectId: aiConfig.subjectId ?? undefined,
          chapterId: aiConfig.chapterId ?? undefined,
          subjectTopics: aiConfig.subjectTopics,
          providerId: aiConfig.providerId ?? undefined,
          model: aiConfig.model,
        });

        // Clear any leftover segment / chunk docs from a prior run (preserves pdfBatches & ocrOutputs!)
        const [oldSegs, oldQChunks] = await Promise.all([
          jobRef.collection("segments").get(),
          jobRef.collection("questionsChunks").get(),
        ]);
        const delDocs = [...oldSegs.docs, ...oldQChunks.docs];
        for (let i = 0; i < delDocs.length; i += 400) {
          const b = firestore.batch();
          delDocs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
          await b.commit();
        }

        const initialDedup: DedupStateDoc = {
          seenStemKeys: [],
          seenChapterKeys: [],
          seenTopicKeys: [],
          cachedSummaries: [],
          outline: {},
        };
        await jobRef.collection("dedupState").doc("main").set(initialDedup);

        if (workingJob.ocrEngine === "direct_pdf") {
          const supportedDirect = ["gemini", "groq", "openai", "azure_openai", "anthropic", "openrouter", "together", "github_models", "custom_local"];
          if (!supportedDirect.includes(setup.pType)) {
            throw new Error(`Direct PDF / Page Image → AI does not support provider type "${setup.pType}". Choose Gemini, Groq Vision, OpenAI, or Anthropic.`);
          }
          const pdfBatchSnap = await jobRef.collection("pdfBatches").select("batchIdx").get();
          const batchIndices = new Set<number>();
          pdfBatchSnap.docs.forEach((d) => {
            const bi = Number(d.data()?.batchIdx);
            if (!Number.isNaN(bi)) batchIndices.add(bi);
          });
          const batchCount = batchIndices.size > 0 ? Math.max(...Array.from(batchIndices)) + 1 : (workingJob.totalOcrBatches || 1);
          if (batchCount === 0 || pdfBatchSnap.empty) {
            throw new Error("No uploaded PDF batches found on server for Direct PDF extraction.");
          }
          if (setup.pType !== "gemini") {
            const imgSnap = await jobRef.collection("pdfPageImages").limit(1).get();
            if (imgSnap.empty) {
              throw new Error(`To use ${setup.pType} (${setup.selectedModel}) in Direct PDF mode, please re-upload the PDF so page JPG images are generated.`);
            }
          }

          const planLog = `[Stage: Plan] ✓ Direct PDF → AI (${batchCount} page batch(es)) | Model: ${setup.selectedModel} (${setup.pType}) | Scope: ${setup.contextStr}`;
          workingJob = {
            ...workingJob,
            phase: "extract",
            totalSegments: batchCount,
            completedSegments: 0,
            nextSegmentIndex: 0,
            promptTokens: 0,
            completionTokens: 0,
            questionsCount: 0,
            failedSegmentCount: 0,
            lastSegmentError: null,
            chapters: [],
            topics: [],
            solveCursor: 0,
            totalToSolve: 0,
            translateLangIndex: 0,
            translateItemCursor: 0,
            progress: 20,
            agentLogs: appendLogLines(workingJob.agentLogs, planLog),
            statusText: `Prepared ${batchCount} PDF batch(es). Sending Pages directly to ${setup.selectedModel}${elapsedLabel(workingJob)}...`,
          };
          await releaseLease(jobId, leaseId, workingJob);
          return { job: workingJob, busy: false, done: false };
        }

        const rawSourceText = await assembleOcrMarkdown(jobId);
        if (!rawSourceText.trim()) {
          throw new Error("No extracted text found on server for this PDF.");
        }

        const targetChunkChars =
          aiConfig.mode === "curriculum"
            ? setup.isLocalSmallContext
              ? 12000
              : 20000
            : setup.isLocalSmallContext
            ? 1800
            : 5200;
        const chunks = splitTextIntoChunks(rawSourceText, targetChunkChars);

        // Write new segments
        for (let i = 0; i < chunks.length; i += 100) {
          const b = firestore.batch();
          chunks.slice(i, i + 100).forEach((segText, offset) => {
            const idx = i + offset;
            b.set(jobRef.collection("segments").doc(`seg_${String(idx).padStart(5, "0")}`), {
              index: idx,
              text: segText,
            });
          });
          await b.commit();
        }

        const planLog = `[Stage: Plan] ✓ ${chunks.length} segment(s) (${rawSourceText.length.toLocaleString()} chars) | Model: ${setup.selectedModel} (${setup.pType}) | Scope: ${setup.contextStr}`;
        workingJob = {
          ...workingJob,
          phase: "extract",
          totalSegments: chunks.length,
          completedSegments: 0,
          nextSegmentIndex: 0,
          promptTokens: 0,
          completionTokens: 0,
          questionsCount: 0,
          failedSegmentCount: 0,
          lastSegmentError: null,
          chapters: [],
          topics: [],
          solveCursor: 0,
          totalToSolve: 0,
          translateLangIndex: 0,
          translateItemCursor: 0,
          progress: 20,
          agentLogs: appendLogLines(workingJob.agentLogs, planLog),
          statusText: `Planned ${chunks.length} segment(s). Starting AI extraction${elapsedLabel(workingJob)}...`,
        };
        await releaseLease(jobId, leaseId, workingJob);
        return { job: workingJob, busy: false, done: false };
      }

      // 2) EXTRACT PHASE (runs 1–3 segments per bounded step cleanly below 35s)
      if (workingJob.phase === "extract") {
        if (workingJob.nextSegmentIndex < workingJob.totalSegments) {
          const setup: ResolvedExtractionSetup = await resolveExtractionSetup({
            mode: aiConfig.mode || "full",
            boardId: aiConfig.boardId,
            standardId: aiConfig.standardId,
            subjectId: aiConfig.subjectId ?? undefined,
            chapterId: aiConfig.chapterId ?? undefined,
            subjectTopics: aiConfig.subjectTopics,
            providerId: aiConfig.providerId ?? undefined,
            model: aiConfig.model,
          });

          const isDirectPdf = workingJob.ocrEngine === "direct_pdf";
          const stepConcurrency = setup.isLocalSmallContext
            ? 1
            : isDirectPdf
            ? setup.pType === "gemini"
              ? 2
              : 1
            : isCloudFunctionEnv()
            ? 3
            : 3;
          const startIdx = workingJob.nextSegmentIndex;
          const endIdx = Math.min(workingJob.totalSegments, startIdx + stepConcurrency);

          const [segDocsSnap, dedupSnap, existingQuestions] = await Promise.all([
            isDirectPdf
              ? jobRef
                  .collection("pdfBatches")
                  .where("batchIdx", ">=", startIdx)
                  .where("batchIdx", "<", endIdx)
                  .get()
              : jobRef
                  .collection("segments")
                  .where("index", ">=", startIdx)
                  .where("index", "<", endIdx)
                  .get(),
            jobRef.collection("dedupState").doc("main").get(),
            loadAllQuestionsFromChunks(jobId),
          ]);

          let segItems: Array<{ index: number; text: string; base64Pdf?: string; pageStart?: number; pageEnd?: number }> = [];
          if (isDirectPdf) {
            const byBatch = new Map<number, any[]>();
            for (const d of segDocsSnap.docs) {
              const data = d.data() as any;
              const bi = Number(data?.batchIdx);
              if (!Number.isNaN(bi)) {
                if (!byBatch.has(bi)) byBatch.set(bi, []);
                byBatch.get(bi)!.push(data);
              }
            }
            for (let bIdx = startIdx; bIdx < endIdx; bIdx++) {
              const parts = (byBatch.get(bIdx) || []).sort((a: any, b: any) => (a.partIdx ?? 0) - (b.partIdx ?? 0));
              const base64Pdf = parts.map((p: any) => String(p.base64Data || "")).join("");
              const pStart = parts[0]?.pageStart ?? (bIdx + 1);
              const pEnd = parts[0]?.pageEnd ?? Math.min(workingJob.pageCount || pStart, pStart);
              segItems.push({ index: bIdx, text: "", base64Pdf, pageStart: pStart, pageEnd: pEnd });
            }
          } else {
            segItems = segDocsSnap.docs
              .map((d: any) => d.data() as { index: number; text: string })
              .sort((a: { index: number }, b: { index: number }) => a.index - b.index);
          }

          const dedupState: DedupStateDoc = dedupSnap.exists
            ? (dedupSnap.data() as DedupStateDoc)
            : {
                seenStemKeys: [],
                seenChapterKeys: [],
                seenTopicKeys: [],
                cachedSummaries: [],
                outline: {},
              };

          const seenStemKeys = new Set(dedupState.seenStemKeys || []);
          const seenChapterKeys = new Set(dedupState.seenChapterKeys || []);
          const seenTopicKeys = new Set(dedupState.seenTopicKeys || []);
          const outline = dedupState.outline || {};
          const cachedSummaries = [...(dedupState.cachedSummaries || [])];
          const rawChapters = [...(workingJob.chapters || [])];
          const rawTopics = [...(workingJob.topics || [])];
          const allQuestions: any[] = [...existingQuestions];
          const touchedChunks = new Set<number>();

          const imageRegistry: ImgEntry[] = (workingJob.extractedImages || []).map((img, i) => ({
            label: img.name || `IMAGE_${i + 1}`,
            filename: String(img.dataUrl || "").split("?")[0]!.split("/").pop() || `image_${i + 1}.png`,
            dataUrl: img.dataUrl,
            isUrl: String(img.dataUrl || "").startsWith("http"),
          }));

          const hasExistingHierarchy = setup.hasScopedHierarchyBase && aiConfig.mode !== "curriculum";
          const reusedOutlineNote =
            startIdx > 0 || cachedSummaries.length > 0
              ? buildOutlinePromptAddonFromSummary({
                  hasExistingHierarchy,
                  outlineLines: buildOutlineLinesFromRecord(outline),
                  recentCachedQs: cachedSummaries.slice(-25),
                  totalCachedCount: cachedSummaries.length,
                })
              : "";

          const segmentTimeoutMs = setup.isLocalSmallContext
            ? 240_000
            : isCloudFunctionEnv()
            ? 28_000
            : 120_000;

          await refreshLease(jobId, leaseId, {
            agentLogs: appendLogLines(
              workingJob.agentLogs,
              segItems.map((seg) =>
                isDirectPdf
                  ? `[PDF Batch ${seg.index + 1}/${workingJob.totalSegments}] 📤 Sending Pages ${seg.pageStart}–${seg.pageEnd} PDF directly to ${setup.selectedModel} (${cachedSummaries.length} cached)...`
                  : `[Segment ${seg.index + 1}/${workingJob.totalSegments}] 📤 Sending ${seg.text.length} chars to ${setup.selectedModel} (${cachedSummaries.length} cached)...`
              )
            ),
            statusText: isDirectPdf
              ? `Direct PDF → AI reading Pages ${segItems[0]?.pageStart}–${segItems[0]?.pageEnd} (${startIdx + 1}/${workingJob.totalSegments}, ${allQuestions.length} Qs)...`
              : `AI extracting segments ${startIdx + 1}–${endIdx}/${workingJob.totalSegments} (${allQuestions.length} questions found)${elapsedLabel(workingJob)}...`,
          });
          workingJob.agentLogs = appendLogLines(
            workingJob.agentLogs,
            segItems.map((seg) =>
              isDirectPdf
                ? `[PDF Batch ${seg.index + 1}/${workingJob.totalSegments}] 📤 Sending Pages ${seg.pageStart}–${seg.pageEnd} PDF directly to ${setup.selectedModel} (${cachedSummaries.length} cached)...`
                : `[Segment ${seg.index + 1}/${workingJob.totalSegments}] 📤 Sending ${seg.text.length} chars to ${setup.selectedModel} (${cachedSummaries.length} cached)...`
            )
          );

          const runDirectPdfBatch = async (seg: {
            index: number;
            base64Pdf?: string;
            pageStart?: number;
            pageEnd?: number;
          }): Promise<{ chapters: any[]; topics: any[]; questions: any[]; promptTokens: number; completionTokens: number; rawPreview?: string }> => {
            if (!seg.base64Pdf) {
              throw new Error(`Missing PDF data for batch ${seg.index + 1}`);
            }
            const pStart = seg.pageStart ?? (seg.index + 1);
            const pEnd = seg.pageEnd ?? pStart;
            const cleanBase = (workingJob.doclingApiUrl || "https://ocr.kparkit.com").trim().replace(/\/+$/, "");

            // Build local image registry + also crop exact original PDF figures via Pix2Text in parallel (bounded 18s so step never hits 60s gateway limit)
            const directHeartbeat = setInterval(() => {
              void refreshLease(jobId, leaseId).catch(() => {});
            }, 15_000);
            try {
              const batchFileName = `${workingJob.fileName}_p${pStart}_${pEnd}.pdf`;
              const diagPromise = extractPix2TextDiagramsBestEffort(
                cleanBase,
                batchFileName,
                seg.base64Pdf,
                pStart,
                workingJob.extractedImages || []
              );

              // Wait up to 8s for cropped figure names if Pix2Text is fast, otherwise continue without delaying Gemini
              const diagOut = await Promise.race([
                diagPromise,
                new Promise<{ nextImages: ServerPdfJobDoc["extractedImages"]; addedUrls: string[] }>((resolve) =>
                  setTimeout(() => resolve({ nextImages: workingJob.extractedImages || [], addedUrls: [] }), 8_000)
                ),
              ]);
              if (diagOut.addedUrls.length > 0) {
                workingJob.extractedImages = diagOut.nextImages;
                for (const u of diagOut.addedUrls) {
                  const fn = u.split("?")[0]!.split("/").pop() || "diagram.png";
                  if (!imageRegistry.some((e) => e.dataUrl === u)) {
                    imageRegistry.push({ label: `Docling Diagram: ${fn}`, filename: fn, dataUrl: u, isUrl: u.startsWith("http") });
                  }
                }
              }

              const pageImageEntries: ImgEntry[] = diagOut.addedUrls.map((u) => {
                const fn = u.split("?")[0]!.split("/").pop() || "diagram.png";
                return { label: `Docling Diagram: ${fn}`, filename: fn, dataUrl: u, isUrl: u.startsWith("http") };
              });

              const { systemPrompt, userPrompt } = buildSegmentPrompts({
                chunkText: "",
                chunkIdx: seg.index,
                totalChunks: workingJob.totalSegments,
                setup,
                mode: aiConfig.mode || "full",
                customPrompt: aiConfig.customPrompt,
                questionTypes: aiConfig.questionTypes || [],
                imageRegistry: pageImageEntries,
                reusedOutlineNote,
                directPdfPages: { pageStart: pStart, pageEnd: pEnd },
              });

              let aiResult: { content: string; promptTokens: number; completionTokens: number; finishReason: string; modelUsed: string };
              const batchStartedAt = Date.now();
              let pageImgB64ForRecovery = "";
              if (setup.pType === "gemini") {
                aiResult = await callGeminiPdfWithTokens({
                  token: setup.token,
                  model: setup.selectedModel,
                  base64Pdf: seg.base64Pdf,
                  systemPrompt,
                  userPrompt,
                  temperature: 0.15,
                  maxTokens: 24576,
                  jsonMode: true,
                  timeoutMs: 85_000,
                });
              } else {
                const pageImgDoc = await jobRef
                  .collection("pdfPageImages")
                  .doc(`page_${String(seg.index).padStart(4, "0")}`)
                  .get();
                const pageImgB64 = pageImgDoc.exists ? String(pageImgDoc.data()?.base64Jpeg || "") : "";
                if (!pageImgB64) {
                  throw new Error(`Page ${pStart} JPG image not found on server for ${setup.pType} Vision. Please re-upload the PDF.`);
                }
                pageImgB64ForRecovery = pageImgB64;
                aiResult = await callVisionPageWithTokens({
                  token: setup.token,
                  model: setup.selectedModel,
                  providerType: setup.pType,
                  base64Image: pageImgB64,
                  systemPrompt,
                  userPrompt,
                  temperature: 0.15,
                  maxTokens: 16384,
                  jsonMode: true,
                  customBaseUrl: setup.provider?.baseUrl,
                  timeoutMs: 42_000,
                });
              }
              let parsed: any = null;
              let hadJsonRepair = false;
              try {
                parsed = parseJSON<any>(aiResult.content);
              } catch {
                hadJsonRepair = true;
                parsed = JSON.parse(repairJsonWithLatex(aiResult.content));
              }

              const chaptersOut: any[] = Array.isArray(parsed?.chapters) ? [...parsed.chapters] : [];
              const topicsOut: any[] = Array.isArray(parsed?.topics) ? [...parsed.topics] : [];
              const questionsOut: any[] = Array.isArray(parsed?.questions) ? [...parsed.questions] : [];
              let totalPromptToks = aiResult.promptTokens || 0;
              let totalCompToks = aiResult.completionTokens || 0;

              // Run targeted recovery pass for ALL providers (including Gemini!) if truncated, JSON-repaired, or numbered gaps exist
              for (let recPass = 0; recPass < 2; recPass++) {
                const extractedNums = questionsOut
                  .map((q: any) => parseInt(String(q?.questionNumber || "").replace(/[^\d]/g, ""), 10))
                  .filter((n: number) => Number.isFinite(n) && n > 0 && n < 10000)
                  .sort((a: number, b: number) => a - b);
                const missingSeqNums: number[] = [];
                if (extractedNums.length >= 2) {
                  const minN = extractedNums[0]!;
                  const maxN = extractedNums[extractedNums.length - 1]!;
                  if (maxN - minN <= 50) {
                    const numSet = new Set(extractedNums);
                    for (let n = minN; n <= maxN; n++) {
                      if (!numSet.has(n)) missingSeqNums.push(n);
                    }
                  }
                }
                const elapsedSinceStart = Date.now() - batchStartedAt;
                const remainingBudget = (setup.pType === "gemini" ? 95_000 : 48_000) - elapsedSinceStart;
                const isTruncated =
                  aiResult.finishReason === "length" ||
                  aiResult.finishReason === "max_tokens" ||
                  hadJsonRepair;
                const needsRecovery =
                  isTruncated ||
                  missingSeqNums.length > 0 ||
                  (recPass === 0 && setup.pType === "groq" && questionsOut.length > 0);

                if (!needsRecovery || remainingBudget < 10_000) break;
                if (setup.pType !== "gemini" && !pageImgB64ForRecovery) break;

                const alreadyList = questionsOut
                  .map((q: any, i: number) => {
                    const qn = q?.questionNumber ? `Q${q.questionNumber}` : `#${i + 1}`;
                    const st = String(q?.question || "").replace(/\s+/g, " ").slice(0, 55);
                    return `${qn}: ${st}`;
                  })
                  .join("\n");
                const gapHint =
                  missingSeqNums.length > 0
                    ? `\nSPECIFICALLY MISSING QUESTION NUMBERS DETECTED: [${missingSeqNums.join(", ")}] — make sure to find those if present on the page!`
                    : "";
                const recoveryUserPrompt = `RE-CHECK THIS PAGE CAREFULLY (Pages ${pStart}–${pEnd}).
You already extracted ${questionsOut.length} question(s) from these pages:
${alreadyList}${gapHint}

Scan EVERY column (Left Column top-to-bottom, Right Column top-to-bottom, top/bottom boxes, Case-Based sub-questions, Assertion-Reason, Match-the-Following, and last items at the bottom of the page).
Extract ONLY the remaining / skipped / cut-off questions on these pages that are NOT already in the list above!
Keep "explanation" empty ("") so all remaining questions fit cleanly. Do NOT repeat already-extracted questions.
If truly zero questions were missed, return {"chapters": [], "topics": [], "questions": []}.

Return JSON matching the same schema:
{
  "chapters": [],
  "topics": [],
  "questions": [ ...only missed questions... ]
}`;
                try {
                  const recRes =
                    setup.pType === "gemini"
                      ? await callGeminiPdfWithTokens({
                          token: setup.token,
                          model: setup.selectedModel,
                          base64Pdf: seg.base64Pdf,
                          systemPrompt,
                          userPrompt: recoveryUserPrompt,
                          temperature: 0.1,
                          maxTokens: 24576,
                          jsonMode: true,
                          timeoutMs: Math.min(60_000, remainingBudget),
                        })
                      : await callVisionPageWithTokens({
                          token: setup.token,
                          model: setup.selectedModel,
                          providerType: setup.pType,
                          base64Image: pageImgB64ForRecovery,
                          systemPrompt,
                          userPrompt: recoveryUserPrompt,
                          temperature: 0.1,
                          maxTokens: 16384,
                          jsonMode: true,
                          customBaseUrl: setup.provider?.baseUrl,
                          timeoutMs: Math.min(26_000, remainingBudget),
                        });
                  totalPromptToks += recRes.promptTokens || 0;
                  totalCompToks += recRes.completionTokens || 0;
                  hadJsonRepair = recRes.finishReason === "length" || recRes.finishReason === "max_tokens";
                  let recParsed: any = null;
                  try {
                    recParsed = parseJSON<any>(recRes.content);
                  } catch {
                    hadJsonRepair = true;
                    recParsed = JSON.parse(repairJsonWithLatex(recRes.content));
                  }
                  const addedRec = Array.isArray(recParsed?.questions) ? recParsed.questions : [];
                  if (Array.isArray(recParsed?.chapters)) chaptersOut.push(...recParsed.chapters);
                  if (Array.isArray(recParsed?.topics)) topicsOut.push(...recParsed.topics);
                  if (addedRec.length === 0) break;
                  questionsOut.push(...addedRec);
                  aiResult = recRes;
                } catch {
                  break;
                }
              }

              return {
                chapters: chaptersOut,
                topics: topicsOut,
                questions: questionsOut,
                promptTokens: totalPromptToks,
                completionTokens: totalCompToks,
                rawPreview: String(aiResult.content || "").replace(/\s+/g, " ").slice(0, 700),
              };
            } finally {
              clearInterval(directHeartbeat);
            }
          };

          const runWithRetryAndBisect = async (
            segmentText: string,
            chunkIdx: number,
            depth = 0
          ): Promise<{ chapters: any[]; topics: any[]; questions: any[]; promptTokens: number; completionTokens: number; rawPreview?: string }> => {
            try {
              return await runSingleSegmentWithBisect({
                segmentText,
                chunkIdx,
                totalChunks: workingJob.totalSegments,
                setup,
                mode: aiConfig.mode || "full",
                customPrompt: aiConfig.customPrompt,
                questionTypes: aiConfig.questionTypes || [],
                imageRegistry,
                reusedOutlineNote,
                timeoutMs: segmentTimeoutMs,
                shouldCancel: () => false,
              });
            } catch (err: any) {
              const msg = String(err?.message || "");
              const isTimeout = msg.toLowerCase().includes("timed out") || msg.includes("408") || msg.includes("504");
              // If configured Gemini model times out, immediately fall back to fastest live Flash model (e.g. gemini-3.5-flash-lite)
              if (isTimeout && setup.pType === "gemini" && depth === 0) {
                const liveModels = await discoverLiveGeminiModels(setup.token);
                const fastModel = liveModels.find((m) => m !== setup.selectedModel) || "gemini-3.5-flash-lite";
                if (fastModel && fastModel !== setup.selectedModel) {
                  const fastSetup: ResolvedExtractionSetup = { ...setup, selectedModel: fastModel };
                  try {
                    return await runSingleSegmentWithBisect({
                      segmentText,
                      chunkIdx,
                      totalChunks: workingJob.totalSegments,
                      setup: fastSetup,
                      mode: aiConfig.mode || "full",
                      customPrompt: aiConfig.customPrompt,
                      questionTypes: aiConfig.questionTypes || [],
                      imageRegistry,
                      reusedOutlineNote,
                      timeoutMs: 24_000,
                      shouldCancel: () => false,
                    });
                  } catch {
                    // fall through to bisect if still large
                  }
                }
              }
              if (isTimeout && segmentText.length > 1300 && depth < 2) {
                const mid = Math.floor(segmentText.length / 2);
                let splitAt = segmentText.indexOf("\n\n", mid);
                if (splitAt === -1 || splitAt > segmentText.length * 0.8) splitAt = segmentText.lastIndexOf("\n\n", mid);
                if (splitAt === -1 || splitAt < segmentText.length * 0.2) splitAt = segmentText.indexOf("\n", mid);
                if (splitAt === -1 || splitAt < segmentText.length * 0.2) splitAt = mid;
                const left = segmentText.slice(0, splitAt).trim();
                const right = segmentText.slice(splitAt).trim();
                if (left && right) {
                  const lRes = await runSingleSegmentWithBisect({
                    segmentText: left,
                    chunkIdx,
                    totalChunks: workingJob.totalSegments,
                    setup,
                    mode: aiConfig.mode || "full",
                    customPrompt: aiConfig.customPrompt,
                    questionTypes: aiConfig.questionTypes || [],
                    imageRegistry,
                    reusedOutlineNote,
                    timeoutMs: 22_000,
                    shouldCancel: () => false,
                  });
                  const rRes = await runSingleSegmentWithBisect({
                    segmentText: right,
                    chunkIdx,
                    totalChunks: workingJob.totalSegments,
                    setup,
                    mode: aiConfig.mode || "full",
                    customPrompt: aiConfig.customPrompt,
                    questionTypes: aiConfig.questionTypes || [],
                    imageRegistry,
                    reusedOutlineNote,
                    timeoutMs: 22_000,
                    shouldCancel: () => false,
                  });
                  return {
                    chapters: [...lRes.chapters, ...rRes.chapters],
                    topics: [...lRes.topics, ...rRes.topics],
                    questions: [...lRes.questions, ...rRes.questions],
                    promptTokens: lRes.promptTokens + rRes.promptTokens,
                    completionTokens: lRes.completionTokens + rRes.completionTokens,
                    rawPreview: [lRes.rawPreview, rRes.rawPreview].filter(Boolean).join(" | ").slice(0, 700),
                  };
                }
              }
              throw err;
            }
          };

          const settled = await Promise.allSettled(
            segItems.map(async (seg) => ({
              segIndex: seg.index,
              out: isDirectPdf
                ? await runDirectPdfBatch(seg)
                : await runWithRetryAndBisect(seg.text, seg.index, 0),
            }))
          );

          const seenSubjectNames = new Map<string, string>();
          let stepPromptTokens = 0;
          let stepCompletionTokens = 0;
          let failedInStep = 0;
          let lastErr: string | null = workingJob.lastSegmentError || null;
          const stepLogLines: string[] = [];

          const recordOutline = (subRaw?: string, chapRaw?: string, topRaw?: string) => {
            const sub = String(subRaw || "").trim();
            const chap = String(chapRaw || "").trim();
            const top = String(topRaw || "").trim();
            if (!sub || sub.toLowerCase() === "mix" || !chap || chap.toLowerCase() === "mix") return;
            if (!outline[sub]) outline[sub] = {};
            if (!outline[sub]![chap]) outline[sub]![chap] = [];
            if (top && top.toLowerCase() !== "mix" && !outline[sub]![chap]!.includes(top)) {
              outline[sub]![chap]!.push(top);
            }
          };

          const mergeTransIntoExisting = (existingIdx: number, incoming: any, inLang: string) => {
            const existing = allQuestions[existingIdx];
            if (!existing) return;
            if (!existing.translations || typeof existing.translations !== "object") existing.translations = {};
            if (incoming.translations && typeof incoming.translations === "object") {
              for (const [k, v] of Object.entries(incoming.translations)) {
                if (v && (v as any).question && !existing.translations[k]) {
                  existing.translations[k] = v;
                }
              }
            }
            const existingLang = normalizeLangCode(existing.detectedLanguage, existing.question);
            if (inLang !== existingLang && !existing.translations[inLang]) {
              existing.translations[inLang] = {
                question: String(incoming.question || "").trim(),
                options: incoming.options || null,
                explanation: String(incoming.explanation || "").trim(),
                correctAnswer: incoming.correctAnswer != null ? String(incoming.correctAnswer).trim() : undefined,
              };
            }
            touchedChunks.add(Math.floor(existingIdx / QUESTIONS_PER_DOC));
          };

          for (let sIdx = 0; sIdx < settled.length; sIdx++) {
            const resItem = settled[sIdx]!;
            const segNum = (segItems[sIdx]?.index ?? startIdx + sIdx) + 1;
            if (resItem.status === "rejected") {
              failedInStep++;
              lastErr = String(resItem.reason?.message || "Segment failed");
              stepLogLines.push(`[Segment ${segNum}/${workingJob.totalSegments}] ✗ Error: ${lastErr}`);
              continue;
            }
            const segOut = resItem.value.out;
            stepPromptTokens += segOut.promptTokens || 0;
            stepCompletionTokens += segOut.completionTokens || 0;
            const acceptedBefore = allQuestions.length;
            let mergedCountInSeg = 0;
            let dedupCountInSeg = 0;

            for (const c of segOut.chapters || []) {
              const name = String(c?.name || "").trim();
              if (!name) continue;
              const subName = normalizeCanonicalSubjectWithMap(
                c?.subjectName || setup.subjectName,
                setup.allowedSubjectsMap,
                seenSubjectNames
              );
              const k = `${subName.toLowerCase()}::${name.toLowerCase()}`;
              if (!seenChapterKeys.has(k)) {
                seenChapterKeys.add(k);
                rawChapters.push({
                  name,
                  description: c?.description ? String(c.description).trim() : "",
                  orderIndex: typeof c?.orderIndex === "number" ? c.orderIndex : rawChapters.length + 1,
                  subjectName: subName || undefined,
                });
              }
              recordOutline(subName, name);
            }

            for (const t of segOut.topics || []) {
              const name = String(t?.name || "").trim();
              const chapName = String(t?.chapterName || setup.chapterName || rawChapters[0]?.name || "General").trim();
              if (!name) continue;
              const subName = normalizeCanonicalSubjectWithMap(
                t?.subjectName || setup.subjectName,
                setup.allowedSubjectsMap,
                seenSubjectNames
              );
              const k = `${subName.toLowerCase()}::${chapName.toLowerCase()}::${name.toLowerCase()}`;
              if (!seenTopicKeys.has(k)) {
                seenTopicKeys.add(k);
                rawTopics.push({
                  name,
                  description: t?.description ? String(t.description).trim() : "",
                  chapterName: chapName,
                  subjectName: subName || undefined,
                });
              }
              recordOutline(subName, chapName, name);
            }

            const normalizedQs = scopeAndNormalizeSegmentQuestions({
              rawQuestions: segOut.questions || [],
              setup,
              mode: aiConfig.mode || "full",
              imageRegistry,
              seenSubjectNames,
            });

            for (const q of normalizedQs) {
              recordOutline(q.subjectName, q.chapterName, q.topicName);
              const inLang = String(q.detectedLanguage || "en").toLowerCase();
              const targetCachedId = String(q.sameAsCachedId || "").trim();
              if (targetCachedId) {
                const matchIdx = allQuestions.findIndex((eq) => eq._cachedId === targetCachedId);
                if (matchIdx >= 0) {
                  mergeTransIntoExisting(matchIdx, q, inLang);
                  mergedCountInSeg++;
                  continue;
                }
              }

              const optHead = Array.isArray(q.options)
                ? q.options
                    .slice(0, 2)
                    .map((o: any) => normalizeStem(String(o?.text || "")).slice(0, 40))
                    .join("|")
                : "";
              const qNumKey = q.questionNumber ? String(q.questionNumber).trim().toLowerCase() : "";
              const stemNorm = normalizeStem(q.question);
              const rawStemKey = `${inLang}::${stemNorm}::${optHead}::${qNumKey}`;
              const stemHash = hashStemKey(rawStemKey);
              if (stemNorm.length > 16) {
                if (seenStemKeys.has(stemHash) || seenStemKeys.has(rawStemKey)) {
                  dedupCountInSeg++;
                  continue;
                }
                seenStemKeys.add(stemHash);
              }

              const qSumText = String(q.canonicalEnglishSummary || (inLang === "en" ? q.question : "")).trim();
              const qSumTokens = buildFingerTokens(qSumText);
              const qSig = extractFormulaSig(q.question, q.questionNumber);
              let crossIdx = -1;
              if (qSumTokens.size >= 3 || (q.questionNumber && qSig.length > 2)) {
                crossIdx = allQuestions.findIndex((eq) => {
                  const eqLang = normalizeLangCode(eq.detectedLanguage, eq.question);
                  if (eqLang === inLang) return false;
                  if (q.subjectName && eq.subjectName && q.subjectName !== eq.subjectName) return false;
                  if (q.chapterName && eq.chapterName && q.chapterName !== eq.chapterName) return false;
                  const eqSum = eq.canonicalEnglishSummary || (eqLang === "en" ? eq.question : "");
                  const eqTokens = buildFingerTokens(eqSum);
                  if (q.questionNumber && eq.questionNumber && String(q.questionNumber) === String(eq.questionNumber)) {
                    const eqSig = extractFormulaSig(eq.question || "", eq.questionNumber);
                    if (qSig === eqSig && (qSig.length > String(q.questionNumber).length + 1 || jaccardSim(qSumTokens, eqTokens) >= 0.35)) {
                      return true;
                    }
                  }
                  if (q.questionNumber && eq.questionNumber && String(q.questionNumber) !== String(eq.questionNumber)) {
                    return false;
                  }
                  return jaccardSim(qSumTokens, eqTokens) >= 0.65;
                });
              }

              if (crossIdx >= 0) {
                mergeTransIntoExisting(crossIdx, q, inLang);
                mergedCountInSeg++;
                continue;
              }

              const cachedId = `Q_${allQuestions.length + 1}`;
              const newIdx = allQuestions.length;
              allQuestions.push({
                ...q,
                _cachedId: cachedId,
                id: `q_${newIdx}_${Date.now()}`,
              });
              touchedChunks.add(Math.floor(newIdx / QUESTIONS_PER_DOC));

              const langsPresent = Array.from(new Set([inLang, ...Object.keys(q.translations || {})]));
              cachedSummaries.push({
                cachedId,
                sub: q.subjectName || "Mix",
                chap: q.chapterName || "Mix",
                top: q.topicName || "Mix",
                ...(q.questionNumber ? { qNum: String(q.questionNumber) } : {}),
                langs: langsPresent,
                summary: (q.canonicalEnglishSummary || q.question).replace(/\s+/g, " ").slice(0, 65),
              });
            }

            const addedInSeg = allQuestions.length - acceptedBefore;
            const rawPreviewText = segOut.rawPreview
              ? ` | AI response: ${segOut.rawPreview}`
              : "";
            stepLogLines.push(
              `[Segment ${segNum}/${workingJob.totalSegments}] 📥 ✓ +${addedInSeg} Qs${mergedCountInSeg ? `, ${mergedCountInSeg} lang-merged` : ""}${dedupCountInSeg ? `, ${dedupCountInSeg} dup-skipped` : ""} (Tokens: ${segOut.promptTokens || 0} IN / ${segOut.completionTokens || 0} OUT)${rawPreviewText}`
            );
          }

          // Rebuild chapter/topic lists strictly from accepted questions when mode != curriculum
          let finalChapters = rawChapters;
          let finalTopics = rawTopics;
          if (allQuestions.length > 0 && aiConfig.mode !== "curriculum") {
            const usedChapMap = new Map<string, { name: string; subjectName?: string }>();
            const usedTopMap = new Map<string, ExtractedTopic>();
            for (const q of allQuestions) {
              const sName = q.subjectName || "Mix";
              const cName = q.chapterName || "Mix";
              const tName = q.topicName || "Mix";
              const ck = `${sName.toLowerCase()}::${cName.toLowerCase()}`;
              if (!usedChapMap.has(ck)) usedChapMap.set(ck, { name: cName, subjectName: sName });
              const tk = `${sName.toLowerCase()}::${cName.toLowerCase()}::${tName.toLowerCase()}`;
              if (!usedTopMap.has(tk)) {
                usedTopMap.set(tk, {
                  name: tName,
                  description: tName === "Mix" ? "Out-of-topic / Mixed questions" : "",
                  chapterName: cName,
                  subjectName: sName,
                });
              }
            }
            finalChapters = Array.from(usedChapMap.values()).map((c, idx) => ({
              name: c.name,
              subjectName: c.subjectName,
              description: c.name === "Mix" ? "Mixed / out-of-topic questions" : "",
              orderIndex: c.name === "Mix" ? 999 : idx + 1,
            }));
            finalTopics = Array.from(usedTopMap.values());
          }

          const newNextIdx = endIdx;
          const newCompleted = Math.min(workingJob.totalSegments, (workingJob.completedSegments || 0) + segItems.length);
          const newFailedCount = (workingJob.failedSegmentCount || 0) + failedInStep;

          // If ALL segments failed with zero questions on a single-segment job, fail clearly
          if (newNextIdx >= workingJob.totalSegments && allQuestions.length === 0 && finalChapters.length === 0 && newFailedCount > 0) {
            workingJob = {
              ...workingJob,
              status: "failed",
              error: `AI Extraction Failed: ${lastErr || "Unknown error"}`,
              statusText: `Extraction Failed: ${lastErr || "Unknown error"}`,
            };
            await releaseLease(jobId, leaseId, workingJob);
            return { job: workingJob, busy: false, done: true };
          }

          await saveQuestionsSliceToChunks(jobId, allQuestions, touchedChunks);

          let nextPhase: ServerPdfJobDoc["phase"] = "extract";
          let nextStatus: ServerPdfJobDoc["status"] = "ai_processing";
          let solveTargets: number[] = [];

          if (newNextIdx >= workingJob.totalSegments) {
            solveTargets = allQuestions
              .map((q, idx) => (!q.correctAnswer || !q.explanation ? idx : -1))
              .filter((idx) => idx >= 0);
            const targetLangs = getTargetTranslationLangs(aiConfig.languages);
            const hasAnyToTranslate =
              targetLangs.length > 0 &&
              allQuestions.some((q) => targetLangs.some((lang) => questionNeedsTranslation(q, lang)));
            if (solveTargets.length > 0) {
              nextPhase = "solve";
            } else if (hasAnyToTranslate && allQuestions.length > 0) {
              nextPhase = "translate";
            } else {
              nextPhase = "done";
              nextStatus = "completed";
            }
          }

          const sanitizedCachedSummaries = cachedSummaries.slice(-80).map((item) => {
            const cleaned: Record<string, any> = {
              cachedId: item.cachedId || "",
              sub: item.sub || "Mix",
              chap: item.chap || "Mix",
              top: item.top || "Mix",
              langs: Array.isArray(item.langs) ? item.langs.filter(Boolean) : [],
              summary: item.summary || "",
            };
            if (item.qNum !== undefined && item.qNum !== null && String(item.qNum).trim() !== "") {
              cleaned.qNum = String(item.qNum);
            }
            return cleaned;
          });

          // Store compact 20-char SHA-1 hashes so even 20,000+ questions stay far under Firestore's 1MB document limit
          const compactStemHashes = Array.from(seenStemKeys)
            .map((k) => (k.length === 20 && /^[0-9a-f]+$/.test(k) ? k : hashStemKey(k)))
            .slice(-20000);

          await jobRef.collection("dedupState").doc("main").set({
            seenStemKeys: compactStemHashes,
            seenChapterKeys: Array.from(seenChapterKeys).slice(-1000),
            seenTopicKeys: Array.from(seenTopicKeys).slice(-2000),
            cachedSummaries: sanitizedCachedSummaries,
            outline,
            solveTargetIndices: solveTargets,
          });

          const totalTokens = (workingJob.promptTokens || 0) + (workingJob.completionTokens || 0) + stepPromptTokens + stepCompletionTokens;
          const pct =
            nextPhase === "done"
              ? 100
              : nextPhase === "extract"
              ? 20 + Math.round((newNextIdx / Math.max(1, workingJob.totalSegments)) * 55)
              : 78;

          workingJob = {
            ...workingJob,
            status: nextStatus,
            phase: nextPhase,
            completedSegments: newCompleted,
            nextSegmentIndex: newNextIdx,
            promptTokens: (workingJob.promptTokens || 0) + stepPromptTokens,
            completionTokens: (workingJob.completionTokens || 0) + stepCompletionTokens,
            questionsCount: allQuestions.length,
            failedSegmentCount: newFailedCount,
            lastSegmentError: lastErr,
            chapters: finalChapters,
            topics: finalTopics,
            solveCursor: 0,
            totalToSolve: solveTargets.length,
            translateLangIndex: 0,
            translateItemCursor: 0,
            progress: pct,
            agentLogs: appendLogLines(workingJob.agentLogs, stepLogLines),
            statusText:
              nextStatus === "completed"
                ? `Extraction complete! ${allQuestions.length} questions extracted (${totalTokens} tokens).`
                : nextPhase === "solve"
                ? `Extracted ${allQuestions.length} questions. Auto-solving ${solveTargets.length} missing solutions${elapsedLabel(workingJob)}...`
                : nextPhase === "translate"
                ? `Extracted ${allQuestions.length} questions. Starting translations${elapsedLabel(workingJob)}...`
                : `Extracted ${newNextIdx}/${workingJob.totalSegments} segments (${allQuestions.length} questions, ${totalTokens} tokens)${elapsedLabel(workingJob)}...`,
          };
          await releaseLease(jobId, leaseId, workingJob);
          return { job: workingJob, busy: false, done: nextStatus === "completed" };
        }
      }

      // 3) AUTO-SOLVE PHASE (4 questions per step)
      if (workingJob.phase === "solve") {
        const [dedupSnap, allQuestions] = await Promise.all([
          jobRef.collection("dedupState").doc("main").get(),
          loadAllQuestionsFromChunks(jobId),
        ]);
        const solveTargets: number[] = dedupSnap.exists ? (dedupSnap.data()?.solveTargetIndices || []) : [];
        const cursor = workingJob.solveCursor || 0;
        const batchIndices = solveTargets.slice(cursor, cursor + 4);

        let solveLogLine = "";
        if (batchIndices.length > 0) {
          const { provider, pType, token, selectedModel } = await resolveJobProvider(aiConfig);
          const slice = batchIndices.map((qIdx) => ({
            index: qIdx,
            question: allQuestions[qIdx]?.question || "",
            options: allQuestions[qIdx]?.options || null,
            questionType: allQuestions[qIdx]?.questionType || "single_choice",
            targetExplanationLanguage: detectQuestionLanguageLabel(allQuestions[qIdx]),
          }));

          await refreshLease(jobId, leaseId, {
            statusText: `Auto-solving answers (${Math.min(cursor + batchIndices.length, solveTargets.length)}/${solveTargets.length})${elapsedLabel(workingJob)}...`,
          });

          const sysPrompt = `You are a master academic solver and exam evaluator (JEE/NEET/CBSE/NCERT).
Accurately SOLVE each question, identify the exact correct option letter ("A", "B", "C", "D"), and write a detailed, step-by-step mathematical solution.
CRITICAL LANGUAGE RULE: Always write "explanation" in the EXACT SAME language and script as the question (matching each item's "targetExplanationLanguage"). If the question is in Gujarati (ગુજરાતી), write the entire explanation in Gujarati script; if Hindi, in Hindi script; if English, in English. NEVER switch to English when solving a non-English question.
Return ONLY a valid JSON array matching the exact questions list length and order.`;
          const usrPrompt = `Solve these ${slice.length} questions (write "explanation" in each question's "targetExplanationLanguage"):\n${JSON.stringify(slice, null, 2)}\n\nReturn JSON array: [{"index": ${batchIndices[0]}, "correctAnswer": "B", "explanation": "..."}]`;

          try {
            const aiResult = await callAIWithTokens(token, selectedModel, pType, sysPrompt, usrPrompt, 0.2, 8192, true, provider.baseUrl);
            let solvedList: any[] = [];
            try {
              solvedList = parseJSON<any[]>(aiResult.content);
            } catch {
              solvedList = JSON.parse(repairJsonWithLatex(aiResult.content));
            }
            if (Array.isArray(solvedList)) {
              const touched = new Set<number>();
              solvedList.forEach((s, offset) => {
                const targetIdx = typeof s.index === "number" ? s.index : batchIndices[offset];
                const q = targetIdx !== undefined ? allQuestions[targetIdx] : undefined;
                if (!q) return;
                let ans = s.correctAnswer != null ? String(s.correctAnswer).trim() : q.correctAnswer;
                if (ans && Array.isArray(q.options)) {
                  const matchedOpt = q.options.find(
                    (opt: any) =>
                      (opt.id && opt.id.toLowerCase() === ans!.toLowerCase()) ||
                      (opt.text && opt.text.trim().toLowerCase() === ans!.toLowerCase())
                  );
                  if (matchedOpt) ans = matchedOpt.id;
                }
                allQuestions[targetIdx!] = {
                  ...q,
                  correctAnswer: ans || q.correctAnswer,
                  explanation: String(s.explanation || q.explanation || "").trim(),
                };
                touched.add(Math.floor(targetIdx! / QUESTIONS_PER_DOC));
              });
              await saveQuestionsSliceToChunks(jobId, allQuestions, touched);
              solveLogLine = `[Solve] ✓ Solved ${solvedList.length} Q(s) | AI response: ${String(aiResult.content || "").replace(/\s+/g, " ").slice(0, 350)}`;
            }
          } catch (solveErr: any) {
            solveLogLine = `[Solve] ⚠ Batch error: ${solveErr?.message || "Failed"}`;
          }
        }

        const nextCursor = cursor + batchIndices.length;
        const solveDone = nextCursor >= solveTargets.length;
        const targetLangs = getTargetTranslationLangs(aiConfig.languages);
        const hasAnyToTranslate =
          targetLangs.length > 0 &&
          allQuestions.some((q) => targetLangs.some((lang) => questionNeedsTranslation(q, lang)));
        const nextPhase: ServerPdfJobDoc["phase"] = !solveDone
          ? "solve"
          : hasAnyToTranslate && allQuestions.length > 0
          ? "translate"
          : "done";
        const nextStatus: ServerPdfJobDoc["status"] = nextPhase === "done" ? "completed" : "ai_processing";

        workingJob = {
          ...workingJob,
          status: nextStatus,
          phase: nextPhase,
          solveCursor: nextCursor,
          agentLogs: appendLogLines(workingJob.agentLogs, solveLogLine),
          progress: nextStatus === "completed" ? 100 : 80 + Math.round((nextCursor / Math.max(1, solveTargets.length)) * 8),
          statusText:
            nextStatus === "completed"
              ? `Extraction complete! ${allQuestions.length} questions extracted.`
              : solveDone
              ? `Starting translations into ${targetLangs.length} language(s)${elapsedLabel(workingJob)}...`
              : `Auto-solved ${nextCursor}/${solveTargets.length} answers${elapsedLabel(workingJob)}...`,
        };
        await releaseLease(jobId, leaseId, workingJob);
        return { job: workingJob, busy: false, done: nextStatus === "completed" };
      }

      // 4) TRANSLATE PHASE (translates up to 3 questions per step, skipping questions already in targetLang)
      if (workingJob.phase === "translate") {
        const targetLangs = getTargetTranslationLangs(aiConfig.languages);
        let langIdx = workingJob.translateLangIndex || 0;
        let itemCursor = workingJob.translateItemCursor || 0;

        if (langIdx >= targetLangs.length) {
          workingJob = {
            ...workingJob,
            status: "completed",
            phase: "done",
            progress: 100,
            statusText: `Extraction & translation complete! ${workingJob.questionsCount} questions ready.`,
          };
          await releaseLease(jobId, leaseId, workingJob);
          return { job: workingJob, busy: false, done: true };
        }

        const allQuestions = await loadAllQuestionsFromChunks(jobId);
        const targetLang = targetLangs[langIdx]!;
        const langName = LANG_NAMES[targetLang] ?? targetLang;

        const batchToTranslate: number[] = [];
        while (itemCursor < allQuestions.length && batchToTranslate.length < 3) {
          const q = allQuestions[itemCursor];
          if (questionNeedsTranslation(q, targetLang)) {
            batchToTranslate.push(itemCursor);
          }
          itemCursor++;
        }

        let transLogLine = "";
        if (batchToTranslate.length === 0 && itemCursor >= allQuestions.length) {
          transLogLine = `[Translate ${langName}] ✓ Skipped — questions are already in ${langName}.`;
        } else if (batchToTranslate.length > 0) {
          const { provider, pType, token, selectedModel } = await resolveJobProvider(aiConfig);
          await refreshLease(jobId, leaseId, {
            statusText: `Translating into ${langName} (${Math.min(itemCursor, allQuestions.length)}/${allQuestions.length})${elapsedLabel(workingJob)}...`,
          });

          const touched = new Set<number>();
          let transSuccessCount = 0;
          let lastTransPreview = "";
          for (const qIdx of batchToTranslate) {
            const q = allQuestions[qIdx]!;
            try {
              const textsToTranslate: string[] = [q.question || ""];
              const optList = Array.isArray(q.options) ? q.options : [];
              optList.forEach((opt: any) => {
                textsToTranslate.push(typeof opt === "string" ? opt : String(opt.text || ""));
              });
              const hasExpl = Boolean(q.explanation && q.explanation.trim());
              if (hasExpl) textsToTranslate.push(q.explanation!);

              const translated = await protectMathAndTranslate(
                textsToTranslate,
                langName,
                token,
                selectedModel,
                pType,
                provider.baseUrl
              );

              const tQuestion = translated[0] || q.question;
              let ptr = 1;
              const tOpts = optList.map((opt: any, optIdx: number) => ({
                id: typeof opt === "string" ? String.fromCharCode(65 + optIdx) : (opt.id || String.fromCharCode(65 + optIdx)),
                text: translated[ptr++] ?? (typeof opt === "string" ? opt : opt.text || ""),
              }));
              const tExpl = hasExpl ? (translated[ptr] || q.explanation) : "";

              allQuestions[qIdx] = {
                ...q,
                translations: {
                  ...(q.translations || {}),
                  [targetLang]: {
                    question: tQuestion,
                    options: optList.length > 0 ? tOpts : null,
                    explanation: tExpl,
                    correctAnswer: q.correctAnswer,
                  },
                },
              };
              touched.add(Math.floor(qIdx / QUESTIONS_PER_DOC));
              transSuccessCount++;
              lastTransPreview = String(tQuestion || "").replace(/\s+/g, " ").slice(0, 140);
            } catch {
              // skip failed single question without stalling entire job
            }
          }
          await saveQuestionsSliceToChunks(jobId, allQuestions, touched);
          transLogLine = `[Translate ${langName}] ✓ ${transSuccessCount}/${batchToTranslate.length} Qs${lastTransPreview ? ` | sample=${JSON.stringify(lastTransPreview)}` : ""}`;
        }

        if (itemCursor >= allQuestions.length) {
          langIdx++;
          itemCursor = 0;
        }

        const allTransDone = langIdx >= targetLangs.length;
        workingJob = {
          ...workingJob,
          status: allTransDone ? "completed" : "ai_processing",
          phase: allTransDone ? "done" : "translate",
          translateLangIndex: langIdx,
          translateItemCursor: itemCursor,
          agentLogs: appendLogLines(workingJob.agentLogs, transLogLine),
          progress: allTransDone
            ? 100
            : Math.min(99, 88 + Math.round(((langIdx + itemCursor / Math.max(1, allQuestions.length)) / targetLangs.length) * 11)),
          statusText: allTransDone
            ? `Extraction & all translations complete! ${allQuestions.length} questions ready.`
            : `Translating into ${LANG_NAMES[targetLangs[langIdx]!] || targetLangs[langIdx]} (${itemCursor}/${allQuestions.length})${elapsedLabel(workingJob)}...`,
        };
        await releaseLease(jobId, leaseId, workingJob);
        return { job: workingJob, busy: false, done: allTransDone };
      }
    }

    await releaseLease(jobId, leaseId);
    return { job: workingJob, busy: false, done: true };
  } catch (err: any) {
    workingJob = {
      ...workingJob,
      status: "failed",
      error: err?.message || "Server PDF job error",
      statusText: `Error: ${err?.message || "Server PDF job error"}`,
    };
    await releaseLease(jobId, leaseId, workingJob);
    return { job: workingJob, busy: false, done: true };
  }
}

// Local / warm-instance background pump (never throws a 1-hour timeout error; yields cleanly at 45m slice so client or next step resumes seamlessly)
const runningBackgroundJobs = new Set<string>();
function kickBackgroundRunner(jobId: string) {
  if (runningBackgroundJobs.has(jobId)) return;
  runningBackgroundJobs.add(jobId);

  const sliceStartedAt = Date.now();
  const MAX_BG_SLICE_MS = isCloudFunctionEnv() ? 45 * 60 * 1000 : Number.MAX_SAFE_INTEGER;

  void (async () => {
    try {
      while (Date.now() - sliceStartedAt < MAX_BG_SLICE_MS) {
        const res = await executeJobStep(jobId);
        if (res.done || !res.job) break;
        if (res.busy) {
          await new Promise((r) => setTimeout(r, 1500));
        } else {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    } finally {
      runningBackgroundJobs.delete(jobId);
    }
  })();
}

// ─── Routes ─────────────────────────────────────────────────────────────────

// List all server PDF jobs for the Jobs/Tasks panel
router.get("/ai/pdf-jobs", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const isSuperOrAdmin = caller.role === "admin" || caller.role === "superadmin";
    const snap = isSuperOrAdmin
      ? await firestore.collection(COLLECTION).get()
      : await firestore.collection(COLLECTION).where("createdBy", "==", caller.userId).get();

    const jobs = snapshotToArr(snap) as ServerPdfJobDoc[];
    jobs.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

    const summaryList = jobs.slice(0, limit).map((j) => ({
      ...j,
      chaptersCount: Array.isArray(j.chapters) ? j.chapters.length : 0,
      topicsCount: Array.isArray(j.topics) ? j.topics.length : 0,
      chapters: undefined,
      topics: undefined,
    }));

    return res.json({ data: summaryList, total: jobs.length });
  } catch (err: any) {
    req.log?.error?.({ err }, "List PDF jobs error");
    return res.status(500).json({ error: err.message || "Failed to list PDF jobs" });
  }
});

// List recent server PDF jobs or get current active job
router.get("/ai/pdf-jobs/active", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const includeResults = req.query.includeResults === "1";
    const snap = await firestore
      .collection(COLLECTION)
      .where("createdBy", "==", caller.userId)
      .get();

    const jobs = snapshotToArr(snap) as ServerPdfJobDoc[];
    jobs.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

    // Prefer an active running/ready job, otherwise most recent job from last 24h
    const activeJob =
      jobs.find((j) => ["uploading", "ocr_processing", "ocr_ready", "ai_processing"].includes(j.status)) ||
      jobs.find((j) => Date.now() - (j.updatedAt || j.createdAt || 0) < 24 * 60 * 60 * 1000) ||
      null;

    if (!activeJob) {
      return res.json({ job: null, recentJobs: jobs.slice(0, 8) });
    }

    if (!includeResults) {
      return res.json({ job: activeJob, recentJobs: jobs.slice(0, 8) });
    }

    const [extractedText, questions] = await Promise.all([
      assembleOcrMarkdown(activeJob.id),
      loadAllQuestionsFromChunks(activeJob.id),
    ]);

    return res.json({
      job: activeJob,
      extractedText,
      chapters: activeJob.chapters || [],
      topics: activeJob.topics || [],
      questions,
      recentJobs: jobs.slice(0, 8),
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Get active PDF job error");
    return res.status(500).json({ error: err.message || "Failed to load active PDF job" });
  }
});

router.get("/ai/pdf-jobs/:jobId", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const includeResults = req.query.includeResults === "1";
    const doc = await firestore.collection(COLLECTION).doc(jobId).get();
    if (!doc.exists) return res.status(404).json({ error: "PDF job not found" });

    const job = doc.data() as ServerPdfJobDoc;
    if (!includeResults) {
      return res.json({ job });
    }

    const skipText = req.query.skipText === "1";
    const [extractedText, questions] = await Promise.all([
      skipText ? Promise.resolve("") : assembleOcrMarkdown(job.id),
      loadAllQuestionsFromChunks(job.id),
    ]);

    return res.json({
      job,
      extractedText,
      chapters: job.chapters || [],
      topics: job.topics || [],
      questions,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Get PDF job error");
    return res.status(500).json({ error: err.message || "Failed to load PDF job" });
  }
});

router.post("/ai/pdf-jobs", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const {
      fileName = "document.pdf",
      fileSize = 0,
      pageCount = 0,
      totalOcrBatches = 1,
      doclingApiUrl = "https://ocr.kparkit.com",
      ocrEngine = "auto",
      ocrProviderId = null,
      ocrModel = null,
    } = req.body || {};

    const jobId = `pdfjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const job: ServerPdfJobDoc = {
      id: jobId,
      createdBy: caller.userId,
      fileName: String(fileName),
      fileSize: Number(fileSize) || 0,
      pageCount: Number(pageCount) || 0,
      doclingApiUrl: String(doclingApiUrl || "https://ocr.kparkit.com").trim(),
      ocrEngine: ocrEngine === "ai_vision" || ocrEngine === "pix2text" || ocrEngine === "direct_pdf" ? ocrEngine : "auto",
      ocrProviderId: ocrProviderId != null ? Number(ocrProviderId) : null,
      ocrModel: ocrModel ? String(ocrModel).trim() : null,
      status: "uploading",
      phase: "upload",
      progress: 5,
      statusText: `Uploading ${fileName} to server...`,
      error: null,
      cancelled: false,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      lastHeartbeatAt: now,
      extractedTextLength: 0,
      totalOcrBatches: Math.max(1, Number(totalOcrBatches) || 1),
      completedOcrBatches: 0,
      nextOcrBatchIdx: 0,
      activePixJobId: null,
      activePixBatchIdx: null,
      ocrBatchAttempts: 0,
      extractedImages: [],
      totalSegments: 0,
      completedSegments: 0,
      nextSegmentIndex: 0,
      promptTokens: 0,
      completionTokens: 0,
      questionsCount: 0,
      failedSegmentCount: 0,
      chapters: [],
      topics: [],
      solveCursor: 0,
      totalToSolve: 0,
      translateLangIndex: 0,
      translateItemCursor: 0,
      workerLeaseId: null,
      workerLeaseExpiresAt: 0,
    };

    await firestore.collection(COLLECTION).doc(jobId).set(job);
    return res.status(201).json({ success: true, jobId, job });
  } catch (err: any) {
    req.log?.error?.({ err }, "Create PDF job error");
    return res.status(500).json({ error: err.message || "Failed to create PDF job" });
  }
});

router.post("/ai/pdf-jobs/:jobId/upload-batch", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const {
      batchIdx = 0,
      partIdx = 0,
      totalParts = 1,
      pageStart = 1,
      pageEnd = 1,
      fileName = "batch.pdf",
      base64Data = "",
      pageImageBase64,
      isFinalPartOfUpload = false,
      startServerOcr = true,
    } = req.body || {};

    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });
    const job = snap.data() as ServerPdfJobDoc;

    if (!base64Data || typeof base64Data !== "string") {
      return res.status(400).json({ error: "Missing base64Data" });
    }

    const docKey = `batch_${String(batchIdx).padStart(4, "0")}_part_${String(partIdx).padStart(3, "0")}`;
    await jobRef.collection("pdfBatches").doc(docKey).set({
      batchIdx: Number(batchIdx),
      partIdx: Number(partIdx),
      totalParts: Number(totalParts),
      pageStart: Number(pageStart),
      pageEnd: Number(pageEnd),
      fileName: String(fileName),
      base64Data,
    });

    if (pageImageBase64 && typeof pageImageBase64 === "string" && Number(partIdx) === 0) {
      await jobRef
        .collection("pdfPageImages")
        .doc(`page_${String(batchIdx).padStart(4, "0")}`)
        .set({
          batchIdx: Number(batchIdx),
          pageStart: Number(pageStart),
          base64Jpeg: pageImageBase64,
        });
    }

    const uploadPct = Math.min(95, Math.round(((Number(batchIdx) + 1) / Math.max(1, job.totalOcrBatches)) * 100));
    const isDirectPdf = job.ocrEngine === "direct_pdf";
    const serverReachableOcr = !isDirectPdf && (job.ocrEngine === "ai_vision" || !LOCAL_OCR_HOST_RE.test(job.doclingApiUrl || ""));
    const patch: Partial<ServerPdfJobDoc> = {
      updatedAt: Date.now(),
      lastHeartbeatAt: Date.now(),
      progress: isFinalPartOfUpload ? (isDirectPdf ? 100 : 5) : Math.max(5, Math.round(uploadPct * 0.25)),
      statusText: isFinalPartOfUpload
        ? isDirectPdf
          ? `Uploaded ${job.totalOcrBatches} PDF batch(es) for Direct PDF → AI (OCR skipped). Click Start AI Extraction!`
          : serverReachableOcr && startServerOcr
          ? `Uploaded PDF to server (${job.totalOcrBatches} batch(es)). Starting OCR on server...`
          : `PDF uploaded to server.`
        : `Uploaded batch ${Number(batchIdx) + 1}/${job.totalOcrBatches} to server...`,
    };

    if (isFinalPartOfUpload && isDirectPdf) {
      patch.status = "ocr_ready";
      patch.phase = "ocr";
      patch.completedOcrBatches = job.totalOcrBatches;
      patch.nextOcrBatchIdx = job.totalOcrBatches;
      patch.startedAt = Date.now();
      patch.agentLogs = appendLogLines(
        job.agentLogs,
        `[Direct PDF] ✓ Uploaded ${job.totalOcrBatches} PDF batch(es) (${job.pageCount} pages) — OCR skipped; ready for 1-pass Direct PDF → AI extraction.`
      );
    } else if (isFinalPartOfUpload && startServerOcr && serverReachableOcr) {
      patch.status = "ocr_processing";
      patch.phase = "ocr";
      patch.startedAt = Date.now();
    }

    await jobRef.set(patch, { merge: true });
    if (patch.status === "ocr_processing") {
      kickBackgroundRunner(jobId);
    }

    return res.json({ success: true, status: patch.status || job.status });
  } catch (err: any) {
    req.log?.error?.({ err }, "Upload PDF batch error");
    return res.status(500).json({ error: err.message || "Failed to upload PDF batch" });
  }
});

// Save pre-extracted OCR / pasted text directly to a server job (supports local OCR or pasted text)
router.post("/ai/pdf-jobs/:jobId/save-ocr", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const { extractedText = "", extractedImages = [], pageCount } = req.body || {};
    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });

    const textStr = String(extractedText || "");
    const oldOut = await jobRef.collection("ocrOutputs").get();
    for (let i = 0; i < oldOut.docs.length; i += 400) {
      const b = firestore.batch();
      oldOut.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }

    const CHUNK_CHARS = 350_000;
    const pieces: string[] = [];
    for (let i = 0; i < textStr.length; i += CHUNK_CHARS) {
      pieces.push(textStr.slice(i, i + CHUNK_CHARS));
    }
    if (pieces.length === 0) pieces.push("");

    for (let i = 0; i < pieces.length; i += 100) {
      const b = firestore.batch();
      pieces.slice(i, i + 100).forEach((md, offset) => {
        const idx = i + offset;
        b.set(jobRef.collection("ocrOutputs").doc(`chunk_${String(idx).padStart(4, "0")}`), {
          idx,
          markdown: md,
        });
      });
      await b.commit();
    }

    const patch: Partial<ServerPdfJobDoc> = {
      status: "ocr_ready",
      phase: "ocr",
      progress: 100,
      extractedImages: Array.isArray(extractedImages) ? sanitizeForFirestore(extractedImages) : [],
      extractedTextLength: textStr.length,
      ...(pageCount ? { pageCount: Number(pageCount) } : {}),
      statusText: "PDF text & images stored on server.",
      updatedAt: Date.now(),
      lastHeartbeatAt: Date.now(),
    };
    await jobRef.set(patch, { merge: true });

    return res.json({ success: true, jobId });
  } catch (err: any) {
    req.log?.error?.({ err }, "Save OCR text error");
    return res.status(500).json({ error: err.message || "Failed to save OCR output to server" });
  }
});

// Start AI Extraction on the server job (works immediately or queues automatically right after ongoing server OCR)
router.post("/ai/pdf-jobs/:jobId/start-ai", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const {
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      mode = "full",
      providerId,
      model,
      customPrompt,
      questionTypes = [],
      languages = ["en"],
    } = req.body || {};

    if (!boardId || !standardId) {
      return res.status(400).json({ error: "Board and Standard are required for AI extraction." });
    }

    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });
    const current = snap.data() as ServerPdfJobDoc;

    const aiConfig: NonNullable<ServerPdfJobDoc["aiConfig"]> = {
      boardId: Number(boardId),
      standardId: Number(standardId),
      subjectId: subjectId ? Number(subjectId) : null,
      chapterId: chapterId ? Number(chapterId) : null,
      subjectTopics: Array.isArray(subjectTopics) ? subjectTopics : [],
      mode,
      providerId: providerId ? Number(providerId) : null,
      model: model ? String(model) : undefined,
      customPrompt: customPrompt ? String(customPrompt) : undefined,
      questionTypes: Array.isArray(questionTypes) ? questionTypes : [],
      languages: Array.isArray(languages) && languages.length > 0 ? languages : ["en"],
    };

    const ocrStillRunning = current.status === "uploading" || current.status === "ocr_processing";
    const now = Date.now();

    // Always clear previous AI outputs/chunks before starting a fresh AI pass (keeps OCR outputs & diagrams 100% intact)
    const cleanAiPatch = await clearAiArtifactsOnJob(jobRef, current, {
      logLine: `[Start AI] Model: ${aiConfig.model || "default"} | Mode: ${aiConfig.mode} | Languages: ${(aiConfig.languages || ["en"]).join(", ")}`,
    });

    const patch: Partial<ServerPdfJobDoc> = {
      ...cleanAiPatch,
      aiConfig: sanitizeForFirestore(aiConfig),
      autoStartAi: true,
      cancelled: false,
      error: null,
      updatedAt: now,
      lastHeartbeatAt: now,
      startedAt: current.startedAt || now,
      status: ocrStillRunning ? current.status : "ai_processing",
      phase: ocrStillRunning ? current.phase : "plan",
      progress: ocrStillRunning ? current.progress : 12,
      statusText: ocrStillRunning
        ? `${current.statusText} (AI extraction queued to start automatically next)`
        : "Queued AI extraction on server...",
    };

    await jobRef.set(patch, { merge: true });
    kickBackgroundRunner(jobId);

    const updated = { ...current, ...patch };
    return res.status(202).json({ success: true, jobId, job: updated });
  } catch (err: any) {
    req.log?.error?.({ err }, "Start AI on PDF job error");
    return res.status(500).json({ error: err.message || "Failed to start AI extraction on server" });
  }
});

function questionNeedsTranslation(q: any, targetLang: string): boolean {
  if (!q || !targetLang) return false;
  const normTarget = normalizeLangCode(targetLang);
  const qLang = normalizeLangCode(q.detectedLanguage, q.question);
  if (qLang === normTarget) return false;
  return !q.translations?.[normTarget]?.question;
}

function getTargetTranslationLangs(languages?: string[]): string[] {
  return Array.from(
    new Set((languages || []).map((l) => normalizeLangCode(l)).filter(Boolean))
  );
}

async function clearAiArtifactsOnJob(
  jobRef: FirebaseFirestore.DocumentReference,
  current: ServerPdfJobDoc,
  opts?: { logLine?: string }
): Promise<Partial<ServerPdfJobDoc>> {
  const subCols = ["segments", "questionsChunks", "dedupState"];
  for (const sub of subCols) {
    const s = await jobRef.collection(sub).get();
    for (let i = 0; i < s.docs.length; i += 400) {
      const b = firestore.batch();
      s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
  }

  // Keep OCR logs; strip prior AI run logs so new AI output starts clean
  const preservedLogs = String(current.agentLogs || "")
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      return !/^\[(Start AI|Stage:|Segment |PDF Batch |Solve|Translate|Clear AI)/.test(t);
    })
    .join("\n");

  const nextLogs = opts?.logLine ? appendLogLines(preservedLogs, opts.logLine) : preservedLogs;

  return {
    totalSegments: 0,
    completedSegments: 0,
    nextSegmentIndex: 0,
    promptTokens: 0,
    completionTokens: 0,
    questionsCount: 0,
    failedSegmentCount: 0,
    lastSegmentError: null,
    chapters: [],
    topics: [],
    solveCursor: 0,
    totalToSolve: 0,
    translateLangIndex: 0,
    translateItemCursor: 0,
    savedToDbAt: null,
    savedCounts: null,
    error: null,
    agentLogs: nextLogs,
  };
}

// Clear ONLY the AI response (questions, chapters, topics, segments, AI state) while preserving OCR text & diagrams
router.post("/ai/pdf-jobs/:jobId/clear-ai", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });

    const current = snap.data() as ServerPdfJobDoc;
    if (["uploading", "ocr_processing", "ai_processing"].includes(current.status)) {
      return res.status(400).json({ error: "Stop the running job before clearing its AI response." });
    }

    const hasOcr =
      (current.completedOcrBatches || 0) > 0 || (current.extractedTextLength || 0) > 0;
    const now = Date.now();
    const cleanAiPatch = await clearAiArtifactsOnJob(jobRef, current, {
      logLine:
        current.ocrEngine === "direct_pdf"
          ? `[Clear AI] Cleared AI response (${current.questionsCount || 0} Qs); uploaded PDF batches preserved — ready for Direct PDF → AI.`
          : `[Clear AI] Cleared AI response (${current.questionsCount || 0} Qs); OCR text (${current.extractedTextLength || 0} chars) & ${(current.extractedImages || []).length} diagram(s) preserved.`,
    });

    const patch: Partial<ServerPdfJobDoc> = {
      ...cleanAiPatch,
      autoStartAi: false,
      cancelled: false,
      status: hasOcr ? "ocr_ready" : "uploading",
      phase: hasOcr ? "ocr" : "upload",
      progress: hasOcr ? 100 : 5,
      statusText: hasOcr
        ? "AI response cleared — OCR text & diagrams preserved. Ready to run AI again."
        : "AI response cleared.",
      workerLeaseId: null,
      workerLeaseExpiresAt: 0,
      updatedAt: now,
      lastHeartbeatAt: now,
    };

    await jobRef.set(patch, { merge: true });
    return res.json({ success: true, jobId, job: { ...current, ...patch } });
  } catch (err: any) {
    req.log?.error?.({ err }, "Clear AI response on PDF job error");
    return res.status(500).json({ error: err.message || "Failed to clear AI response" });
  }
});

// Bounded server step endpoint (always responds <= 22s so Hosting/Cloudflare never hits 60s 502 Bad Gateway)
router.post("/ai/pdf-jobs/:jobId/step", requireAuth, async (req, res) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);
  try {
    const jobId = String(req.params.jobId);
    kickBackgroundRunner(jobId);

    const stepPromise = executeJobStep(jobId);
    const raced = await Promise.race([
      stepPromise.then((result) => ({ timedOut: false as const, result })),
      new Promise<{ timedOut: true }>((resolve) => setTimeout(() => resolve({ timedOut: true }), 22_000)),
    ]);

    if (!raced.timedOut) {
      if (!raced.result.job) {
        return res.status(404).json({ error: "PDF job not found" });
      }
      return res.json({
        success: true,
        busy: raced.result.busy,
        done: raced.result.done,
        job: raced.result.job,
      });
    }

    const snap = await firestore.collection(COLLECTION).doc(jobId).get();
    if (!snap.exists) {
      return res.status(404).json({ error: "PDF job not found" });
    }
    const latest = snap.data() as ServerPdfJobDoc;
    const done = ["completed", "failed", "cancelled", "ocr_ready"].includes(latest.status);
    return res.json({
      success: true,
      busy: !done,
      done,
      job: latest,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Step PDF job error");
    return res.status(500).json({ error: err.message || "Server step error" });
  }
});

// Cancel running OCR/AI on server without losing extracted items
router.post("/ai/pdf-jobs/:jobId/cancel", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });
    const job = snap.data() as ServerPdfJobDoc;

    const hasPartialQs = (job.questionsCount || 0) > 0;
    const nextStatus = hasPartialQs ? "completed" : (job.completedOcrBatches > 0 ? "ocr_ready" : "cancelled");
    const patch: Partial<ServerPdfJobDoc> = {
      cancelled: true,
      autoStartAi: false,
      status: nextStatus,
      statusText: hasPartialQs
        ? `Stopped by admin — kept ${job.questionsCount} extracted questions.`
        : "Extraction stopped by admin.",
      workerLeaseId: null,
      workerLeaseExpiresAt: 0,
      updatedAt: Date.now(),
    };
    await jobRef.set(patch, { merge: true });

    const questions = await loadAllQuestionsFromChunks(jobId);
    return res.json({
      success: true,
      job: { ...job, ...patch },
      questions,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Cancel PDF job error");
    return res.status(500).json({ error: err.message || "Failed to cancel job" });
  }
});

// Mark a server PDF job as saved into the live database
router.post("/ai/pdf-jobs/:jobId/mark-saved", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const { subjects = 0, chapters = 0, topics = 0, questions = 0 } = req.body || {};
    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) return res.status(404).json({ error: "PDF job not found" });

    const savedCounts = {
      subjects: Number(subjects) || 0,
      chapters: Number(chapters) || 0,
      topics: Number(topics) || 0,
      questions: Number(questions) || 0,
    };
    const savedToDbAt = Date.now();
    await jobRef.set({ savedToDbAt, savedCounts, updatedAt: savedToDbAt }, { merge: true });
    return res.json({ success: true, savedToDbAt, savedCounts });
  } catch (err: any) {
    req.log?.error?.({ err }, "Mark PDF job saved error");
    return res.status(500).json({ error: err.message || "Failed to mark PDF job saved" });
  }
});

// Delete / dismiss a saved server PDF job
router.delete("/ai/pdf-jobs/:jobId", requireAuth, async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const jobRef = firestore.collection(COLLECTION).doc(jobId);
    const subCols = ["pdfBatches", "pdfPageImages", "ocrOutputs", "segments", "questionsChunks", "dedupState"];
    for (const sub of subCols) {
      const s = await jobRef.collection(sub).get();
      for (let i = 0; i < s.docs.length; i += 400) {
        const b = firestore.batch();
        s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
    }
    await jobRef.delete();
    return res.json({ success: true });
  } catch (err: any) {
    req.log?.error?.({ err }, "Delete PDF job error");
    return res.status(500).json({ error: err.message || "Failed to delete PDF job" });
  }
});

export default router;
