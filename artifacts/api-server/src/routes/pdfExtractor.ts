import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { firestore, nextId, nextNIds, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth, simpleDecrypt } from "../lib/auth.js";
import { callAIWithTokens, extractJsonObject, parseJSON, repairJsonWithLatex } from "../lib/pipeline.js";
import { logActivity } from "../lib/audit.js";
import { formatQuestionCode } from "../lib/questionSeen.js";

const router = Router();

// ── Cleans MathPix / MathJax-rendered HTML so the AI receives compact readable text ──
function cleanMathpixHtml(rawHtml: string): string {
  let html = rawHtml;
  const latexList: string[] = [];

  // Step 1A: Handle <math>...</math> blocks atomically
  html = html.replace(/<math[\s\S]*?<\/math>/gi, (mathBlock) => {
    const annMatch = mathBlock.match(/<annotation[^>]*encoding=["'](?:application\/x-tex|TeX)["'][^>]*>([\s\S]*?)<\/annotation>/i);
    if (annMatch && annMatch[1].trim()) {
      const idx = latexList.length;
      latexList.push(annMatch[1].trim());
      return `%%MATH${idx}%%`;
    }
    return "";
  });

  // Step 1B: Standalone <latex>...</latex> tags
  html = html.replace(/<latex[^>]*>([\s\S]*?)<\/latex>/gi, (_, content) => {
    const idx = latexList.length;
    latexList.push(content.trim());
    return `%%MATH${idx}%%`;
  });

  // Step 1C: Extract math from spans with data-latex or alt
  html = html.replace(
    /<span[^>]*class=["'][^"']*math[^"']*["'][^>]*(?:data-latex=["']([^"']*)["']|alt=["']([^"']*)["'])[^>]*>[\s\S]*?<\/span>/gi,
    (_, dl, alt) => {
      const formula = (dl || alt || "").trim();
      if (!formula) return "";
      const idx = latexList.length;
      latexList.push(formula);
      return `%%MATH${idx}%%`;
    }
  );

  // Step 2: Strip heavy/invisible tags
  html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  html = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  html = html.replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, "");
  html = html.replace(/<mathml[^>]*>[\s\S]*?<\/mathml>/gi, "");
  html = html.replace(/<mathmlword[^>]*>[\s\S]*?<\/mathmlword>/gi, "");
  html = html.replace(/<asciimath[^>]*>[\s\S]*?<\/asciimath>/gi, "");
  html = html.replace(/<tsv[^>]*>[\s\S]*?<\/tsv>/gi, "");
  html = html.replace(/<table-markdown[^>]*>[\s\S]*?<\/table-markdown>/gi, "");
  html = html.replace(/<mjx-container[^>]*>[\s\S]*?<\/mjx-container>/gi, "");
  html = html.replace(/<mjx-assistive-mml[^>]*>[\s\S]*?<\/mjx-assistive-mml>/gi, "");
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // Step 3: Restore LaTeX as $...$ inline math
  html = html.replace(/%%MATH(\d+)%%/g, (_, idx) => `$${latexList[parseInt(idx)]}$`);

  // Step 4: Normalise whitespace
  html = html.replace(/[ \t]{3,}/g, " ");
  html = html.replace(/\n{3,}/g, "\n\n");

  return html;
}

// ── Convert cleaned HTML to compact plain text ──
function htmlToPlainText(html: string): string {
  let text = html;

  text = text.replace(/<\/(p|div|li|tr|h[1-6]|br|section|article|figure|figcaption)>/gi, "\n");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<hr\s*\/?>/gi, "\n---\n");
  text = text.replace(/<td[^>]*>/gi, "\t");
  text = text.replace(/<th[^>]*>/gi, "\t");

  text = text.replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, (_, alt) =>
    alt && alt.startsWith("Diagram [") ? alt.replace(/^Diagram /, "") : alt ? `[${alt}]` : ""
  );
  text = text.replace(/<img[^>]*data-label=["']([^"']+)["'][^>]*>/gi, (_, lbl) => `[${lbl}]`);

  text = text.replace(/<[^>]+>/g, "");
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#[0-9]+;/g, " ");

  text = text.replace(/[ \t]{2,}/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");

  return text.trim();
}

export interface ExtractedChapter {
  name: string;
  description?: string;
  orderIndex?: number;
  subjectName?: string;
}

export interface ExtractedTopic {
  name: string;
  description?: string;
  chapterName: string;
  subjectName?: string;
}

export interface ExtractedQuestion {
  question: string;
  questionType?: string;
  difficulty?: "easy" | "medium" | "hard";
  difficultyScore?: number;
  correctAnswer?: string;
  options?: Array<{ id: string; text: string; imageUrl?: string }> | string[] | null;
  explanation?: string;
  marks?: number;
  subjectName?: string;
  chapterName?: string;
  topicName?: string;
  imageUrl?: string;
  imageRef?: string;
  translations?: Record<string, any>;
}

// ─── Asynchronous AI Extraction Jobs In-Memory Store ──────────────────────────
export interface AiExtractionJob {
  id: string;
  status: "processing" | "completed" | "failed";
  progress: number;
  statusText: string;
  createdAt: number;
  updatedAt?: number;
  cancelled?: boolean;
  questionsCount?: number;
  promptTokens?: number;
  completionTokens?: number;
  cacheSessionDir?: string;
  partialResult?: {
    chapters: ExtractedChapter[];
    topics: ExtractedTopic[];
    questions: ExtractedQuestion[];
    summary?: any;
  };
  result?: {
    chapters: ExtractedChapter[];
    topics: ExtractedTopic[];
    questions: ExtractedQuestion[];
    summary?: any;
  };
  error?: string;
}

const aiExtractionJobs = new Map<string, AiExtractionJob>();

export interface ImgEntry {
  label: string;
  filename: string;
  dataUrl: string;
  isUrl: boolean;
}

export interface ResolvedExtractionSetup {
  provider: any;
  pType: string;
  isLocalSmallContext: boolean;
  selectedModel: string;
  token: string;
  chunkMaxTokens: number;
  boardName: string;
  standardName: string;
  subjectName: string;
  chapterName: string;
  contextStr: string;
  dbSubjects: ScopedSubjectEntry[];
  dbChapters: ScopedChapterEntry[];
  allowedSubjectsMap: Map<string, string>;
  allowedChaptersBySub: Map<string, Map<string, string>>;
  allowedTopicsList: Array<{ name: string; chapterName: string; subjectName: string }>;
  topicSpreadingInstructions: string;
  hasScopedHierarchyBase: boolean;
  subjectId?: number;
  chapterId?: number;
}

const extractionPlanCache = new Map<string, { setup: ResolvedExtractionSetup; createdAt: number }>();

const getImageBasename = (str: string): string => {
  if (!str) return "";
  const clean = str.split("?")[0].split("#")[0].trim();
  const parts = clean.split(/[/\\]/);
  return parts[parts.length - 1] || clean;
};

