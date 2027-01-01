import { firestore, docToObj, nextId, nowTs, snapshotToArr } from "@workspace/db";
import { simpleDecrypt } from "./auth.js";
import { findLatestUserPlanDoc, toIsoString } from "./subscription.js";

export type StudentAiAccessMode = "paid_only" | "free_for_all" | "selected_plans";
export type StudentAiProviderMode = "auto" | "provider_id" | "custom";

export interface StudentAiSettings {
  aiEnabled: boolean;
  accessMode: StudentAiAccessMode;
  allowVision: boolean;
  allowQuizGeneration: boolean;
  freeDailyLimit: number;
  paidDailyLimit: number;
  maxTokens: number;
  providerMode: StudentAiProviderMode;
  providerId: string | null;
  modelOverride: string;
  customProviderType: string;
  customModel: string;
  customBaseUrl: string;
  encryptedCustomApiKey: string;
  updatedAt?: unknown;
}

export interface StudentAiProviderCandidate {
  id: string;
  label: string;
  token: string;
  model: string;
  providerType: string;
  customBaseUrl?: string;
}

export interface StudentAiStatusResult {
  allowed: boolean;
  code:
    | "OK"
    | "AI_DISABLED"
    | "AI_PREMIUM_REQUIRED"
    | "AI_DAILY_LIMIT_REACHED"
    | "AI_VISION_DISABLED"
    | "AI_QUIZ_GEN_DISABLED";
  reason: string | null;
  aiEnabled: boolean;
  accessMode: StudentAiAccessMode;
  requiresPremium: boolean;
  allowVision: boolean;
  allowQuizGeneration: boolean;
  maxTokens: number;
  dailyLimit: number | null;
  dailyUsed: number;
  dailyRemaining: number | null;
  totalUsed: number;
  isPaidPlan: boolean;
  planName: string | null;
  dateKey: string;
}

export const DEFAULT_STUDENT_AI_SETTINGS: StudentAiSettings = {
  aiEnabled: true,
  accessMode: "free_for_all",
  allowVision: true,
  allowQuizGeneration: true,
  freeDailyLimit: 10,
  paidDailyLimit: 0, // 0 = unlimited
  maxTokens: 3000,
  providerMode: "auto",
  providerId: null,
  modelOverride: "",
  customProviderType: "groq",
  customModel: "openai/gpt-oss-120b",
  customBaseUrl: "",
  encryptedCustomApiKey: "",
};

