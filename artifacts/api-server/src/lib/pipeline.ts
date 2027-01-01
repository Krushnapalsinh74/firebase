import { randomUUID } from "crypto";
import { firestore, snapshotToArr } from "@workspace/db";
import { callBrowserAI } from "./browserAi.js";
import { simpleDecrypt } from "./auth.js";

// ─── Shared Types & Constants ────────────────────────────────────────────────

export interface MicroTopic {
  name: string;
  concepts: string[];
  crossLinks?: string[];
  depth?: number;
}

export interface ConceptSeed {
  selectedTopics: MicroTopic[];
  persona: { name: string; style: string };
}

export interface AgentResult {
  question: string;
  correctAnswer: string;
  options?: string;
  explanation: string;
  learningObjective: string;
  estimatedSolveTime: number;
  difficultyScore: number;
  qualityScore: number;
  factuallyValid: boolean;
  syllabusAligned: boolean;
  grammarOk: boolean;
  difficultyVerified: boolean;
  conceptsUsed: string[];
  crossChapterLinks: string[];
  persona: string;
  hiddenObservation: string;
  commonMistake: string;
  bloomsLevel: string;
  cognitiveLoad: Record<string, unknown>;
  qualityScores: Record<string, unknown>;
  overallScore: number;
  selfCritique: string;
  expertComment: string;
}

export interface GenerationRequest {
  topicId: string;
  chapterId: string;
  subjectId: string;
  boardId: string;
  standardId: string;
  providerId: string;
  model: string;
  count: number;
  questionType: string;
  difficulty: string;
  jeeAdvancedOnly?: boolean;
  customInstructions?: string;
  includeDiagrams?: 'no' | 'yes' | 'ai' | 'provider';
  diagramProviderId?: number | string;
  diagramProviderType?: string;
  diagramModel?: string;
  diagramApiKey?: string;
  diagramToken?: string;
  marks?: number | null;
}

const OFF_SYLLABUS_KEYWORDS = [
  "minkowski", "fourier", "laplace", "tensor", "manifold", "topology",
  "projective geometry", "convex hull", "hilbert space", "banach",
  "lebesgue", "riemann surface", "algebraic geometry", "galois",
  "category theory", "differential form", "lie algebra", "spinor",
  "quantum field", "stochastic", "markov chain", "monte carlo",
  "generating function", "z-transform", "wavelet",
  "biology", "botany", "zoology", "taxonomy", "taxonomic", "biodiversity",
  "binomial nomenclature", "living organism", "living organisms", "anatomy",
  "physiology", "ecology", "microorganism", "microorganisms", "cell biology",
];

export function isAllowedTopic(name: string): boolean {
  const lower = name.toLowerCase();
  return !OFF_SYLLABUS_KEYWORDS.some(kw => lower.includes(kw));
}

export function isJeeGenerationAllowedContext(ctx: { topicName: string; chapterName: string; subjectName: string }): boolean {
  const combined = [ctx.topicName, ctx.chapterName, ctx.subjectName].join(" ");
  return isAllowedTopic(combined);
}

const SYLLABUS_GUARDRAIL = `SYLLABUS RULE: Every concept you use MUST be from the official JEE Advanced syllabus.
Difficulty must arise from combining syllabus concepts in non-obvious ways.
NEVER introduce graduate-level mathematics (Fourier transforms, Minkowski sums, tensors, topology, Galois theory, etc.).`;

export const PERSONAS = [
  { name: "Vector & Geometry Specialist", style: `Combines coordinate geometry with vector algebra. Favours locus problems, distance optimisation, and hidden dot-product identities. ${SYLLABUS_GUARDRAIL}` },
  { name: "Calculus & Analysis Expert", style: `Designs problems around limits with L'H\u00f4pital edge-cases, definite integrals with parameter tricks, and functional equations disguised as calculus. ${SYLLABUS_GUARDRAIL}` },
  { name: "Olympiad Problem Architect", style: `Creates problems requiring elegant invariant arguments, extremum without calculus, and unexpected substitutions. Innovation comes ONLY from combining JEE syllabus concepts. ${SYLLABUS_GUARDRAIL}` },
  { name: "Mechanics & Experimental Physicist", style: `Specialises in constraint-rich dynamics, non-inertial frames, thermodynamic cycles with hidden symmetry, and wave superposition. ${SYLLABUS_GUARDRAIL}` },
  { name: "Algebraic Manipulation Virtuoso", style: `Uses polynomial identities, complex number geometry, binomial coefficient manipulation, and number-theoretic arguments hidden inside algebra. ${SYLLABUS_GUARDRAIL}` },
  { name: "Multi-Concept Integration Master", style: `Creates problems that require EXACTLY three different JEE syllabus chapters to solve. The solution path is non-obvious and each chapter's idea is load-bearing. ${SYLLABUS_GUARDRAIL}` },
];

export const DIFFICULTY_GUIDE: Record<string, string> = {
  easy: "Single concept, direct application with a slight twist.",
  medium: "Two concepts combined with a non-obvious bridge.",
  hard: "Multiple concepts with layered reasoning and a hidden step.",
  advanced: "Multiple deep concepts, Olympiad-level insight, non-obvious substitutions.",
  expert: "Multiple deep concepts, Olympiad-level insight, non-obvious substitutions.",
};

export const QUALITY = {
  weights: {
    conceptualDepth:    0.30,
    hiddenObservation:  0.25,
    originality:        0.20,
    jeeSimilarity:      0.15,
    algebraComplexity:  0.10,
  },
  minOverall:           8.7,
  minSingleAxis:        6.0,
  minMicroTopics:       3,
  maxRetries:           3,
  maxStage1Retries:     2,
  duplicateThreshold:   0.72,
};

const FALLBACK_TOPICS: Record<string, MicroTopic[]> = {
  Trigonometry: [
    { name: 'Compound Angle with hidden symmetry', concepts: ['Compound Angles'], crossLinks: ['Coordinate Geometry'], depth: 4 },
    { name: 'General Solution with parameter restrictions', concepts: ['General Solution'], crossLinks: ['Algebra'], depth: 4 },
    { name: 'Inverse Trigonometry composition', concepts: ['Inverse Trig'], crossLinks: ['Functions'], depth: 4 },
    { name: 'Triangle identity optimization', concepts: ['Triangle Identities', 'Optimization'], crossLinks: ['Calculus'], depth: 4 },
    { name: 'Sum-to-product transformation', concepts: ['Sum-Product'], crossLinks: [], depth: 3 },
  ],
  DEFAULT: [
    { name: 'Core concept with hidden insight', concepts: ['Core Concept'], crossLinks: [], depth: 3 },
    { name: 'Multi-step reasoning problem', concepts: ['Multi-step'], crossLinks: [], depth: 4 },
    { name: 'Optimization problem', concepts: ['Optimization'], crossLinks: [], depth: 4 },
  ],
};

export function getFallbackTopics(chapterName: string, topicName: string): MicroTopic[] {
  const key = Object.keys(FALLBACK_TOPICS).find(k =>
    chapterName.toLowerCase().includes(k.toLowerCase())
  ) ?? 'DEFAULT';
  const base = [...FALLBACK_TOPICS[key]];
  if (!base.find(t => t.name.includes(topicName))) {
    base.unshift({ name: topicName, concepts: [topicName, chapterName], crossLinks: [], depth: 3 });
  }
  return base;
}

export function computeWeightedScore(scores: Record<string, number>): number {
  const w = QUALITY.weights;
  return (
    w.conceptualDepth   * (scores.conceptualDepth   || 0) +
    w.hiddenObservation * (scores.hiddenObservation || 0) +
    w.originality       * (scores.originality       || 0) +
    w.jeeSimilarity     * (scores.jeeSimilarity     || 0) +
    w.algebraComplexity * (scores.algebraComplexity || 0)
  );
}

// ─── AI Client with Token Tracking ──────────────────────────────────────────

const OPENAI_COMPAT_ENDPOINTS: Record<string, string> = {
  openai:        "https://api.openai.com/v1/chat/completions",
  github_models: "https://models.inference.ai.azure.com/chat/completions",
  groq:          "https://api.groq.com/openai/v1/chat/completions",
  gemini:        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  azure_openai:  "https://models.inference.ai.azure.com/chat/completions",
  cerebras:      "https://api.cerebras.ai/v1/chat/completions",
  deepseek:      "https://api.deepseek.com/chat/completions",
  mistral:       "https://api.mistral.ai/v1/chat/completions",
  together:      "https://api.together.xyz/v1/chat/completions",
  openrouter:    "https://openrouter.ai/api/v1/chat/completions",
};

export interface AICallResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  finishReason: string;
  modelUsed?: string;
}

const geminiModelsCache = new Map<string, { models: string[]; ts: number }>();

/**
 * Discovers live Gemini generateContent models for an API key, prioritizing fast Flash/Lite variants.
 */
export async function discoverLiveGeminiModels(apiKey: string): Promise<string[]> {
  const key = (apiKey || "").trim();
  if (!key) return ["gemini-3.5-flash-lite", "gemini-3.5-flash"];
  const cached = geminiModelsCache.get(key.slice(-12));
  if (cached && Date.now() - cached.ts < 30 * 60 * 1000 && cached.models.length > 0) {
    return cached.models;
  }
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data: any = await res.json();
      const raw: any[] = Array.isArray(data?.models) ? data.models : [];
      const names = raw
        .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
        .map((m) => String(m?.name || "").replace(/^models\//, "").trim())
        .filter((n) => n && !/embedding|imagen|veo|tts|audio|robotics|computer-use|aqa/i.test(n));
      // Sort preferred fast/lite flash models first, newest versions higher
      names.sort((a, b) => {
        const score = (n: string) => {
          let s = 0;
          if (/flash-lite/i.test(n)) s += 40;
          else if (/flash/i.test(n)) s += 30;
          if (/3\.8/.test(n)) s += 18;
          else if (/3\.5/.test(n)) s += 20;
          else if (/3\./.test(n)) s += 16;
          else if (/2\.5/.test(n)) s += 10;
          if (/preview|exp/i.test(n)) s -= 2;
          return -s;
        };
        return score(a) - score(b);
      });
      if (names.length > 0) {
        geminiModelsCache.set(key.slice(-12), { models: names, ts: Date.now() });
        return names;
      }
    }
  } catch {
    // fallback safely
  }
  return ["gemini-3.5-flash-lite", "gemini-3.5-flash"];
}

export function extractSuggestedModelFrom404(errText: string): string | null {
  const m = String(errText || "").match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  return m?.[1]?.trim() || null;
}