export function extractImageRegistryFromText(rawSourceText: string): ImgEntry[] {
  const imageRegistry: ImgEntry[] = [];
  if (!rawSourceText) return imageRegistry;

  const mdImgRe = /!\[(.*?)\]\((.*?)\)/g;
  let mdm: RegExpExecArray | null;
  while ((mdm = mdImgRe.exec(rawSourceText)) !== null) {
    const src = mdm[2].trim();
    const fname = getImageBasename(src);
    if (src && !imageRegistry.some((i) => i.dataUrl === src || (fname && i.filename === fname))) {
      const label = fname || `IMAGE_${imageRegistry.length + 1}`;
      imageRegistry.push({ label, filename: fname, dataUrl: src, isUrl: src.startsWith("http") });
    }
  }

  const apiFileRe = /\/api\/files\/[^\s"')\]]+/g;
  let afm: RegExpExecArray | null;
  while ((afm = apiFileRe.exec(rawSourceText)) !== null) {
    const src = afm[0].trim();
    const fname = getImageBasename(src);
    if (src && !imageRegistry.some((i) => i.dataUrl === src || (fname && i.filename === fname))) {
      const label = fname || `IMAGE_${imageRegistry.length + 1}`;
      imageRegistry.push({ label, filename: fname, dataUrl: src, isUrl: src.startsWith("http") });
    }
  }
  return imageRegistry;
}

export function splitTextIntoChunks(input: string, targetChars: number): string[] {
  if (input.length <= targetChars) return [input];

  const pageBreakRe = /(?=(?:<!--\s*page\s*\d+\s*-->|(?:^|\n)(?:#+\s*Page\s+\d+|---\s*Page\s+\d+)))/gi;
  const rawSegments = input.split(pageBreakRe).filter((s) => s.trim().length > 0);

  const chunks: string[] = [];
  const pushSplitByParagraph = (segment: string) => {
    let remaining = segment.trim();
    while (remaining.length > targetChars) {
      let splitIdx = remaining.lastIndexOf("\n\n", targetChars);
      if (splitIdx < targetChars * 0.45) {
        splitIdx = remaining.lastIndexOf("\n", targetChars);
      }
      if (splitIdx < targetChars * 0.45) {
        splitIdx = targetChars;
      }
      const piece = remaining.slice(0, splitIdx).trim();
      if (piece) chunks.push(piece);
      remaining = remaining.slice(splitIdx).trim();
    }
    if (remaining) chunks.push(remaining);
  };

  if (rawSegments.length > 1) {
    let current = "";
    for (const seg of rawSegments) {
      if (seg.length > targetChars) {
        if (current.trim()) {
          chunks.push(current.trim());
          current = "";
        }
        pushSplitByParagraph(seg);
      } else if (current.length + seg.length + 2 > targetChars && current.trim()) {
        chunks.push(current.trim());
        current = seg;
      } else {
        current += (current ? "\n\n" : "") + seg;
      }
    }
    if (current.trim()) chunks.push(current.trim());
  } else {
    pushSplitByParagraph(input);
  }

  return chunks.length > 0 ? chunks : [input];
}

export function normalizeLangCode(raw?: any, sampleText?: string): string {
  const val = String(raw || "").trim().toLowerCase();
  const map: Record<string, string> = {
    en: "en", english: "en",
    gu: "gu", gujarati: "gu",
    hi: "hi", hindi: "hi",
    mr: "mr", marathi: "mr",
    ta: "ta", tamil: "ta",
    te: "te", telugu: "te",
    bn: "bn", bengali: "bn",
    kn: "kn", kannada: "kn",
    ml: "ml", malayalam: "ml",
    pa: "pa", punjabi: "pa",
    ur: "ur", urdu: "ur",
  };
  if (map[val]) return map[val]!;
  const txt = String(sampleText || "");
  if (/[\u0A80-\u0AFF]/.test(txt)) return "gu";
  if (/[\u0900-\u097F]/.test(txt)) return "hi";
  if (/[\u0980-\u09FF]/.test(txt)) return "bn";
  if (/[\u0B80-\u0BFF]/.test(txt)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(txt)) return "te";
  if (/[\u0C80-\u0CFF]/.test(txt)) return "kn";
  if (/[\u0D00-\u0D7F]/.test(txt)) return "ml";
  if (/[\u0A00-\u0A7F]/.test(txt)) return "pa";
  if (/[\u0600-\u06FF]/.test(txt)) return "ur";
  return "en";
}

const LANG_DISPLAY_NAMES: Record<string, string> = {
  en: "English",
  gu: "Gujarati (ગુજરાતી)",
  hi: "Hindi (हिन्दी)",
  mr: "Marathi (मराठी)",
  ta: "Tamil (தமிழ்)",
  te: "Telugu (తెలుగు)",
  bn: "Bengali (বাংলা)",
  kn: "Kannada (ಕನ್ನಡ)",
  ml: "Malayalam (മലയാളം)",
  pa: "Punjabi (ਪੰਜਾਬੀ)",
  ur: "Urdu (اردو)",
};

export function detectQuestionLanguageLabel(q: any): string {
  const optsText = Array.isArray(q?.options)
    ? q.options.map((o: any) => (typeof o === "string" ? o : String(o?.text || ""))).join(" ")
    : "";
  const code = normalizeLangCode(q?.detectedLanguage, `${q?.question || ""} ${optsText}`);
  return LANG_DISPLAY_NAMES[code] || "English";
}

function normalizeOptionsArray(opts: any): Array<{ id: string; text: string; imageUrl?: string }> | null {
  if (!Array.isArray(opts)) return null;
  return opts.map((opt: any, idx: number) => {
    if (typeof opt === "string") {
      return { id: String.fromCharCode(65 + idx), text: opt };
    }
    return {
      id: String(opt?.id || String.fromCharCode(65 + idx)),
      text: String(opt?.text || opt?.value || ""),
      ...(opt?.imageUrl ? { imageUrl: String(opt.imageUrl) } : {}),
    };
  });
}

function parseAiJsonResult(rawContent: string): any {
  try {
    return parseJSON(rawContent);
  } catch {
    try {
      const repaired = repairJsonWithLatex(rawContent);
      return JSON.parse(extractJsonObject(repaired));
    } catch {
      const match = rawContent.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error("AI returned no JSON object.");
      }
      return JSON.parse(match[0]);
    }
  }
}

export function normalizeCanonicalSubjectWithMap(
  raw: string | undefined,
  allowedSubjectsMap: Map<string, string>,
  seenMap?: Map<string, string>
): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "mix") return "Mix";
  if (allowedSubjectsMap.has(lower)) return allowedSubjectsMap.get(lower)!;
  if (seenMap?.has(lower)) return seenMap.get(lower)!;

  const aliasMap: Record<string, string> = {
    phy: "Physics",
    physics: "Physics",
    chem: "Chemistry",
    chemistry: "Chemistry",
    math: "Mathematics",
    maths: "Mathematics",
    mathematics: "Mathematics",
    bio: "Biology",
    biology: "Biology",
    eng: "English",
    english: "English",
  };
  let canonical = aliasMap[lower];
  if (!canonical) {
    const isAllUpper = trimmed === trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase();
    const isAllLower = trimmed === trimmed.toLowerCase() && trimmed !== trimmed.toUpperCase();
    canonical = isAllUpper || isAllLower
      ? trimmed.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      : trimmed;
  }
  seenMap?.set(lower, canonical);
  return canonical;
}

export async function resolveExtractionSetup(params: {
  mode?: "full" | "curriculum" | "questions";
  boardId?: number;
  standardId?: number;
  subjectId?: number;
  chapterId?: number;
  subjectTopics?: Array<{ name: string; chapterName?: string; subjectName?: string }>;
  providerId?: number;
  model?: string;
}): Promise<ResolvedExtractionSetup> {
  const {
    mode = "full",
    boardId,
    standardId,
    subjectId,
    chapterId,
    subjectTopics: passedSubjectTopics = [],
    providerId,
    model,
  } = params;

  if (!boardId || !standardId) {
    throw new Error("Board and Standard are required for PDF extraction.");
  }

  let providerDoc: any = null;
  if (providerId) {
    const pDoc = await firestore.collection("aiProviders").doc(String(providerId)).get();
    if (pDoc.exists) providerDoc = pDoc;
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").where("isActive", "==", true).limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }

  if (!providerDoc) {
    throw new Error("No AI Providers found in the system. Please configure an AI Provider in settings first.");
  }

  const provider = providerDoc.data() as any;
  const pType = provider.providerType || "gemini";
  const isLocalSmallContext = pType === "custom_local" || pType === "local_stealth" || pType === "browser_web";
  const selectedModel = model || provider.defaultModel || provider.availableModels?.[0] || "gemini-2.0-flash";
  const rawToken = provider.encryptedToken ? simpleDecrypt(provider.encryptedToken) : provider.apiKey || provider.accessToken || "";
  const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");
  const chunkMaxTokens = ["gemini", "openai", "openrouter", "deepseek", "together"].includes(pType) ? 16384 : 8192;

  if (!token && pType !== "local_stealth" && pType !== "browser_web" && pType !== "custom_local") {
    throw new Error(`The AI provider "${provider.name || "Selected"}" does not have a valid API key configured.`);
  }

  let boardName = "";
  let standardName = "";
  let subjectName = "";
  let chapterName = "";

  if (chapterId) {
    const cDoc = await firestore.collection("chapters").doc(String(chapterId)).get();
    if (cDoc.exists) chapterName = cDoc.data()?.name || "";
  }
  if (subjectId) {
    const sDoc = await firestore.collection("subjects").doc(String(subjectId)).get();
    if (sDoc.exists) subjectName = sDoc.data()?.name || "";
  }
  if (standardId) {
    const stDoc = await firestore.collection("standards").doc(String(standardId)).get();
    if (stDoc.exists) standardName = stDoc.data()?.name || "";
  }
  if (boardId) {
    const bDoc = await firestore.collection("boards").doc(String(boardId)).get();
    if (bDoc.exists) boardName = bDoc.data()?.name || "";
  }

  const contextStr = [
    boardName ? `Board: ${boardName}` : "",
    standardName ? `Grade/Standard: ${standardName}` : "",
    subjectName ? `Subject: ${subjectName}` : "Subject: Multi-Subject (All Subjects in Standard)",
    chapterName ? `Chapter: ${chapterName}` : "",
  ].filter(Boolean).join(", ");

  const { subjects: dbSubjects, chapters: dbChapters, topics: dbTopics } = await loadHierarchyForScope({
    standardId,
    subjectId,
    chapterId,
  });

  const allowedSubjectsMap = new Map<string, string>();
  for (const s of dbSubjects) {
    allowedSubjectsMap.set(s.name.toLowerCase(), s.name);
  }

  const allowedChaptersBySub = new Map<string, Map<string, string>>();
  for (const c of dbChapters) {
    const sKey = c.subjectName.toLowerCase();
    if (!allowedChaptersBySub.has(sKey)) allowedChaptersBySub.set(sKey, new Map());
    allowedChaptersBySub.get(sKey)!.set(c.name.toLowerCase(), c.name);
    if (!allowedSubjectsMap.has(sKey)) allowedSubjectsMap.set(sKey, c.subjectName);
  }

  type CanonicalTopic = { name: string; chapterName: string; subjectName: string };
  const allowedTopicsList: CanonicalTopic[] = [];
  const seenTopicKey = new Set<string>();
  const addCanonicalTopic = (t: CanonicalTopic) => {
    const key = `${t.subjectName.toLowerCase()}::${t.chapterName.toLowerCase()}::${t.name.toLowerCase()}`;
    if (!seenTopicKey.has(key)) {
      seenTopicKey.add(key);
      allowedTopicsList.push(t);
    }
  };
  for (const t of dbTopics) {
    addCanonicalTopic({ name: t.name, chapterName: t.chapterName, subjectName: t.subjectName });
  }
  for (const t of passedSubjectTopics) {
    const tName = String(t?.name || "").trim();
    if (!tName) continue;
    const sName = String(t?.subjectName || subjectName || dbSubjects[0]?.name || "General").trim();
    const cName = String(t?.chapterName || chapterName || dbChapters[0]?.name || "General").trim();
    addCanonicalTopic({ name: tName, chapterName: cName, subjectName: sName });
  }

  let topicSpreadingInstructions = "";
  const isMultiSubjectMode = !subjectId;
  const isSingleSubjectMultiChapter = Boolean(subjectId && !chapterId);

  if ((dbSubjects.length > 0 || dbChapters.length > 0 || allowedTopicsList.length > 0) && mode !== "curriculum") {
    const tree = new Map<string, Map<string, string[]>>();
    for (const s of dbSubjects) {
      if (!tree.has(s.name)) tree.set(s.name, new Map());
    }
    for (const c of dbChapters) {
      if (!tree.has(c.subjectName)) tree.set(c.subjectName, new Map());
      if (!tree.get(c.subjectName)!.has(c.name)) tree.get(c.subjectName)!.set(c.name, []);
    }
    for (const t of allowedTopicsList) {
      if (!tree.has(t.subjectName)) tree.set(t.subjectName, new Map());
      if (!tree.get(t.subjectName)!.has(t.chapterName)) tree.get(t.subjectName)!.set(t.chapterName, []);
      tree.get(t.subjectName)!.get(t.chapterName)!.push(t.name);
    }

    const hierarchyLines: string[] = [];
    for (const [sub, chapMap] of tree.entries()) {
      hierarchyLines.push(`Subject "${sub}":`);
      if (chapMap.size === 0) {
        hierarchyLines.push(`  (No chapters configured yet)`);
      } else {
        for (const [chap, tops] of chapMap.entries()) {
          hierarchyLines.push(
            tops.length > 0
              ? `  - Chapter "${chap}": ${tops.map((n) => `"${n}"`).join(", ")}`
              : `  - Chapter "${chap}": (No topics configured yet)`
          );
        }
      }
    }

    if (isMultiSubjectMode) {
      topicSpreadingInstructions = `\n\nMULTI-SUBJECT CURRICULUM HIERARCHY (STRICT EXISTING SYLLABUS + "Mix" FALLBACK):
Below are ALL existing Subjects, Chapters, and Topics configured for "${standardName || "Selected Standard"}":
${hierarchyLines.join("\n")}

HIERARCHICAL SEPARATION & "Mix" RULES (CRITICAL):
1. FIRST SEPARATE BY SUBJECT: Set "subjectName" ONLY to an EXACT matching Subject name from the list above. If a question does NOT belong to any listed Subject, set "subjectName": "Mix", "chapterName": "Mix", "topicName": "Mix".
2. SECOND SEPARATE BY CHAPTER: Within that Subject, set "chapterName" ONLY to an EXACT matching Chapter name from that Subject's chapters above. If the question fits the Subject but does NOT match any listed Chapter under it, set "chapterName": "Mix", "topicName": "Mix".
3. THIRD SEPARATE BY TOPIC: Within that Chapter, set "topicName" ONLY to an EXACT matching Topic name from that Chapter's topics above. If the question does NOT match any listed Topic under that Chapter, set "topicName": "Mix".
4. DO NOT SUGGEST OR INVENT NEW NAMES: NEVER invent new Subject, Chapter, or Topic names. Every question must either map strictly to one of the exact existing names above or use "Mix".`;
    } else if (isSingleSubjectMultiChapter) {
      topicSpreadingInstructions = `\n\nSELECTED SUBJECT HIERARCHY (STRICT EXISTING CHAPTER & TOPIC + "Mix" FALLBACK):
Below are the existing Chapters and Topics for Subject "${subjectName || dbSubjects[0]?.name || "Selected Subject"}":
${hierarchyLines.join("\n")}

CHAPTER -> TOPIC SEPARATION & "Mix" RULES (CRITICAL):
1. FIRST SEPARATE BY CHAPTER: Set "chapterName" ONLY to an EXACT matching Chapter name from the list above (and "subjectName": "${subjectName || dbSubjects[0]?.name || ""}"). If a question does NOT belong to any listed Chapter, set "chapterName": "Mix" and "topicName": "Mix".
2. SECOND SEPARATE BY TOPIC: Within that Chapter, set "topicName" ONLY to an EXACT matching Topic name from the list above. If a question does NOT belong to any listed Topic under that Chapter, set "topicName": "Mix".
3. DO NOT SUGGEST OR INVENT NEW NAMES: NEVER create new Chapter or Topic names outside the list above; use "Mix" for anything extra.`;
    } else {
      topicSpreadingInstructions = `\n\nSELECTED CHAPTER TOPICS (STRICT EXISTING TOPIC CLASSIFICATION + "Mix" FALLBACK):
Subject "${subjectName}", Chapter "${chapterName}":
${hierarchyLines.join("\n")}

TOPIC SPREADING & "Mix" RULES (CRITICAL):
1. Spread every extracted question across ONLY the listed Topics above using the EXACT "topicName" (with "subjectName": "${subjectName}", "chapterName": "${chapterName}").
2. If a question does NOT belong to any listed Topic above, set "topicName": "Mix".
3. DO NOT suggest or invent new Topic names outside the list above.`;
    }
  }

  return {
    provider,
    pType,
    isLocalSmallContext,
    selectedModel,
    token,
    chunkMaxTokens,
    boardName,
    standardName,
    subjectName,
    chapterName,
    contextStr,
    dbSubjects,
    dbChapters,
    allowedSubjectsMap,
    allowedChaptersBySub,
    allowedTopicsList,
    topicSpreadingInstructions,
    hasScopedHierarchyBase: dbSubjects.length > 0 || dbChapters.length > 0 || allowedTopicsList.length > 0,
    subjectId,
    chapterId,
  };
}

export function buildOutlinePromptAddonFromSummary(opts: {
  hasExistingHierarchy: boolean;
  outlineLines: string[];
  recentCachedQs: Array<{ cachedId: string; sub: string; chap: string; top: string; qNum?: string; langs: string[]; summary: string }>;
  totalCachedCount: number;
}): string {
  const { hasExistingHierarchy, outlineLines, recentCachedQs, totalCachedCount } = opts;
  let promptAddon = "";
  if (!hasExistingHierarchy && outlineLines.length > 0) {
    promptAddon += `\n\nALREADY EXTRACTED SYLLABUS FROM CACHED PREVIOUS BATCHES (MANDATORY REUSE):
Whenever a question belongs to one of these already-used Subjects, Chapters, or Topics, REUSE the EXACT name below instead of creating a slightly different or narrower topic name or different letter casing:
${outlineLines.join("\n")}`;
  } else if (hasExistingHierarchy) {
    promptAddon += `\n\nTOKEN-SAVING HIERARCHY RULE: Because the DB syllabus hierarchy is already provided, leave "chapters": [] and "topics": [] EMPTY in your JSON response (only set subjectName, chapterName, topicName on each question).`;
  }
  if (recentCachedQs.length > 0) {
    const cachedQuestionLines = recentCachedQs.map((cq) => {
      const qNumStr = cq.qNum ? ` Q#${cq.qNum}` : "";
      return `- [${cq.cachedId}] (${cq.sub} › ${cq.chap} › ${cq.top})${qNumStr} [${cq.langs.join(",")}]: ${cq.summary}`;
    });
    promptAddon += `\n\nPREVIOUS BATCH CACHE (${totalCachedCount} ALREADY-EXTRACTED — DO NOT REPEAT!):
1. If a question in this segment is the SAME question in the SAME language as one below, SKIP IT.
2. If it is a TRANSLATION in another language (e.g. Gujarati/Hindi) of a cached question below, set "sameAsCachedId": "<ID>" and "detectedLanguage": "<lang>" so it merges.
Recent Cached (last ${recentCachedQs.length}):
${cachedQuestionLines.join("\n")}`;
  }
  return promptAddon;
}

export function buildSegmentPrompts(opts: {
  chunkText: string;
  chunkIdx: number;
  totalChunks: number;
  setup: ResolvedExtractionSetup;
  mode: "full" | "curriculum" | "questions";
  customPrompt?: string;
  questionTypes: string[];
  imageRegistry: ImgEntry[];
  reusedOutlineNote?: string;
  directPdfPages?: { pageStart: number; pageEnd: number };
}): { systemPrompt: string; userPrompt: string } {
  const {
    chunkText,
    chunkIdx,
    totalChunks,
    setup,
    mode,
    customPrompt,
    questionTypes,
    imageRegistry,
    reusedOutlineNote = "",
    directPdfPages,
  } = opts;
  const hasImages = imageRegistry.length > 0;
  const chunkImages = hasImages
    ? directPdfPages
      ? imageRegistry
      : imageRegistry.filter(
          (img) =>
            (img.filename && chunkText.includes(img.filename)) ||
            (img.dataUrl && chunkText.includes(img.dataUrl))
        )
    : [];
  const chunkImageNames = chunkImages.map((i) => i.filename || i.label).filter(Boolean);
  const hasChunkImages = chunkImageNames.length > 0;
  const imageInstructions = hasChunkImages
    ? `\n\nFIGURE & DIAGRAM DETECTION — STRICT RULES:
This segment contains ${chunkImageNames.length} figure/diagram image(s): [${chunkImageNames.join(", ")}].
1. IGNORE FOOTER LOGOS & WATERMARKS: Do NOT attach publisher logos, app icons, QR codes, or header/footer watermarks (e.g. PW app logo, book icon) to any question. ONLY attach real educational diagrams: physics graphs, circuit diagrams, pulley setups, geometry figures, and coordinate axes.
2. MULTI-COLUMN & ADJACENT GRAPHS: If a question refers to a diagram or graph located in an adjacent column or top/bottom of the page, find the matching figure containing labels (such as points C, D, E, F) and attach that exact graph filename in "imageRef".
3. OPTION DIAGRAMS: If individual options have diagrams, attach "imageUrl" to that specific option in the "options" array.
4. If the question has a diagram, set "imageRef" to the EXACT image filename (e.g., "${chunkImageNames[0] || "image_0.png"}"). If it is purely text with NO diagram, omit "imageRef" (or set to null).`
    : "";
  const imageSchema = hasChunkImages
    ? `      "imageRef": "${chunkImageNames[0] || "image_0.png"}"`
    : "";

  const hasTypeFilter = Array.isArray(questionTypes) && questionTypes.length > 0;
  const typesFilterStr = hasTypeFilter
    ? `\n4. MANDATORY QUESTION TYPE FILTER: Extract ONLY questions of the following selected question types: [${questionTypes.join(", ")}]. Set "questionType" accurately for each question.`
    : "";
  const chunkHeaderNote = directPdfPages
    ? ` (PDF Pages ${directPdfPages.pageStart}–${directPdfPages.pageEnd}, Batch ${chunkIdx + 1} of ${totalChunks} — read the attached PDF pages visually and extract EVERY SINGLE distinct numbered question without skipping or stopping early)`
    : totalChunks > 1
    ? ` (Segment ${chunkIdx + 1} of ${totalChunks} — extract EVERY SINGLE question in this segment without skipping or stopping early)`
    : "";

  const directPdfDiagramInstructions = directPdfPages
    ? `\n\nDIRECT PDF VISUAL DIAGRAM & TABLE RULES (NO SEPARATE OCR):
- Read all text, numbers, formulas, figures, graphs, and tables directly from the attached PDF pages (${directPdfPages.pageStart}–${directPdfPages.pageEnd}).
- 2-COLUMN COMPLETE SWEEP: Many textbook pages have TWO columns. Scan the ENTIRE Left Column from top to bottom FIRST, then the ENTIRE Right Column from top to bottom, AND any header/footer boxes, Case-Based sub-questions (1, 2, 3 / (i), (ii), (iii)), Assertion-Reason blocks, or Numerical sections. Extract EVERY SINGLE question from top to bottom without skipping!
- Keep "explanation" empty ("") during this initial scan so ALL questions on dense pages fit inside JSON without output truncation (the Auto-Solve step fills full solutions right after).
- NEVER embed or repeat the (a)/(b)/(c)/(d) or (ક)/(ખ)/(ગ)/(ઘ) choices inside "question" — put ONLY the question stem (and Match tables if any) in "question", and put the 4 choices exclusively in "options" with normalized ids "A", "B", "C", "D" (and set "correctAnswer" to "A"|"B"|"C"|"D").
- If "imageRef" figures are NOT listed above and a question depends on a visual diagram/graph/circuit/geometry figure, recreate it cleanly as an inline print-friendly SVG inside "question" wrapped as <diagram type="svg"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">...</svg></diagram> using dark ink (#111827 / #1e293b) on a transparent/white background, OR a clean fenced monospace block for a simple 1D number line.
- For Match-the-Following or data tables, format them cleanly inside "question" using Markdown tables (| ... | ... |).`
    : `\n\nDIAGRAM & GRAPH PLACEHOLDER RULES:
- If the OCR text contains [Diagram: ...] notes (e.g. graphs, plots, circuits, number lines, geometry figures) and no cropped image filename in "imageRef" matches it, draw a clean, accurate print-friendly SVG inside "question" (or inside the corresponding option "text" when an option has [Diagram: ...]) wrapped as <diagram type="svg"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">...</svg></diagram> using dark ink (#111827 / #1e293b) on a transparent background so students can still see the graph/diagram clearly.
- NEVER embed or repeat the (a)/(b)/(c)/(d) or (ક)/(ખ)/(ગ)/(ઘ) choices inside "question" — put choices exclusively in "options" with ids "A", "B", "C", "D".`;

  const systemPrompt = `You are an elite educational AI parser and curriculum specialist.
Your job is to thoroughly analyze content extracted from educational documents and extract ALL structured Chapters, Topics, and Questions without omitting or repeating any question.
Target Context: ${setup.contextStr || "General Curriculum"}.

CRITICAL REQUIREMENTS:
1. EXHAUSTIVE EXTRACTION (ZERO DROPS): Extract EVERY SINGLE distinct numbered question present in the provided document text${chunkHeaderNote} across all sections (MCQs Corner, NCERT Exemplar, Exam Scorer, Case-Based, Assertion-Reason, Numerical, Match Following, etc.). NEVER sample, summarize, skip numbered items, or stop early. Every numbered question in this segment MUST appear as its own item in "questions".
2. PRESERVE ORIGINAL LANGUAGE IN QUESTION, OPTIONS & EXPLANATION: Keep the exact original language and script (e.g., Gujarati, Hindi, English) of each question, its options, AND its "explanation" verbatim. If a question is in Gujarati (or Hindi/Marathi/etc.), write "explanation" in that SAME language/script — NEVER write English explanations for regional-language questions. Only put alternate translations inside "translations".
3. BROAD SYLLABUS GROUPING & CANONICAL NAMES (CRITICAL):
   - Always format Subject names in clean Title Case (e.g., "Physics", "Chemistry", "Mathematics", "Biology" — NEVER mix "PHYSICS" and "Physics").
   - Group related questions into standard textbook/NCERT Chapters and **broad syllabus Topics** (typically 3–6 topics per chapter, 4–15+ questions sharing a topic).
   - NEVER invent a separate micro-topic per individual question (e.g., group "Mean" & "Mean of Discrete Data" together; group "Cardiac Cycle" & "Cardiac Cycle and Pacemaker" together under "Cardiac Cycle & Regulation"; group "C3 Pathway", "C4 Pathway", "Light Reaction" into major chapter sections like "Light Reaction" / "Calvin Cycle (C3 & C4)").
4. MULTILINGUAL / BILINGUAL SAME-QUESTION RULE (CRITICAL):
   - If the SAME question appears in multiple languages (e.g. English AND Gujarati/Hindi/Marathi side-by-side or sequentially), extract it as ONE single question object (NOT multiple duplicate questions!).
   - Put the English version in top-level "question", "options", "explanation", "correctAnswer", and put each alternate language under "translations": { "gu": { "question": "...", "options": [...], "explanation": "...", "correctAnswer": "..." } } (valid codes: "gu", "hi", "mr", "ta", "te", "bn", "kn", "ml", "pa", "ur", "en").
   - Always set "detectedLanguage" ("en", "gu", "hi", etc.) for the top-level text, "questionNumber" if printed (e.g. "12"), and "canonicalEnglishSummary" (concise 8–15 word English topic/concept + numbers/formula fingerprint).
   - If the current question matches an already-cached question from a previous batch in another language, set "sameAsCachedId" to its cached ID (e.g. "Q_12") so it attaches as a translation.
5. ANSWER & CONCISE EXPLANATION: Determine "correctAnswer" (e.g. "A", "B", "C", "D") and keep "explanation" very concise (1–2 crisp sentences during extraction, written in the SAME language/script as the question, or "" if unsolved so the next auto-solve step expands it cleanly without truncating this segment's JSON).
6. LaTeX MATH NOTATION: Preserve and format all mathematical equations, variables, and formulas using clean LaTeX ($...$ inline, $$...$$ block).
7. STRICT JSON-ONLY OUTPUT: Return exactly one valid JSON object matching the requested schema. Do not include Markdown fences, headings, introductions, conclusions, corrections, extraction notes, or any other text before or after the JSON. The first non-whitespace character must be '{' and the last non-whitespace character must be '}'. Use ordinary JSON delimiters and never Markdown-escape punctuation: do not write \\[, \\], \\_, or \\> as JSON syntax or text escapes. Inside strings, use only valid JSON escapes. Put any necessary caveats inside the relevant JSON field; never add prose outside the object.${typesFilterStr}${imageInstructions}${directPdfDiagramInstructions}${setup.topicSpreadingInstructions}${reusedOutlineNote}`;

  const docContentBlock = directPdfPages
    ? `Read the attached PDF pages directly (Pages ${directPdfPages.pageStart}–${directPdfPages.pageEnd}) — extract every question in its exact original script/language.`
    : `Document Content:\n"""\n${chunkText}\n"""`;

  let userPrompt = "";
  if (mode === "curriculum") {
    userPrompt = `Analyze the following document content${chunkHeaderNote} and extract all Chapters and Topics.

${docContentBlock}
${customPrompt ? `\nAdditional Instructions: ${customPrompt}\n` : ""}

Return a JSON object:
{
  "chapters": [
    { "name": "Chapter Name", "description": "Brief overview", "orderIndex": 1 }
  ],
  "topics": [
    { "name": "Topic Name", "description": "Topic overview", "chapterName": "Chapter Name" }
  ],
  "questions": []
}`;
  } else {
    userPrompt = `Analyze the following document content${chunkHeaderNote}, extract ALL Questions matching the requested question types, and SOLVE every single question to provide the correct answer and concise step-by-step solution.${hasTypeFilter ? `\n\nTARGET QUESTION TYPES TO EXTRACT: ${questionTypes.join(", ")}` : ""}

${docContentBlock}
${customPrompt ? `\nAdditional Instructions: ${customPrompt}\n` : ""}

Return a JSON object:
{
  "chapters": [
    { "name": "Chapter Name", "subjectName": "${setup.subjectName || "Subject Name"}", "description": "Overview", "orderIndex": 1 }
  ],
  "topics": [
    { "name": "Topic Name", "subjectName": "${setup.subjectName || "Subject Name"}", "chapterName": "Chapter Name", "description": "Overview" }
  ],
  "questions": [
    {
      "question": "Full question statement with LaTeX math notation",
      "questionType": "${hasTypeFilter ? questionTypes[0] : "single_choice"}",
      "difficulty": "medium",
      "correctAnswer": "A",
      "options": [
        { "id": "A", "text": "Option A text", "imageUrl": null },
        { "id": "B", "text": "Option B text", "imageUrl": null },
        { "id": "C", "text": "Option C text", "imageUrl": null },
        { "id": "D", "text": "Option D text", "imageUrl": null }
      ],
      "explanation": "Concise step-by-step solution and mathematical reasoning",
      "marks": 4,
      "subjectName": "${setup.subjectName || "Subject Name"}",
      "chapterName": "${setup.chapterName || "Chapter Name"}",
      "topicName": "Topic Name",
      "detectedLanguage": "en",
      "questionNumber": "1",
      "canonicalEnglishSummary": "Brief English concept + key numbers/equations",
      "sameAsCachedId": null,
      "translations": {}${hasChunkImages ? `,\n${imageSchema}` : ""}
    }
  ]
}`;
  }

  userPrompt += `\n\nFINAL OUTPUT RULE: Output only the JSON object shown by the schema. Do not add Markdown, a preface, a summary, corrections, extraction notes, or any text after the final closing brace. Use literal {, }, [, and ] characters for JSON structure, without Markdown backslash escaping.`;
  return { systemPrompt, userPrompt };
}

export async function runSingleSegmentWithBisect(opts: {
  segmentText: string;
  chunkIdx: number;
  totalChunks: number;
  setup: ResolvedExtractionSetup;
  mode: "full" | "curriculum" | "questions";
  customPrompt?: string;
  questionTypes: string[];
  imageRegistry: ImgEntry[];
  reusedOutlineNote?: string;
  timeoutMs?: number;
  splitDepth?: number;
  shouldCancel?: () => boolean;
  reqLog?: any;
}): Promise<{ chapters: any[]; topics: any[]; questions: any[]; promptTokens: number; completionTokens: number; rawPreview?: string }> {
  const {
    segmentText,
    chunkIdx,
    totalChunks,
    setup,
    mode,
    customPrompt,
    questionTypes,
    imageRegistry,
    reusedOutlineNote,
    timeoutMs,
    splitDepth = 0,
    shouldCancel,
    reqLog,
  } = opts;

  if (shouldCancel?.()) {
    throw new Error("Extraction cancelled by user.");
  }

  const { systemPrompt, userPrompt } = buildSegmentPrompts({
    chunkText: segmentText,
    chunkIdx,
    totalChunks,
    setup,
    mode,
    customPrompt,
    questionTypes,
    imageRegistry,
    reusedOutlineNote,
  });

  try {
    const aiResult = await callAIWithTokens(
      setup.token,
      setup.selectedModel,
      setup.pType,
      systemPrompt,
      userPrompt,
      0.2,
      setup.chunkMaxTokens,
      true,
      setup.provider.baseUrl,
      timeoutMs
    );

    if (setup.pType === "gemini" && (aiResult.finishReason === "max_tokens" || aiResult.finishReason === "length")) {
      throw new Error("[truncated] Gemini output hit token limit.");
    }

    const parsed = parseAiJsonResult(aiResult.content);
    const rawPreview = String(aiResult.content || "").replace(/\s+/g, " ").trim().slice(0, 700);
    return {
      chapters: Array.isArray(parsed.chapters) ? parsed.chapters : [],
      topics: Array.isArray(parsed.topics) ? parsed.topics : [],
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      promptTokens: aiResult.promptTokens || 0,
      completionTokens: aiResult.completionTokens || 0,
      rawPreview,
    };
  } catch (segErr: any) {
    if (shouldCancel?.()) {
      throw new Error("Extraction cancelled by user.");
    }
    const errMsg = String(segErr?.message || "");
    const isOutputOrParseIssue =
      errMsg.includes("[truncated]") ||
      errMsg.includes("JSON") ||
      errMsg.includes("parseJSON") ||
      errMsg.includes("SyntaxError");

    if (isOutputOrParseIssue && segmentText.length > 1100 && splitDepth < 3) {
      const mid = Math.floor(segmentText.length / 2);
      let splitAt = segmentText.indexOf("\n\n", mid);
      if (splitAt === -1 || splitAt > segmentText.length * 0.8) {
        splitAt = segmentText.lastIndexOf("\n\n", mid);
      }
      if (splitAt === -1 || splitAt < segmentText.length * 0.2) {
        splitAt = segmentText.indexOf("\n", mid);
      }
      if (splitAt === -1 || splitAt < segmentText.length * 0.2) {
        splitAt = mid;
      }
      const leftPart = segmentText.slice(0, splitAt).trim();
      const rightPart = segmentText.slice(splitAt).trim();
      if (leftPart && rightPart) {
        reqLog?.warn?.(
          { chunkIdx, splitDepth, len: segmentText.length, errMsg },
          "Bisecting dense PDF segment after truncation/JSON error"
        );
        const [leftRes, rightRes] = setup.isLocalSmallContext
          ? [
              await runSingleSegmentWithBisect({ ...opts, segmentText: leftPart, splitDepth: splitDepth + 1 }),
              await runSingleSegmentWithBisect({ ...opts, segmentText: rightPart, splitDepth: splitDepth + 1 }),
            ]
          : await Promise.all([
              runSingleSegmentWithBisect({ ...opts, segmentText: leftPart, splitDepth: splitDepth + 1 }),
              runSingleSegmentWithBisect({ ...opts, segmentText: rightPart, splitDepth: splitDepth + 1 }),
            ]);
        return {
          chapters: [...leftRes.chapters, ...rightRes.chapters],
          topics: [...leftRes.topics, ...rightRes.topics],
          questions: [...leftRes.questions, ...rightRes.questions],
          promptTokens: leftRes.promptTokens + rightRes.promptTokens,
          completionTokens: leftRes.completionTokens + rightRes.completionTokens,
          rawPreview: [leftRes.rawPreview, rightRes.rawPreview].filter(Boolean).join(" | ").slice(0, 700),
        };
      }
    }
    throw segErr;
  }
}

export function scopeAndNormalizeSegmentQuestions(opts: {
  rawQuestions: any[];
  setup: ResolvedExtractionSetup;
  mode: "full" | "curriculum" | "questions";
  imageRegistry: ImgEntry[];
  seenSubjectNames?: Map<string, string>;
}): any[] {
  const { rawQuestions, setup, mode, imageRegistry, seenSubjectNames } = opts;
  const hasScopedHierarchy = setup.hasScopedHierarchyBase && mode !== "curriculum";
  const hasImages = imageRegistry.length > 0;
  const canonicalChapMap = new Map<string, string>();
  const canonicalTopicMap = new Map<string, string>();

  const canonChapter = (sub: string | undefined, chap: string | undefined): string => {
    const c = String(chap || "").trim();
    if (!c) return "";
    if (c.toLowerCase() === "mix") return "Mix";
    const key = `${(sub || "").toLowerCase()}::${c.toLowerCase()}`;
    if (canonicalChapMap.has(key)) return canonicalChapMap.get(key)!;
    canonicalChapMap.set(key, c);
    return c;
  };
  const canonTopic = (sub: string | undefined, chap: string | undefined, top: string | undefined): string => {
    const t = String(top || "").trim();
    if (!t) return "";
    if (t.toLowerCase() === "mix") return "Mix";
    const key = `${(sub || "").toLowerCase()}::${(chap || "").toLowerCase()}::${t.toLowerCase()}`;
    if (canonicalTopicMap.has(key)) return canonicalTopicMap.get(key)!;
    canonicalTopicMap.set(key, t);
    return t;
  };

  return rawQuestions
    .map((q: any) => {
      const qText = String(q?.question || q?.questionText || "").trim();
      if (!qText) return null;
      const inLang = normalizeLangCode(q.detectedLanguage, qText);

      const cleanedTrans: Record<string, any> = {};
      if (q.translations && typeof q.translations === "object") {
        for (const [k, v] of Object.entries(q.translations)) {
          const iso = normalizeLangCode(k, (v as any)?.question);
          if (!v || typeof v !== "object" || !(v as any).question || iso === inLang) continue;
          cleanedTrans[iso] = {
            question: String((v as any).question).trim(),
            options: normalizeOptionsArray((v as any).options),
            explanation: String((v as any).explanation || "").trim(),
            correctAnswer: (v as any).correctAnswer != null ? String((v as any).correctAnswer).trim() : undefined,
          };
        }
      }

      const options = normalizeOptionsArray(q.options);
      const rawDiff = String(q.difficulty || "medium").toLowerCase();
      const difficulty = rawDiff.includes("easy") ? "easy" : rawDiff.includes("hard") ? "hard" : "medium";
      const difficultyScore = difficulty === "easy" ? 3 : difficulty === "hard" ? 8 : 5;
      const questionType = String(q.questionType || (options && options.length > 0 ? "single_choice" : "subjective"))
        .replace(/\\_/g, "_");

      let imageUrl = q.imageUrl || undefined;
      if (q.imageRef && hasImages) {
        const cleanRef = getImageBasename(String(q.imageRef));
        const matched = imageRegistry.find(
          (img) => img.filename === cleanRef || img.label.toLowerCase() === cleanRef.toLowerCase()
        );
        if (matched) {
          imageUrl = matched.dataUrl;
        }
      }

      const rawSubjectName = normalizeCanonicalSubjectWithMap(q.subjectName || setup.subjectName, setup.allowedSubjectsMap, seenSubjectNames) || undefined;
      const rawChapterName = canonChapter(rawSubjectName, q.chapterName || setup.chapterName) || undefined;
      const rawTopicName = canonTopic(rawSubjectName, rawChapterName, q.topicName) || undefined;

      let resolvedSubjectName = rawSubjectName;
      let resolvedChapterName = rawChapterName;
      let resolvedTopicName = rawTopicName;

      if (hasScopedHierarchy) {
        const normSub = String(resolvedSubjectName || "").trim().toLowerCase();
        const normChap = String(resolvedChapterName || "").trim().toLowerCase();
        const normTop = String(resolvedTopicName || "").trim().toLowerCase();

        if (setup.subjectId) {
          resolvedSubjectName = setup.subjectName || setup.dbSubjects[0]?.name || "Mix";
        } else {
          let matchedSub = normSub && normSub !== "mix" ? setup.allowedSubjectsMap.get(normSub) : undefined;
          if (!matchedSub && normChap && normChap !== "mix") {
            const chapMatches = setup.dbChapters.filter((c) => c.name.toLowerCase() === normChap);
            if (chapMatches.length === 1) matchedSub = chapMatches[0]!.subjectName;
          }
          if (!matchedSub && normTop && normTop !== "mix") {
            const topMatches = setup.allowedTopicsList.filter((t) => t.name.toLowerCase() === normTop);
            if (topMatches.length === 1) matchedSub = topMatches[0]!.subjectName;
          }
          resolvedSubjectName = matchedSub || "Mix";
        }

        if (resolvedSubjectName === "Mix") {
          resolvedChapterName = "Mix";
          resolvedTopicName = "Mix";
        } else if (setup.chapterId) {
          resolvedChapterName = setup.chapterName || setup.dbChapters[0]?.name || "Mix";
          const scopedTopics = setup.allowedTopicsList.filter(
            (t) =>
              t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() &&
              t.chapterName.toLowerCase() === resolvedChapterName!.toLowerCase()
          );
          const matchedTopic = normTop && normTop !== "mix"
            ? scopedTopics.find((t) => t.name.toLowerCase() === normTop)
            : undefined;
          resolvedTopicName = matchedTopic ? matchedTopic.name : "Mix";
        } else {
          const subChapMap = setup.allowedChaptersBySub.get(resolvedSubjectName.toLowerCase());
          let matchedChap = normChap && normChap !== "mix" ? subChapMap?.get(normChap) : undefined;
          if (!matchedChap && normTop && normTop !== "mix") {
            const topMatchesInSub = setup.allowedTopicsList.filter(
              (t) => t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() && t.name.toLowerCase() === normTop
            );
            if (topMatchesInSub.length === 1) matchedChap = topMatchesInSub[0]!.chapterName;
          }
          if (!matchedChap) {
            resolvedChapterName = "Mix";
            resolvedTopicName = "Mix";
          } else {
            resolvedChapterName = matchedChap;
            const scopedTopics = setup.allowedTopicsList.filter(
              (t) =>
                t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() &&
                t.chapterName.toLowerCase() === matchedChap!.toLowerCase()
            );
            const matchedTopic = normTop && normTop !== "mix"
              ? scopedTopics.find((t) => t.name.toLowerCase() === normTop)
              : undefined;
            resolvedTopicName = matchedTopic ? matchedTopic.name : "Mix";
          }
        }
      }

      return {
        question: qText,
        questionType,
        difficulty,
        difficultyScore,
        correctAnswer: q.correctAnswer != null ? String(q.correctAnswer).trim() : undefined,
        options,
        explanation: q.explanation ? String(q.explanation).trim() : "",
        marks: typeof q.marks === "number" ? q.marks : 4,
        subjectName: resolvedSubjectName,
        chapterName: resolvedChapterName,
        topicName: resolvedTopicName,
        imageUrl,
        imageRef: q.imageRef ? String(q.imageRef) : undefined,
        translations: Object.keys(cleanedTrans).length > 0 ? cleanedTrans : undefined,
        detectedLanguage: inLang,
        questionNumber: q.questionNumber ? String(q.questionNumber) : undefined,
        canonicalEnglishSummary: q.canonicalEnglishSummary ? String(q.canonicalEnglishSummary) : undefined,
        sameAsCachedId: q.sameAsCachedId ? String(q.sameAsCachedId) : undefined,
      };
    })
    .filter(Boolean);
}

async function saveExtractionJobSnapshot(job: AiExtractionJob, includePartialInFirestore = false): Promise<void> {
  try {
    const payload: Record<string, any> = {
      id: job.id,
      status: job.status,
      progress: job.progress,
      statusText: job.statusText,
      createdAt: job.createdAt,
      updatedAt: Date.now(),
      cancelled: job.cancelled === true,
      questionsCount: job.questionsCount ?? job.result?.questions?.length ?? job.partialResult?.questions?.length ?? 0,
      promptTokens: job.promptTokens ?? 0,
      completionTokens: job.completionTokens ?? 0,
      cacheSessionDir: job.cacheSessionDir || null,
      error: job.error || null,
    };

    const candidateResult = job.result || (includePartialInFirestore ? job.partialResult : undefined);
    if (candidateResult) {
      const serialized = JSON.stringify(candidateResult);
      // Keep well below Firestore's 1MB single-document limit
      if (Buffer.byteLength(serialized, "utf8") < 850_000) {
        if (job.result) payload.result = candidateResult;
        else payload.partialResult = candidateResult;
      }
    }

    await firestore.collection("aiExtractionJobs").doc(job.id).set(payload, { merge: true });
  } catch {
    // Non-fatal fallback; in-memory and disk cache still remain authoritative
  }
}

// Clean up stale jobs & plan cache entries after 6 hours
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of aiExtractionJobs.entries()) {
    if (now - job.createdAt > 21600000) {
      aiExtractionJobs.delete(id);
    }
  }
  for (const [planId, entry] of extractionPlanCache.entries()) {
    if (now - entry.createdAt > 21600000) {
      extractionPlanCache.delete(planId);
    }
  }
}, 600000);

