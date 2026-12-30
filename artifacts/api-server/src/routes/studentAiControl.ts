import { Router, Request, Response } from "express";
import { firestore, nowTs, snapshotToArr } from "@workspace/db";
import { requireAuth, simpleDecrypt, simpleEncrypt } from "../lib/auth.js";
import { callAIWithTokens } from "../lib/pipeline.js";
import {
  evaluateStudentAiAccess,
  getStudentAiSettings,
  getTodayDateKeyIST,
  resolveControlledStudentAiProviders,
  type StudentAiAccessMode,
  type StudentAiProviderMode,
} from "../lib/studentAiControl.js";

const router = Router();

function isAdminUser(req: Request): boolean {
  const role = String((req as any).user?.role || "").toLowerCase();
  return role === "admin" || role === "superadmin";
}

function maskKey(encrypted: string): string {
  if (!encrypted) return "";
  const plain = simpleDecrypt(encrypted);
  if (!plain) return "";
  if (plain.length <= 4) return "********";
  return "********" + plain.slice(-4);
}

// ── Student: live AI feature & quota status ─────────────────────────────────
router.get("/student/ai-status", requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    const status = await evaluateStudentAiAccess(caller);
    res.json(status);
  } catch (err: any) {
    req.log?.error?.({ err }, "Failed to evaluate student AI status");
    res.status(500).json({ error: err?.message || "Failed to load AI status" });
  }
});