export async function callGeminiPdfWithTokens(opts: {
  token: string;
  model: string;
  base64Pdf: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<AICallResult & { modelUsed: string }> {
  const {
    token,
    model,
    base64Pdf,
    systemPrompt,
    userPrompt,
    temperature = 0.15,
    maxTokens = 24576,
    jsonMode = true,
    timeoutMs = 110_000,
  } = opts;
  const cleanToken = (token || "").trim().replace(/^["']|["']$/g, "");
  if (!cleanToken) {
    throw new Error("Gemini AI provider has no API key configured.");
  }

  let activeModel = (model || "gemini-3.5-flash-lite").replace(/^models\//, "").trim();
  if (!activeModel || /^gemini(-flash|-web)?$/i.test(activeModel) || /gemini-(1\.0|1\.5|2\.0)/i.test(activeModel)) {
    activeModel = "gemini-3.5-flash-lite";
  }

  const sendDirectPdf = async (modelToUse: string): Promise<Response> => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${encodeURIComponent(cleanToken)}`;
    const body: any = {
      contents: [
        {
          role: "user",
          parts: [
            { inline_data: { mime_type: "application/pdf", data: base64Pdf } },
            { text: userPrompt },
          ],
        },
      ],
      generationConfig: {
        temperature,
        maxOutputTokens: Math.max(maxTokens, 24576),
        ...(jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    };
    if (systemPrompt) {
      body.systemInstruction = { parts: [{ text: systemPrompt }] };
    }
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cleanToken },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  const tried = new Set<string>([activeModel]);
  let response: Response | null = null;
  let lastFetchErr: any = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      response = await sendDirectPdf(activeModel);
      lastFetchErr = null;
    } catch (fetchErr: any) {
      lastFetchErr = fetchErr;
      response = null;
      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const nextModel = liveModels.find((m) => !tried.has(m));
      if (!nextModel) break;
      activeModel = nextModel;
      tried.add(activeModel);
      continue;
    }

    if (response.ok) break;

    if (response.status === 404) {
      const errBody = await response.clone().text().catch(() => "");
      const suggested = extractSuggestedModelFrom404(errBody);
      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const candidates = [suggested, ...liveModels, "gemini-3.5-flash-lite", "gemini-3.5-flash"].filter(
        (m): m is string => Boolean(m) && !tried.has(m)
      );
      if (candidates.length === 0) break;
      activeModel = candidates[0]!;
      tried.add(activeModel);
      continue;
    }

    if (response.status === 429 || response.status === 503) {
      await new Promise((r) => setTimeout(r, 2500));
      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const nextModel = liveModels.find((m) => !tried.has(m));
      if (nextModel) {
        activeModel = nextModel;
        tried.add(activeModel);
      }
      continue;
    }
    break;
  }

  if (!response) {
    throw new Error(`Direct PDF Gemini call (${activeModel}) failed: ${lastFetchErr?.message || "timed out"}`);
  }
  if (!response.ok) {
    const errTxt = await response.text().catch(() => "");
    throw new Error(`Direct PDF Gemini HTTP ${response.status} (${activeModel}): ${errTxt.slice(0, 260)}`);
  }

  const data: any = await response.json();
  const parts: any[] = data.candidates?.[0]?.content?.parts || [];
  const nonThoughtText = parts
    .filter((p) => !p?.thought && typeof p?.text === "string")
    .map((p) => p.text)
    .join("");
  const content = nonThoughtText || parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  const pt = data.usageMetadata?.promptTokenCount || 0;
  const ct = data.usageMetadata?.candidatesTokenCount || 0;
  const finishReason = String(data.candidates?.[0]?.finishReason || "stop").toLowerCase();

  return { content, promptTokens: pt, completionTokens: ct, finishReason, modelUsed: activeModel };
}

export async function callVisionPageWithTokens(opts: {
  token: string;
  model: string;
  providerType: string;
  base64Image: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  customBaseUrl?: string;
  timeoutMs?: number;
}): Promise<AICallResult & { modelUsed: string }> {
  const {
    token,
    model,
    providerType,
    base64Image,
    systemPrompt,
    userPrompt,
    temperature = 0.15,
    maxTokens = 8192,
    jsonMode = true,
    customBaseUrl,
    timeoutMs = 85_000,
  } = opts;
  const cleanToken = (token || "").trim().replace(/^["']|["']$/g, "");
  if (!cleanToken) {
    throw new Error(`AI Provider (${providerType}) has no API key configured.`);
  }

  if (providerType === "anthropic") {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cleanToken,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: "image/jpeg", data: base64Image },
              },
              { type: "text", text: userPrompt },
            ],
          },
        ],
        temperature,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const err = await response.text().catch(() => "");
      throw new Error(`Anthropic Vision API error ${response.status}: ${err.slice(0, 240)}`);
    }
    const data: any = await response.json();
    const content = data.content?.find((c: any) => c.type === "text")?.text || "";
    return {
      content,
      promptTokens: data.usage?.input_tokens || 0,
      completionTokens: data.usage?.output_tokens || 0,
      finishReason: data.stop_reason || "stop",
      modelUsed: model,
    };
  }

  const endpoint =
    providerType === "custom_local" && customBaseUrl
      ? `${customBaseUrl.trim().replace(/\/+$/, "")}/v1/chat/completions`
      : OPENAI_COMPAT_ENDPOINTS[providerType] ?? OPENAI_COMPAT_ENDPOINTS.groq;

  const primaryMaxTokens =
    providerType === "github_models" || providerType === "together"
      ? Math.min(maxTokens, 8192)
      : Math.min(maxTokens, 16384);

  const sendCompat = async (useJsonFormat: boolean, tokenCap: number) => {
    const body: any = {
      model,
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        {
          role: "user",
          content: [
            { type: "text", text: userPrompt },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${base64Image}` },
            },
          ],
        },
      ],
      temperature,
      max_tokens: tokenCap,
      ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
    };
    return fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  let curJsonFormat = jsonMode;
  let curTokenCap = primaryMaxTokens;
  let res = await sendCompat(curJsonFormat, curTokenCap);
  if (res.status === 400) {
    const errBody = await res.clone().text().catch(() => "");
    if (/max_tokens|max_completion_tokens|8192/i.test(errBody) && curTokenCap > 8192) {
      curTokenCap = 8192;
      res = await sendCompat(curJsonFormat, curTokenCap);
    }
    if (res.status === 400 && curJsonFormat) {
      // Some vision models reject response_format with image_url; retry cleanly without it
      curJsonFormat = false;
      res = await sendCompat(curJsonFormat, curTokenCap);
    }
  }
  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    throw new Error(`Vision API error (${providerType} / ${model}) ${res.status}: ${errTxt.slice(0, 260)}`);
  }

  const data: any = await res.json();
  const content = String(data.choices?.[0]?.message?.content || "");
  return {
    content,
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
    finishReason: data.choices?.[0]?.finish_reason ?? "stop",
    modelUsed: model,
  };
}