export interface SubjectTopicEntry {
  id: number;
  name: string;
  chapterId: number;
  chapterName: string;
  subjectId: number;
  subjectName: string;
}

export interface ScopedChapterEntry {
  id: number;
  name: string;
  orderIndex: number;
  subjectId: number;
  subjectName: string;
}

export interface ScopedSubjectEntry {
  id: number;
  name: string;
}

export async function loadHierarchyForScope(scope: {
  standardId?: number | string;
  subjectId?: number | string;
  chapterId?: number | string;
}): Promise<{
  subjects: ScopedSubjectEntry[];
  chapters: ScopedChapterEntry[];
  topics: SubjectTopicEntry[];
}> {
  const { standardId, subjectId, chapterId } = scope;
  const subjects: ScopedSubjectEntry[] = [];

  if (subjectId) {
    const sDoc = await firestore.collection("subjects").doc(String(subjectId)).get();
    if (sDoc.exists) {
      const d = sDoc.data() as any;
      const name = String(d?.name || "").trim();
      if (name) subjects.push({ id: Number(d?.id ?? sDoc.id), name });
    }
  } else if (standardId) {
    const numStd = Number(standardId);
    const [numSnap, strSnap] = await Promise.all([
      !isNaN(numStd)
        ? firestore.collection("subjects").where("standardId", "==", numStd).get()
        : Promise.resolve(null),
      firestore.collection("subjects").where("standardId", "==", String(standardId)).get(),
    ]);
    const seenSubIds = new Set<number>();
    for (const snap of [numSnap, strSnap]) {
      if (!snap) continue;
      snap.docs.forEach((d) => {
        const data = d.data() as any;
        const id = Number(data.id ?? d.id);
        const name = String(data.name || "").trim();
        if (name && !seenSubIds.has(id)) {
          seenSubIds.add(id);
          subjects.push({ id, name });
        }
      });
    }
    subjects.sort((a, b) => a.name.localeCompare(b.name));
  }

  if (subjects.length === 0) {
    return { subjects: [], chapters: [], topics: [] };
  }

  const subNameById = new Map<number, string>(subjects.map((s) => [s.id, s.name]));
  const chapters: ScopedChapterEntry[] = [];

  if (chapterId) {
    const cDoc = await firestore.collection("chapters").doc(String(chapterId)).get();
    if (cDoc.exists) {
      const d = cDoc.data() as any;
      const name = String(d?.name || "").trim();
      const sId = Number(d?.subjectId ?? subjectId ?? 0);
      if (name) {
        chapters.push({
          id: Number(d?.id ?? cDoc.id),
          name,
          orderIndex: typeof d?.orderIndex === "number" ? d.orderIndex : 999,
          subjectId: sId,
          subjectName: subNameById.get(sId) || subjects[0]?.name || "General",
        });
      }
    }
  } else {
    const subIds = subjects.map((s) => s.id);
    for (let i = 0; i < subIds.length; i += 30) {
      const chunk = subIds.slice(i, i + 30);
      const chapSnap = await firestore.collection("chapters").where("subjectId", "in", chunk).get();
      chapSnap.docs.forEach((d) => {
        const data = d.data() as any;
        const name = String(data.name || "").trim();
        const sId = Number(data.subjectId);
        if (!name) return;
        chapters.push({
          id: Number(data.id ?? d.id),
          name,
          orderIndex: typeof data.orderIndex === "number" ? data.orderIndex : 999,
          subjectId: sId,
          subjectName: subNameById.get(sId) || "General",
        });
      });
    }
    chapters.sort((a, b) => a.subjectName.localeCompare(b.subjectName) || a.orderIndex - b.orderIndex || a.name.localeCompare(b.name));
  }

  if (chapters.length === 0) {
    return { subjects, chapters: [], topics: [] };
  }

  const chapById = new Map<number, ScopedChapterEntry>(chapters.map((c) => [c.id, c]));
  const chapIds = chapters.map((c) => c.id);
  const topics: SubjectTopicEntry[] = [];

  for (let i = 0; i < chapIds.length; i += 30) {
    const chunk = chapIds.slice(i, i + 30);
    const topSnap = await firestore.collection("topics").where("chapterId", "in", chunk).get();
    topSnap.docs.forEach((d) => {
      const data = d.data() as any;
      const name = String(data.name || "").trim();
      const cId = Number(data.chapterId);
      const chap = chapById.get(cId);
      if (!name || !chap) return;
      topics.push({
        id: Number(data.id ?? d.id),
        name,
        chapterId: cId,
        chapterName: chap.name,
        subjectId: chap.subjectId,
        subjectName: chap.subjectName,
      });
    });
  }

  topics.sort(
    (a, b) =>
      a.subjectName.localeCompare(b.subjectName) ||
      a.chapterName.localeCompare(b.chapterName) ||
      a.name.localeCompare(b.name)
  );
  return { subjects, chapters, topics };
}