export function getTodayDateKeyIST(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const AI_SETTINGS_CACHE_TTL_MS = 30_000;
let _studentAiSettingsCache: { value: StudentAiSettings; expiresAt: number } | null = null;
let _aiProvidersCache: { value: any[]; expiresAt: number } | null = null;

export function invalidateStudentAiCache(): void {
  _studentAiSettingsCache = null;
  _aiProvidersCache = null;
}

export async function getStudentAiSettings(): Promise<StudentAiSettings> {
  if (_studentAiSettingsCache && _studentAiSettingsCache.expiresAt > Date.now()) {
    return _studentAiSettingsCache.value;
  }
  const docSnap = await firestore.collection("settings").doc("student_ai").get().catch(() => null);
  const raw = docSnap?.exists ? (docToObj(docSnap) as any) : {};

  const accessModeRaw = String(raw?.accessMode || DEFAULT_STUDENT_AI_SETTINGS.accessMode);
  const accessMode: StudentAiAccessMode =
    accessModeRaw === "paid_only" || accessModeRaw === "selected_plans" || accessModeRaw === "free_for_all"
      ? accessModeRaw
      : "free_for_all";

  const providerModeRaw = String(raw?.providerMode || DEFAULT_STUDENT_AI_SETTINGS.providerMode);
  const providerMode: StudentAiProviderMode =
    providerModeRaw === "provider_id" || providerModeRaw === "custom" || providerModeRaw === "auto"
      ? providerModeRaw
      : "auto";

  const settings: StudentAiSettings = {
    aiEnabled: raw?.aiEnabled !== false,
    accessMode,
    allowVision: raw?.allowVision !== false,
    allowQuizGeneration: raw?.allowQuizGeneration !== false,
    freeDailyLimit: Math.max(0, Number(raw?.freeDailyLimit ?? DEFAULT_STUDENT_AI_SETTINGS.freeDailyLimit) || 0),
    paidDailyLimit: Math.max(0, Number(raw?.paidDailyLimit ?? DEFAULT_STUDENT_AI_SETTINGS.paidDailyLimit) || 0),
    maxTokens: Math.min(8192, Math.max(500, Number(raw?.maxTokens ?? DEFAULT_STUDENT_AI_SETTINGS.maxTokens) || 3000)),
    providerMode,
    providerId: raw?.providerId !== undefined && raw?.providerId !== null && raw?.providerId !== "" ? String(raw.providerId) : null,
    modelOverride: String(raw?.modelOverride || "").trim(),
    customProviderType: String(raw?.customProviderType || "groq").trim() || "groq",
    customModel: String(raw?.customModel || "openai/gpt-oss-120b").trim(),
    customBaseUrl: String(raw?.customBaseUrl || "").trim(),
    encryptedCustomApiKey: String(raw?.encryptedCustomApiKey || ""),
    updatedAt: raw?.updatedAt ?? null,
  };
  _studentAiSettingsCache = { value: settings, expiresAt: Date.now() + AI_SETTINGS_CACHE_TTL_MS };
  return settings;
}

export async function evaluateStudentAiAccess(
  caller: { userId?: number | string; email?: string; role?: string } | undefined,
  opts: { action?: "chat" | "vision" | "quiz_gen" } = {},
): Promise<StudentAiStatusResult> {
  const dateKey = getTodayDateKeyIST();
  const role = String(caller?.role || "").toLowerCase();
  const isPrivileged = role === "admin" || role === "superadmin" || role === "subadmin";

  const usageDocId = caller?.userId ? String(caller.userId) : caller?.email ? String(caller.email).trim().toLowerCase() : "";

  // Fetch settings, usage counter, and active plan concurrently
  const [settings, usageSnap, planEntry] = await Promise.all([
    getStudentAiSettings(),
    usageDocId ? firestore.collection("student_ai_usage").doc(usageDocId).get().catch(() => null) : Promise.resolve(null),
    !isPrivileged && caller ? findLatestUserPlanDoc(caller.userId, caller.email) : Promise.resolve(null),
  ]);

  let dailyUsed = 0;
  let totalUsed = 0;
  if (usageSnap?.exists) {
    const u = usageSnap.data() || {};
    totalUsed = Math.max(0, Number(u.totalCount || 0));
    if (String(u.dateKey || "") === dateKey) {
      dailyUsed = Math.max(0, Number(u.dailyCount || 0));
    }
  }

  // Determine user's active plan
  let hasActivePlan = false;
  let isPaidPlan = false;
  let planAiEnabled = true;
  let planName: string | null = null;

  if (!isPrivileged && caller) {
    if (planEntry?.data) {
      const p = planEntry.data;
      const expireAtIso = toIsoString(p.expireAt);
      const expired = Boolean(expireAtIso && Date.now() > new Date(expireAtIso).getTime());
      const qLimit = p.questionLimit === null || p.questionLimit === undefined || p.questionLimit === "" ? null : Number(p.questionLimit);
      const qUsed = Math.max(0, Number(p.usedQuestionsCount ?? p.questionsUsed ?? 0));
      const exhausted = qLimit !== null && qLimit > 0 && qUsed >= qLimit;

      if (Boolean(p.isActive) && !expired && !exhausted) {
        hasActivePlan = true;
        planName = p.planName ? String(p.planName) : "Active Plan";
        const amountPaid = Number(p.amountPaid ?? 0);
        const planDocSnap = p.planId
          ? await firestore.collection("plans").doc(String(p.planId)).get().catch(() => null)
          : null;
        const planDocData = planDocSnap?.exists ? planDocSnap.data() : null;
        const planPrice = Number(planDocData?.price ?? amountPaid ?? 0);
        isPaidPlan = amountPaid > 0 || planPrice > 0;
        planAiEnabled =
          p.aiTutorEnabled !== undefined
            ? Boolean(p.aiTutorEnabled)
            : planDocData?.aiTutorEnabled !== undefined
              ? Boolean(planDocData.aiTutorEnabled)
              : true;
      }
    }
  } else if (isPrivileged) {
    hasActivePlan = true;
    isPaidPlan = true;
    planName = "Admin Access";
  }

  const dailyLimitRaw = isPaidPlan ? settings.paidDailyLimit : settings.freeDailyLimit;
  const dailyLimit = isPrivileged ? null : dailyLimitRaw > 0 ? dailyLimitRaw : null;
  const dailyRemaining = dailyLimit !== null ? Math.max(0, dailyLimit - dailyUsed) : null;

  if (!isPrivileged && !settings.aiEnabled) {
    return {
      allowed: false,
      code: "AI_DISABLED",
      reason: "AI Tutor is temporarily turned off by the administrator.",
      aiEnabled: false,
      accessMode: settings.accessMode,
      requiresPremium: false,
      allowVision: settings.allowVision,
      allowQuizGeneration: settings.allowQuizGeneration,
      maxTokens: settings.maxTokens,
      dailyLimit,
      dailyUsed,
      dailyRemaining,
      totalUsed,
      isPaidPlan,
      planName,
      dateKey,
    };
  }

  if (!isPrivileged) {
    if (settings.accessMode === "paid_only" && !isPaidPlan) {
      return {
        allowed: false,
        code: "AI_PREMIUM_REQUIRED",
        reason: "AI Tutor is a Premium feature. Upgrade to a paid plan to unlock unlimited doubt solving.",
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        requiresPremium: true,
        allowVision: settings.allowVision,
        allowQuizGeneration: settings.allowQuizGeneration,
        maxTokens: settings.maxTokens,
        dailyLimit,
        dailyUsed,
        dailyRemaining: 0,
        totalUsed,
        isPaidPlan,
        planName,
        dateKey,
      };
    }

    if (settings.accessMode === "selected_plans" && (!hasActivePlan || !planAiEnabled)) {
      return {
        allowed: false,
        code: "AI_PREMIUM_REQUIRED",
        reason: "AI Tutor is not included in your current plan. Upgrade to an AI-enabled plan.",
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        requiresPremium: true,
        allowVision: settings.allowVision,
        allowQuizGeneration: settings.allowQuizGeneration,
        maxTokens: settings.maxTokens,
        dailyLimit,
        dailyUsed,
        dailyRemaining: 0,
        totalUsed,
        isPaidPlan,
        planName,
        dateKey,
      };
    }

    if (opts.action === "vision" && !settings.allowVision) {
      return {
        allowed: false,
        code: "AI_VISION_DISABLED",
        reason: "Photo / Snap & Solve uploads are currently disabled by the administrator.",
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        requiresPremium: false,
        allowVision: false,
        allowQuizGeneration: settings.allowQuizGeneration,
        maxTokens: settings.maxTokens,
        dailyLimit,
        dailyUsed,
        dailyRemaining,
        totalUsed,
        isPaidPlan,
        planName,
        dateKey,
      };
    }

    if (opts.action === "quiz_gen" && !settings.allowQuizGeneration) {
      return {
        allowed: false,
        code: "AI_QUIZ_GEN_DISABLED",
        reason: "AI question generation is currently disabled by the administrator.",
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        requiresPremium: false,
        allowVision: settings.allowVision,
        allowQuizGeneration: false,
        maxTokens: settings.maxTokens,
        dailyLimit,
        dailyUsed,
        dailyRemaining,
        totalUsed,
        isPaidPlan,
        planName,
        dateKey,
      };
    }

    if (dailyLimit !== null && dailyUsed >= dailyLimit) {
      return {
        allowed: false,
        code: "AI_DAILY_LIMIT_REACHED",
        reason: isPaidPlan
          ? `You have reached today's AI limit (${dailyLimit} messages/day). Please try again tomorrow.`
          : `You have used your ${dailyLimit} free AI Tutor messages for today. Upgrade to a paid plan for higher or unlimited access.`,
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        requiresPremium: !isPaidPlan,
        allowVision: settings.allowVision,
        allowQuizGeneration: settings.allowQuizGeneration,
        maxTokens: settings.maxTokens,
        dailyLimit,
        dailyUsed,
        dailyRemaining: 0,
        totalUsed,
        isPaidPlan,
        planName,
        dateKey,
      };
    }
  }

  return {
    allowed: true,
    code: "OK",
    reason: null,
    aiEnabled: settings.aiEnabled,
    accessMode: settings.accessMode,
    requiresPremium: settings.accessMode === "paid_only" && !isPaidPlan,
    allowVision: settings.allowVision,
    allowQuizGeneration: settings.allowQuizGeneration,
    maxTokens: settings.maxTokens,
    dailyLimit,
    dailyUsed,
    dailyRemaining,
    totalUsed,
    isPaidPlan,
    planName,
    dateKey,
  };
}

export async function resolveControlledStudentAiProviders(): Promise<{
  settings: StudentAiSettings;
  candidates: StudentAiProviderCandidate[];
}> {
  const getProvidersRows = async (): Promise<any[]> => {
    if (_aiProvidersCache && _aiProvidersCache.expiresAt > Date.now()) {
      return _aiProvidersCache.value;
    }
    const providersSnap = await firestore.collection("aiProviders").get();
    const list = snapshotToArr(providersSnap) as any[];
    _aiProvidersCache = { value: list, expiresAt: Date.now() + AI_SETTINGS_CACHE_TTL_MS };
    return list;
  };

  const [settings, rows] = await Promise.all([
    getStudentAiSettings(),
    getProvidersRows(),
  ]);
  const dbProviders: Array<StudentAiProviderCandidate & { isActive: boolean; isDefault: boolean }> = rows
    .map((p) => {
      const rawEnc = p.encryptedToken || p.apiKey || "";
      const token = rawEnc ? simpleDecrypt(String(rawEnc)) : "";
      return {
        id: String(p.id || p.name || p.providerType || "provider"),
        label: String(p.name || p.providerType || "Provider"),
        isActive: p.isActive !== false,
        isDefault: Boolean(p.isDefault),
        token: token.trim(),
        model: String(p.defaultModel || "gemini-3.5-flash-lite").trim(),
        providerType: String(p.providerType || "gemini").trim(),
        customBaseUrl: p.baseUrl ? String(p.baseUrl).trim() : undefined,
      };
    })
    .filter(
      (p) =>
        p.token &&
        p.providerType !== "custom_local" &&
        p.providerType !== "local_stealth" &&
        p.providerType !== "browser_web",
    );

  const ordered: StudentAiProviderCandidate[] = [];

  if (settings.providerMode === "custom" && settings.encryptedCustomApiKey) {
    const customToken = simpleDecrypt(settings.encryptedCustomApiKey).trim();
    if (customToken) {
      ordered.push({
        id: "student_custom_api",
        label: `Student AI (${settings.customProviderType})`,
        token: customToken,
        model: settings.customModel || "openai/gpt-oss-120b",
        providerType: settings.customProviderType || "groq",
        customBaseUrl: settings.customBaseUrl || undefined,
      });
    }
  } else if (settings.providerMode === "provider_id" && settings.providerId) {
    const selected = dbProviders.find((p) => String(p.id) === String(settings.providerId));
    if (selected) {
      ordered.push({
        id: selected.id,
        label: selected.label,
        token: selected.token,
        model: settings.modelOverride || selected.model,
        providerType: selected.providerType,
        customBaseUrl: selected.customBaseUrl,
      });
    }
  }

  // Add remaining active Admin providers as fallback (isDefault first)
  dbProviders
    .filter((p) => p.isActive)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .forEach((p) => {
      ordered.push({
        id: p.id,
        label: p.label,
        token: p.token,
        model: p.model,
        providerType: p.providerType,
        customBaseUrl: p.customBaseUrl,
      });
    });

  if (process.env.GROQ_API_KEY) {
    ordered.push({
      id: "env_groq",
      label: "Env Groq Key",
      token: process.env.GROQ_API_KEY.trim(),
      model: "openai/gpt-oss-120b",
      providerType: "groq",
    });
  }
  if (process.env.GEMINI_API_KEY) {
    ordered.push({
      id: "env_gemini",
      label: "Env Gemini Key",
      token: process.env.GEMINI_API_KEY.trim(),
      model: "gemini-3.5-flash-lite",
      providerType: "gemini",
    });
  }

  const seen = new Set<string>();
  const deduped = ordered.filter((c) => {
    const key = `${c.providerType}:${c.model}:${c.token.slice(-10)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { settings, candidates: deduped };
}

export async function recordStudentAiUsage(opts: {
  caller: { userId?: number | string; email?: string; name?: string } | undefined;
  action: "chat" | "vision" | "quiz_gen";
  providerId: string;
  providerType: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  hasImage?: boolean;
}) {
  const { caller, action, providerId, providerType, model, promptTokens = 0, completionTokens = 0, hasImage = false } = opts;
  const usageDocId = caller?.userId ? String(caller.userId) : caller?.email ? String(caller.email).trim().toLowerCase() : "";
  const dateKey = getTodayDateKeyIST();
  const nowIso = new Date().toISOString();
  const nowStamp = nowTs();
  const totalTokens = Math.max(0, Number(promptTokens || 0) + Number(completionTokens || 0));

  try {
    if (usageDocId) {
      const ref = firestore.collection("student_ai_usage").doc(usageDocId);
      await firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const existing = snap.exists ? snap.data() || {} : {};
        const prevDaily = String(existing.dateKey || "") === dateKey ? Math.max(0, Number(existing.dailyCount || 0)) : 0;
        const prevTotal = Math.max(0, Number(existing.totalCount || 0));
        const prevPromptTok = Math.max(0, Number(existing.totalPromptTokens || 0));
        const prevCompTok = Math.max(0, Number(existing.totalCompletionTokens || 0));

        tx.set(
          ref,
          {
            userId: caller?.userId ?? existing.userId ?? null,
            userEmail: String(caller?.email || existing.userEmail || "").trim().toLowerCase(),
            userName: String(caller?.name || existing.userName || "").trim(),
            dateKey,
            dailyCount: prevDaily + 1,
            totalCount: prevTotal + 1,
            totalPromptTokens: prevPromptTok + Math.max(0, Number(promptTokens || 0)),
            totalCompletionTokens: prevCompTok + Math.max(0, Number(completionTokens || 0)),
            totalTokens: prevPromptTok + prevCompTok + totalTokens,
            lastAction: action,
            lastProviderId: providerId,
            lastProviderType: providerType,
            lastModel: model,
            lastUsedAt: nowIso,
            updatedAt: nowStamp,
          },
          { merge: true },
        );
      });
    }

    const logId = await nextId("student_ai_usage_logs");
    await firestore.collection("student_ai_usage_logs").doc(String(logId)).set({
      id: logId,
      userId: caller?.userId ?? null,
      userEmail: String(caller?.email || "").trim().toLowerCase(),
      userName: String(caller?.name || "").trim(),
      dateKey,
      action,
      providerId,
      providerType,
      model,
      promptTokens: Math.max(0, Number(promptTokens || 0)),
      completionTokens: Math.max(0, Number(completionTokens || 0)),
      totalTokens,
      hasImage,
      usedAt: nowIso,
      createdAt: nowStamp,
    });
  } catch (err) {
    console.warn("Student AI usage logging warning:", err);
  }
}