// ── Admin: read Student AI settings + available admin providers ─────────────
router.get("/admin/student-ai/settings", requireAuth, async (req: Request, res: Response) => {
  if (!isAdminUser(req)) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  try {
    const [settings, providersSnap] = await Promise.all([
      getStudentAiSettings(),
      firestore.collection("aiProviders").get(),
    ]);

    const providers = (snapshotToArr(providersSnap) as any[])
      .filter((p) => p.providerType !== "custom_local" && p.providerType !== "local_stealth" && p.providerType !== "browser_web")
      .map((p) => ({
        id: String(p.id),
        name: String(p.name || p.providerType || "Provider"),
        providerType: String(p.providerType || "gemini"),
        defaultModel: String(p.defaultModel || ""),
        availableModels: Array.isArray(p.availableModels) ? p.availableModels : [],
        isActive: p.isActive !== false,
        isDefault: Boolean(p.isDefault),
        hasKey: Boolean(p.encryptedToken || p.apiKey),
      }));

    res.json({
      settings: {
        aiEnabled: settings.aiEnabled,
        accessMode: settings.accessMode,
        allowVision: settings.allowVision,
        allowQuizGeneration: settings.allowQuizGeneration,
        freeDailyLimit: settings.freeDailyLimit,
        paidDailyLimit: settings.paidDailyLimit,
        maxTokens: settings.maxTokens,
        providerMode: settings.providerMode,
        providerId: settings.providerId,
        modelOverride: settings.modelOverride,
        customProviderType: settings.customProviderType,
        customModel: settings.customModel,
        customBaseUrl: settings.customBaseUrl,
        customApiKey: maskKey(settings.encryptedCustomApiKey),
        hasCustomApiKey: Boolean(settings.encryptedCustomApiKey),
      },
      providers,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Failed to fetch admin student AI settings");
    res.status(500).json({ error: "Failed to load student AI settings" });
  }
});

// ── Admin: update Student AI settings ───────────────────────────────────────
router.put("/admin/student-ai/settings", requireAuth, async (req: Request, res: Response) => {
  if (!isAdminUser(req)) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  try {
    const body = (req.body || {}) as Record<string, any>;
    const existing = await getStudentAiSettings();

    const accessMode: StudentAiAccessMode =
      body.accessMode === "paid_only" || body.accessMode === "selected_plans" || body.accessMode === "free_for_all"
        ? body.accessMode
        : existing.accessMode;

    const providerMode: StudentAiProviderMode =
      body.providerMode === "provider_id" || body.providerMode === "custom" || body.providerMode === "auto"
        ? body.providerMode
        : existing.providerMode;

    let encryptedCustomApiKey = existing.encryptedCustomApiKey;
    if (typeof body.customApiKey === "string") {
      const trimmed = body.customApiKey.trim();
      if (!trimmed) {
        encryptedCustomApiKey = "";
      } else if (!trimmed.startsWith("********")) {
        encryptedCustomApiKey = simpleEncrypt(trimmed);
      }
    }

    const updates = {
      aiEnabled: body.aiEnabled !== undefined ? Boolean(body.aiEnabled) : existing.aiEnabled,
      accessMode,
      allowVision: body.allowVision !== undefined ? Boolean(body.allowVision) : existing.allowVision,
      allowQuizGeneration:
        body.allowQuizGeneration !== undefined ? Boolean(body.allowQuizGeneration) : existing.allowQuizGeneration,
      freeDailyLimit:
        body.freeDailyLimit !== undefined
          ? Math.max(0, Number(body.freeDailyLimit) || 0)
          : existing.freeDailyLimit,
      paidDailyLimit:
        body.paidDailyLimit !== undefined
          ? Math.max(0, Number(body.paidDailyLimit) || 0)
          : existing.paidDailyLimit,
      maxTokens:
        body.maxTokens !== undefined
          ? Math.min(8192, Math.max(500, Number(body.maxTokens) || 3000))
          : existing.maxTokens,
      providerMode,
      providerId:
        body.providerId !== undefined
          ? body.providerId === null || body.providerId === ""
            ? null
            : String(body.providerId)
          : existing.providerId,
      modelOverride:
        body.modelOverride !== undefined ? String(body.modelOverride || "").trim() : existing.modelOverride,
      customProviderType:
        body.customProviderType !== undefined
          ? String(body.customProviderType || "groq").trim()
          : existing.customProviderType,
      customModel:
        body.customModel !== undefined ? String(body.customModel || "").trim() : existing.customModel,
      customBaseUrl:
        body.customBaseUrl !== undefined ? String(body.customBaseUrl || "").trim() : existing.customBaseUrl,
      encryptedCustomApiKey,
      updatedAt: nowTs(),
    };

    await firestore.collection("settings").doc("student_ai").set(updates, { merge: true });

    res.json({
      success: true,
      settings: {
        ...updates,
        encryptedCustomApiKey: undefined,
        customApiKey: maskKey(encryptedCustomApiKey),
        hasCustomApiKey: Boolean(encryptedCustomApiKey),
      },
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Failed to save admin student AI settings");
    res.status(500).json({ error: err?.message || "Failed to save student AI settings" });
  }
});

// ── Admin: live test of Student AI connection ───────────────────────────────
router.post("/admin/student-ai/test", requireAuth, async (req: Request, res: Response) => {
  if (!isAdminUser(req)) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  const startedAt = Date.now();
  try {
    const { candidates } = await resolveControlledStudentAiProviders();
    if (candidates.length === 0) {
      res.status(400).json({ ok: false, error: "No active AI provider or API key is configured." });
      return;
    }

    const primary = candidates[0]!;
    const aiRes = await callAIWithTokens(
      primary.token,
      primary.model,
      primary.providerType,
      "You are a concise verification assistant.",
      "Reply with exactly: OK - Student AI Ready",
      0.2,
      100,
      false,
      primary.customBaseUrl,
      25_000,
    );

    res.json({
      ok: true,
      providerId: primary.id,
      providerLabel: primary.label,
      providerType: primary.providerType,
      model: primary.model,
      latencyMs: Date.now() - startedAt,
      reply: String(aiRes?.content || "").trim(),
    });
  } catch (err: any) {
    res.status(200).json({
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err?.message || "Connection test failed",
    });
  }
});

// ── Admin: live Student AI usage summary + per-student stats + recent logs ──
router.get("/admin/student-ai/usage", requireAuth, async (req: Request, res: Response) => {
  if (!isAdminUser(req)) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  try {
    const todayKey = getTodayDateKeyIST();
    const [usageSnap, logsSnap] = await Promise.all([
      firestore.collection("student_ai_usage").get(),
      firestore.collection("student_ai_usage_logs").orderBy("id", "desc").limit(80).get().catch(async () =>
        firestore.collection("student_ai_usage_logs").limit(80).get(),
      ),
    ]);

    const students = snapshotToArr(usageSnap)
      .map((u: any) => {
        const isToday = String(u.dateKey || "") === todayKey;
        return {
          id: String(u.id),
          userId: u.userId ?? u.id,
          userName: String(u.userName || ""),
          userEmail: String(u.userEmail || ""),
          dailyUsed: isToday ? Number(u.dailyCount || 0) : 0,
          totalUsed: Number(u.totalCount || 0),
          totalTokens: Number(u.totalTokens || 0),
          lastAction: String(u.lastAction || "chat"),
          lastProviderType: String(u.lastProviderType || ""),
          lastModel: String(u.lastModel || ""),
          lastUsedAt: String(u.lastUsedAt || ""),
        };
      })
      .sort((a: any, b: any) => {
        if (b.dailyUsed !== a.dailyUsed) return b.dailyUsed - a.dailyUsed;
        return b.totalUsed - a.totalUsed;
      });

    const recentLogs = snapshotToArr(logsSnap)
      .map((l: any) => ({
        id: l.id,
        userId: l.userId ?? null,
        userName: String(l.userName || ""),
        userEmail: String(l.userEmail || ""),
        action: String(l.action || "chat"),
        providerType: String(l.providerType || ""),
        model: String(l.model || ""),
        promptTokens: Number(l.promptTokens || 0),
        completionTokens: Number(l.completionTokens || 0),
        totalTokens: Number(l.totalTokens || 0),
        hasImage: Boolean(l.hasImage),
        usedAt: String(l.usedAt || ""),
        dateKey: String(l.dateKey || ""),
      }))
      .sort((a: any, b: any) => Number(b.id || 0) - Number(a.id || 0))
      .slice(0, 60);

    const requestsToday = students.reduce((s: number, u: any) => s + u.dailyUsed, 0);
    const activeUsersToday = students.filter((u: any) => u.dailyUsed > 0).length;
    const totalRequests = students.reduce((s: number, u: any) => s + u.totalUsed, 0);
    const totalTokens = students.reduce((s: number, u: any) => s + u.totalTokens, 0);

    res.json({
      dateKey: todayKey,
      summary: {
        requestsToday,
        activeUsersToday,
        totalRequests,
        totalTokens,
        totalStudentsTracked: students.length,
      },
      students,
      recentLogs,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Failed to fetch student AI usage analytics");
    res.status(500).json({ error: "Failed to fetch AI usage analytics" });
  }
});

// ── Admin: reset daily AI quota for a student ───────────────────────────────
router.post("/admin/student-ai/usage/:userId/reset", requireAuth, async (req: Request, res: Response) => {
  if (!isAdminUser(req)) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  try {
    const userIdParam = String(req.params["userId"] || "").trim();
    if (!userIdParam) {
      res.status(400).json({ error: "Missing userId" });
      return;
    }
    const ref = firestore.collection("student_ai_usage").doc(userIdParam);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.update({
        dailyCount: 0,
        dateKey: getTodayDateKeyIST(),
        updatedAt: nowTs(),
      });
    }
    res.json({ ok: true, userId: userIdParam });
  } catch (err: any) {
    req.log?.error?.({ err }, "Failed to reset student AI usage");
    res.status(500).json({ error: "Failed to reset daily AI quota" });
  }
});

export default router;