router.get("/ai/subject-topics", requireAuth, async (req, res) => {
  try {
    const standardId = req.query.standardId as string | undefined;
    const subjectId = req.query.subjectId as string | undefined;
    const chapterId = req.query.chapterId as string | undefined;
    if (!subjectId && !standardId) {
      return res.status(400).json({ error: "standardId or subjectId is required" });
    }
    const data = await loadHierarchyForScope({ standardId, subjectId, chapterId });
    res.json(data);
  } catch (err: any) {
    req.log.error({ err }, "Load subject topics error");
    res.status(500).json({ error: err.message || "Failed to load subject topics" });
  }
});

export async function executeAiExtraction(params: {
  text: string;
  htmlContent?: string;
  mode?: "full" | "curriculum" | "questions";
  boardId?: number;
  standardId?: number;
  subjectId?: number;
  chapterId?: number;
  subjectTopics?: Array<{ name: string; chapterName?: string; subjectName?: string }>;
  providerId?: number;
  model?: string;
  customPrompt?: string;
  questionTypes?: string[];
  onProgress?: (progress: number, statusText: string, meta?: { questionsCount?: number; promptTokens?: number; completionTokens?: number; cacheSessionDir?: string }) => void;
  onPartialResult?: (partial: { chapters: ExtractedChapter[]; topics: ExtractedTopic[]; questions: ExtractedQuestion[]; summary: any }) => void;
  shouldCancel?: () => boolean;
  reqLog?: any;
}): Promise<{ chapters: ExtractedChapter[]; topics: ExtractedTopic[]; questions: ExtractedQuestion[]; summary: any }> {
  const {
    text,
    htmlContent,
    mode = "full",
    boardId,
    standardId,
    subjectId,
    chapterId,
    subjectTopics: passedSubjectTopics = [],
    providerId,
    model,
    customPrompt,
    questionTypes = [],
    onProgress,
    onPartialResult,
    shouldCancel,
    reqLog,
  } = params;

  if (!boardId || !standardId) {
    throw new Error("Board and Standard are required for PDF extraction.");
  }

  onProgress?.(15, "Connecting to AI Provider & Loading Curriculum Hierarchy...");

  const hasTextContent = text && typeof text === "string" && text.trim().length > 0;
  const hasHtmlContent = htmlContent && typeof htmlContent === "string" && htmlContent.trim().length > 0;
  if (!hasTextContent && !hasHtmlContent) {
    throw new Error("Text content or HTML content is required for extraction");
  }

  let providerDoc: any = null;
  if (providerId) {
    const pDoc = await firestore.collection("aiProviders").doc(String(providerId)).get();
    if (pDoc.exists) providerDoc = pDoc;
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").where("isActive", "==", true).limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }
  if (!providerDoc) {
    const snap = await firestore.collection("aiProviders").limit(1).get();
    if (!snap.empty) providerDoc = snap.docs[0];
  }

  if (!providerDoc) {
    throw new Error("No AI Providers found in the system. Please configure an AI Provider in settings first.");
  }

  const provider = providerDoc.data() as any;
  const selectedModel = model || provider.defaultModel || provider.availableModels?.[0] || "gemini-2.0-flash";
  const rawToken = provider.encryptedToken ? simpleDecrypt(provider.encryptedToken) : provider.apiKey || provider.accessToken || "";
  const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");

  if (!token && provider.providerType !== "local_stealth" && provider.providerType !== "browser_web" && provider.providerType !== "custom_local") {
    throw new Error(`The AI provider "${provider.name || "Selected"}" does not have a valid API key configured.`);
  }

  // Contextual hierarchy
  let boardName = "";
  let standardName = "";
  let subjectName = "";
  let chapterName = "";

  if (chapterId) {
    const cDoc = await firestore.collection("chapters").doc(String(chapterId)).get();
    if (cDoc.exists) chapterName = cDoc.data()?.name || "";
  }
  if (subjectId) {
    const sDoc = await firestore.collection("subjects").doc(String(subjectId)).get();
    if (sDoc.exists) subjectName = sDoc.data()?.name || "";
  }
  if (standardId) {
    const stDoc = await firestore.collection("standards").doc(String(standardId)).get();
    if (stDoc.exists) standardName = stDoc.data()?.name || "";
  }
  if (boardId) {
    const bDoc = await firestore.collection("boards").doc(String(boardId)).get();
    if (bDoc.exists) boardName = bDoc.data()?.name || "";
  }

  const contextStr = [
    boardName ? `Board: ${boardName}` : "",
    standardName ? `Grade/Standard: ${standardName}` : "",
    subjectName ? `Subject: ${subjectName}` : "Subject: Multi-Subject (All Subjects in Standard)",
    chapterName ? `Chapter: ${chapterName}` : "",
  ].filter(Boolean).join(", ");

  // Load scoped Subject -> Chapter -> Topic hierarchy for hierarchical separation
  const { subjects: dbSubjects, chapters: dbChapters, topics: dbTopics } = await loadHierarchyForScope({
    standardId,
    subjectId,
    chapterId,
  });

  const allowedSubjectsMap = new Map<string, string>();
  for (const s of dbSubjects) {
    allowedSubjectsMap.set(s.name.toLowerCase(), s.name);
  }

  const allowedChaptersBySub = new Map<string, Map<string, string>>();
  for (const c of dbChapters) {
    const sKey = c.subjectName.toLowerCase();
    if (!allowedChaptersBySub.has(sKey)) allowedChaptersBySub.set(sKey, new Map());
    allowedChaptersBySub.get(sKey)!.set(c.name.toLowerCase(), c.name);
    if (!allowedSubjectsMap.has(sKey)) allowedSubjectsMap.set(sKey, c.subjectName);
  }

  type CanonicalTopic = { name: string; chapterName: string; subjectName: string };
  const allowedTopicsList: CanonicalTopic[] = [];
  const seenTopicKey = new Set<string>();
  const addCanonicalTopic = (t: CanonicalTopic) => {
    const key = `${t.subjectName.toLowerCase()}::${t.chapterName.toLowerCase()}::${t.name.toLowerCase()}`;
    if (!seenTopicKey.has(key)) {
      seenTopicKey.add(key);
      allowedTopicsList.push(t);
    }
  };
  for (const t of dbTopics) {
    addCanonicalTopic({ name: t.name, chapterName: t.chapterName, subjectName: t.subjectName });
  }
  for (const t of passedSubjectTopics) {
    const tName = String(t?.name || "").trim();
    if (!tName) continue;
    const sName = String(t?.subjectName || subjectName || dbSubjects[0]?.name || "General").trim();
    const cName = String(t?.chapterName || chapterName || dbChapters[0]?.name || "General").trim();
    addCanonicalTopic({ name: tName, chapterName: cName, subjectName: sName });
  }

  let topicSpreadingInstructions = "";
  const isMultiSubjectMode = !subjectId;
  const isSingleSubjectMultiChapter = Boolean(subjectId && !chapterId);

  if ((dbSubjects.length > 0 || dbChapters.length > 0 || allowedTopicsList.length > 0) && mode !== "curriculum") {
    // Build hierarchical outline: Subject -> Chapter -> [Topics]
    const tree = new Map<string, Map<string, string[]>>();
    for (const s of dbSubjects) {
      if (!tree.has(s.name)) tree.set(s.name, new Map());
    }
    for (const c of dbChapters) {
      if (!tree.has(c.subjectName)) tree.set(c.subjectName, new Map());
      if (!tree.get(c.subjectName)!.has(c.name)) tree.get(c.subjectName)!.set(c.name, []);
    }
    for (const t of allowedTopicsList) {
      if (!tree.has(t.subjectName)) tree.set(t.subjectName, new Map());
      if (!tree.get(t.subjectName)!.has(t.chapterName)) tree.get(t.subjectName)!.set(t.chapterName, []);
      tree.get(t.subjectName)!.get(t.chapterName)!.push(t.name);
    }

    const hierarchyLines: string[] = [];
    for (const [sub, chapMap] of tree.entries()) {
      hierarchyLines.push(`Subject "${sub}":`);
      if (chapMap.size === 0) {
        hierarchyLines.push(`  (No chapters configured yet)`);
      } else {
        for (const [chap, tops] of chapMap.entries()) {
          hierarchyLines.push(
            tops.length > 0
              ? `  - Chapter "${chap}": ${tops.map((n) => `"${n}"`).join(", ")}`
              : `  - Chapter "${chap}": (No topics configured yet)`
          );
        }
      }
    }

    if (isMultiSubjectMode) {
      topicSpreadingInstructions = `\n\nMULTI-SUBJECT CURRICULUM HIERARCHY (STRICT EXISTING SYLLABUS + "Mix" FALLBACK):
Below are ALL existing Subjects, Chapters, and Topics configured for "${standardName || "Selected Standard"}":
${hierarchyLines.join("\n")}

HIERARCHICAL SEPARATION & "Mix" RULES (CRITICAL):
1. FIRST SEPARATE BY SUBJECT: Set "subjectName" ONLY to an EXACT matching Subject name from the list above. If a question does NOT belong to any listed Subject, set "subjectName": "Mix", "chapterName": "Mix", "topicName": "Mix".
2. SECOND SEPARATE BY CHAPTER: Within that Subject, set "chapterName" ONLY to an EXACT matching Chapter name from that Subject's chapters above. If the question fits the Subject but does NOT match any listed Chapter under it, set "chapterName": "Mix", "topicName": "Mix".
3. THIRD SEPARATE BY TOPIC: Within that Chapter, set "topicName" ONLY to an EXACT matching Topic name from that Chapter's topics above. If the question does NOT match any listed Topic under that Chapter, set "topicName": "Mix".
4. DO NOT SUGGEST OR INVENT NEW NAMES: NEVER invent new Subject, Chapter, or Topic names. Every question must either map strictly to one of the exact existing names above or use "Mix".`;
    } else if (isSingleSubjectMultiChapter) {
      topicSpreadingInstructions = `\n\nSELECTED SUBJECT HIERARCHY (STRICT EXISTING CHAPTER & TOPIC + "Mix" FALLBACK):
Below are the existing Chapters and Topics for Subject "${subjectName || dbSubjects[0]?.name || "Selected Subject"}":
${hierarchyLines.join("\n")}

CHAPTER -> TOPIC SEPARATION & "Mix" RULES (CRITICAL):
1. FIRST SEPARATE BY CHAPTER: Set "chapterName" ONLY to an EXACT matching Chapter name from the list above (and "subjectName": "${subjectName || dbSubjects[0]?.name || ""}"). If a question does NOT belong to any listed Chapter, set "chapterName": "Mix" and "topicName": "Mix".
2. SECOND SEPARATE BY TOPIC: Within that Chapter, set "topicName" ONLY to an EXACT matching Topic name from the list above. If a question does NOT belong to any listed Topic under that Chapter, set "topicName": "Mix".
3. DO NOT SUGGEST OR INVENT NEW NAMES: NEVER create new Chapter or Topic names outside the list above; use "Mix" for anything extra.`;
    } else {
      topicSpreadingInstructions = `\n\nSELECTED CHAPTER TOPICS (STRICT EXISTING TOPIC CLASSIFICATION + "Mix" FALLBACK):
Subject "${subjectName}", Chapter "${chapterName}":
${hierarchyLines.join("\n")}

TOPIC SPREADING & "Mix" RULES (CRITICAL):
1. Spread every extracted question across ONLY the listed Topics above using the EXACT "topicName" (with "subjectName": "${subjectName}", "chapterName": "${chapterName}").
2. If a question does NOT belong to any listed Topic above, set "topicName": "Mix".
3. DO NOT suggest or invent new Topic names outside the list above.`;
    }
  }

  const hasTypeFilter = Array.isArray(questionTypes) && questionTypes.length > 0;
  const typesFilterStr = hasTypeFilter
    ? `\n4. MANDATORY QUESTION TYPE FILTER: Extract ONLY questions of the following selected question types: [${questionTypes.join(", ")}]. Set "questionType" accurately for each question.`
    : "";

  const rawSourceText = hasTextContent
    ? text.trim()
    : (hasHtmlContent ? cleanMathpixHtml(htmlContent!) : "");

  // Build Image Registry from Markdown text or HTML
  interface LocalImgEntry { label: string; filename: string; dataUrl: string; isUrl: boolean; }
  const imageRegistry: LocalImgEntry[] = [];

  const getBasename = (str: string): string => {
    if (!str) return "";
    const clean = str.split("?")[0].split("#")[0].trim();
    const parts = clean.split(/[/\\]/);
    return parts[parts.length - 1] || clean;
  };

  if (rawSourceText) {
    const mdImgRe = /!\[(.*?)\]\((.*?)\)/g;
    let mdm: RegExpExecArray | null;
    while ((mdm = mdImgRe.exec(rawSourceText)) !== null) {
      const src = mdm[2].trim();
      const fname = getBasename(src);
      if (src && !imageRegistry.some(i => i.dataUrl === src || (fname && i.filename === fname))) {
        const label = fname || `IMAGE_${imageRegistry.length + 1}`;
        imageRegistry.push({ label, filename: fname, dataUrl: src, isUrl: src.startsWith("http") });
      }
    }

    const apiFileRe = /\/api\/files\/[^\s"')\]]+/g;
    let afm: RegExpExecArray | null;
    while ((afm = apiFileRe.exec(rawSourceText)) !== null) {
      const src = afm[0].trim();
      const fname = getBasename(src);
      if (src && !imageRegistry.some(i => i.dataUrl === src || (fname && i.filename === fname))) {
        const label = fname || `IMAGE_${imageRegistry.length + 1}`;
        imageRegistry.push({ label, filename: fname, dataUrl: src, isUrl: src.startsWith("http") });
      }
    }
  }

  const hasImages = imageRegistry.length > 0;
  const availableImageNames = imageRegistry.map(i => i.filename || i.label).filter(Boolean);

  // Split large multi-page documents into manageable chunks so every question fits within output token limits
  const splitTextIntoChunks = (input: string, targetChars: number): string[] => {
    if (input.length <= targetChars) return [input];

    // Prefer splitting at page markers when present, grouping whole pages up to targetChars
    const pageBreakRe = /(?=(?:<!--\s*page\s*\d+\s*-->|(?:^|\n)(?:#+\s*Page\s+\d+|---\s*Page\s+\d+)))/gi;
    const rawSegments = input.split(pageBreakRe).filter((s) => s.trim().length > 0);

    const chunks: string[] = [];
    const pushSplitByParagraph = (segment: string) => {
      let remaining = segment.trim();
      while (remaining.length > targetChars) {
        let splitIdx = remaining.lastIndexOf("\n\n", targetChars);
        if (splitIdx < targetChars * 0.45) {
          splitIdx = remaining.lastIndexOf("\n", targetChars);
        }
        if (splitIdx < targetChars * 0.45) {
          splitIdx = targetChars;
        }
        const piece = remaining.slice(0, splitIdx).trim();
        if (piece) chunks.push(piece);
        remaining = remaining.slice(splitIdx).trim();
      }
      if (remaining) chunks.push(remaining);
    };

    if (rawSegments.length > 1) {
      let current = "";
      for (const seg of rawSegments) {
        if (seg.length > targetChars) {
          if (current.trim()) {
            chunks.push(current.trim());
            current = "";
          }
          pushSplitByParagraph(seg);
        } else if (current.length + seg.length + 2 > targetChars && current.trim()) {
          chunks.push(current.trim());
          current = seg;
        } else {
          current += (current ? "\n\n" : "") + seg;
        }
      }
      if (current.trim()) chunks.push(current.trim());
    } else {
      pushSplitByParagraph(input);
    }

    return chunks.length > 0 ? chunks : [input];
  };

  const isCloudFunction = Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET);
  const pType = provider.providerType || "gemini";
  const isLocalSmallContext = pType === "custom_local" || pType === "local_stealth" || pType === "browser_web";
  const targetChunkChars = mode === "curriculum" ? 24000 : (isLocalSmallContext ? 5500 : 10000);
  const waveConcurrency = isLocalSmallContext ? 1 : 4;
  const chunkMaxTokens = ["gemini", "openai", "openrouter", "deepseek", "together"].includes(pType) ? 16384 : 8192;
  const documentChunks = splitTextIntoChunks(rawSourceText, targetChunkChars);
  const extractionStartedAt = Date.now();
  // Segment-based browser extraction handles arbitrarily long PDFs with no 1-hour ceiling; keep direct async endpoint running without artificial cutoff as well.
  const SOFT_TIME_LIMIT_MS = Number.MAX_SAFE_INTEGER;

  const normalizeCanonicalSubject = (raw: string | undefined, seenMap?: Map<string, string>): string => {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    const lower = trimmed.toLowerCase();
    if (lower === "mix") return "Mix";
    if (allowedSubjectsMap.has(lower)) return allowedSubjectsMap.get(lower)!;
    if (seenMap?.has(lower)) return seenMap.get(lower)!;

    const aliasMap: Record<string, string> = {
      phy: "Physics",
      physics: "Physics",
      chem: "Chemistry",
      chemistry: "Chemistry",
      math: "Mathematics",
      maths: "Mathematics",
      mathematics: "Mathematics",
      bio: "Biology",
      biology: "Biology",
      eng: "English",
      english: "English",
    };
    let canonical = aliasMap[lower];
    if (!canonical) {
      // Title-case ALL CAPS or all lowercase subject labels while preserving mixed case
      const isAllUpper = trimmed === trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase();
      const isAllLower = trimmed === trimmed.toLowerCase() && trimmed !== trimmed.toUpperCase();
      canonical = isAllUpper || isAllLower
        ? trimmed.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        : trimmed;
    }
    seenMap?.set(lower, canonical);
    return canonical;
  };

  // ── Batch Cache Folder (persists every batch's response so next batch sees & avoids repeats) ──
  const cacheRootDir = path.join(os.tmpdir(), "pdf-extraction-cache");
  const cacheSessionId = `extract_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const cacheSessionDir = path.join(cacheRootDir, cacheSessionId);
  try {
    fs.mkdirSync(cacheSessionDir, { recursive: true });
    // Prune stale cache folders older than 2 hours
    for (const entry of fs.readdirSync(cacheRootDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== cacheSessionId) {
        const full = path.join(cacheRootDir, entry.name);
        const st = fs.statSync(full);
        if (Date.now() - st.mtimeMs > 7200000) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      }
    }
  } catch (cacheInitErr) {
    reqLog?.warn?.({ err: cacheInitErr }, "Could not initialize disk batch cache directory");
  }

  const normalizeLangCode = (raw?: any, sampleText?: string): string => {
    const val = String(raw || "").trim().toLowerCase();
    const map: Record<string, string> = {
      en: "en", english: "en",
      gu: "gu", gujarati: "gu",
      hi: "hi", hindi: "hi",
      mr: "mr", marathi: "mr",
      ta: "ta", tamil: "ta",
      te: "te", telugu: "te",
      bn: "bn", bengali: "bn",
      kn: "kn", kannada: "kn",
      ml: "ml", malayalam: "ml",
      pa: "pa", punjabi: "pa",
      ur: "ur", urdu: "ur",
    };
    if (map[val]) return map[val]!;
    const txt = String(sampleText || "");
    if (/[\u0A80-\u0AFF]/.test(txt)) return "gu";
    if (/[\u0900-\u097F]/.test(txt)) return "hi";
    if (/[\u0980-\u09FF]/.test(txt)) return "bn";
    if (/[\u0B80-\u0BFF]/.test(txt)) return "ta";
    if (/[\u0C00-\u0C7F]/.test(txt)) return "te";
    if (/[\u0C80-\u0CFF]/.test(txt)) return "kn";
    if (/[\u0D00-\u0D7F]/.test(txt)) return "ml";
    if (/[\u0A00-\u0A7F]/.test(txt)) return "pa";
    if (/[\u0600-\u06FF]/.test(txt)) return "ur";
    return "en";
  };

  const normalizeOptionsArray = (opts: any): Array<{ id: string; text: string; imageUrl?: string }> | null => {
    if (!Array.isArray(opts)) return null;
    return opts.map((opt: any, idx: number) => {
      if (typeof opt === "string") {
        return { id: String.fromCharCode(65 + idx), text: opt };
      }
      return {
        id: String(opt?.id || String.fromCharCode(65 + idx)),
        text: String(opt?.text || opt?.value || ""),
        ...(opt?.imageUrl ? { imageUrl: String(opt.imageUrl) } : {}),
      };
    });
  };

  // Track discovered Subject -> Chapter -> Topics across segments so later chunks reuse the same broad topics
  const discoveredOutline = new Map<string, Map<string, Set<string>>>();
  const seenSubjectNames = new Map<string, string>();
  const seenChapterNames = new Map<string, string>();
  const seenTopicNames = new Map<string, string>();

  const buildDiscoveredOutlinePrompt = (): string => {
    const cachedBatches: Array<{
      batchNumber: number;
      questions: Array<{
        cachedId: string;
        sub: string;
        chap: string;
        top: string;
        qNum?: string;
        langs: string[];
        summary: string;
      }>;
    }> = [];

    try {
      if (fs.existsSync(cacheSessionDir)) {
        const files = fs
          .readdirSync(cacheSessionDir)
          .filter((f) => /^batch_\d+\.json$/.test(f))
          .sort((a, b) => parseInt(a.match(/\d+/)![0], 10) - parseInt(b.match(/\d+/)![0], 10));
        for (const f of files) {
          const parsed = JSON.parse(fs.readFileSync(path.join(cacheSessionDir, f), "utf8"));
          if (parsed && Array.isArray(parsed.questions)) {
            cachedBatches.push(parsed);
          }
        }
      }
    } catch {}

    const lines: string[] = [];
    let topicCount = 0;
    for (const [sub, chaps] of discoveredOutline.entries()) {
      const chapParts: string[] = [];
      for (const [chap, tops] of chaps.entries()) {
        const topArr = Array.from(tops).slice(0, 12);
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

    const cachedQuestionLines: string[] = [];
    const allCachedQs = cachedBatches.flatMap((b) => b.questions);
    const recentCachedQs = allCachedQs.slice(-25);
    for (const cq of recentCachedQs) {
      const qNumStr = cq.qNum ? ` Q#${cq.qNum}` : "";
      cachedQuestionLines.push(
        `- [${cq.cachedId}] (${cq.sub} › ${cq.chap} › ${cq.top})${qNumStr} [${cq.langs.join(",")}]: ${cq.summary}`
      );
    }

    const hasExistingHierarchy = (dbSubjects.length > 0 || dbChapters.length > 0 || allowedTopicsList.length > 0) && mode !== "curriculum";
    let promptAddon = "";
    if (!hasExistingHierarchy && lines.length > 0) {
      promptAddon += `\n\nALREADY EXTRACTED SYLLABUS FROM CACHED PREVIOUS BATCHES (MANDATORY REUSE):
Whenever a question belongs to one of these already-used Subjects, Chapters, or Topics, REUSE the EXACT name below instead of creating a slightly different or narrower topic name or different letter casing:
${lines.join("\n")}`;
    } else if (hasExistingHierarchy) {
      promptAddon += `\n\nTOKEN-SAVING HIERARCHY RULE: Because the DB syllabus hierarchy is already provided, leave "chapters": [] and "topics": [] EMPTY in your JSON response (only set subjectName, chapterName, topicName on each question).`;
    }
    if (cachedQuestionLines.length > 0) {
      promptAddon += `\n\nPREVIOUS BATCH CACHE (${allCachedQs.length} ALREADY-EXTRACTED — DO NOT REPEAT!):
1. If a question in this segment is the SAME question in the SAME language as one below, SKIP IT.
2. If it is a TRANSLATION in another language (e.g. Gujarati/Hindi) of a cached question below, set "sameAsCachedId": "<ID>" and "detectedLanguage": "<lang>" so it merges.
Recent Cached (last ${recentCachedQs.length}):
${cachedQuestionLines.join("\n")}`;
    }
    return promptAddon;
  };

  const buildPromptsForChunk = (chunkText: string, chunkIdx: number, totalChunks: number) => {
    const chunkImages = hasImages
      ? imageRegistry.filter((img) =>
          (img.filename && chunkText.includes(img.filename)) ||
          (img.dataUrl && chunkText.includes(img.dataUrl))
        )
      : [];
    const chunkImageNames = (chunkImages.length > 0 ? chunkImages : []).map((i) => i.filename || i.label).filter(Boolean);
    const hasChunkImages = chunkImageNames.length > 0;
    const imageInstructions = hasChunkImages
      ? `\n\nFIGURE & DIAGRAM DETECTION — STRICT RULES:
This segment contains ${chunkImageNames.length} figure/diagram image(s): [${chunkImageNames.join(", ")}].
1. IGNORE FOOTER LOGOS & WATERMARKS: Do NOT attach publisher logos, app icons, QR codes, or header/footer watermarks (e.g. PW app logo, book icon) to any question. ONLY attach real educational diagrams: physics graphs, circuit diagrams, pulley setups, geometry figures, and coordinate axes.
2. MULTI-COLUMN & ADJACENT GRAPHS: If a question refers to a diagram or graph located in an adjacent column or top/bottom of the page, find the matching figure containing labels (such as points C, D, E, F) and attach that exact graph filename in "imageRef".
3. OPTION DIAGRAMS: If individual options have diagrams, attach "imageUrl" to that specific option in the "options" array.
4. If the question has a diagram, set "imageRef" to the EXACT image filename (e.g., "${chunkImageNames[0] || "image_0.png"}"). If it is purely text with NO diagram, omit "imageRef" (or set to null).`
      : "";
    const imageSchema = hasChunkImages
      ? `      "imageRef": "${chunkImageNames[0] || "image_0.png"}"`
      : "";

    const chunkHeaderNote = totalChunks > 1
      ? ` (Segment ${chunkIdx + 1} of ${totalChunks} — extract EVERY SINGLE question in this segment without skipping or stopping early)`
      : "";
    const reusedOutlineNote = chunkIdx > 0 ? buildDiscoveredOutlinePrompt() : "";

    const systemPrompt = `You are an elite educational AI parser and curriculum specialist.
Your job is to thoroughly analyze content extracted from educational documents and extract ALL structured Chapters, Topics, and Questions without omitting or repeating any question.
Target Context: ${contextStr || "General Curriculum"}.

CRITICAL REQUIREMENTS:
1. EXHAUSTIVE EXTRACTION: Extract EVERY SINGLE distinct question present in the provided document text${chunkHeaderNote}. NEVER sample, summarize, or stop early.
2. BROAD SYLLABUS GROUPING & CANONICAL NAMES (CRITICAL):
   - Always format Subject names in clean Title Case (e.g., "Physics", "Chemistry", "Mathematics", "Biology" — NEVER mix "PHYSICS" and "Physics").
   - Group related questions into standard textbook/NCERT Chapters and **broad syllabus Topics** (typically 3–6 topics per chapter, 4–15+ questions sharing a topic).
   - NEVER invent a separate micro-topic per individual question (e.g., group "Mean" & "Mean of Discrete Data" together; group "Cardiac Cycle" & "Cardiac Cycle and Pacemaker" together under "Cardiac Cycle & Regulation"; group "C3 Pathway", "C4 Pathway", "Light Reaction" into major chapter sections like "Light Reaction" / "Calvin Cycle (C3 & C4)").
3. MULTILINGUAL / BILINGUAL SAME-QUESTION RULE (CRITICAL):
   - If the SAME question appears in multiple languages (e.g. English AND Gujarati/Hindi/Marathi side-by-side or sequentially), extract it as ONE single question object (NOT multiple duplicate questions!).
   - Put the English version in top-level "question", "options", "explanation", "correctAnswer", and put each alternate language under "translations": { "gu": { "question": "...", "options": [...], "explanation": "...", "correctAnswer": "..." } } (valid codes: "gu", "hi", "mr", "ta", "te", "bn", "kn", "ml", "pa", "ur", "en").
   - Always set "detectedLanguage" ("en", "gu", "hi", etc.) for the top-level text, "questionNumber" if printed (e.g. "12"), and "canonicalEnglishSummary" (concise 8–15 word English topic/concept + numbers/formula fingerprint).
   - If the current question matches an already-cached question from a previous batch in another language, set "sameAsCachedId" to its cached ID (e.g. "Q_12") so it attaches as a translation.
4. MANDATORY CORRECT ANSWER & EXPLANATION: For EVERY extracted question, you MUST SOLVE the question to determine the "correctAnswer" (e.g. "A", "B", "C", "D") and write a concise, clear step-by-step educational "explanation" (solution). Even if the original document is an unsolved test, YOU MUST SOLVE IT YOURSELF. NEVER leave correctAnswer or explanation empty!
5. LaTeX MATH NOTATION: Preserve and format all mathematical equations, variables, and formulas using clean LaTeX ($...$ inline, $$...$$ block).
6. STRICT JSON-ONLY OUTPUT: Return exactly one valid JSON object matching the requested schema. Do not include Markdown fences, headings, introductions, conclusions, corrections, extraction notes, or any other text before or after the JSON. The first non-whitespace character must be '{' and the last non-whitespace character must be '}'. Use ordinary JSON delimiters and never Markdown-escape punctuation: do not write \\[, \\], \\_, or \\> as JSON syntax or text escapes. Inside strings, use only valid JSON escapes. Put any necessary caveats inside the relevant JSON field; never add prose outside the object.${typesFilterStr}${imageInstructions}${topicSpreadingInstructions}${reusedOutlineNote}`;

    let userPrompt = "";
    if (mode === "curriculum") {
      userPrompt = `Analyze the following document content${chunkHeaderNote} and extract all Chapters and Topics.

Document Content:
"""
${chunkText}
"""
${customPrompt ? `\nAdditional Instructions: ${customPrompt}\n` : ""}

Return a JSON object:
{
  "chapters": [
    { "name": "Chapter Name", "description": "Brief overview", "orderIndex": 1 }
  ],
  "topics": [
    { "name": "Topic Name", "description": "Topic overview", "chapterName": "Chapter Name" }
  ],
  "questions": []
}`;
    } else {
      userPrompt = `Analyze the following document content${chunkHeaderNote}, extract ALL Questions matching the requested question types, and SOLVE every single question to provide the correct answer and concise step-by-step solution.${hasTypeFilter ? `\n\nTARGET QUESTION TYPES TO EXTRACT: ${questionTypes.join(", ")}` : ""}

Document Content:
"""
${chunkText}
"""
${customPrompt ? `\nAdditional Instructions: ${customPrompt}\n` : ""}

Return a JSON object:
{
  "chapters": [
    { "name": "Chapter Name", "subjectName": "${subjectName || "Subject Name"}", "description": "Overview", "orderIndex": 1 }
  ],
  "topics": [
    { "name": "Topic Name", "subjectName": "${subjectName || "Subject Name"}", "chapterName": "Chapter Name", "description": "Overview" }
  ],
  "questions": [
    {
      "question": "Full question statement with LaTeX math notation",
      "questionType": "${hasTypeFilter ? questionTypes[0] : "single_choice"}",
      "difficulty": "medium",
      "correctAnswer": "A",
      "options": [
        { "id": "A", "text": "Option A text", "imageUrl": null },
        { "id": "B", "text": "Option B text", "imageUrl": null },
        { "id": "C", "text": "Option C text", "imageUrl": null },
        { "id": "D", "text": "Option D text", "imageUrl": null }
      ],
      "explanation": "Concise step-by-step solution and mathematical reasoning",
      "marks": 4,
      "subjectName": "${subjectName || "Subject Name"}",
      "chapterName": "${chapterName || "Chapter Name"}",
      "topicName": "Topic Name",
      "detectedLanguage": "en",
      "questionNumber": "1",
      "canonicalEnglishSummary": "Brief English concept + key numbers/equations",
      "sameAsCachedId": null,
      "translations": {}${hasChunkImages ? `,\n${imageSchema}` : ""}
    }
  ]
}`;
    }

    userPrompt += `\n\nFINAL OUTPUT RULE: Output only the JSON object shown by the schema. Do not add Markdown, a preface, a summary, corrections, extraction notes, or any text after the final closing brace. Use literal {, }, [, and ] characters for JSON structure, without Markdown backslash escaping.`;
    return { systemPrompt, userPrompt };
  };

  const parseAiJsonResult = (rawContent: string): any => {
    try {
      return parseJSON(rawContent);
    } catch {
      try {
        const repaired = repairJsonWithLatex(rawContent);
        return JSON.parse(extractJsonObject(repaired));
      } catch {
        const match = rawContent.match(/\{[\s\S]*\}/);
        if (!match) {
          throw new Error("AI returned no JSON object.");
        }
        return JSON.parse(match[0]);
      }
    }
  };

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;

  const extractSingleSegment = async (
    segmentText: string,
    chunkIdx: number,
    totalChunks: number,
    splitDepth = 0
  ): Promise<{ chapters: any[]; topics: any[]; questions: any[] }> => {
    if (shouldCancel?.()) {
      throw new Error("Extraction cancelled by user.");
    }
    const { systemPrompt, userPrompt } = buildPromptsForChunk(segmentText, chunkIdx, totalChunks);

    try {
      const aiResult = await callAIWithTokens(
        token,
        selectedModel,
        pType,
        systemPrompt,
        userPrompt,
        0.2,
        chunkMaxTokens,
        true,
        provider.baseUrl
      );
      totalPromptTokens += aiResult.promptTokens || 0;
      totalCompletionTokens += aiResult.completionTokens || 0;
      if (pType === "gemini" && (aiResult.finishReason === "max_tokens" || aiResult.finishReason === "length")) {
        throw new Error("[truncated] Gemini output hit token limit.");
      }
      const parsed = parseAiJsonResult(aiResult.content);
      return {
        chapters: Array.isArray(parsed.chapters) ? parsed.chapters : [],
        topics: Array.isArray(parsed.topics) ? parsed.topics : [],
        questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      };
    } catch (segErr: any) {
      if (shouldCancel?.()) {
        throw new Error("Extraction cancelled by user.");
      }
      const errMsg = String(segErr?.message || "");
      const isOutputOrParseIssue =
        errMsg.includes("[truncated]") ||
        errMsg.includes("JSON") ||
        errMsg.includes("parseJSON") ||
        errMsg.includes("SyntaxError");

      // Automatically bisect dense segments if output hit token limit or broke JSON mid-stream
      if (isOutputOrParseIssue && segmentText.length > 1100 && splitDepth < 3) {
        const mid = Math.floor(segmentText.length / 2);
        let splitAt = segmentText.indexOf("\n\n", mid);
        if (splitAt === -1 || splitAt > segmentText.length * 0.8) {
          splitAt = segmentText.lastIndexOf("\n\n", mid);
        }
        if (splitAt === -1 || splitAt < segmentText.length * 0.2) {
          splitAt = segmentText.indexOf("\n", mid);
        }
        if (splitAt === -1 || splitAt < segmentText.length * 0.2) {
          splitAt = mid;
        }
        const leftPart = segmentText.slice(0, splitAt).trim();
        const rightPart = segmentText.slice(splitAt).trim();
        if (leftPart && rightPart) {
          reqLog?.warn?.(
            { chunkIdx, splitDepth, len: segmentText.length, errMsg },
            "Bisecting dense PDF segment after truncation/JSON error"
          );
          const [leftRes, rightRes] = isLocalSmallContext
            ? [
                await extractSingleSegment(leftPart, chunkIdx, totalChunks, splitDepth + 1),
                await extractSingleSegment(rightPart, chunkIdx, totalChunks, splitDepth + 1),
              ]
            : await Promise.all([
                extractSingleSegment(leftPart, chunkIdx, totalChunks, splitDepth + 1),
                extractSingleSegment(rightPart, chunkIdx, totalChunks, splitDepth + 1),
              ]);
          return {
            chapters: [...leftRes.chapters, ...rightRes.chapters],
            topics: [...leftRes.topics, ...rightRes.topics],
            questions: [...leftRes.questions, ...rightRes.questions],
          };
        }
      }
      throw segErr;
    }
  };

  const rawChapters: any[] = [];
  const rawTopics: any[] = [];
  const rawQuestions: any[] = [];
  const seenQuestionKeys = new Set<string>();
  let failedChunkErrors: string[] = [];
  let completedChunks = 0;
  let stoppedDueToTimeLimit = false;

  const pickNonMix = (primary?: any, fallback?: any): string => {
    const p = String(primary || "").trim();
    if (p && p.toLowerCase() !== "mix") return p;
    const f = String(fallback || "").trim();
    return f && f.toLowerCase() !== "mix" ? f : "";
  };

  const recordOutlineItem = (subRaw?: string, chapRaw?: string, topRaw?: string) => {
    const sub = normalizeCanonicalSubject(subRaw || subjectName, seenSubjectNames);
    if (!sub || sub === "Mix") return;
    const cTrim = String(chapRaw || "").trim();
    const tTrim = String(topRaw || "").trim();
    const cKey = `${sub.toLowerCase()}::${cTrim.toLowerCase()}`;
    const chap = cTrim && cTrim.toLowerCase() !== "mix"
      ? (seenChapterNames.get(cKey) || (seenChapterNames.set(cKey, cTrim), cTrim))
      : "";
    if (!chap) return;
    if (!discoveredOutline.has(sub)) discoveredOutline.set(sub, new Map());
    if (!discoveredOutline.get(sub)!.has(chap)) discoveredOutline.get(sub)!.set(chap, new Set());
    if (tTrim && tTrim.toLowerCase() !== "mix") {
      const tKey = `${sub.toLowerCase()}::${chap.toLowerCase()}::${tTrim.toLowerCase()}`;
      const top = seenTopicNames.get(tKey) || (seenTopicNames.set(tKey, tTrim), tTrim);
      discoveredOutline.get(sub)!.get(chap)!.add(top);
    }
  };

  const normalizeStemForDedup = (textVal: string): string => {
    return String(textVal || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[^\p{L}\p{N}]/gu, "")
      .slice(0, 160);
  };

  const extractFormulaSignature = (txt: string, qNum?: string): string => {
    const nums = (String(txt || "").match(/\d+(?:\.\d+)?/g) || []).join(",");
    const cleanQNum = String(qNum || "").replace(/[^\d]/g, "");
    return `${cleanQNum}|${nums}`;
  };

  const buildEnglishFingerTokens = (txt: string): Set<string> => {
    const words = String(txt || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !["the", "and", "for", "with", "that", "this", "from", "are", "was", "find", "what", "which", "calculate", "value"].includes(w));
    return new Set(words);
  };

  const jaccardSimilarity = (a: Set<string>, b: Set<string>): number => {
    if (a.size === 0 || b.size === 0) return 0;
    let inter = 0;
    for (const w of a) if (b.has(w)) inter++;
    return inter / (a.size + b.size - inter);
  };

  const mergeIntoExistingQuestion = (existing: any, incoming: any, inLang: string) => {
    if (!existing.translations || typeof existing.translations !== "object") {
      existing.translations = {};
    }
    if (incoming.translations && typeof incoming.translations === "object") {
      for (const [lKey, tVal] of Object.entries(incoming.translations)) {
        const iso = normalizeLangCode(lKey, (tVal as any)?.question);
        if (!tVal || !(tVal as any).question) continue;
        if (!existing.translations[iso]) {
          existing.translations[iso] = {
            question: String((tVal as any).question || "").trim(),
            options: normalizeOptionsArray((tVal as any).options),
            explanation: String((tVal as any).explanation || "").trim(),
            correctAnswer: (tVal as any).correctAnswer != null ? String((tVal as any).correctAnswer).trim() : undefined,
          };
        }
      }
    }

    const existingLang = existing._detectedLanguage || normalizeLangCode(existing.detectedLanguage, existing.question);
    const incomingText = String(incoming.question || incoming.questionText || "").trim();
    if (!incomingText || inLang === existingLang) return;

    const incomingEntry = {
      question: incomingText,
      options: normalizeOptionsArray(incoming.options),
      explanation: String(incoming.explanation || incoming.solution || "").trim(),
      correctAnswer: incoming.correctAnswer != null ? String(incoming.correctAnswer).trim() : undefined,
    };

    if (inLang === "en" && existingLang !== "en") {
      existing.translations[existingLang] = {
        question: String(existing.question || existing.questionText || "").trim(),
        options: normalizeOptionsArray(existing.options),
        explanation: String(existing.explanation || existing.solution || "").trim(),
        correctAnswer: existing.correctAnswer != null ? String(existing.correctAnswer).trim() : undefined,
      };
      existing.question = incomingEntry.question;
      existing.options = incomingEntry.options ?? existing.options;
      existing.explanation = incomingEntry.explanation || existing.explanation;
      existing.correctAnswer = incomingEntry.correctAnswer ?? existing.correctAnswer;
      existing._detectedLanguage = "en";
    } else if (!existing.translations[inLang]) {
      existing.translations[inLang] = incomingEntry;
    }
  };

  const buildCurrentOutput = (opts?: { partial?: boolean; timedOut?: boolean }) => {
    const canonicalChapMap = new Map<string, string>();
    const canonicalTopicMap = new Map<string, string>();
    const canonChapter = (sub: string | undefined, chap: string | undefined): string => {
      const c = String(chap || "").trim();
      if (!c) return "";
      if (c.toLowerCase() === "mix") return "Mix";
      const key = `${(sub || "").toLowerCase()}::${c.toLowerCase()}`;
      if (canonicalChapMap.has(key)) return canonicalChapMap.get(key)!;
      canonicalChapMap.set(key, c);
      return c;
    };
    const canonTopic = (sub: string | undefined, chap: string | undefined, top: string | undefined): string => {
      const t = String(top || "").trim();
      if (!t) return "";
      if (t.toLowerCase() === "mix") return "Mix";
      const key = `${(sub || "").toLowerCase()}::${(chap || "").toLowerCase()}::${t.toLowerCase()}`;
      if (canonicalTopicMap.has(key)) return canonicalTopicMap.get(key)!;
      canonicalTopicMap.set(key, t);
      return t;
    };

    let chapters: ExtractedChapter[] = [];
    const dedupChapKeys = new Set<string>();
    for (let i = 0; i < rawChapters.length; i++) {
      const c = rawChapters[i];
      const subName = normalizeCanonicalSubject(c.subjectName || subjectName, seenSubjectNames) || undefined;
      const chapName = canonChapter(subName, c.name);
      if (!chapName) continue;
      const key = `${(subName || "").toLowerCase()}::${chapName.toLowerCase()}`;
      if (dedupChapKeys.has(key)) continue;
      dedupChapKeys.add(key);
      chapters.push({
        name: chapName,
        description: c.description ? String(c.description).trim() : "",
        orderIndex: typeof c.orderIndex === "number" ? c.orderIndex : chapters.length + 1,
        subjectName: subName,
      });
    }

    let topics: ExtractedTopic[] = [];
    const dedupTopKeys = new Set<string>();
    for (const t of rawTopics) {
      const subName = normalizeCanonicalSubject(t.subjectName || subjectName, seenSubjectNames) || undefined;
      const chapName = canonChapter(subName, t.chapterName || chapters[0]?.name || "General");
      const topName = canonTopic(subName, chapName, t.name);
      if (!topName) continue;
      const key = `${(subName || "").toLowerCase()}::${chapName.toLowerCase()}::${topName.toLowerCase()}`;
      if (dedupTopKeys.has(key)) continue;
      dedupTopKeys.add(key);
      topics.push({
        name: topName,
        description: t.description ? String(t.description).trim() : "",
        chapterName: chapName,
        subjectName: subName,
      });
    }

    const hasScopedHierarchy = (dbSubjects.length > 0 || dbChapters.length > 0 || allowedTopicsList.length > 0) && mode !== "curriculum";

    const questions: ExtractedQuestion[] = rawQuestions.map((q: any) => {
      let options = q.options;
      if (Array.isArray(options)) {
        options = options.map((opt: any, idx: number) => {
          if (typeof opt === "string") {
            return { id: String.fromCharCode(65 + idx), text: opt, imageUrl: null };
          }
          return {
            id: String(opt.id || String.fromCharCode(65 + idx)),
            text: String(opt.text || opt.value || ""),
            imageUrl: opt.imageUrl ? String(opt.imageUrl) : undefined,
          };
        });
      } else {
        options = null;
      }

      const rawDiff = String(q.difficulty || "medium").toLowerCase();
      const difficulty = rawDiff.includes("easy") ? "easy" : rawDiff.includes("hard") ? "hard" : "medium";
      const difficultyScore = difficulty === "easy" ? 3 : difficulty === "hard" ? 8 : 5;
      const questionType = String(q.questionType || (options && options.length > 0 ? "single_choice" : "subjective"))
        .replace(/\\_/g, "_");

      let imageUrl = q.imageUrl || undefined;
      if (q.imageRef && hasImages) {
        const cleanRef = getBasename(String(q.imageRef));
        const matched = imageRegistry.find(
          (img) => img.filename === cleanRef || img.label.toLowerCase() === cleanRef.toLowerCase()
        );
        if (matched) {
          imageUrl = matched.dataUrl;
        }
      }

      const rawSubjectName = normalizeCanonicalSubject(q.subjectName || subjectName, seenSubjectNames) || undefined;
      const rawChapterName = canonChapter(rawSubjectName, q.chapterName || chapterName || chapters[0]?.name) || undefined;
      const rawTopicName = canonTopic(rawSubjectName, rawChapterName, q.topicName || topics[0]?.name) || undefined;

      let resolvedSubjectName = rawSubjectName;
      let resolvedChapterName = rawChapterName;
      let resolvedTopicName = rawTopicName;

      if (hasScopedHierarchy) {
        const normSub = String(resolvedSubjectName || "").trim().toLowerCase();
        const normChap = String(resolvedChapterName || "").trim().toLowerCase();
        const normTop = String(resolvedTopicName || "").trim().toLowerCase();

        if (subjectId) {
          resolvedSubjectName = subjectName || dbSubjects[0]?.name || "Mix";
        } else {
          let matchedSub = normSub && normSub !== "mix" ? allowedSubjectsMap.get(normSub) : undefined;
          if (!matchedSub && normChap && normChap !== "mix") {
            const chapMatches = dbChapters.filter((c) => c.name.toLowerCase() === normChap);
            if (chapMatches.length === 1) matchedSub = chapMatches[0]!.subjectName;
          }
          if (!matchedSub && normTop && normTop !== "mix") {
            const topMatches = allowedTopicsList.filter((t) => t.name.toLowerCase() === normTop);
            if (topMatches.length === 1) matchedSub = topMatches[0]!.subjectName;
          }
          resolvedSubjectName = matchedSub || "Mix";
        }

        if (resolvedSubjectName === "Mix") {
          resolvedChapterName = "Mix";
          resolvedTopicName = "Mix";
        } else if (chapterId) {
          resolvedChapterName = chapterName || dbChapters[0]?.name || "Mix";
          const scopedTopics = allowedTopicsList.filter(
            (t) =>
              t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() &&
              t.chapterName.toLowerCase() === resolvedChapterName!.toLowerCase()
          );
          const matchedTopic = normTop && normTop !== "mix"
            ? scopedTopics.find((t) => t.name.toLowerCase() === normTop)
            : undefined;
          resolvedTopicName = matchedTopic ? matchedTopic.name : "Mix";
        } else {
          const subChapMap = allowedChaptersBySub.get(resolvedSubjectName.toLowerCase());
          let matchedChap = normChap && normChap !== "mix" ? subChapMap?.get(normChap) : undefined;
          if (!matchedChap && normTop && normTop !== "mix") {
            const topMatchesInSub = allowedTopicsList.filter(
              (t) => t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() && t.name.toLowerCase() === normTop
            );
            if (topMatchesInSub.length === 1) matchedChap = topMatchesInSub[0]!.chapterName;
          }
          if (!matchedChap) {
            resolvedChapterName = "Mix";
            resolvedTopicName = "Mix";
          } else {
            resolvedChapterName = matchedChap;
            const scopedTopics = allowedTopicsList.filter(
              (t) =>
                t.subjectName.toLowerCase() === resolvedSubjectName!.toLowerCase() &&
                t.chapterName.toLowerCase() === matchedChap!.toLowerCase()
            );
            const matchedTopic = normTop && normTop !== "mix"
              ? scopedTopics.find((t) => t.name.toLowerCase() === normTop)
              : undefined;
            resolvedTopicName = matchedTopic ? matchedTopic.name : "Mix";
          }
        }
      }

      return {
        question: String(q.question || q.questionText || "").trim(),
        questionType,
        difficulty,
        difficultyScore,
        correctAnswer: q.correctAnswer != null ? String(q.correctAnswer).trim() : undefined,
        options,
        explanation: q.explanation ? String(q.explanation).trim() : "",
        marks: typeof q.marks === "number" ? q.marks : 4,
        subjectName: resolvedSubjectName,
        chapterName: resolvedChapterName,
        topicName: resolvedTopicName,
        imageUrl,
        imageRef: q.imageRef ? String(q.imageRef) : undefined,
        translations: q.translations && Object.keys(q.translations).length > 0 ? q.translations : undefined,
      };
    }).filter((q: any) => q.question.length > 0);

    if (questions.length > 0 && mode !== "curriculum") {
      const usedChapMap = new Map<string, { name: string; subjectName?: string }>();
      const usedTopicMap = new Map<string, ExtractedTopic>();
      for (const q of questions) {
        const sName = q.subjectName || subjectName || "Mix";
        const cName = q.chapterName || "Mix";
        const tName = q.topicName || "Mix";
        const chapKey = `${sName.toLowerCase()}::${cName.toLowerCase()}`;
        if (!usedChapMap.has(chapKey)) {
          usedChapMap.set(chapKey, { name: cName, subjectName: sName });
        }
        const topKey = `${sName.toLowerCase()}::${cName.toLowerCase()}::${tName.toLowerCase()}`;
        if (!usedTopicMap.has(topKey)) {
          usedTopicMap.set(topKey, {
            name: tName,
            description: tName === "Mix" ? "Out-of-topic / Mixed questions" : "",
            chapterName: cName,
            subjectName: sName,
          });
        }
      }
      chapters = Array.from(usedChapMap.values()).map((c, idx) => ({
        name: c.name,
        subjectName: c.subjectName,
        description: c.name === "Mix" ? "Mixed / out-of-topic questions" : "",
        orderIndex: c.name === "Mix" ? 999 : idx + 1,
      }));
      topics = Array.from(usedTopicMap.values());
    }

    return {
      chapters,
      topics,
      questions,
      summary: {
        chaptersCount: chapters.length,
        topicsCount: topics.length,
        questionsCount: questions.length,
        completedBatches: completedChunks,
        totalBatches: documentChunks.length,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        partial: opts?.partial === true,
        timedOut: opts?.timedOut === true,
        warningMessage: opts?.timedOut
          ? `Time limit reached after ${completedChunks}/${documentChunks.length} segments — recovered ${questions.length} extracted questions with zero lost work.`
          : undefined,
      },
    };
  };

  for (let waveStart = 0; waveStart < documentChunks.length; waveStart += waveConcurrency) {
    if (shouldCancel?.()) {
      throw new Error("Extraction cancelled by user.");
    }
    if (waveStart > 0 && Date.now() - extractionStartedAt >= SOFT_TIME_LIMIT_MS) {
      stoppedDueToTimeLimit = true;
      reqLog?.warn?.({ completedChunks, totalChunks: documentChunks.length, questionsCount: rawQuestions.length }, "Stopping PDF extraction cleanly before function timeout");
      break;
    }

    const waveIndices = Array.from(
      { length: Math.min(waveConcurrency, documentChunks.length - waveStart) },
      (_, offset) => waveStart + offset
    );
    const waveEnd = waveIndices[waveIndices.length - 1]! + 1;
    const pct = 20 + Math.round(((waveStart + waveIndices.length * 0.5) / documentChunks.length) * 65);
    const label = documentChunks.length > 1
      ? `AI Extracting Segments ${waveStart + 1}–${waveEnd}/${documentChunks.length} (${rawQuestions.length} questions found, ${totalPromptTokens + totalCompletionTokens} tokens)...`
      : "AI Analyzing, Solving Questions & Formatting LaTeX...";
    onProgress?.(pct, label, {
      questionsCount: rawQuestions.length,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      cacheSessionDir,
    });

    const settledWave = await Promise.allSettled(
      waveIndices.map((idx) => extractSingleSegment(documentChunks[idx]!, idx, documentChunks.length))
    );

    if (shouldCancel?.()) {
      throw new Error("Extraction cancelled by user.");
    }

    for (let w = 0; w < waveIndices.length; w++) {
      const idx = waveIndices[w]!;
      const outcome = settledWave[w]!;

      if (outcome.status === "rejected") {
        const msg = outcome.reason?.message || "Unknown chunk extraction error";
        reqLog?.warn?.({ chunkIdx: idx + 1, totalChunks: documentChunks.length, err: msg }, "PDF chunk extraction failed");
        failedChunkErrors.push(`Segment ${idx + 1}: ${msg}`);
        if (documentChunks.length === 1 || msg.includes("401") || msg.includes("403") || msg.includes("API key")) {
          throw new Error(`AI Provider Call Failed: ${msg}`);
        }
        completedChunks++;
        continue;
      }

      const segResult = outcome.value;
      rawChapters.push(...segResult.chapters);
      rawTopics.push(...segResult.topics);

      for (const c of segResult.chapters) recordOutlineItem(pickNonMix(c.subjectName), pickNonMix(c.name));
      for (const t of segResult.topics) recordOutlineItem(pickNonMix(t.subjectName), pickNonMix(t.chapterName), pickNonMix(t.name));

      const batchCachedSummaries: Array<{
        cachedId: string;
        sub: string;
        chap: string;
        top: string;
        qNum?: string;
        langs: string[];
        summary: string;
      }> = [];

      for (const q of segResult.questions) {
        recordOutlineItem(pickNonMix(q.subjectName), pickNonMix(q.chapterName), pickNonMix(q.topicName));

        const qText = String(q?.question || q?.questionText || "").trim();
        if (!qText) continue;
        const inLang = normalizeLangCode(q.detectedLanguage, qText);
        q._detectedLanguage = inLang;

        if (q.translations && typeof q.translations === "object") {
          const cleanedTrans: Record<string, any> = {};
          for (const [k, v] of Object.entries(q.translations)) {
            const iso = normalizeLangCode(k, (v as any)?.question);
            if (!v || typeof v !== "object" || !(v as any).question || iso === inLang) continue;
            cleanedTrans[iso] = {
              question: String((v as any).question).trim(),
              options: normalizeOptionsArray((v as any).options),
              explanation: String((v as any).explanation || "").trim(),
              correctAnswer: (v as any).correctAnswer != null ? String((v as any).correctAnswer).trim() : undefined,
            };
          }
          q.translations = cleanedTrans;
        } else {
          q.translations = {};
        }

        const targetCachedId = String(q.sameAsCachedId || "").trim();
        if (targetCachedId) {
          const matchedExisting = rawQuestions.find((eq) => eq._cachedId === targetCachedId);
          if (matchedExisting) {
            mergeIntoExistingQuestion(matchedExisting, q, inLang);
            continue;
          }
        }

        const stemKey = `${inLang}::${normalizeStemForDedup(qText)}`;
        if (normalizeStemForDedup(qText).length > 16) {
          if (seenQuestionKeys.has(stemKey)) continue;
          seenQuestionKeys.add(stemKey);
        }

        const qSubCanon = normalizeCanonicalSubject(pickNonMix(q.subjectName) || subjectName, seenSubjectNames);
        const qSumText = String(q.canonicalEnglishSummary || (inLang === "en" ? qText : "")).trim();
        const qSumTokens = buildEnglishFingerTokens(qSumText);
        const qSig = extractFormulaSignature(qText, q.questionNumber);

        let crossLangMatch: any = null;
        if (qSumTokens.size >= 3 || (q.questionNumber && qSig.length > 2)) {
          crossLangMatch = rawQuestions.find((eq) => {
            if (eq._detectedLanguage === inLang) return false;
            const eqSub = normalizeCanonicalSubject(pickNonMix(eq.subjectName) || subjectName, seenSubjectNames);
            if (qSubCanon && eqSub && qSubCanon !== eqSub) return false;
            if (q.questionNumber && eq.questionNumber && String(q.questionNumber) === String(eq.questionNumber)) {
              const eqSig = extractFormulaSignature(eq.question || eq.questionText || "", eq.questionNumber);
              const eqTokens = buildEnglishFingerTokens(eq.canonicalEnglishSummary || (eq._detectedLanguage === "en" ? (eq.question || "") : ""));
              if (qSig === eqSig && (qSig.length > String(q.questionNumber).length + 1 || jaccardSimilarity(qSumTokens, eqTokens) >= 0.35)) {
                return true;
              }
            }
            const eqTokens = buildEnglishFingerTokens(eq.canonicalEnglishSummary || (eq._detectedLanguage === "en" ? (eq.question || "") : ""));
            return jaccardSimilarity(qSumTokens, eqTokens) >= 0.65;
          });
        }

        if (crossLangMatch) {
          mergeIntoExistingQuestion(crossLangMatch, q, inLang);
          continue;
        }

        q._cachedId = `Q_${rawQuestions.length + 1}`;
        rawQuestions.push(q);

        const langsPresent = Array.from(new Set([inLang, ...Object.keys(q.translations || {})]));
        batchCachedSummaries.push({
          cachedId: q._cachedId,
          sub: qSubCanon || "Mix",
          chap: pickNonMix(q.chapterName) || "Mix",
          top: pickNonMix(q.topicName) || "Mix",
          ...(q.questionNumber ? { qNum: String(q.questionNumber) } : {}),
          langs: langsPresent,
          summary: (q.canonicalEnglishSummary || qText).replace(/\s+/g, " ").slice(0, 65),
        });
      }

      try {
        const outlineObj: Record<string, Record<string, string[]>> = {};
        for (const [s, chaps] of discoveredOutline.entries()) {
          outlineObj[s] = {};
          for (const [c, tops] of chaps.entries()) {
            outlineObj[s]![c] = Array.from(tops);
          }
        }
        fs.writeFileSync(
          path.join(cacheSessionDir, `batch_${idx + 1}.json`),
          JSON.stringify(
            {
              batchNumber: idx + 1,
              createdAt: new Date().toISOString(),
              discoveredOutline: outlineObj,
              chapters: segResult.chapters,
              topics: segResult.topics,
              questions: batchCachedSummaries,
            },
            null,
            2
          ),
          "utf8"
        );
      } catch (cacheWriteErr) {
        reqLog?.warn?.({ err: cacheWriteErr, batch: idx + 1 }, "Failed to write batch cache file");
      }

      completedChunks++;
    }

    // Save recoverable partial snapshot after every completed wave
    if (rawQuestions.length > 0 || rawChapters.length > 0) {
      const partialSnapshot = buildCurrentOutput({ partial: true, timedOut: false });
      try {
        fs.writeFileSync(path.join(cacheSessionDir, "partial_result.json"), JSON.stringify(partialSnapshot), "utf8");
      } catch {}
      onPartialResult?.(partialSnapshot);
    }
  }

  if (rawQuestions.length === 0 && rawChapters.length === 0 && failedChunkErrors.length > 0) {
    throw new Error(`AI Extraction Failed: ${failedChunkErrors[0]}`);
  }

  onProgress?.(
    stoppedDueToTimeLimit ? 99 : 88,
    stoppedDueToTimeLimit
      ? `Time limit reached (${completedChunks}/${documentChunks.length} segments). Finalizing ${rawQuestions.length} extracted questions...`
      : `Validating ${rawQuestions.length} Extracted Questions & Aligning Syllabus...`,
    {
      questionsCount: rawQuestions.length,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      cacheSessionDir,
    }
  );

  const finalOutput = buildCurrentOutput({ partial: stoppedDueToTimeLimit, timedOut: stoppedDueToTimeLimit });

  onProgress?.(
    100,
    stoppedDueToTimeLimit
      ? `Recovered ${finalOutput.questions.length} questions before time limit!`
      : "Extraction Complete!",
    {
      questionsCount: finalOutput.questions.length,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      cacheSessionDir,
    }
  );

  return finalOutput;
}

// ─── 0. Plan & Per-Segment Extraction Endpoints (No 1-Hour Server Timeout) ─
router.post("/ai/plan-extraction", requireAuth, async (req, res) => {
  try {
    const {
      text,
      htmlContent,
      mode = "full",
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      providerId,
      model,
    } = req.body;

    if (!boardId || !standardId) {
      return res.status(400).json({ error: "Board and Standard are required for PDF extraction." });
    }

    const hasTextContent = text && typeof text === "string" && text.trim().length > 0;
    const hasHtmlContent = htmlContent && typeof htmlContent === "string" && htmlContent.trim().length > 0;
    if (!hasTextContent && !hasHtmlContent) {
      return res.status(400).json({ error: "Text content or HTML content is required for extraction" });
    }

    const setup = await resolveExtractionSetup({
      mode,
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      providerId,
      model,
    });

    const rawSourceText = hasTextContent ? text.trim() : cleanMathpixHtml(htmlContent!);
    const imageRegistry = extractImageRegistryFromText(rawSourceText);
    const targetChunkChars = mode === "curriculum"
      ? (setup.isLocalSmallContext ? 14000 : 20000)
      : (setup.isLocalSmallContext ? 2800 : 3800);
    const chunks = splitTextIntoChunks(rawSourceText, targetChunkChars);
    const recommendedConcurrency = setup.isLocalSmallContext ? 1 : 4;

    const planId = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    extractionPlanCache.set(planId, { setup, createdAt: Date.now() });

    return res.json({
      success: true,
      planId,
      chunks,
      totalChunks: chunks.length,
      providerType: setup.pType,
      model: setup.selectedModel,
      isLocalSmallContext: setup.isLocalSmallContext,
      recommendedConcurrency,
      hasExistingHierarchy: setup.hasScopedHierarchyBase && mode !== "curriculum",
      imageRegistry,
    });
  } catch (err: any) {
    req.log.error({ err }, "Plan extraction error");
    return res.status(500).json({ error: err.message || "Failed to plan AI extraction" });
  }
});

router.post("/ai/extract-segment", requireAuth, async (req, res) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);

  try {
    const {
      planId,
      segmentText,
      chunkIndex = 0,
      totalChunks = 1,
      mode = "full",
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      providerId,
      model,
      customPrompt,
      questionTypes = [],
      imageRegistry = [],
      outlineLines = [],
      recentCachedQuestions = [],
      totalCachedCount = 0,
    } = req.body;

    if (!segmentText || typeof segmentText !== "string" || !segmentText.trim()) {
      return res.status(400).json({ error: "segmentText is required" });
    }
    if (!boardId || !standardId) {
      return res.status(400).json({ error: "Board and Standard are required for PDF extraction." });
    }

    let setup = planId ? extractionPlanCache.get(String(planId))?.setup : undefined;
    if (!setup) {
      setup = await resolveExtractionSetup({
        mode,
        boardId,
        standardId,
        subjectId,
        chapterId,
        subjectTopics,
        providerId,
        model,
      });
      if (planId) {
        extractionPlanCache.set(String(planId), { setup, createdAt: Date.now() });
      }
    }

    const hasExistingHierarchy = setup.hasScopedHierarchyBase && mode !== "curriculum";
    const reusedOutlineNote =
      chunkIndex > 0 || (Array.isArray(recentCachedQuestions) && recentCachedQuestions.length > 0)
        ? buildOutlinePromptAddonFromSummary({
            hasExistingHierarchy,
            outlineLines: Array.isArray(outlineLines) ? outlineLines : [],
            recentCachedQs: Array.isArray(recentCachedQuestions) ? recentCachedQuestions : [],
            totalCachedCount: Number(totalCachedCount) || 0,
          })
        : "";

    const isCloudFunction = Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET);
    // Keep per-segment timeout well below Firebase Hosting's 60s gateway limit when deployed on Cloud Functions
    const segmentTimeoutMs = setup.isLocalSmallContext
      ? 300_000
      : (isCloudFunction ? 45_000 : 150_000);

    const segResult = await runSingleSegmentWithBisect({
      segmentText,
      chunkIdx: Number(chunkIndex) || 0,
      totalChunks: Number(totalChunks) || 1,
      setup,
      mode,
      customPrompt,
      questionTypes,
      imageRegistry: Array.isArray(imageRegistry) ? imageRegistry : [],
      reusedOutlineNote,
      timeoutMs: segmentTimeoutMs,
      reqLog: req.log,
    });

    const normalizedQuestions = scopeAndNormalizeSegmentQuestions({
      rawQuestions: segResult.questions,
      setup,
      mode,
      imageRegistry: Array.isArray(imageRegistry) ? imageRegistry : [],
    });

    const normalizedChapters = segResult.chapters.map((c: any, idx: number) => ({
      name: String(c?.name || "").trim(),
      description: c?.description ? String(c.description).trim() : "",
      orderIndex: typeof c?.orderIndex === "number" ? c.orderIndex : idx + 1,
      subjectName: normalizeCanonicalSubjectWithMap(c?.subjectName || setup.subjectName, setup.allowedSubjectsMap) || undefined,
    })).filter((c: any) => c.name.length > 0);

    const normalizedTopics = segResult.topics.map((t: any) => ({
      name: String(t?.name || "").trim(),
      description: t?.description ? String(t.description).trim() : "",
      chapterName: String(t?.chapterName || setup.chapterName || normalizedChapters[0]?.name || "General").trim(),
      subjectName: normalizeCanonicalSubjectWithMap(t?.subjectName || setup.subjectName, setup.allowedSubjectsMap) || undefined,
    })).filter((t: any) => t.name.length > 0);

    return res.json({
      success: true,
      chunkIndex: Number(chunkIndex) || 0,
      chapters: normalizedChapters,
      topics: normalizedTopics,
      questions: normalizedQuestions,
      promptTokens: segResult.promptTokens,
      completionTokens: segResult.completionTokens,
    });
  } catch (err: any) {
    const msg = String(err?.message || "Segment extraction failed");
    const isTimeout = msg.toLowerCase().includes("timed out");
    if (isTimeout && typeof req.body?.segmentText === "string" && req.body.segmentText.length > 2200) {
      return res.status(408).json({ error: msg, shouldBisect: true });
    }
    req.log.error({ err }, "Extract segment error");
    return res.status(500).json({ error: msg });
  }
});