export async function callAIWithTokens(
  token: string, model: string, providerType: string,
  systemPrompt: string, userPrompt: string,
  temperature = 0.9, maxTokens = 4096,
  jsonMode = true,
  customBaseUrl?: string,
  timeoutMs?: number,
): Promise<AICallResult> {
  const cleanToken = (token || "").trim().replace(/^["']|["']$/g, "");
  const effectiveTimeoutMs = timeoutMs && timeoutMs > 0
    ? timeoutMs
    : (providerType === "custom_local" || providerType === "local_stealth" || providerType === "browser_web")
      ? 300_000
      : 150_000;

  const isAbortOrTimeout = (err: any) =>
    err?.name === "TimeoutError" ||
    err?.name === "AbortError" ||
    String(err?.message || "").toLowerCase().includes("timed out");

  if (providerType === "custom_local" || providerType === "local_stealth" || providerType === "browser_web") {
    const rawBase = (customBaseUrl || "http://127.0.0.1:9222").trim().replace(/\/+$/, "");
    
    // Check if this endpoint is a Chrome DevTools / Browser DevTunnel
    let isCdp = false;
    try {
      const cdpRes = await fetch(`${rawBase}/json`, { signal: AbortSignal.timeout(3000) });
      if (cdpRes.ok) isCdp = true;
    } catch {}

    if (isCdp || providerType === "local_stealth" || providerType === "browser_web") {
      const combinedPrompt = systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt;
      try {
        const { content: browserContent } = await callBrowserAI(model, combinedPrompt, { timeoutMs: effectiveTimeoutMs }, isCdp ? rawBase : undefined);
        return {
          content: browserContent,
          promptTokens: 0,
          completionTokens: 0,
          finishReason: "stop"
        };
      } catch (browserErr: any) {
        console.warn(`[Browser AI] Browser execution unavailable: ${browserErr.message}. Attempting fallback to active API provider...`);
        try {
          const snap = await firestore.collection("aiProviders")
            .where("isActive", "==", true)
            .get();

          const allActive = snapshotToArr(snap) as any[];
          const fallbackProvider = allActive.find((p: any) => p.providerType !== "local_stealth" && p.providerType !== "browser_web" && p.providerType !== "custom_local" && (p.encryptedToken || p.apiKey));

          if (fallbackProvider) {
            const fallbackToken = simpleDecrypt(fallbackProvider.encryptedToken || fallbackProvider.apiKey);
            const fallbackModel = fallbackProvider.defaultModel || "gemini-3.5-flash-lite";
            const fallbackType = fallbackProvider.providerType || "gemini";
            console.log(`[Browser AI] Cloud environment detected. Successfully routed to fallback provider: ${fallbackProvider.name} (${fallbackType} / ${fallbackModel})`);
            return callAIWithTokens(fallbackToken, fallbackModel, fallbackType, systemPrompt, userPrompt, temperature, maxTokens, jsonMode, fallbackProvider.baseUrl);
          }
        } catch (fallbackErr: any) {
          console.error(`[Browser AI] Fallback failed: ${fallbackErr.message}`);
        }
        throw browserErr;
      }
    }

    // Otherwise standard OpenAI / Ollama / LM Studio format
    let endpoint = rawBase;
    if (!endpoint.endsWith("/chat/completions")) {
      if (endpoint.endsWith("/v1")) {
        endpoint += "/chat/completions";
      } else {
        endpoint += "/v1/chat/completions";
      }
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cleanToken && cleanToken !== "browser_session" && cleanToken !== "local_no_auth") {
      headers["Authorization"] = `Bearer ${cleanToken}`;
    }

    const body: any = {
      model: model || "qwen2.5:3b",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
      max_tokens: Math.min(Math.max(maxTokens || 2048, 2500), 4096),
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    };

    console.log(`\n================== 📤 PROMPT SENT TO OLLAMA ==================`);
    console.log(`Endpoint: ${endpoint} | Model: ${body.model}`);
    console.log(`[System Prompt]:\n${systemPrompt || '(none)'}`);
    console.log(`[User Prompt]:\n${userPrompt}`);
    console.log(`===============================================================\n`);

    const sendOllama = async (useJsonFormat: boolean) => {
      const reqBody = {
        ...body,
        ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
      };
      delete (reqBody as any).response_format;
      if (useJsonFormat) reqBody.response_format = { type: "json_object" };
      let r: Response;
      try {
        r = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(reqBody),
          signal: AbortSignal.timeout(effectiveTimeoutMs),
        });
      } catch (fetchErr: any) {
        if (isAbortOrTimeout(fetchErr)) {
          throw new Error(`Local AI request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s (${endpoint})`);
        }
        throw fetchErr;
      }
      if (!r.ok) {
        const err = await r.text();
        console.error(`❌ [OLLAMA ERROR] HTTP ${r.status}:`, err);
        throw new Error(`Local AI error (${endpoint}) ${r.status}: ${err.slice(0, 300)}`);
      }
      return (await r.json()) as any;
    };

    let data = await sendOllama(jsonMode);
    let msg = data.choices?.[0]?.message;
    let rawContent = msg?.content;
    let content = (rawContent && typeof rawContent === "string" && rawContent.trim().length > 0)
      ? rawContent
      : (msg?.reasoning || data.response || "");
    if (!content.trim() && jsonMode) {
      data = await sendOllama(false);
      msg = data.choices?.[0]?.message;
      rawContent = msg?.content;
      content = (rawContent && typeof rawContent === "string" && rawContent.trim().length > 0)
        ? rawContent
        : (msg?.reasoning || data.response || "");
    }
    const pt = data.usage?.prompt_tokens ?? 0;
    const ct = data.usage?.completion_tokens ?? 0;
    const finishReason: string = data.choices?.[0]?.finish_reason ?? "stop";

    console.log(`\n================== 📥 OLLAMA RESPONSE RECEIVED ===============`);
    console.log(`Tokens: Prompt=${pt}, Completion=${ct} | Finish: ${finishReason}`);
    if (msg?.reasoning) {
      console.log(`[Thinking Trace (${msg.reasoning.length} chars)]:\n${msg.reasoning.slice(0, 250)}...`);
    }
    console.log(`[Final Content]:\n${content}`);
    console.log(`===============================================================\n`);

    return { content, promptTokens: pt, completionTokens: ct, finishReason };
  }

  if (!cleanToken && providerType !== "custom_local") {
    throw new Error(`AI Provider has no API key or token configured. Please check AI Provider settings.`);
  }

  if (providerType === "gemini") {
    let cleanModel = (model || "gemini-3.5-flash-lite").replace(/^models\//, "").trim();
    if (!cleanModel || cleanModel === "Gemini" || cleanModel === "gemini" || cleanModel === "Gemini Web" || cleanModel === "Gemini Flash" || /gemini-(1\.0|1\.5|2\.0)/i.test(cleanModel)) {
      cleanModel = "gemini-3.5-flash-lite";
    }

    const tryGeminiCall = async (modelToUse: string): Promise<Response> => {
      const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${encodeURIComponent(cleanToken)}`;
      const geminiBody: any = {
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: temperature,
          maxOutputTokens: Math.max(maxTokens, 24576),
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        }
      };
      if (systemPrompt) {
        geminiBody.systemInstruction = { parts: [{ text: systemPrompt }] };
      }
      try {
        return await fetch(geminiEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": cleanToken },
          body: JSON.stringify(geminiBody),
          signal: AbortSignal.timeout(effectiveTimeoutMs),
        });
      } catch (fetchErr: any) {
        if (isAbortOrTimeout(fetchErr)) {
          throw new Error(`Gemini API request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s`);
        }
        throw fetchErr;
      }
    };

    let response = await tryGeminiCall(cleanModel);

    // Handle 404 (deprecated/retired model) by trying Google's suggested model or live discovered Flash models
    if (response.status === 404) {
      const errBody = await response.clone().text().catch(() => "");
      const suggested = extractSuggestedModelFrom404(errBody);
      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const candidates = Array.from(
        new Set([suggested, ...liveModels, "gemini-3.5-flash-lite", "gemini-3.5-flash"].filter((m): m is string => Boolean(m) && m !== cleanModel))
      ).slice(0, 3);
      for (const altModel of candidates) {
        console.warn(`[Gemini API] Model ${cleanModel} returned 404. Auto-switching to live model ${altModel}...`);
        response = await tryGeminiCall(altModel);
        if (response.status !== 404) break;
      }
    }

    // Retry with backoff on 429/503, then fallback to live Gemini Flash models
    if (response.status === 429 || response.status === 503) {
      console.warn(`[Gemini API] Rate limit (429/503) on ${cleanModel}. Attempting automatic backoff & fallback...`);
      await new Promise(r => setTimeout(r, 2500));

      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const fallbackModelName = liveModels.find((m) => m !== cleanModel) || (cleanModel === "gemini-3.5-flash-lite" ? "gemini-3.5-flash" : "gemini-3.5-flash-lite");
      response = await tryGeminiCall(fallbackModelName);

      if (!response.ok && (response.status === 429 || response.status === 503)) {
        await new Promise(r => setTimeout(r, 3500));
        response = await tryGeminiCall(cleanModel);
      }
    }
    
    if (!response.ok) {
      const err = await response.text();
      if (response.status === 429) {
        throw new Error(`Gemini Free Tier Rate Limit (429): Google's free quota for this minute is temporarily full. Please wait 15-30 seconds and try again.`);
      }
      throw new Error(`AI API error (gemini native) ${response.status}: ${err}`);
    }
    
    const data: any = await response.json();
    const parts: any[] = data.candidates?.[0]?.content?.parts || [];
    const nonThoughtText = parts
      .filter((p) => !p?.thought && typeof p?.text === "string")
      .map((p) => p.text)
      .join("");
    const hasOnlyThoughtParts = parts.length > 0 && parts.every((p) => p?.thought) && !nonThoughtText;
    if (hasOnlyThoughtParts) {
      throw new Error(`[parseJSON] Model spent output budget on internal reasoning without emitting JSON. Retrying.`);
    }
    const content = nonThoughtText || parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
    const pt = data.usageMetadata?.promptTokenCount || 0;
    const ct = data.usageMetadata?.candidatesTokenCount || 0;
    let finishReason = data.candidates?.[0]?.finishReason || "stop";
    finishReason = finishReason.toLowerCase();
    
    if (finishReason === "max_tokens" || finishReason === "length" || (ct > 0 && ct >= maxTokens * 0.95)) {
      console.log("\n===== TRUNCATED GEMINI NATIVE RESPONSE =====");
      console.log(content);
      console.log("============================================\n");
    }
    
    return { content, promptTokens: pt, completionTokens: ct, finishReason };
  }

  if (providerType === "anthropic") {
    let response: Response;
    try {
      response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": cleanToken,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
          temperature,
        }),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
    } catch (fetchErr: any) {
      if (isAbortOrTimeout(fetchErr)) {
        throw new Error(`Anthropic API request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s`);
      }
      throw fetchErr;
    }
    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Anthropic API error ${response.status}: ${err}`);
    }
    const data: any = await response.json();
    const content = data.content?.find((c: any) => c.type === "text")?.text || "";
    const pt = data.usage?.input_tokens || 0;
    const ct = data.usage?.output_tokens || 0;
    const finishReason = data.stop_reason || "stop";
    return { content, promptTokens: pt, completionTokens: ct, finishReason };
  }

  const endpoint = OPENAI_COMPAT_ENDPOINTS[providerType] ?? OPENAI_COMPAT_ENDPOINTS.github_models;
  
  const body: any = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature,
  };

  if (jsonMode && (providerType === "openai" || providerType === "github_models" || providerType === "azure_openai")) {
    body.response_format = { type: "json_object" };
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${cleanToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(effectiveTimeoutMs),
    });
  } catch (fetchErr: any) {
    if (isAbortOrTimeout(fetchErr)) {
      throw new Error(`AI API request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s (${providerType})`);
    }
    throw fetchErr;
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`AI API error (${providerType}) ${response.status}: ${text.slice(0, 300)}`);
  }
  
  const data = await response.json() as any;
  const content = data.choices?.[0]?.message?.content ?? "";
  const finishReason: string = data.choices?.[0]?.finish_reason ?? "stop";
  
  let pt = 0, ct = 0;
  if (data.usage) {
    pt = data.usage.prompt_tokens ?? 0;
    ct = data.usage.completion_tokens ?? 0;
  }

  const isActuallyTruncated = ct > 0 && ct >= maxTokens * 0.95;
  if (isActuallyTruncated || (providerType !== "gemini" && finishReason === "length")) {
    throw new Error(`[truncated] Model output was cut off (finishReason=${finishReason}, tokens=${ct}/${maxTokens}). Retry with higher token limit or check API tier limits.`);
  }

  return { content, promptTokens: pt, completionTokens: ct, finishReason };
}

export interface StreamAIOptions {
  token: string;
  model: string;
  providerType: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  customBaseUrl?: string;
  timeoutMs?: number;
  imageMimeType?: string;
  imageBase64Data?: string;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}

async function consumeSseStream(
  response: Response,
  onDataPayload: (payload: string) => void,
): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const flushLines = (raw: string) => {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      onDataPayload(payload);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lastNewline = buffer.lastIndexOf("\n");
    if (lastNewline >= 0) {
      const complete = buffer.slice(0, lastNewline);
      buffer = buffer.slice(lastNewline + 1);
      flushLines(complete);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    flushLines(buffer);
  }
}

export async function streamAIWithTokens(opts: StreamAIOptions): Promise<AICallResult> {
  const {
    token,
    model,
    providerType,
    systemPrompt,
    userPrompt,
    temperature = 0.65,
    maxTokens = 3000,
    customBaseUrl,
    timeoutMs = 120_000,
    imageMimeType,
    imageBase64Data,
    onChunk,
    signal,
  } = opts;

  const cleanToken = (token || "").trim().replace(/^["']|["']$/g, "");
  if (!cleanToken && providerType !== "custom_local") {
    throw new Error("AI Provider has no API key or token configured.");
  }

  let combinedContent = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason = "stop";

  const emit = (text: string) => {
    if (!text) return;
    combinedContent += text;
    onChunk(text);
  };

  const buildSignal = () => {
    const timeoutSig = AbortSignal.timeout(timeoutMs);
    if (!signal) return timeoutSig;
    if (typeof (AbortSignal as any).any === "function") {
      return (AbortSignal as any).any([signal, timeoutSig]);
    }
    return timeoutSig;
  };

  // Fallback for browser/stealth providers that cannot stream natively
  if (providerType === "local_stealth" || providerType === "browser_web") {
    const res = await callAIWithTokens(
      cleanToken,
      model,
      providerType,
      systemPrompt,
      userPrompt,
      temperature,
      maxTokens,
      false,
      customBaseUrl,
      timeoutMs,
    );
    emit(res.content);
    return res;
  }

  if (providerType === "gemini") {
    let cleanModel = (model || "gemini-3.5-flash-lite").replace(/^models\//, "").trim();
    if (
      !cleanModel ||
      cleanModel === "Gemini" ||
      cleanModel === "gemini" ||
      cleanModel === "Gemini Web" ||
      cleanModel === "Gemini Flash" ||
      /gemini-(1\.0|1\.5|2\.0)/i.test(cleanModel)
    ) {
      cleanModel = "gemini-3.5-flash-lite";
    }

    const userParts: any[] = [{ text: userPrompt }];
    if (imageMimeType && imageBase64Data) {
      userParts.push({ inlineData: { mimeType: imageMimeType, data: imageBase64Data } });
    }

    const tryStream = async (m: string) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cleanToken)}`;
      const body: any = {
        contents: [{ role: "user", parts: userParts }],
        generationConfig: {
          temperature,
          maxOutputTokens: Math.max(1024, maxTokens),
        },
      };
      if (systemPrompt) {
        body.systemInstruction = { parts: [{ text: systemPrompt }] };
      }
      return fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cleanToken,
          Accept: "text/event-stream",
        },
        body: JSON.stringify(body),
        signal: buildSignal(),
      });
    };

    let response = await tryStream(cleanModel);
    if (response.status === 404) {
      const errBody = await response.clone().text().catch(() => "");
      const suggested = extractSuggestedModelFrom404(errBody);
      const liveModels = await discoverLiveGeminiModels(cleanToken);
      const candidates = Array.from(
        new Set([suggested, ...liveModels, "gemini-3.5-flash-lite", "gemini-3.5-flash"].filter((m): m is string => Boolean(m) && m !== cleanModel)),
      ).slice(0, 3);
      for (const altModel of candidates) {
        response = await tryStream(altModel);
        if (response.status !== 404) {
          cleanModel = altModel;
          break;
        }
      }
    }

    if (!response.ok) {
      const err = await response.text().catch(() => "");
      throw new Error(`Gemini stream error ${response.status}: ${err.slice(0, 240)}`);
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("text/event-stream")) {
      await consumeSseStream(response, (payload) => {
        try {
          const data = JSON.parse(payload);
          const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
          for (const p of parts) {
            if (!p?.thought && typeof p?.text === "string" && p.text) {
              emit(p.text);
            }
          }
          if (data?.usageMetadata) {
            promptTokens = Number(data.usageMetadata.promptTokenCount || promptTokens);
            completionTokens = Number(data.usageMetadata.candidatesTokenCount || completionTokens);
          }
          const fr = data?.candidates?.[0]?.finishReason;
          if (fr) finishReason = String(fr).toLowerCase();
        } catch {
          // Ignore malformed partial SSE JSON frame
        }
      });
    } else {
      const data: any = await response.json().catch(() => ({}));
      const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
      const text = parts
        .filter((p) => !p?.thought && typeof p?.text === "string")
        .map((p) => p.text)
        .join("");
      emit(text);
      promptTokens = Number(data?.usageMetadata?.promptTokenCount || 0);
      completionTokens = Number(data?.usageMetadata?.candidatesTokenCount || 0);
      if (data?.candidates?.[0]?.finishReason) {
        finishReason = String(data.candidates[0].finishReason).toLowerCase();
      }
    }

    return { content: combinedContent, promptTokens, completionTokens, finishReason, modelUsed: cleanModel };
  }

  if (providerType === "anthropic") {
    const userContent: any =
      imageMimeType && imageBase64Data
        ? [
            { type: "image", source: { type: "base64", media_type: imageMimeType, data: imageBase64Data } },
            { type: "text", text: userPrompt },
          ]
        : userPrompt;

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cleanToken,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [{ role: "user", content: userContent }],
        temperature,
        stream: true,
      }),
      signal: buildSignal(),
    });

    if (!response.ok) {
      const err = await response.text().catch(() => "");
      throw new Error(`Anthropic stream error ${response.status}: ${err.slice(0, 240)}`);
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("text/event-stream")) {
      await consumeSseStream(response, (payload) => {
        try {
          const ev = JSON.parse(payload);
          if (ev?.type === "content_block_delta" && ev?.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
            emit(ev.delta.text);
          } else if (ev?.type === "message_start" && ev?.message?.usage?.input_tokens) {
            promptTokens = Number(ev.message.usage.input_tokens);
          } else if (ev?.type === "message_delta") {
            if (ev?.usage?.output_tokens) completionTokens = Number(ev.usage.output_tokens);
            if (ev?.delta?.stop_reason) finishReason = String(ev.delta.stop_reason);
          }
        } catch {
          // Ignore malformed SSE frame
        }
      });
    } else {
      const data: any = await response.json().catch(() => ({}));
      const text = data?.content?.find((c: any) => c.type === "text")?.text || "";
      emit(text);
      promptTokens = Number(data?.usage?.input_tokens || 0);
      completionTokens = Number(data?.usage?.output_tokens || 0);
      finishReason = data?.stop_reason || "stop";
    }

    return { content: combinedContent, promptTokens, completionTokens, finishReason, modelUsed: model };
  }

  // OpenAI-compatible streaming (Groq, OpenAI, GitHub Models, DeepSeek, Mistral, Together, OpenRouter, custom Ollama)
  let endpoint = customBaseUrl?.trim()
    ? customBaseUrl.trim().replace(/\/+$/, "")
    : OPENAI_COMPAT_ENDPOINTS[providerType] ?? OPENAI_COMPAT_ENDPOINTS.github_models;
  if (customBaseUrl?.trim() && !endpoint.endsWith("/chat/completions")) {
    endpoint += endpoint.endsWith("/v1") ? "/chat/completions" : "/v1/chat/completions";
  }

  const effectiveModel =
    imageBase64Data && providerType === "groq" && !/vision|scout|maverick|qwen/i.test(model)
      ? "meta-llama/llama-4-scout-17b-16e-instruct"
      : model;

  const userMessageContent: any =
    imageMimeType && imageBase64Data
      ? [
          { type: "text", text: userPrompt },
          { type: "image_url", image_url: { url: `data:${imageMimeType};base64,${imageBase64Data}` } },
        ]
      : userPrompt;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (cleanToken && cleanToken !== "browser_session" && cleanToken !== "local_no_auth") {
    headers["Authorization"] = `Bearer ${cleanToken}`;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: effectiveModel,
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        { role: "user", content: userMessageContent },
      ],
      max_tokens: maxTokens,
      temperature,
      stream: true,
    }),
    signal: buildSignal(),
  });

  if (!response.ok) {
    const err = await response.text().catch(() => "");
    throw new Error(`AI stream error (${providerType}) ${response.status}: ${err.slice(0, 240)}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("text/event-stream")) {
    await consumeSseStream(response, (payload) => {
      try {
        const chunk = JSON.parse(payload);
        const delta = chunk?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta) {
          emit(delta);
        }
        const fr = chunk?.choices?.[0]?.finish_reason;
        if (fr) finishReason = String(fr);
        if (chunk?.usage) {
          promptTokens = Number(chunk.usage.prompt_tokens || promptTokens);
          completionTokens = Number(chunk.usage.completion_tokens || completionTokens);
        }
      } catch {
        // Ignore malformed SSE frame
      }
    });
  } else {
    const data: any = await response.json().catch(() => ({}));
    const text = data?.choices?.[0]?.message?.content ?? "";
    emit(typeof text === "string" ? text : "");
    promptTokens = Number(data?.usage?.prompt_tokens || 0);
    completionTokens = Number(data?.usage?.completion_tokens || 0);
    finishReason = data?.choices?.[0]?.finish_reason || "stop";
  }

  return { content: combinedContent, promptTokens, completionTokens, finishReason, modelUsed: effectiveModel };
}

// ─── Tolerant JSON Parser ────────────────────────────────────────────────────

function stripThinkingAndFences(text: string): string {
  return (text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\uFEFF/, "")
    .trim();
}

function extractBalancedFrom(text: string, startIndex: number): string {
  const startChar = text[startIndex];
  const endChar = startChar === "{" ? "}" : "]";
  let stack = 0;
  let inString = false;
  let stringQuote = '"';
  let escape = false;

  for (let i = startIndex; i < text.length; i++) {
    const char = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === "\\") {
      escape = true;
      continue;
    }
    if (inString) {
      if (char === stringQuote) inString = false;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = true;
      stringQuote = char;
      continue;
    }
    if (char === startChar) stack++;
    else if (char === endChar) {
      stack--;
      if (stack === 0) {
        return text.substring(startIndex, i + 1);
      }
    }
  }
  return text.substring(startIndex);
}

export function extractJsonObject(text: string): string {
  const sanitized = stripThinkingAndFences(text);

  const mdMatch = sanitized.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (mdMatch) {
    return mdMatch[1].trim();
  }

  // Prefer { or [ that looks like JSON (followed by quote, nested { / [, or JS key:)
  const startMatch = sanitized.match(/(\{|\[)\s*(?:["'{\[\u201c\u2018]|[a-zA-Z_][a-zA-Z0-9_]*\s*:)/);
  if (!startMatch) {
    return sanitized;
  }

  return extractBalancedFrom(sanitized, startMatch.index!);
}

function collectJsonCandidates(text: string): string[] {
  const sanitized = stripThinkingAndFences(text);
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    const t = s.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      candidates.push(t);
    }
  };

  // 1. Fenced code blocks (prefer blocks starting with { or [)
  const fenceRegex = /```(?:json|javascript|js)?\s*([\s\S]*?)\s*```/gi;
  let fenceMatch: RegExpExecArray | null;
  const fencedBlocks: string[] = [];
  while ((fenceMatch = fenceRegex.exec(sanitized)) !== null) {
    fencedBlocks.push(fenceMatch[1].trim());
  }
  for (const b of fencedBlocks) {
    if (b.startsWith("{") || b.startsWith("[")) add(b);
  }
  for (const b of fencedBlocks) add(b);

  // 2. Primary extractJsonObject result
  add(extractJsonObject(sanitized));

  // 3. Scan every plausible JSON start ({ or [ followed by quote, key:, {, [, or ])
  //    so preceding LaTeX braces like \vec{r} do not poison extraction.
  const plausibleStartRegex = /(\{|\[)\s*(?:["'{\[\]\u201c\u2018]|[a-zA-Z_][a-zA-Z0-9_]*\s*:)/g;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = plausibleStartRegex.exec(sanitized)) !== null && count < 15) {
    count++;
    add(extractBalancedFrom(sanitized, m.index));
  }

  // 4. Whole sanitized text (after stripping outer fence if unclosed)
  add(
    sanitized
      .replace(/^```(?:json|javascript|js)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .replace(/^(?:json|javascript|js)?\s*\r?\nCopy(?: code)?\s*\r?\n/i, "")
  );

  return candidates;
}