// ─── 1. Asynchronous / Synchronous Extraction Endpoint ─────────────────────
router.post("/ai/extract-from-text", requireAuth, async (req, res) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);

  try {
    const {
      text,
      htmlContent,
      mode = "full",
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      providerId,
      model,
      customPrompt,
      questionTypes = [],
      asyncMode = false,
    } = req.body;

    if (!boardId || !standardId) {
      return res.status(400).json({ error: "Board and Standard are required for PDF extraction." });
    }

    if (asyncMode) {
      const jobId = `job_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const job: AiExtractionJob = {
        id: jobId,
        status: "processing",
        progress: 10,
        statusText: "Initializing extraction job...",
        createdAt: Date.now(),
        questionsCount: 0,
      };
      aiExtractionJobs.set(jobId, job);
      void saveExtractionJobSnapshot(job, false);

      void executeAiExtraction({
        text,
        htmlContent,
        mode,
        boardId,
        standardId,
        subjectId,
        chapterId,
        subjectTopics,
        providerId,
        model,
        customPrompt,
        questionTypes,
        onProgress: (progress, statusText, meta) => {
          if (job.cancelled) return;
          job.progress = progress;
          job.statusText = statusText;
          job.updatedAt = Date.now();
          if (meta?.questionsCount !== undefined) job.questionsCount = meta.questionsCount;
          if (meta?.promptTokens !== undefined) job.promptTokens = meta.promptTokens;
          if (meta?.completionTokens !== undefined) job.completionTokens = meta.completionTokens;
          if (meta?.cacheSessionDir) job.cacheSessionDir = meta.cacheSessionDir;
          void saveExtractionJobSnapshot(job, false);
        },
        onPartialResult: (partial) => {
          if (job.cancelled) return;
          job.partialResult = partial;
          job.questionsCount = partial.questions.length;
          job.updatedAt = Date.now();
          void saveExtractionJobSnapshot(job, true);
        },
        shouldCancel: () => job.cancelled === true,
        reqLog: req.log,
      })
        .then((result) => {
          if (job.cancelled) return;
          job.status = "completed";
          job.progress = 100;
          job.statusText = result.summary?.timedOut
            ? `Recovered ${result.questions.length} questions before time limit.`
            : "Completed!";
          job.questionsCount = result.questions.length;
          job.result = result;
          job.partialResult = result;
          job.updatedAt = Date.now();
          void saveExtractionJobSnapshot(job, true);
        })
        .catch((err) => {
          if (job.cancelled) return;
          job.status = "failed";
          job.error = err.message || "Extraction failed";
          job.updatedAt = Date.now();
          void saveExtractionJobSnapshot(job, true);
        });

      return res.status(202).json({
        success: true,
        jobId,
        status: "processing",
        message: "Extraction started in background.",
      });
    }

    const result = await executeAiExtraction({
      text,
      htmlContent,
      mode,
      boardId,
      standardId,
      subjectId,
      chapterId,
      subjectTopics,
      providerId,
      model,
      customPrompt,
      questionTypes,
      reqLog: req.log,
    });

    res.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    req.log.error({ err }, "Extract from text error");
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// ─── 1.1 Polling Status Endpoint for Async Extraction ──────────────────────
router.get("/ai/extraction-status/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const includePartial = req.query.includePartial === "1";
  let job: AiExtractionJob | undefined = aiExtractionJobs.get(jobId);

  if (!job) {
    try {
      const snap = await firestore.collection("aiExtractionJobs").doc(jobId).get();
      if (snap.exists) {
        job = snap.data() as AiExtractionJob;
      }
    } catch {}
  }

  if (!job) {
    return res.status(404).json({ error: "Extraction job not found." });
  }

  let recoveredPartial = job.partialResult;
  if (includePartial && !recoveredPartial && job.cacheSessionDir) {
    try {
      const pFile = path.join(job.cacheSessionDir, "partial_result.json");
      if (fs.existsSync(pFile)) {
        recoveredPartial = JSON.parse(fs.readFileSync(pFile, "utf8"));
      }
    } catch {}
  }

  res.json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    statusText: job.statusText,
    cancelled: job.cancelled === true,
    questionsCount: job.questionsCount ?? job.result?.questions?.length ?? recoveredPartial?.questions?.length ?? 0,
    promptTokens: job.promptTokens ?? 0,
    completionTokens: job.completionTokens ?? 0,
    result: job.result,
    partialResult: includePartial || job.status === "failed" ? recoveredPartial : undefined,
    error: job.error,
  });
});

// ─── 1.2 Cancel Running Async Extraction Job ───────────────────────────────
router.post("/ai/extraction-cancel/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  let job = aiExtractionJobs.get(jobId);

  if (!job) {
    return res.status(200).json({ success: true, alreadyFinished: true });
  }

  job.cancelled = true;
  job.status = "failed";
  job.statusText = "Cancelled by admin";
  job.error = "Extraction cancelled by user.";
  await saveExtractionJobSnapshot(job, true);

  res.json({
    success: true,
    jobId: job.id,
    partialResult: job.partialResult,
  });
});

// ─── 2. Bulk Import Extracted Data into Database ────────────────────────────
router.post("/ai/import-extracted", requireAuth, async (req, res) => {
  try {
    const {
      boardId,
      standardId,
      subjectId,
      chapters = [],
      topics = [],
      questions = [],
      providerId,
      modelUsed,
    } = req.body;

    const caller = (req as any).user;
    const now = nowTs();

    // If caller is Sub-Admin, stage into approvalRequests collection
    if (caller && caller.role === "subadmin") {
      const requestId = await nextId("approvalRequests");
      const summary = `Bulk Import: ${questions.length} question(s), ${chapters.length} chapter(s), ${topics.length} topic(s)`;

      const approvalReq = {
        id: requestId,
        subAdminId: caller.userId,
        subAdminName: caller.name || caller.email,
        subAdminEmail: caller.email,
        actionType: "IMPORT_PDF_EXTRACT",
        entityType: "questions",
        payload: {
          boardId,
          standardId,
          subjectId,
          chapters,
          topics,
          questions,
          providerId,
          modelUsed,
        },
        summary,
        status: "pending",
        reviewedBy: null,
        reviewedByName: null,
        reviewNote: null,
        createdAt: now,
        reviewedAt: null,
      };

      await firestore.collection("approvalRequests").doc(String(requestId)).set(approvalReq);

      await logActivity({
        userId: caller.userId,
        userName: caller.name || caller.email,
        userEmail: caller.email,
        userRole: caller.role,
        action: "SUBMIT_APPROVAL_REQUEST",
        resource: "approvalRequests",
        details: { requestId, actionType: "IMPORT_PDF_EXTRACT", questionsCount: questions.length },
        ipAddress: req.ip,
      });

      return res.status(202).json({
        success: true,
        pendingApproval: true,
        requestId,
        message: `Submitted ${questions.length} questions for Super Admin approval. Once approved, they will be published.`,
        savedChapters: 0,
        savedTopics: 0,
        savedQuestions: 0,
      });
    }

    let savedSubjectsCount = 0;
    let savedChaptersCount = 0;
    let savedTopicsCount = 0;
    let savedQuestionsCount = 0;

    // Resolve subjects map for standard (supports multi-subject import when subjectId is omitted)
    const subjectMap = new Map<string, number>();
    if (standardId) {
      const numStd = Number(standardId);
      let subSnap = !isNaN(numStd)
        ? await firestore.collection("subjects").where("standardId", "==", numStd).get()
        : await firestore.collection("subjects").where("standardId", "==", String(standardId)).get();
      if (subSnap.empty && !isNaN(numStd)) {
        subSnap = await firestore.collection("subjects").where("standardId", "==", String(standardId)).get();
      }
      subSnap.docs.forEach((doc) => {
        const data = doc.data();
        if (data.name) subjectMap.set(String(data.name).trim().toLowerCase(), Number(data.id ?? doc.id));
      });
    }

    const existingChaptersSnap = await firestore.collection("chapters").get();
    const chapterMap = new Map<string, number>();
    existingChaptersSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (data.name) {
        const sId = Number(data.subjectId ?? subjectId ?? 0);
        chapterMap.set(`${sId}:${String(data.name).trim().toLowerCase()}`, Number(data.id ?? doc.id));
      }
    });

    const existingTopicsSnap = await firestore.collection("topics").get();
    const topicMap = new Map<string, number>();
    existingTopicsSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (data.name && data.chapterId) {
        topicMap.set(`${data.chapterId}:${String(data.name).trim().toLowerCase()}`, Number(data.id ?? doc.id));
      }
    });

    const commitBatchedWrites = async (
      colName: string,
      items: Array<{ id: number; payload: Record<string, any> }>
    ) => {
      const batchSize = 400;
      for (let i = 0; i < items.length; i += batchSize) {
        const batch = firestore.batch();
        const slice = items.slice(i, i + batchSize);
        for (const item of slice) {
          batch.set(firestore.collection(colName).doc(String(item.id)), item.payload);
        }
        await batch.commit();
      }
    };

    // ── Phase A: Collect & batch-create all missing Subjects ─────────────────
    const pendingSubjectNames = new Map<string, string>(); // key -> displayName
    const resolveSubjectKey = (subName?: string): { key: string | null; fallbackId: number | null; displayName: string } => {
      const clean = String(subName || "").trim();
      if (clean && clean.toLowerCase() !== "mix") {
        const key = clean.toLowerCase();
        if (!subjectMap.has(key) && standardId && !pendingSubjectNames.has(key)) {
          pendingSubjectNames.set(key, clean);
        }
        return { key, fallbackId: null, displayName: clean };
      }
      if (subjectId) return { key: null, fallbackId: Number(subjectId), displayName: "" };
      const mixKey = (clean || "mix").toLowerCase();
      if (!subjectMap.has(mixKey) && standardId && !pendingSubjectNames.has(mixKey)) {
        pendingSubjectNames.set(mixKey, clean || "Mix");
      }
      return { key: mixKey, fallbackId: Array.from(subjectMap.values())[0] ?? null, displayName: clean || "Mix" };
    };

    for (const c of chapters) resolveSubjectKey(c.subjectName);
    for (const t of topics) resolveSubjectKey(t.subjectName);
    for (const q of questions) resolveSubjectKey(q.subjectName);

    if (pendingSubjectNames.size > 0 && standardId) {
      const entries = Array.from(pendingSubjectNames.entries());
      const subIds = await nextNIds("subjects", entries.length);
      const writes = entries.map(([key, displayName], idx) => {
        const id = subIds[idx]!;
        subjectMap.set(key, id);
        return {
          id,
          payload: {
            id,
            name: displayName,
            code: displayName.toUpperCase().slice(0, 10),
            standardId: Number(standardId),
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        };
      });
      await commitBatchedWrites("subjects", writes);
      savedSubjectsCount += writes.length;
    }

    const getResolvedSubjectId = (subName?: string): number | null => {
      const clean = String(subName || "").trim();
      if (clean && clean.toLowerCase() !== "mix") {
        const found = subjectMap.get(clean.toLowerCase());
        if (found) return found;
      }
      if (subjectId) return Number(subjectId);
      const key = (clean || "mix").toLowerCase();
      return subjectMap.get(key) ?? Array.from(subjectMap.values())[0] ?? null;
    };

    // ── Phase B: Collect & batch-create all missing Chapters ─────────────────
    const pendingChapters = new Map<string, { name: string; description: string | null; orderIndex: number; subjectId: number | null }>();
    const queueChapter = (sId: number | null, chapName: string, description?: string | null, orderIndex?: number) => {
      const cleanChap = String(chapName || "").trim() || "Mix";
      const cKey = `${sId ?? 0}:${cleanChap.toLowerCase()}`;
      if (!chapterMap.has(cKey) && !pendingChapters.has(cKey)) {
        pendingChapters.set(cKey, {
          name: cleanChap,
          description: description ?? (cleanChap.toLowerCase() === "mix" ? "Mixed / out-of-topic questions" : null),
          orderIndex: orderIndex ?? (cleanChap.toLowerCase() === "mix" ? 999 : 1),
          subjectId: sId,
        });
      }
    };

    for (const chap of chapters) {
      queueChapter(getResolvedSubjectId(chap.subjectName), chap.name, chap.description || null, chap.orderIndex ?? 1);
    }
    for (const top of topics) {
      queueChapter(getResolvedSubjectId(top.subjectName), top.chapterName);
    }
    for (const q of questions) {
      queueChapter(getResolvedSubjectId(q.subjectName), String(q.chapterName || "").trim() || "Mix");
    }

    if (pendingChapters.size > 0) {
      const entries = Array.from(pendingChapters.entries());
      const chapIds = await nextNIds("chapters", entries.length);
      const writes = entries.map(([cKey, info], idx) => {
        const id = chapIds[idx]!;
        chapterMap.set(cKey, id);
        return {
          id,
          payload: {
            id,
            name: info.name,
            description: info.description,
            orderIndex: info.orderIndex,
            subjectId: info.subjectId,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        };
      });
      await commitBatchedWrites("chapters", writes);
      savedChaptersCount += writes.length;
    }

    // ── Phase C: Collect & batch-create all missing Topics ───────────────────
    const pendingTopics = new Map<string, { name: string; description: string | null; chapterId: number; chapterName: string }>();
    const queueTopic = (chapId: number | null, chapName: string, topName: string, description?: string | null) => {
      if (!chapId) return;
      const cleanTop = String(topName || "").trim() || "Mix";
      const tKey = `${chapId}:${cleanTop.toLowerCase()}`;
      if (!topicMap.has(tKey) && !pendingTopics.has(tKey)) {
        pendingTopics.set(tKey, {
          name: cleanTop,
          description: description ?? (cleanTop.toLowerCase() === "mix" ? "Out-of-topic / Mixed questions" : null),
          chapterId: chapId,
          chapterName: chapName,
        });
      }
    };

    for (const top of topics) {
      const sId = getResolvedSubjectId(top.subjectName);
      const chapName = String(top.chapterName || "").trim() || "Mix";
      const chapId = chapterMap.get(`${sId ?? 0}:${chapName.toLowerCase()}`) ?? null;
      queueTopic(chapId, chapName, top.name, top.description || null);
    }

    const resolvedQPreMeta: Array<{ subjectId: number | null; chapterId: number | null; chapName: string; topicName: string }> = [];
    for (const q of questions) {
      const sId = getResolvedSubjectId(q.subjectName);
      const qChapName = String(q.chapterName || "").trim() || "Mix";
      const qTopicName = String(q.topicName || "").trim() || "Mix";
      const targetChapId = chapterMap.get(`${sId ?? 0}:${qChapName.toLowerCase()}`) ?? null;
      queueTopic(targetChapId, qChapName, qTopicName);
      resolvedQPreMeta.push({ subjectId: sId, chapterId: targetChapId, chapName: qChapName, topicName: qTopicName });
    }

    if (pendingTopics.size > 0) {
      const entries = Array.from(pendingTopics.entries());
      const topIds = await nextNIds("topics", entries.length);
      const writes = entries.map(([tKey, info], idx) => {
        const id = topIds[idx]!;
        topicMap.set(tKey, id);
        return {
          id,
          payload: {
            id,
            name: info.name,
            description: info.description,
            chapterId: info.chapterId,
            chapterName: info.chapterName,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        };
      });
      await commitBatchedWrites("topics", writes);
      savedTopicsCount += writes.length;
    }

    const resolvedQMeta = resolvedQPreMeta.map((m) => ({
      subjectId: m.subjectId,
      chapterId: m.chapterId,
      topicId: m.chapterId ? (topicMap.get(`${m.chapterId}:${m.topicName.toLowerCase()}`) ?? null) : null,
    }));

    if (questions.length > 0) {
      const qIds = await nextNIds("questions", questions.length);
      const batchSize = 400;

      for (let i = 0; i < questions.length; i += batchSize) {
        const batch = firestore.batch();
        const chunk = questions.slice(i, i + batchSize);

        chunk.forEach((q: any, chunkIdx: number) => {
          const globalIdx = i + chunkIdx;
          const qId = qIds[globalIdx]!;
          const meta = resolvedQMeta[globalIdx]!;

          const docData = {
            id: qId,
            questionCode: formatQuestionCode(qId),
            question: q.question,
            questionType: q.questionType || "single_choice",
            difficulty: q.difficulty || "medium",
            difficultyScore: q.difficultyScore || 5,
            correctAnswer: q.correctAnswer ?? null,
            options: q.options ?? null,
            explanation: q.explanation || null,
            marks: q.marks ?? 4,
            imageUrl: q.imageUrl || null,
            translations: q.translations || null,
            topicId: meta.topicId,
            chapterId: meta.chapterId,
            subjectId: meta.subjectId,
            standardId: standardId ? Number(standardId) : null,
            boardId: boardId ? Number(boardId) : null,
            providerId: providerId ? Number(providerId) : null,
            modelUsed: modelUsed || null,
            jobId: null,
            generatedAt: now,
            updatedAt: now,
          };

          batch.set(firestore.collection("questions").doc(String(qId)), docData);
        });

        await batch.commit();
        savedQuestionsCount += chunk.length;
      }
    }

    res.json({
      success: true,
      savedSubjects: savedSubjectsCount,
      savedChapters: savedChaptersCount,
      savedTopics: savedTopicsCount,
      savedQuestions: savedQuestionsCount,
    });
  } catch (err: any) {
    req.log.error({ err }, "Import extracted data error");
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// ─── 3. Generate Similar Questions ──────────────────────────────────────────
router.post("/ai/generate-similar-questions", requireAuth, async (req, res) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);
  try {
    const {
      exampleQuestions,
      count = 3,
      providerId,
      model,
      boardId,
      standardId,
      subjectId,
      customInstructions,
    } = req.body;

    if (!exampleQuestions || !Array.isArray(exampleQuestions) || exampleQuestions.length === 0) {
      return res.status(400).json({ error: "At least one example question is required" });
    }

    let providerDoc: any = null;
    if (providerId) {
      const pDoc = await firestore.collection("aiProviders").doc(String(providerId)).get();
      if (pDoc.exists) providerDoc = pDoc;
    }
    if (!providerDoc) {
      const snap = await firestore.collection("aiProviders").where("isActive", "==", true).limit(1).get();
      if (!snap.empty) providerDoc = snap.docs[0];
    }
    if (!providerDoc) {
      const snap = await firestore.collection("aiProviders").limit(1).get();
      if (!snap.empty) providerDoc = snap.docs[0];
    }

    if (!providerDoc) {
      return res.status(400).json({ error: "No AI Providers found." });
    }

    const provider = providerDoc.data() as any;
    const selectedModel = model || provider.defaultModel || provider.availableModels?.[0] || "gemini-2.0-flash";
    const rawToken = provider.encryptedToken ? simpleDecrypt(provider.encryptedToken) : provider.apiKey || provider.accessToken || "";
    const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");

    const targetCount = Math.min(10, Math.max(1, count));
    const firstEx = exampleQuestions[0]!;
    const primaryTopic = firstEx.topicName || "";
    const primaryChapter = firstEx.chapterName || "";

    const examplesFormatted = exampleQuestions.slice(0, 5).map((ex: any, idx: number) => {
      let optsStr = "";
      if (ex.options && Array.isArray(ex.options)) {
        optsStr = ex.options.map((o: any) => `(${o.id}) ${o.text}`).join("\n");
      }
      return `Example ${idx + 1}:
Question: ${ex.question}
Type: ${ex.questionType || "single_choice"}
Difficulty: ${ex.difficulty || "medium"}
${optsStr ? `Options:\n${optsStr}` : ""}
Correct Answer: ${ex.correctAnswer || "N/A"}
Explanation: ${ex.explanation || "N/A"}
Topic: ${ex.topicName || primaryTopic || "N/A"}
Chapter: ${ex.chapterName || primaryChapter || "N/A"}`;
    }).join("\n\n---\n\n");

    const systemPrompt = `You are a master question creator and subject matter expert.
Generate NEW, ORIGINAL, high-quality exam questions following the reference style and LaTeX formatting.
Return ONLY valid JSON matching the schema.`;

    const userPrompt = `Here are reference example question(s):
${examplesFormatted}

Task:
Generate exactly ${targetCount} NEW similar questions.
${customInstructions ? `\nAdditional Instructions: ${customInstructions}\n` : ""}

Return a JSON object:
{
  "questions": [
    {
      "question": "Question with LaTeX math notation",
      "questionType": "single_choice",
      "difficulty": "medium",
      "correctAnswer": "A",
      "options": [
        { "id": "A", "text": "Option A" },
        { "id": "B", "text": "Option B" },
        { "id": "C", "text": "Option C" },
        { "id": "D", "text": "Option D" }
      ],
      "explanation": "Detailed step-by-step solution",
      "marks": 4,
      "chapterName": "${primaryChapter}",
      "topicName": "${primaryTopic}"
    }
  ]
}`;

    const aiResult = await callAIWithTokens(
      token,
      selectedModel,
      provider.providerType || "gemini",
      systemPrompt,
      userPrompt,
      0.5,
      8192,
      true,
      provider.baseUrl
    );

    const parsedResult = parseJSON<{ questions?: any[] }>(aiResult.content);
    const rawQuestions = Array.isArray(parsedResult.questions) ? parsedResult.questions : [];

    const questions: ExtractedQuestion[] = rawQuestions.map((q: any) => {
      let options = q.options;
      if (Array.isArray(options)) {
        options = options.map((opt: any, idx: number) => {
          if (typeof opt === "string") return { id: String.fromCharCode(65 + idx), text: opt };
          return { id: String(opt.id || String.fromCharCode(65 + idx)), text: String(opt.text || "") };
        });
      }
      return {
        question: String(q.question || "").trim(),
        questionType: q.questionType || firstEx.questionType || "single_choice",
        difficulty: q.difficulty || "medium",
        difficultyScore: q.difficulty === "easy" ? 3 : q.difficulty === "hard" ? 8 : 5,
        correctAnswer: q.correctAnswer ? String(q.correctAnswer).trim() : undefined,
        options,
        explanation: q.explanation ? String(q.explanation).trim() : "",
        marks: q.marks || 4,
        chapterName: q.chapterName || primaryChapter,
        topicName: q.topicName || primaryTopic,
      };
    }).filter((q: any) => q.question.length > 0);

    res.json({ questions, count: questions.length });
  } catch (err: any) {
    req.log.error({ err }, "Generate similar questions error");
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// ─── 4. Auto-Solve and Generate Missing Answers ────────────────────────────
router.post("/ai/solve-missing-answers", requireAuth, async (req, res) => {
  req.socket?.setTimeout(0);
  res.setTimeout(0);
  try {
    const { questions, providerId, model } = req.body;

    if (!questions || !Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: "Missing or invalid 'questions' array" });
    }

    let providerDoc: any = null;
    if (providerId) {
      const pDoc = await firestore.collection("aiProviders").doc(String(providerId)).get();
      if (pDoc.exists) providerDoc = pDoc;
    }
    if (!providerDoc) {
      const snap = await firestore.collection("aiProviders").where("isActive", "==", true).limit(1).get();
      if (!snap.empty) providerDoc = snap.docs[0];
    }
    if (!providerDoc) {
      const snap = await firestore.collection("aiProviders").limit(1).get();
      if (!snap.empty) providerDoc = snap.docs[0];
    }

    if (!providerDoc) {
      return res.status(500).json({ error: "No active AI provider configured" });
    }

    const provider = providerDoc.data() as any;
    const rawToken = provider.encryptedToken ? simpleDecrypt(provider.encryptedToken) : provider.apiKey || provider.accessToken || "";
    const token = (rawToken || "").trim().replace(/^["']|["']$/g, "");
    const selectedModel = model || provider.defaultModel || provider.availableModels?.[0] || "gemini-2.0-flash";

    const systemPrompt = `You are a master academic solver and exam evaluator (JEE/NEET/CBSE/NCERT).
Accurately SOLVE each question, identify the exact correct option letter ("A", "B", "C", "D"), and write a detailed, step-by-step mathematical solution.
CRITICAL LANGUAGE RULE: Always write "explanation" in the EXACT SAME language and script as the question (matching each item's "targetExplanationLanguage"). If the question is in Gujarati (ગુજરાતી), write the entire explanation in Gujarati script; if Hindi, in Hindi script; if English, in English. NEVER switch to English when solving a non-English question.
Return ONLY a valid JSON array matching the exact questions list length and order.`;

    const CHUNK_SIZE = 4;
    const solvedMap = new Map<number, any>();

    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const chunk = questions.slice(i, i + CHUNK_SIZE);
      const questionsToSolve = chunk.map((q: any, cIdx: number) => ({
        index: i + cIdx,
        id: q.id,
        question: q.question,
        options: q.options,
        questionType: q.questionType || "single_choice",
        targetExplanationLanguage: detectQuestionLanguageLabel(q),
      }));

      const userPrompt = `Solve these ${questionsToSolve.length} questions and output the correct answer and detailed explanation (written in each item's "targetExplanationLanguage") for each:
${JSON.stringify(questionsToSolve, null, 2)}

Return a JSON array in this exact format:
[
  {
    "index": ${i},
    "correctAnswer": "B",
    "explanation": "Step-by-step solution..."
  }
]`;

      try {
        const aiResult = await callAIWithTokens(
          token,
          selectedModel,
          provider.providerType || "gemini",
          systemPrompt,
          userPrompt,
          0.2,
          8192,
          true,
          provider.baseUrl
        );

        let solvedList: any[] = [];
        try {
          solvedList = parseJSON<any[]>(aiResult.content);
        } catch {
          solvedList = JSON.parse(repairJsonWithLatex(aiResult.content));
        }

        if (Array.isArray(solvedList)) {
          solvedList.forEach((s, sIdx) => {
            const globalIdx = typeof s.index === "number" ? s.index : i + sIdx;
            solvedMap.set(globalIdx, s);
          });
        }
      } catch (chunkErr: any) {
        req.log.warn({ err: chunkErr, chunkIndex: i }, "Solve questions chunk failed");
      }
    }

    const updatedQuestions = questions.map((q: any, idx: number) => {
      const s = solvedMap.get(idx);
      if (!s) return q;

      let ans = s.correctAnswer != null ? String(s.correctAnswer).trim() : q.correctAnswer;
      if (ans && q.options && Array.isArray(q.options)) {
        const matchedOpt = q.options.find(
          (opt: any) =>
            (opt.id && opt.id.toLowerCase() === ans.toLowerCase()) ||
            (opt.text && opt.text.trim().toLowerCase() === ans.toLowerCase()) ||
            (opt.id && ans.toLowerCase().startsWith(opt.id.toLowerCase() + ".")) ||
            (opt.id && ans.toLowerCase().startsWith(opt.id.toLowerCase() + ")"))
        );
        if (matchedOpt) {
          ans = matchedOpt.id;
        }
      }

      return {
        ...q,
        correctAnswer: ans || q.correctAnswer,
        explanation: String(s.explanation || q.explanation || "").trim(),
      };
    });

    res.json({ questions: updatedQuestions, count: updatedQuestions.length });
  } catch (err: any) {
    req.log.error({ err }, "Solve missing answers error");
    res.status(500).json({ error: err.message || "Failed to solve questions" });
  }
});

export default router;