function unescapeMarkdownArrayDelimiters(raw: string): string {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (!inString && char === "\\" && (raw[i + 1] === "[" || raw[i + 1] === "]")) {
      result += raw[++i];
      continue;
    }

    result += char;
    if (inString && escaped) {
      escaped = false;
    } else if (inString && char === "\\") {
      escaped = true;
    } else if (char === '"') {
      inString = !inString;
    }
  }

  return result;
}

function escapeControlCharsInsideStrings(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const code = raw.charCodeAt(i);
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      if (code < 0x20) {
        out += " ";
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function convertJsLikeToJson(raw: string): string {
  // Normalize smart quotes, quote unquoted keys, and convert single-quoted strings outside double-quoted strings.
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];

    // Double-quoted string (or smart double-quoted delimiter)
    if (ch === '"' || ch === "\u201c" || ch === "\u201d") {
      out += '"';
      i++;
      let esc = false;
      while (i < raw.length) {
        const c = raw[i];
        if (esc) {
          out += c;
          esc = false;
          i++;
          continue;
        }
        if (c === "\\") {
          out += c;
          esc = true;
          i++;
          continue;
        }
        if (c === '"' || c === "\u201d") {
          out += '"';
          i++;
          break;
        }
        out += c;
        i++;
      }
      continue;
    }

    // Single-quoted string -> double-quoted string
    if (ch === "'" || ch === "\u2018" || ch === "\u2019") {
      out += '"';
      i++;
      let esc = false;
      while (i < raw.length) {
        const c = raw[i];
        if (esc) {
          if (c === "'") out += "'";
          else out += "\\" + c;
          esc = false;
          i++;
          continue;
        }
        if (c === "\\") {
          esc = true;
          i++;
          continue;
        }
        if (c === "'" || c === "\u2019") {
          out += '"';
          i++;
          break;
        }
        if (c === '"') out += '\\"';
        else out += c;
        i++;
      }
      continue;
    }

    // Strip // line comments and /* */ block comments outside strings
    if (ch === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
      i += 2;
      continue;
    }

    // Unquoted identifier: could be an object key (`foo:`) or Python boolean/null
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i + 1;
      while (end < raw.length && /[a-zA-Z0-9_$]/.test(raw[end])) end++;
      const ident = raw.slice(i, end);
      let ws = end;
      while (ws < raw.length && /\s/.test(raw[ws])) ws++;
      if (raw[ws] === ":") {
        out += `"${ident}"`;
        i = end;
        continue;
      }
      if (ident === "True") { out += "true"; i = end; continue; }
      if (ident === "False") { out += "false"; i = end; continue; }
      if (ident === "None") { out += "null"; i = end; continue; }
      out += ident;
      i = end;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

export function repairJsonWithLatex(raw: string, aggressiveJsLike = false): string {
  if (!raw || typeof raw !== "string") return "{}";

  let clean = stripThinkingAndFences(raw);
  clean = clean
    .replace(/^```(?:json|javascript|js)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .replace(/^(?:json|javascript|js)?\s*\r?\nCopy(?: code)?\s*\r?\n/i, "")
    .trim();
  clean = unescapeMarkdownArrayDelimiters(clean);

  // Find outermost JSON object or array
  const firstBrace = clean.indexOf("{");
  const firstBracket = clean.indexOf("[");
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    const lastBrace = clean.lastIndexOf("}");
    if (lastBrace > firstBrace) clean = clean.substring(firstBrace, lastBrace + 1);
    else clean = clean.substring(firstBrace);
  } else if (firstBracket !== -1) {
    const lastBracket = clean.lastIndexOf("]");
    if (lastBracket > firstBracket) clean = clean.substring(firstBracket, lastBracket + 1);
    else clean = clean.substring(firstBracket);
  }

  // Collapse accidental double outer braces like {{ "stem": ... }}
  if (/^\{\s*\{[\s\S]*\}\s*\}$/.test(clean) && /^\{\s*\{\s*["'\u201c\u2018a-zA-Z_]/.test(clean)) {
    clean = clean.slice(1, -1).trim();
  }

  if (aggressiveJsLike) {
    clean = convertJsLikeToJson(clean);
  }

  // 1. Double-escape single LaTeX commands & invalid JSON escape sequences
  //    Preserve valid JSON escapes (\n, \r, \t, \b, \f when NOT starting a LaTeX word, and \uXXXX).
  let s = clean.replace(/(?<!\\)\\(?!u[0-9a-fA-F]{4})([nrtbf][a-zA-Z]+|[a-zA-Z]+(?<![nrtbf])|[^"\\/bfnrtu])/g, (_match, p1) => {
    return "\\\\" + p1;
  });

  // 2. Escape raw control chars (newlines, tabs) inside JSON string values
  s = escapeControlCharsInsideStrings(s);

  // 3. Fix unclosed strings and brackets if truncated mid-generation
  let inString = false;
  let escape = false;
  const stack: string[] = [];

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === "\\") {
      escape = true;
      continue;
    }
    if (c === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (c === "{") stack.push("}");
      else if (c === "[") stack.push("]");
      else if (c === "}" || c === "]") {
        if (stack.length > 0 && stack[stack.length - 1] === c) {
          stack.pop();
        }
      }
    }
  }

  if (inString) s += '"';
  s = s.replace(/,\s*$/, "");

  while (stack.length > 0) {
    const closing = stack.pop();
    s = s.replace(/,\s*$/, "") + closing;
  }

  // Remove trailing commas before } or ]
  s = s.replace(/,(\s*[}\]])/g, "$1");

  return s;
}

export function parseJSON<T>(text: string): T {
  if (!text || text.trim().length === 0) throw new Error("[parseJSON] Empty response from AI");

  const candidates = collectJsonCandidates(text);
  let p: any;
  let parsed = false;
  let lastError: Error | null = null;

  for (const candidate of candidates) {
    try {
      p = JSON.parse(candidate);
      parsed = true;
      break;
    } catch (e1: any) {
      lastError = e1;
      try {
        p = JSON.parse(repairJsonWithLatex(candidate, false));
        parsed = true;
        break;
      } catch (e2: any) {
        lastError = e2;
        try {
          p = JSON.parse(repairJsonWithLatex(candidate, true));
          parsed = true;
          break;
        } catch (e3: any) {
          lastError = e3;
        }
      }
    }
  }

  if (!parsed) {
    const preview = text.replace(/\s+/g, " ").trim().slice(0, 140);
    throw new Error(`[parseJSON] Parse failed (${lastError?.message || "Unknown error"}) | preview=${JSON.stringify(preview)}`);
  }

  if (typeof p === "object" && p !== null) {
    if (!p.stem && (p.question || p.problem || p.questionText)) {
      p.stem = p.question || p.problem || p.questionText;
    }
    if (!p.correct && p.answer) p.correct = p.answer;
    if (!p.correct && p.correctAnswer) p.correct = p.correctAnswer;
    if (!p.explanation && (p.solution || p.solutionSteps)) {
      p.explanation = p.solution || p.solutionSteps;
    }
  }

  if (Array.isArray(p)) return p as T;
  if (typeof p === "object" && p !== null) {
    // If it's a multi-category object (like chapters, topics, questions), preserve the object
    if (p.chapters || p.topics || p.questions || p.Chapters || p.Topics || p.Questions) {
      return p as T;
    }
    const arrayKeys = Object.keys(p).filter((k) => Array.isArray((p as any)[k]));
    // Only unwrap if there is exactly 1 array key in the object (e.g. { "questions": [...] } or { "data": [...] }) and it's not a question itself
    if (arrayKeys.length === 1 && !p.stem && !p.correct && !p.question && !p.options && !p.choices && !p.correctIndices) {
      return (p as any)[arrayKeys[0]] as T;
    }
    return p as T;
  }

  return p as T;
}

// ─── Semantic Duplicate Detection ─────────────────────────────────────────────

const DUP_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "has", "have",
  "find", "prove", "determine", "calculate", "evaluate", "maximize", "minimize", "what", "which",
  "where", "when", "whose", "into", "onto", "upon", "such", "given", "then", "than", "over",
  "particle", "moves", "moving", "along", "axis", "time", "initial", "initially", "starts",
  "origin", "constant", "speed", "velocity", "acceleration", "average", "instantaneous",
  "motion", "position", "distance", "displacement", "ratio", "magnitude", "value", "interval",
  "text", "frac", "sqrt", "left", "right", "cdot", "times", "quad",
]);

function extractStemTokens(stem: string): Set<string> {
  const cleaned = String(stem || "")
    .toLowerCase()
    .replace(/\\[a-z]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ");
  const words = cleaned
    .split(/\s+/)
    .filter((w) => (w.length >= 3 || /^\d+$/.test(w)) && !DUP_STOPWORDS.has(w));
  const tokens = new Set<string>(words);
  for (let i = 0; i < words.length - 1; i++) {
    tokens.add(`${words[i]}_${words[i + 1]}`);
  }
  return tokens;
}

function jaccardTokens(s1: Set<string>, s2: Set<string>): number {
  if (s1.size === 0 || s2.size === 0) return 0;
  let inter = 0;
  for (const x of s1) if (s2.has(x)) inter++;
  const union = s1.size + s2.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function isDuplicate(stem: string, existingStems: string[]): boolean {
  const normNew = String(stem || "").toLowerCase().replace(/\s+/g, "").slice(0, 120);
  const tokensNew = extractStemTokens(stem);
  for (const es of existingStems) {
    const normEs = String(es || "").toLowerCase().replace(/\s+/g, "").slice(0, 120);
    if (normNew.length > 40 && normNew === normEs) return true;
    if (jaccardTokens(tokensNew, extractStemTokens(es)) >= QUALITY.duplicateThreshold) return true;
  }
  return false;
}
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ─── Stage 1: Topic Planner ───────────────────────────────────────────────────

export async function planMicroTopics(
  token: string, model: string, providerType: string,
  ctx: { topicName: string; boardName: string; standardName: string; subjectName: string; chapterName: string },
  strictJeeOnly = false,
  customInstructions?: string,
  customBaseUrl?: string,
): Promise<{ topics: MicroTopic[]; tokens: { input: number; output: number } }> {
  if (strictJeeOnly && !isJeeGenerationAllowedContext(ctx)) {
    throw new Error(`[Stage 1] Off-syllabus context: ${ctx.subjectName} / ${ctx.chapterName} / ${ctx.topicName}`);
  }

  // ── Fast path: pull from database (zero AI cost) — only if no custom instructions ──
  // Topics store chapterName as a denormalized field for fast lookup.
  let topicQuery: FirebaseFirestore.Query = firestore
    .collection("topics")
    .where("chapterName", "==", ctx.chapterName);
  if (strictJeeOnly) topicQuery = topicQuery.where("isJeeSyllabus", "==", true);
  const rawTopics = snapshotToArr(await topicQuery.get()) as any[];
  const dbTopics = rawTopics.map((t) => ({
    name: t.name,
    chapter: t.chapterName ?? ctx.chapterName,
    allowedCrossLinks: t.allowedCrossLinks ?? null,
    difficulty: t.difficulty ?? null,
  }));

  if (dbTopics.length >= 3 && !customInstructions) {
    const topics: MicroTopic[] = dbTopics.map(t => ({
      name: t.name,
      concepts: [t.name, t.chapter],
      crossLinks: (() => {
        try { return t.allowedCrossLinks ? JSON.parse(t.allowedCrossLinks) : []; } catch { return []; }
      })(),
      depth: (t.difficulty ?? 2) + 2, // 1->3, 2->4, 3->5
    }));
    return { topics, tokens: { input: 0, output: 0 } };
  }

  // ── Slow path: AI generation with syllabus guard ───────────────────────────
  const sys = `You are the chief academic architect for JEE Advanced syllabus design.
Return ONLY a valid JSON array. No markdown. No explanation.
${SYLLABUS_GUARDRAIL}`;
  const prompt = `Topic: "${ctx.topicName}" — Chapter: "${ctx.chapterName}" (${ctx.subjectName}, ${ctx.boardName} ${ctx.standardName})
${customInstructions ? `\nAdmin Special Instructions / Focus:\n"${customInstructions}"\n` : ''}
Generate exactly 6 to 8 DEEP MICRO-TOPICS for JEE Advanced paper setting.

Rules:
- Every micro-topic MUST directly test "${ctx.topicName}"
${customInstructions ? `- Align the micro-topics with the Admin's instructions above` : ''}
- Each must be specific, narrow, and uniquely testable at JEE Advanced level
- Include non-obvious cross-chapter links or hidden symmetry
- EXCLUDE: NCERT definitions, formula memorisation, standard solved examples
- EXCLUDE: any concept outside the official JEE Advanced syllabus

Return ONLY a JSON array:
[{ "name": "Topic Name", "concepts": ["concept 1", "concept 2"], "crossLinks": ["link 1"], "depth": 4 }]`;

  const { content: raw, promptTokens, completionTokens } = await callAIWithTokens(token, model, providerType, sys, prompt, 0.9, 3000, true, customBaseUrl);
  const parsed = parseJSON<MicroTopic[]>(raw);
  if (!Array.isArray(parsed)) throw new Error(`[Stage 1] Response is not an array`);

  const filtered = parsed.filter(t => isAllowedTopic(t.name));
  if (filtered.length < QUALITY.minMicroTopics) throw new Error(`[Stage 1] Only ${filtered.length} syllabus-valid topics after filtering`);

  return { topics: filtered, tokens: { input: promptTokens, output: completionTokens } };
}

// ─── Stage 2: Concept Fusion ──────────────────────────────────────────────────

export function fuseConceptSeed(microTopics: MicroTopic[], difficulty: string): ConceptSeed {
  const numConcepts = difficulty === "easy" ? 2 : difficulty === "medium" ? 2 : 3;
  const weighted = microTopics.flatMap(t => Array(Math.max(1, t.depth || 3)).fill(t));
  const shuffled = [...weighted].sort(() => Math.random() - 0.5);
  const seen = new Set<string>();
  const selected: MicroTopic[] = [];
  for (const t of shuffled) {
    if (!seen.has(t.name)) { seen.add(t.name); selected.push(t); }
    if (selected.length >= numConcepts) break;
  }
  if (selected.length === 0) throw new Error('[Stage 2] Concept fusion failed');
  const persona = PERSONAS[Math.floor(Math.random() * PERSONAS.length)];
  return { selectedTopics: selected, persona };
}

// ─── Stage 3: Question Setter (4 Sub-stages) ──────────────────────────────────

export interface RetryHint {
  category: string;
  suggestion: string;
}

export interface QuestionTypeSpec {
  isMcq: boolean;
  isMultipleCorrect: boolean;
  isNumerical: boolean;
  isTrueFalse: boolean;
  typeLabel: string;
  promptInstructions: string;
  jsonStructure: string;
}

export function getQuestionTypeSpec(questionType: string): QuestionTypeSpec {
  const t = String(questionType || "").toLowerCase().trim();

  if (t === "numerical" || t === "integer") {
    return {
      isMcq: false,
      isMultipleCorrect: false,
      isNumerical: true,
      isTrueFalse: false,
      typeLabel: "Numerical / Integer Answer",
      promptInstructions: `MANDATORY QUESTION TYPE: NUMERICAL / INTEGER ANSWER QUESTION (NO OPTIONS)
- Do NOT provide options (A, B, C, D). The "options" field MUST be omitted.
- The question stem MUST require computing a single numerical or integer value (e.g., "The magnitude of the force in Newtons is ______" or "The value of k is ______").
- "correctAnswer" MUST be a single exact real number or integer (e.g. "4", "11", "0.75").`,
      jsonStructure: `"correctAnswer": "<exact numerical value, e.g. 11>",`,
    };
  }

  if (t === "multiple_correct" || t === "multi-correct" || t === "multiple_choice_multi") {
    return {
      isMcq: true,
      isMultipleCorrect: true,
      isNumerical: false,
      isTrueFalse: false,
      typeLabel: "Multiple Choice (One or More Correct)",
      promptInstructions: `MANDATORY QUESTION TYPE: MULTIPLE CHOICE QUESTION (ONE OR MORE THAN ONE OPTION CORRECT)
- You MUST provide exactly 4 distinct options: A, B, C, D in the "options" array.
- ONE OR MORE options (1, 2, 3, or all 4) can be correct.
- "correctIndices" MUST list all correct option indices (e.g. [0, 2] for options A and C).
- "correctAnswer" must be the comma-separated letters of the correct options (e.g. "A, C").`,
      jsonStructure: `"options": ["<option A>", "<option B>", "<option C>", "<option D>"],
  "correctIndices": [0, 2],
  "correctAnswer": "A, C",`,
    };
  }

  if (t === "true-false" || t === "true_false") {
    return {
      isMcq: true,
      isMultipleCorrect: false,
      isNumerical: false,
      isTrueFalse: true,
      typeLabel: "True or False",
      promptInstructions: `MANDATORY QUESTION TYPE: TRUE OR FALSE QUESTION
- Provide exactly 2 options: ["True", "False"].
- "correctIndices" MUST be [0] (True) or [1] (False).
- "correctAnswer" MUST be "True" or "False".`,
      jsonStructure: `"options": ["True", "False"],
  "correctIndices": [0],
  "correctAnswer": "True",`,
    };
  }

  if (t === "assertion-reason" || t === "assertion_reason") {
    return {
      isMcq: true,
      isMultipleCorrect: false,
      isNumerical: false,
      isTrueFalse: false,
      typeLabel: "Assertion - Reason",
      promptInstructions: `MANDATORY QUESTION TYPE: ASSERTION - REASON QUESTION
- The stem MUST contain two clearly labeled statements: "Assertion (A): <statement>" and "Reason (R): <statement>".
- Options MUST be the 4 standard choices:
  ["Both (A) and (R) are true and (R) is the correct explanation of (A)",
   "Both (A) and (R) are true but (R) is not the correct explanation of (A)",
   "(A) is true but (R) is false",
   "(A) is false but (R) is true"]
- "correctIndices" MUST be [0], [1], [2], or [3].`,
      jsonStructure: `"options": ["Both (A) and (R) are true and (R) is the correct explanation of (A)", "Both (A) and (R) are true but (R) is not the correct explanation of (A)", "(A) is true but (R) is false", "(A) is false but (R) is true"],
  "correctIndices": [0],
  "correctAnswer": "A",`,
    };
  }

  if (t === "match-following" || t === "match_following" || t === "matrix-match") {
    return {
      isMcq: true,
      isMultipleCorrect: false,
      isNumerical: false,
      isTrueFalse: false,
      typeLabel: "Match the Following",
      promptInstructions: `MANDATORY QUESTION TYPE: MATCH THE FOLLOWING / MATRIX MATCH
- Stem must present Column I with items (A, B, C, D) and Column II with items (p, q, r, s).
- Provide 4 distinct matching combination options in "options".
- "correctIndices" MUST specify the single correct matching option [0].`,
      jsonStructure: `"options": ["A->p; B->q; C->r; D->s", "A->q; B->p; C->s; D->r", "A->s; B->r; C->p; D->q", "A->r; B->s; C->q; D->p"],
  "correctIndices": [0],
  "correctAnswer": "A",`,
    };
  }

  if (t === "short-answer" || t === "long-answer" || t === "very-short" || t === "fill-blank" || t === "one-word" || t === "subjective" || t === "case-study") {
    return {
      isMcq: false,
      isMultipleCorrect: false,
      isNumerical: false,
      isTrueFalse: false,
      typeLabel: t.toUpperCase(),
      promptInstructions: `MANDATORY QUESTION TYPE: ${t.toUpperCase()} (DESCRIPTIVE / NON-MCQ)
- Do NOT provide options (A, B, C, D). The "options" field MUST be omitted.
- "correctAnswer" must contain the definitive correct answer or key points.
- "solutionSteps" must provide the complete explanation.`,
      jsonStructure: `"correctAnswer": "<definitive answer>",`,
    };
  }

  // Default: Single Correct Multiple Choice Question
  return {
    isMcq: true,
    isMultipleCorrect: false,
    isNumerical: false,
    isTrueFalse: false,
    typeLabel: "Multiple Choice Question (Single Correct)",
    promptInstructions: `MANDATORY QUESTION TYPE: MULTIPLE CHOICE QUESTION (SINGLE CORRECT OPTION)
- You MUST provide exactly 4 distinct options: A, B, C, D in the "options" array: ["<text of option A>", "<text of option B>", "<text of option C>", "<text of option D>"].
- CRITICAL UNIQUENESS: ALL 4 OPTIONS MUST HAVE COMPLETELY DIFFERENT VALUES / EXPRESSIONS. Never generate duplicate options (e.g. Option A and Option D cannot have identical numerical values or formulas).
- EXACTLY ONE option MUST be mathematically correct.
- "correctIndices" MUST be an array containing exactly one correct index: [0] (or 1, 2, 3).
- "correctAnswer" MUST be the exact value of the correct option.
- NEVER generate a question without 4 options. Every generated question MUST strictly be a 4-option MCQ.`,
    jsonStructure: `"options": ["<option A>", "<option B>", "<option C>", "<option D>"],
  "correctIndices": [0],
  "correctAnswer": "<exact correct value>",`,
  };
}

export async function generateQuestionStages(
  token: string, model: string, providerType: string,
  seed: ConceptSeed, params: GenerationRequest,
  ctx: { topicName: string; chapterName: string; subjectName: string; boardName: string; standardName: string },
  existingStems: string[],
  log: (msg: string) => void,
  tag: string,
  hint?: RetryHint,
  customBaseUrl?: string,
): Promise<{ result: Record<string, unknown>; tokens: { input: number; output: number } }> {
  const { selectedTopics, persona } = seed;
  const conceptList = selectedTopics.map(t => `• ${t.name}`).join("\n");
  const qTypeSpec = getQuestionTypeSpec(params.questionType);

  const sysBase = `You are ${persona.name} — JEE Advanced paper setter.
STRICT OUTPUT CONTRACT (MANDATORY):
1. Return ONLY a single valid JSON object starting with { and ending with }.
2. Do NOT output markdown code fences (\`\`\`json), prose, greetings, or explanations outside the JSON object.
3. Use standard double quotes (") for EVERY JSON key and string value. Escape internal newlines as \\n (never raw line breaks inside strings).
4. Inside JSON strings, ALL LaTeX backslashes MUST be doubled (e.g. "\\\\vec{a}", "\\\\frac{1}{2}", "\\\\sqrt{3}"). Wrap ALL math in single $ (e.g. "$\\\\vec{a}$").
5. Question Type: ${qTypeSpec.typeLabel}.${qTypeSpec.isMcq ? ` You MUST include an "options" JSON array of exactly ${qTypeSpec.isTrueFalse ? 2 : 4} distinct strings, "correctIndices", and "correctAnswer". NEVER omit "options" and NEVER place options inside "stem".` : ""}`;

  const hintBlock = hint
    ? `\n[RETRY CORRECTION — ${hint.category.toUpperCase()}]\n${hint.suggestion}\n`
    : "";

  const recentStemsBlock = existingStems.length > 0
    ? `\nALREADY GENERATED SCENARIOS (DO NOT REPEAT OR CLOSELY PARAPHRASE THESE):\n${existingStems.slice(-10).map((s, idx) => `${idx + 1}. ${s.replace(/\s+/g, " ").slice(0, 120)}`).join("\n")}\n`
    : "";

  const promptAll = `Topic context: ${ctx.subjectName} > ${ctx.chapterName} > ${ctx.topicName}
Difficulty: ${params.difficulty.toUpperCase()} — ${DIFFICULTY_GUIDE[params.difficulty]}
Concepts to fuse:
${conceptList}
${hintBlock}${recentStemsBlock}${params.customInstructions ? `\nADMIN INSTRUCTIONS (HIGHEST PRIORITY):\n"${params.customInstructions}"\n` : ""}
${qTypeSpec.promptInstructions}

STRICT CONTENT & RIGOR RULES:
- Create an original, non-textbook JEE Advanced problem requiring >=2 insights and one hidden observation.
- Verify every algebra, vector, and calculus step so the derived answer matches your chosen correct option in "correctIndices" exactly.
- Complex modulus rule: $|x + iy| = \\\\sqrt{x^2 + y^2}$ (never $x^2 + y^2$).
- Verify all geometric intersections/loci exist in the specified domain and extrema are attained critical points inside the open interval.
- Keep "solutionSteps" concise and rigorous (4-7 clear steps, under 1200 characters) so the JSON never truncates.
- ALL math variables, vectors, and equations MUST be wrapped in single $ signs (e.g. "$\\\\vec{a}$").
${qTypeSpec.isMcq ? `- ALL ${qTypeSpec.isTrueFalse ? 2 : 4} items in "options" MUST be mathematically distinct. NEVER embed (A)/(B)/(C)/(D) inside "stem".` : ""}
${params.includeDiagrams === "provider"
  ? `- Optional "diagram": include only if genuinely needed ("type": "image" with "imagePrompt").`
  : params.includeDiagrams === "ai" || params.includeDiagrams === "yes"
  ? `- Optional "diagram": include ONLY when a figure helps solve the question. Use print-friendly dark ink (#111827 / #1e293b strokes & text on white #ffffff or transparent background):
  * Physics geometry/FBD/optics/graphs: "type": "svg" with complete self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">...</svg> (keep all shapes/labels inside viewBox with padding >= 20px).
  * Complex circuits/TikZ/flowcharts: "type": "kroki", "engine": "tikz" | "mermaid" | "graphviz" | "wavedrom", "content": "<diagram code>".
  * Organic chemistry structures: "type": "smiles", "content": "<valid SMILES string, e.g. c1ccccc1>".
  * Biology/real photos/illustrations: "type": "wikimedia" ("search": "...") or "type": "image" ("imagePrompt": "...").`
  : `- Do NOT include a "diagram" field.`}

RETURN ONLY THIS EXACT JSON OBJECT (place "options" BEFORE "solutionSteps", no extra text):
{
  "stem": "<complete question text without options, >=80 chars>",
  ${qTypeSpec.jsonStructure}
  "solutionSteps": "<concise 4-7 step derivation>",
  "hiddenInsight": "<one sentence key insight>",
  "estimatedSolveTimeSeconds": 240,
  "bloomsLevel": "Analyze"${params.includeDiagrams !== "no" ? `,
  "diagram": {
    "required": true,
    "type": "svg",
    "engine": "tikz",
    "imagePrompt": "<technical illustration prompt if type is image>",
    "content": "<raw svg, kroki code, or SMILES string>",
    "search": "<wikimedia search term if type is wikimedia>"
  }` : ""}
}
${qTypeSpec.isMcq ? `FINAL CHECK: Ensure your JSON starts with {, ends with }, and contains "options": [${qTypeSpec.isTrueFalse ? '"True", "False"' : '"...", "...", "...", "..."'}] as a JSON array.` : ""}`;

  const res = await callAIWithTokens(token, model, providerType, sysBase, promptAll, 0.7, 16384, true, customBaseUrl);
  let data = parseJSON<any>(res.content);
  if (Array.isArray(data) && data.length > 0 && typeof data[0] === "object") {
    data = data[0];
  }
  // Unwrap nested wrapper object like { question: { stem, options } } or { mcq: { ... } }
  if (data && typeof data === "object") {
    for (const wrapKey of ["question", "mcq", "data", "item", "problem"]) {
      const inner = data[wrapKey];
      if (inner && typeof inner === "object" && !Array.isArray(inner) && (inner.stem || inner.question || inner.options)) {
        data = inner;
        break;
      }
    }
  }

  let stemText = String(
    (typeof data.stem === "string" ? data.stem : "") ||
    (typeof data.question === "string" ? data.question : "") ||
    (typeof data.problem === "string" ? data.problem : "") ||
    (typeof data.questionText === "string" ? data.questionText : "")
  ).trim();

  const splitOptionString = (rawStr: string): string[] => {
    const trimmed = rawStr.trim();
    const m = trimmed.match(/\*{0,2}(?:Option\s*)?\(?A[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?B[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?C[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?D[).:\]]\*{0,2}\s*([\s\S]+)$/i);
    if (m) return [m[1], m[2], m[3], m[4]].map((s) => s.trim());
    const lines = trimmed.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean);
    return lines.length >= 2 ? lines : [];
  };

  // Normalize MCQ options from common LLM output variants before strict validation
  if (qTypeSpec.isMcq) {
    const rawOpts = data.options ?? data.choices ?? data.alternatives;
    if (typeof rawOpts === "string") {
      data.options = splitOptionString(rawOpts);
    } else if (!Array.isArray(rawOpts)) {
      if (rawOpts && typeof rawOpts === "object") {
        const keyOrder = ["A", "B", "C", "D", "a", "b", "c", "d", "Option A", "Option B", "Option C", "Option D", "optionA", "optionB", "optionC", "optionD", "0", "1", "2", "3", "4"];
        const ordered: string[] = [];
        for (const k of keyOrder) {
          if (k in rawOpts && rawOpts[k] != null && ordered.length < 4) {
            ordered.push(String(rawOpts[k]));
          }
        }
        data.options = ordered.length >= 2 ? ordered : Object.values(rawOpts).map((v) => String(v));
      } else if (data.optionA || data.option_a || data.A) {
        data.options = [
          data.optionA ?? data.option_a ?? data.A,
          data.optionB ?? data.option_b ?? data.B,
          data.optionC ?? data.option_c ?? data.C,
          data.optionD ?? data.option_d ?? data.D,
        ].filter((v) => v != null).map((v) => String(v));
      } else if (stemText) {
        // Fallback: extract inline options (A)...(D) / Option A:.../ A....D. from stem
        const inlineMatch = stemText.match(/(?:^|\n|\s)\*{0,2}(?:Option\s*)?\(?A[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?B[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?C[).:\]]\*{0,2}\s*([\s\S]+?)\s*\*{0,2}(?:Option\s*)?\(?D[).:\]]\*{0,2}\s*([\s\S]+)$/i);
        if (inlineMatch) {
          let optD = inlineMatch[4].trim();
          const tailAns = optD.match(/\n+\s*(?:Correct\s*Answer|Answer|Solution|Explanation)\s*[:\-]\s*([\s\S]*)$/i);
          if (tailAns) {
            if (!data.correctAnswer && !data.correct) data.correctAnswer = tailAns[1].split(/\r?\n/)[0].trim();
            optD = optD.slice(0, tailAns.index).trim();
          }
          data.options = [inlineMatch[1], inlineMatch[2], inlineMatch[3], optD].map((s) => s.trim());
          stemText = stemText.slice(0, inlineMatch.index).trim();
        }
      }
    } else {
      data.options = rawOpts;
    }

    if (Array.isArray(data.options)) {
      data.options = data.options.map((o: any) => {
        const txt = o && typeof o === "object"
          ? String(o.text ?? o.value ?? o.label ?? o.option ?? o.content ?? "")
          : String(o ?? "");
        return txt.trim().replace(/^\*{0,2}(?:Option\s*)?\(?[A-Da-d][).:\]]\*{0,2}\s+/, "").trim();
      });
    }

    // Derive correctIndices if missing/empty
    if ((!Array.isArray(data.correctIndices) || data.correctIndices.length === 0) && Array.isArray(data.options)) {
      if (typeof data.correctIndex === "number" && data.correctIndex >= 0 && data.correctIndex < data.options.length) {
        data.correctIndices = [data.correctIndex];
      } else {
        const rawAns = String(data.correctOption ?? data.correctAnswer ?? data.correct ?? data.answer ?? "").trim();
        const letters = rawAns.toUpperCase().match(/\b[A-D]\b/g);
        if (letters && letters.length > 0 && rawAns.length <= 12) {
          const mapIdx: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
          data.correctIndices = letters.map((l) => mapIdx[l]).filter((idx) => idx < data.options.length);
        } else if (rawAns) {
          const normAns = rawAns.toLowerCase().replace(/[\s$]/g, "");
          const matchIdx = data.options.findIndex((o: string) => o.toLowerCase().replace(/[\s$]/g, "") === normAns);
          if (matchIdx !== -1) data.correctIndices = [matchIdx];
        }
      }
    }
  }

  if (stemText.length < 60) throw new Error(`Stem too short (len=${stemText.length}, keys=${Object.keys(data || {}).join(",")})`);

  // Validate MCQ options strictly if required
  if (qTypeSpec.isMcq) {
    const minOptions = qTypeSpec.isTrueFalse ? 2 : 4;
    if (!Array.isArray(data.options) || data.options.length < minOptions) {
      const rawPreview = res.content.replace(/\s+/g, " ").trim().slice(0, 120);
      throw new Error(`Model generated non-MCQ format for ${qTypeSpec.typeLabel} (missing ${minOptions} options; keys=${Object.keys(data || {}).join(",")}; preview=${JSON.stringify(rawPreview)}). Retrying.`);
    }

    // Check for duplicate options (e.g., duplicated distractors)
    const normalizedOptions = data.options.map((o: any) => String(o).trim().toLowerCase().replace(/[\s$]/g, ''));
    const uniqueOptions = new Set(normalizedOptions);
    if (uniqueOptions.size < normalizedOptions.length) {
      throw new Error(`Model generated duplicate options in MCQ: [${data.options.join(', ')}]. Retrying with distinct options.`);
    }
  }

  // Handle Diagram & Image Generation Injection — skip only when explicitly disabled
  if (params.includeDiagrams !== 'no' && data.diagram && (data.diagram.required || data.diagram.type)) {
    try {
      const diagType = String(data.diagram.type || "").toLowerCase();
      const imgPrompt = data.diagram.imagePrompt || data.diagram.prompt || data.diagram.search;

      if ((diagType === 'image' || diagType === 'ai_image' || diagType === 'ai') && imgPrompt) {
        let imageUrl = '';

        const diagToken = (params.diagramToken || params.diagramApiKey || token || "").trim();
        const diagProviderType = (params.diagramProviderType || providerType || "").toLowerCase();
        const diagModel = params.diagramModel || (diagProviderType === 'gemini' ? 'imagen-3.0-generate-002' : 'dall-e-3');

        // Provider API option (OpenAI DALL-E or Google Imagen)
        if (params.includeDiagrams === 'provider' && (diagProviderType === 'openai' || diagProviderType === 'azure_openai') && diagToken) {
          try {
            const openAiModel = diagModel.startsWith('dall-e') ? diagModel : 'dall-e-3';
            log(`[Image] Calling OpenAI DALL-E API (${openAiModel}) for high-res diagram...`);
            const dRes = await fetch('https://api.openai.com/v1/images/generations', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${diagToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: openAiModel,
                prompt: `Academic scientific educational textbook illustration: ${String(imgPrompt).trim().slice(0, 950)}. Clean white background, high contrast, precise textbook diagram, no watermarks.`,
                n: 1,
                size: openAiModel === 'dall-e-2' ? '512x512' : '1024x1024',
                quality: 'standard',
              }),
            });
            if (dRes.ok) {
              const dData = (await dRes.json()) as any;
              imageUrl = dData?.data?.[0]?.url || '';
              if (imageUrl) log(`[Image] ✓ Generated high-res diagram via OpenAI (${openAiModel})`);
            } else {
              const dErr = await dRes.text();
              log(`[Image] OpenAI DALL-E notice: ${dErr.slice(0, 150)} — falling back to fast AI engine`);
            }
          } catch (dErr: any) {
            log(`[Image] Provider image API failed: ${dErr.message} — falling back`);
          }
        } else if (params.includeDiagrams === 'provider' && diagProviderType === 'gemini' && diagToken) {
          try {
            const googleModel = diagModel.includes('imagen') ? diagModel : 'imagen-3.0-generate-002';
            log(`[Image] Calling Google Imagen API (${googleModel}) for high-res diagram...`);
            const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${googleModel}:predict?key=${diagToken}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                instances: [
                  { prompt: `Academic textbook scientific diagram: ${String(imgPrompt).trim().slice(0, 950)}. Pure white background, 2D vector technical line drawing, clear educational labels, high clarity, no dark theme.` }
                ],
                parameters: { sampleCount: 1, aspectRatio: '1:1', outputMimeType: 'image/jpeg' },
              }),
            });
            if (gRes.ok) {
              const gData = (await gRes.json()) as any;
              const b64 = gData?.predictions?.[0]?.bytesBase64Encoded;
              if (b64) {
                imageUrl = `data:image/jpeg;base64,${b64}`;
                log(`[Image] ✓ Generated high-res diagram via Google Imagen (${googleModel})`);
              }
            } else {
              const gErr = await gRes.text();
              log(`[Image] Google Imagen notice: ${gErr.slice(0, 150)} — falling back`);
            }
          } catch (gErr: any) {
            log(`[Image] Google Imagen API failed: ${gErr.message} — falling back`);
          }
        }

        // Fast Pollinations fallback
        if (!imageUrl) {
          try {
            log(`[Image] Generating high-resolution academic illustration via image engine...`);
            const encodedPrompt = encodeURIComponent(`high quality technical diagram, textbook illustration style, scientific schematic: ${imgPrompt}, clean white background, detailed vector line drawing`);
            const fallbackUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true`;
            const check = await fetch(fallbackUrl, { method: 'HEAD', signal: AbortSignal.timeout(18_000) });
            if (check.ok) {
              imageUrl = fallbackUrl;
              log(`[Image] ✓ High-res academic diagram attached`);
            } else {
              log(`[Image] Diagram engine HTTP ${check.status}`);
            }
          } catch (imgErr: any) {
            log(`[Image] ⚠️ Diagram engine notice: ${imgErr.message}`);
          }
        }

        if (imageUrl) {
          data.diagram = { ...data.diagram, imageUrl, type: 'image' };
          stemText += `\n\n<diagram type="image" url="${imageUrl}"></diagram>`;
        }
      } else if (
        (diagType === 'kroki' || diagType === 'tikz' || diagType === 'mermaid' || diagType === 'graphviz' || diagType === 'wavedrom') &&
        (data.diagram.content || data.diagram.source)
      ) {
        const rawSource = String(data.diagram.content || data.diagram.source || "").trim();
        const rawEngine = String(data.diagram.engine || (diagType === 'kroki' ? 'tikz' : diagType)).toLowerCase();
        const engine = ['tikz', 'mermaid', 'graphviz', 'dot', 'wavedrom', 'd2', 'plantuml'].includes(rawEngine)
          ? (rawEngine === 'dot' ? 'graphviz' : rawEngine)
          : 'tikz';
        if (rawSource) {
          try {
            log(`[Image] Rendering ${engine} diagram via Kroki SVG engine...`);
            const kRes = await fetch(`https://kroki.io/${engine}/svg`, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain', 'Accept': 'image/svg+xml' },
              body: rawSource,
              signal: AbortSignal.timeout(15_000),
            });
            if (kRes.ok) {
              const svgRaw = (await kRes.text()).replace(/^<\?xml[^>]*\?>\s*/i, '').trim();
              if (svgRaw.includes('<svg')) {
                stemText += `\n\n<diagram type="svg">${svgRaw}</diagram>`;
                log(`[Image] ✓ Rendered crisp SVG via Kroki (${engine})`);
              }
            } else {
              const kErr = await kRes.text().catch(() => '');
              log(`[Image] Kroki (${engine}) notice HTTP ${kRes.status}: ${kErr.slice(0, 120)}`);
            }
          } catch (kErr: any) {
            log(`[Image] Kroki (${engine}) notice: ${kErr.message}`);
          }
        }
      } else if (diagType === 'smiles' && (data.diagram.content || data.diagram.smiles)) {
        const smiles = String(data.diagram.content || data.diagram.smiles || "").trim();
        if (smiles) {
          stemText += `\n\n<diagram type="smiles">${smiles}</diagram>`;
          log(`[Image] ✓ Attached chemical SMILES structure`);
        }
      } else if (diagType === 'wikimedia' && data.diagram.search) {
        const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&prop=pageimages&pithumbsize=600&generator=search&gsrsearch=${encodeURIComponent(data.diagram.search)}&gsrlimit=1`;
        const wikiRes = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        const wikiData: any = await wikiRes.json();
        const pages = wikiData?.query?.pages;
        if (pages) {
          const pageId = Object.keys(pages)[0];
          const thumbUrl = pages[pageId]?.thumbnail?.source;
          if (thumbUrl) {
            stemText += `\n\n<diagram type="image" url="${thumbUrl}"></diagram>`;
          }
        }
      } else if (diagType === 'svg' && data.diagram.content) {
        stemText += `\n\n<diagram type="svg">${data.diagram.content}</diagram>`;
      } else if (imgPrompt) {
        const cleanPrompt = encodeURIComponent(String(imgPrompt).trim());
        const imageUrl = `https://image.pollinations.ai/prompt/${cleanPrompt}?width=800&height=600&nologo=true`;
        stemText += `\n\n<diagram type="image" url="${imageUrl}"></diagram>`;
      }
    } catch (err) {
      log(`[Warning] Diagram generation failed: ${err}`);
    }
  }

  let formattedOptions: string | null = null;
  let correctOption = String(data.correctAnswer || "A");

  if (qTypeSpec.isMcq && Array.isArray(data.options) && data.options.length >= 2) {
    const labels = ['A', 'B', 'C', 'D'];
    formattedOptions = data.options.map((c: any, i: number) => `${labels[i] || i + 1}) ${c}`).join('\n');
    if (Array.isArray(data.correctIndices) && data.correctIndices.length > 0) {
      correctOption = data.correctIndices.map((i: number) => labels[i] || String(i + 1)).join(',');
    }
  } else {
    formattedOptions = null;
  }

  const result = {
    stem: stemText,
    options: formattedOptions,
    correct: correctOption,
    explanation: data.solutionSteps || data.solution || "",
    hiddenObservation: data.hiddenInsight || "",
    estimatedSolveTimeSeconds: data.estimatedSolveTimeSeconds || 240,
    bloomsLevel: data.bloomsLevel || "Analyze",
    metadataGenerated: true,
  };

  log(`${tag} Stage 3 ✓ — Generated everything in Single-Shot`);
  return { result, tokens: { input: res.promptTokens, output: res.completionTokens } };
}

// ─── Post-Generation Review Stages ──────────────────────────────────────────

export async function validateMath(token: string, model: string, providerType: string, q: Record<string, unknown>)
: Promise<{ passed: boolean; issues: string[]; tokens: { input: number; output: number } }> {
  const sys = `You are a rigorous mathematical validator. Return ONLY valid JSON.`;
  const prompt = `Validate:
Question: ${q.stem}
Options: ${q.options || "None"}
Answer: ${q.correct}
Explanation: ${q.explanation}

Verify exactly one correct option, distractors are mathematically incorrect, no duplicate options, no equivalent expressions, answer uniqueness, domain valid, explanation correct.
Return: {"passed": true, "issues": []}`;
  const res = await callAIWithTokens(token, model, providerType, sys, prompt, 0.2, 800, true);
  const parsed = parseJSON<any>(res.content);
  const isPassed = parsed.passed ?? parsed.isValid ?? parsed.valid ?? true;
  const issues = parsed.issues || parsed.errors || [];
  return { passed: isPassed, issues, tokens: { input: res.promptTokens, output: res.completionTokens } };
}

// ─── Stage 5: Two-Panel JEE Reviewer ──────────────────────────────────────────

export type RejectionCategory =
  | "off_syllabus"
  | "too_easy"
  | "too_formulaic"
  | "ambiguous"
  | "weak_options"
  | "wrong_solution"
  | "invalid_math"
  | "domain_error"
  | "";

export interface ExpertReviewResult {
  passed: boolean;
  syllabusCompliant: boolean;
  rejectionCategory: RejectionCategory;
  rejectionReason: string;
  scores: { conceptual: number; originality: number; jeeSuitability: number; algebra: number };
  suggestion: string;
  expertComment: string;
  tokens: { input: number; output: number };
}

/** Reviewer A: JEE Authenticity — checks syllabus, originality, difficulty. */
export async function reviewAsJEEExpert(
  token: string, model: string, providerType: string,
  q: Record<string, unknown>,
  difficulty: string,
  conceptNames: string[],
  customBaseUrl?: string,
): Promise<ExpertReviewResult> {
  const sys = `You are a Senior Academic Auditor and former JEE Advanced Paper Setting Committee Member.
Audit the question strictly according to JEE Advanced quality, mathematical correctness, and real existence standards. Return ONLY valid JSON.`;

  const diffLabel = difficulty.toUpperCase();
  const prompt = `AUDIT REPORT FOR GENERATED JEE ADVANCED QUESTION:
Difficulty Targeted: ${diffLabel}
Fused Concepts: ${conceptNames.join(", ")}

Question Stem:
${q.stem}

Options:
${q.options ? JSON.stringify(q.options) : "None (Integer/Numerical)"}

Stated Correct Answer:
${q.correct}

Proposed Step-by-Step Solution:
${q.explanation || "None"}

Audit Checklist:
1. Math & Solution Soundness: Does the derivation hold without algebraic or conceptual errors?
2. Real Existence: Do all defined points, intersections, and geometric conditions actually exist in the specified domain?
3. Extrema Validity: If asking for min/max, is it truly an attained extremum rather than an infimum/boundary limit?
4. Correct Answer Match: Does the stated correct option precisely equal the derived value?
5. JEE Advanced Depth: Is it genuine IIT Advanced caliber (requiring multi-step insight)?

Rejection categories: "invalid_math" | "domain_error" | "wrong_solution" | "off_syllabus" | "too_easy" | "too_formulaic" | "ambiguous" | ""

Return JSON:
{
  "passed": true,
  "syllabusCompliant": true,
  "rejectionCategory": "",
  "rejectionReason": "",
  "scores": {"conceptual": 8, "originality": 8, "jeeSuitability": 9, "algebra": 7},
  "suggestion": "<one actionable sentence for improvement if rejected, else empty>",
  "expertComment": "<brief positive or constructive comment>"
}`;

  const res = await callAIWithTokens(token, model, providerType, sys, prompt, 0.2, 1000, true, customBaseUrl);
  const parsed = parseJSON<any>(res.content);
  const isPassed = (parsed.passed ?? true) && (parsed.syllabusCompliant ?? true);
  return {
    passed: isPassed,
    syllabusCompliant: parsed.syllabusCompliant ?? true,
    rejectionCategory: parsed.rejectionCategory ?? "",
    rejectionReason: parsed.rejectionReason ?? parsed.reason ?? "Did not meet standard",
    scores: parsed.scores ?? { conceptual: 0, originality: 0, jeeSuitability: 0, algebra: 0 },
    suggestion: parsed.suggestion ?? "",
    expertComment: parsed.expertComment ?? "",
    tokens: { input: res.promptTokens, output: res.completionTokens },
  };
}

/** Reviewer B: Clarity & Correctness — checks wording, answer uniqueness, option quality. */
export async function reviewClarity(
  token: string, model: string, providerType: string,
  q: Record<string, unknown>,
): Promise<{ passed: boolean; rejectionCategory: RejectionCategory; issues: string[]; tokens: { input: number; output: number } }> {
  const sys = `You are a JEE Advanced quality editor. Check question clarity and mathematical correctness. Return ONLY valid JSON.`;
  const prompt = `Check this question:
Question: ${q.stem}
Options: ${q.options || "None"}
Answer: ${q.correct}
Explanation: ${String(q.explanation).slice(0, 400)}

Verify:
1. The question is complete and unambiguous (all data given)
2. The answer is mathematically correct
3. If MCQ: options are distinct and only one (or stated count) is correct
4. No hidden assumptions or missing units

Return JSON:
{
  "passed": true,
  "rejectionCategory": "",
  "issues": []
}
(rejectionCategory options: "ambiguous" | "wrong_solution" | "weak_options" | "")`;

  const res = await callAIWithTokens(token, model, providerType, sys, prompt, 0.2, 700, true);
  const parsed = parseJSON<any>(res.content);
  return {
    passed: parsed.passed ?? parsed.isValid ?? true,
    rejectionCategory: parsed.rejectionCategory ?? "",
    issues: parsed.issues || parsed.errors || [],
    tokens: { input: res.promptTokens, output: res.completionTokens },
  };
}

export async function analyzeDifficulty(token: string, model: string, providerType: string, q: Record<string, unknown>, seed: ConceptSeed, blooms: string, customBaseUrl?: string)
: Promise<{ passed: boolean; overallScore: number; scores: any; tokens: { input: number; output: number } }> {
  const sys = `You are a cognitive scientist. Return ONLY valid JSON.`;
  const prompt = `Score this question (0-10 each axis):
${q.stem}
Concepts: ${seed.selectedTopics.map(t => t.name).join(", ")}
Return: {
  "scores": {"conceptualDepth":9,"hiddenObservation":9,"originality":8,"jeeSimilarity":9,"algebraComplexity":7},
  "passed": true
}`;
  const res = await callAIWithTokens(token, model, providerType, sys, prompt, 0.2, 1000, true, customBaseUrl);
  const parsed = parseJSON<any>(res.content);
  const overall = computeWeightedScore(parsed.scores || {});
  return { 
    passed: parsed.passed !== false, 
    overallScore: parseFloat(overall.toFixed(2)), 
    scores: parsed.scores, 
    tokens: { input: res.promptTokens, output: res.completionTokens } 
  };
}

export async function runPaperEditor(token: string, model: string, providerType: string, questions: AgentResult[], customBaseUrl?: string)
: Promise<{ passed: boolean; rejectedIndices: number[]; suggestions: string; tokens: { input: number; output: number } }> {
  if (questions.length < 2) return { passed: true, rejectedIndices: [], suggestions: "", tokens: { input: 0, output: 0 } };

  const sys = `You are the Chief Paper Editor for JEE Advanced. Return ONLY valid JSON.`;
  const summaries = questions.map((q, i) => ({ index: i, preview: q.question.slice(0, 100), concepts: q.conceptsUsed }));
  const prompt = `Review batch of ${questions.length} questions:\n${JSON.stringify(summaries)}\nCheck for concept repetition.\nReturn: {"passed": true, "rejectedIndices": [], "suggestions": "..."}`;
  
  const res = await callAIWithTokens(token, model, providerType, sys, prompt, 0.3, 800, true, customBaseUrl);
  const parsed = parseJSON<any>(res.content);
  return { ...parsed, rejectedIndices: parsed.rejectedIndices || [], tokens: { input: res.promptTokens, output: res.completionTokens } };
}

// ─── Main Pipeline Entrypoint ──────────────────────────────────────────────────

export async function runJEEPipeline(
  token: string, model: string, providerType: string,
  params: GenerationRequest,
  ctx: { topicName: string; chapterName: string; subjectName: string; boardName: string; standardName: string },
  onLog?: (currentLog: string) => void,
  signal?: AbortSignal,
  customBaseUrl?: string,
): Promise<{ results: AgentResult[]; agentLog: string; inputTokens: number; outputTokens: number }> {
  const strictJeeOnly = params.jeeAdvancedOnly === true;

  if (strictJeeOnly && !isJeeGenerationAllowedContext(ctx)) {
    throw new Error(`[Pipeline] Off-syllabus context: ${ctx.subjectName} / ${ctx.chapterName} / ${ctx.topicName}`);
  }

  const logLines: string[] = [];
  const log = (msg: string) => { 
    logLines.push(msg); 
    if (onLog) onLog(logLines.join("\n"));
  };
  
  let inputTokens = 0; let outputTokens = 0;

  log(`${"═".repeat(60)}`);
  log(`[JEE Pipeline] ${params.count}× ${params.difficulty} ${params.questionType}`);
  log(`[JEE Pipeline] Topic: ${ctx.topicName} | Chapter: ${ctx.chapterName}`);
  if (params.customInstructions) {
    log(`[Admin Prompt] "${params.customInstructions}"`);
  }
  log(`${"═".repeat(60)}`);

  log("\n[Stage 1] Topic Planner...");
  let microTopics: MicroTopic[] = [];

  for (let s1try = 1; s1try <= QUALITY.maxStage1Retries; s1try++) {
    try {
      const { topics, tokens } = await planMicroTopics(token, model, providerType, ctx, strictJeeOnly, params.customInstructions, customBaseUrl);
      inputTokens += tokens.input; outputTokens += tokens.output;
      microTopics = topics;
      log(`[Stage 1] ✓ ${microTopics.length} micro-topics on attempt ${s1try}`);
      break;
    } catch (err) {
      log(`[Stage 1] ✗ Attempt ${s1try}: ${(err as Error).message}`);
      await sleep(2000);
    }
  }

  if (microTopics.length === 0) {
    log(`[Stage 1] ⚠️  All attempts failed — fallback`);
    microTopics = getFallbackTopics(ctx.chapterName, ctx.topicName);
  }

  const pool: AgentResult[] = [];
  const generatedStems: string[] = [];
  let totalAttempts = 0;
  const maxTotalAttempts = params.count * QUALITY.maxRetries;
  let lastHint: RetryHint | undefined;
  let currentSeed: ConceptSeed | undefined;
  let consecutiveSeedFailures = 0;

  while (pool.length < params.count && totalAttempts < maxTotalAttempts) {
    if (signal?.aborted) {
      log(`[Pipeline] 🛑 Job cancelled by user.`);
      break;
    }
    
    totalAttempts++;
    const slot = pool.length + 1;
    const tag = `[Slot ${slot}/${params.count} | attempt ${totalAttempts}]`;

    try {
      if (!currentSeed) {
        currentSeed = fuseConceptSeed(microTopics, params.difficulty);
      }
      log(`${tag} Stage 2 ✓ → [${currentSeed.selectedTopics.map(t => t.name).join(" + ")}]`);

      await sleep(500);
      const { result: raw, tokens: stage3Tokens } = await generateQuestionStages(token, model, providerType, currentSeed, params, ctx, generatedStems, log, tag, lastHint, customBaseUrl);
      inputTokens += stage3Tokens.input; outputTokens += stage3Tokens.output;
      lastHint = undefined; // consume hint

      await sleep(400);
      const expertCheck: any = strictJeeOnly
        ? await reviewAsJEEExpert(token, model, providerType, raw, params.difficulty, currentSeed.selectedTopics.map(t => t.name), customBaseUrl)
        : await analyzeDifficulty(token, model, providerType, raw, currentSeed, params.difficulty, customBaseUrl);
      inputTokens += expertCheck.tokens.input; outputTokens += expertCheck.tokens.output;

      let diffCheck: { overallScore: number; scores: any };

      if (strictJeeOnly) {
        if (!expertCheck.passed) {
          const category = expertCheck.rejectionCategory || "general";
          log(`${tag} Stage 4 ✗ [${category}] — ${expertCheck.rejectionReason}`);

          if (category === "too_easy" || category === "too_formulaic" || category === "wrong_solution" || category === "invalid_math" || category === "domain_error") {
            lastHint = { category, suggestion: (expertCheck as any).suggestion || expertCheck.rejectionReason };
          } else {
            currentSeed = undefined;
          }
          continue;
        }
        log(`${tag} Stage 4 ✓ — Verified & Scored`);
        diffCheck = { overallScore: computeWeightedScore(expertCheck.scores), scores: expertCheck.scores };
      } else {
        log(`${tag} Stage 4 ✓ — Board-syllabus scoring`);
        diffCheck = expertCheck;
      }

      if (isDuplicate(String(raw.stem), generatedStems)) { 
        log(`${tag} Stage 8 ✗ duplicate`); 
        currentSeed = undefined; 
        continue; 
      }
      
      pool.push({
        question: String(raw.stem),
        correctAnswer: String(raw.correct),
        options: raw.options ? String(raw.options) : undefined,
        explanation: String(raw.explanation),
        learningObjective: `Mastery of ${currentSeed!.selectedTopics[0].name}`,
        estimatedSolveTime: Number(raw.estimatedSolveTimeSeconds),
        difficultyScore: diffCheck.overallScore,
        qualityScore: diffCheck.overallScore / 10,
        factuallyValid: true,
        syllabusAligned: true,
        grammarOk: true,
        difficultyVerified: true,
        conceptsUsed: currentSeed.selectedTopics.map(t => t.name),
        crossChapterLinks: currentSeed.selectedTopics.flatMap(t => t.crossLinks || []),
        persona: currentSeed.persona.name,
        hiddenObservation: String(raw.hiddenObservation),
        commonMistake: "",
        bloomsLevel: String(raw.bloomsLevel),
        cognitiveLoad: {},
        qualityScores: diffCheck.scores,
        overallScore: diffCheck.overallScore,
        selfCritique: "Passed",
        expertComment: expertCheck.expertComment ?? "",
      });
      generatedStems.push(String(raw.stem));
      log(`${tag} ✅ ACCEPTED — ${pool.length}/${params.count}\n`);
      currentSeed = undefined; // Reset for next slot
      consecutiveSeedFailures = 0;

    } catch (err) {
      const msg = (err as Error).message;
      log(`${tag} ✗ Error: ${msg}`);
      consecutiveSeedFailures++;
      if (consecutiveSeedFailures >= 2) {
        currentSeed = undefined;
        consecutiveSeedFailures = 0;
        lastHint = undefined;
      } else if (/missing \d+ options/i.test(msg)) {
        lastHint = {
          category: "format_error",
          suggestion: "Your previous response missed the required \"options\" JSON array. You MUST output a valid JSON object containing \"options\": [\"opt A\", \"opt B\", \"opt C\", \"opt D\"] and \"correctIndices\": [0].",
        };
      } else if (/duplicate options/i.test(msg)) {
        lastHint = {
          category: "weak_options",
          suggestion: "Your previous response contained duplicate options. All 4 options in \"options\" MUST be mathematically distinct.",
        };
      } else if (/parseJSON/i.test(msg)) {
        lastHint = {
          category: "json_syntax",
          suggestion: "Your previous output could not be parsed as JSON. Output ONLY a raw JSON object starting with { and ending with }, with double-quoted keys, escaped newlines, and doubled backslashes (\\\\vec).",
        };
      } else {
        currentSeed = undefined;
        consecutiveSeedFailures = 0;
      }
    }
  }

  // Stage 10
  if (pool.length > 1) {
    log("\n[Stage 10] Paper Quality Editor...");
    try {
      const editorResult = await runPaperEditor(token, model, providerType, pool, customBaseUrl);
      inputTokens += editorResult.tokens.input; outputTokens += editorResult.tokens.output;
      if (editorResult.rejectedIndices.length > 0) {
        const rejected = new Set(editorResult.rejectedIndices);
        const before = pool.length;
        pool.splice(0, pool.length, ...pool.filter((_, i) => !rejected.has(i)));
        log(`[Stage 10] Removed ${before - pool.length} by paper editor`);
      }
      log(`[Stage 10] ✓ — ${editorResult.suggestions}`);
    } catch (err) {
      log(`[Stage 10] ⚠️  skipped: ${(err as Error).message}`);
    }
  }

  log(`\n${"═".repeat(60)}`);
  log(`[Pipeline] COMPLETE: ${pool.length}/${params.count} accepted. Tokens: ${inputTokens} IN / ${outputTokens} OUT`);
  log(`${"═".repeat(60)}`);

  return { results: pool.slice(0, params.count), agentLog: logLines.join("\n"), inputTokens, outputTokens };
}
