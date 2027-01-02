import crypto from "node:crypto";
import { Router } from "express";
import { firestore, docToObj, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";
import { logActivity } from "../lib/audit.js";
import { getDocsByIdsCached } from "../lib/hierarchyLinks.js";
import { getQuestionCode } from "../lib/questionSeen.js";

const router = Router();

interface QuestionFlagReport {
  id: string;
  userId: number | string | null;
  userEmail: string;
  userName: string;
  reason: string;
  comment: string;
  source: string;
  createdAt: string;
}

function normalizeStemKey(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function countUniqueReporters(reports: QuestionFlagReport[]): number {
  const seen = new Set<string>();
  for (const r of reports) {
    const key = String(r.userEmail || r.userId || r.id || "").trim().toLowerCase();
    if (key) seen.add(key);
  }
  return seen.size;
}

function hasQuestionAdminAccess(caller: any): boolean {
  if (!caller) return false;
  if (caller.role === "admin" || caller.role === "superadmin") return true;
  if (caller.role === "subadmin" && Array.isArray(caller.permissions)) {
    return caller.permissions.includes("questions");
  }
  return false;
}

async function isSubAdminOrAdmin(caller: any): Promise<boolean> {
  if (hasQuestionAdminAccess(caller)) return true;
  if (caller?.role === "subadmin" && caller?.userId) {
    const doc = await firestore.collection("users").doc(String(caller.userId)).get();
    const u = docToObj(doc) as any;
    const perms = Array.isArray(u?.permissions) ? u.permissions : [];
    return perms.includes("questions");
  }
  return false;
}

// ── POST /questions/flag — student/teacher reports an issue on any question ──
router.post("/questions/flag", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user as { userId: number; email: string; role: string };
    const {
      questionId,
      question,
      options,
      answer,
      explanation,
      subjectId,
      subjectName,
      chapterName,
      topicName,
      reason,
      comment,
      source,
    } = req.body as Record<string, any>;

    const qText = String(question || "").trim();
    const commentText = String(comment || "").trim();
    const reasonText = String(reason || "Other").trim() || "Other";
    const sourceText = String(source || "app").trim() || "app";

    if (!qText) {
      res.status(400).json({ error: "Question text is required." });
      return;
    }
    if (!commentText || commentText.length < 3) {
      res.status(400).json({ error: "Please write what is wrong in this question." });
      return;
    }

    // Resolve bank question ID if present or exact-matched in Firestore
    let resolvedQuestionId: number | null = null;
    const parsedNum = Number(questionId);
    if (questionId !== undefined && questionId !== null && String(questionId).trim() !== "" && Number.isInteger(parsedNum) && parsedNum > 0) {
      const bankSnap = await firestore.collection("questions").doc(String(parsedNum)).get();
      if (bankSnap.exists) {
        resolvedQuestionId = parsedNum;
      }
    }

    if (resolvedQuestionId === null) {
      const exactSnap = await firestore
        .collection("questions")
        .where("question", "==", qText)
        .limit(1)
        .get();
      if (!exactSnap.empty) {
        const matched = docToObj(exactSnap.docs[0]!) as any;
        if (matched?.id) resolvedQuestionId = Number(matched.id);
      }
    }

    const targetKey = resolvedQuestionId
      ? `q_${resolvedQuestionId}`
      : `snap_${crypto.createHash("sha1").update(normalizeStemKey(qText)).digest("hex").slice(0, 16)}`;

    // Look up reporter display name if available
    let userName = String(caller?.email || "Student").split("@")[0] || "Student";
    if (caller?.userId) {
      try {
        const uDoc = await firestore.collection("users").doc(String(caller.userId)).get();
        const uData = uDoc.exists ? (uDoc.data() as any) : null;
        if (uData?.name) userName = String(uData.name);
      } catch {}
    }

    const now = nowTs();
    const flagRef = firestore.collection("questionFlags").doc(targetKey);
    const existingSnap = await flagRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() as any) : null;

    const existingReports: QuestionFlagReport[] = Array.isArray(existingData?.reports)
      ? existingData.reports
      : [];

    const newReport: QuestionFlagReport = {
      id: `rep_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      userId: caller?.userId ?? null,
      userEmail: String(caller?.email || "").trim().toLowerCase(),
      userName,
      reason: reasonText,
      comment: commentText,
      source: sourceText,
      createdAt: now,
    };

    // Keep latest reports first, capped at 100 entries
    const updatedReports = [newReport, ...existingReports].slice(0, 100);
    const usersReportedCount = countUniqueReporters(updatedReports);
    const parsedSubjectId = subjectId !== undefined && subjectId !== null && !Number.isNaN(Number(subjectId))
      ? Number(subjectId)
      : (existingData?.subjectId ?? null);

    const payload: Record<string, any> = {
      targetKey,
      questionId: resolvedQuestionId ?? existingData?.questionId ?? null,
      questionText: qText,
      options: Array.isArray(options) ? options : (existingData?.options ?? null),
      correctAnswer: answer !== undefined ? String(answer || "") : (existingData?.correctAnswer ?? null),
      explanation: explanation !== undefined ? String(explanation || "") : (existingData?.explanation ?? null),
      subjectId: parsedSubjectId,
      subjectName: subjectName ? String(subjectName) : (existingData?.subjectName ?? null),
      chapterName: chapterName ? String(chapterName) : (existingData?.chapterName ?? null),
      topicName: topicName ? String(topicName) : (existingData?.topicName ?? null),
      status: "open",
      reports: updatedReports,
      reportsCount: updatedReports.length,
      usersReportedCount,
      lastReportedAt: now,
      updatedAt: now,
      createdAt: existingData?.createdAt ?? now,
    };

    await flagRef.set(payload, { merge: true });

    res.status(201).json({
      success: true,
      targetKey,
      questionId: payload.questionId,
      status: "open",
      usersReportedCount,
      reportsCount: updatedReports.length,
    });
  } catch (err: any) {
    req.log?.error?.({ err, message: err?.message }, "Flag question error");
    res.status(500).json({ error: err?.message || "Failed to submit question report" });
  }
});

// ── GET /admin/flagged-questions/count — badge count of open flagged questions ─
router.get("/admin/flagged-questions/count", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    if (!(await isSubAdminOrAdmin(caller))) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const snap = await firestore.collection("questionFlags").where("status", "==", "open").get();
    res.json({ openCount: snap.size });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load flagged count" });
  }
});

// ── GET /admin/flagged-questions — list ONLY flagged questions ───────────────
router.get("/admin/flagged-questions", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    if (!(await isSubAdminOrAdmin(caller))) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    const statusFilter = String(req.query.status || "open").trim().toLowerCase();
    const search = String(req.query.search || "").trim().toLowerCase();

    const snap = await firestore.collection("questionFlags").get();
    const allFlags = snapshotToArr(snap) as any[];

    const openCount = allFlags.filter((f) => (f.status || "open") === "open").length;
    const resolvedCount = allFlags.filter((f) => f.status === "resolved").length;

    let filtered = allFlags.filter((f) => {
      const st = f.status || "open";
      if (statusFilter === "all") return true;
      return st === statusFilter;
    });

    // Enrich linked bank questions + hierarchy names in batches
    const bankIds = filtered.map((f) => f.questionId).filter((id) => id != null);
    const bankMap = await getDocsByIdsCached("questions", bankIds);
    const bankDocs = Array.from(bankMap.values());

    const [subjectMap, chapterMap, topicMap, boardMap, standardMap] = await Promise.all([
      getDocsByIdsCached("subjects", [
        ...filtered.map((f) => f.subjectId),
        ...bankDocs.map((q) => q.subjectId),
      ]),
      getDocsByIdsCached("chapters", bankDocs.map((q) => q.chapterId)),
      getDocsByIdsCached("topics", bankDocs.map((q) => q.topicId)),
      getDocsByIdsCached("boards", bankDocs.map((q) => q.boardId)),
      getDocsByIdsCached("standards", bankDocs.map((q) => q.standardId)),
    ]);

    let items = filtered.map((f) => {
      const bankDoc = f.questionId != null ? bankMap.get(String(f.questionId)) : undefined;
      const reports: QuestionFlagReport[] = Array.isArray(f.reports) ? f.reports : [];
      const usersReportedCount = f.usersReportedCount ?? countUniqueReporters(reports);
      const subId = bankDoc?.subjectId ?? f.subjectId;

      return {
        targetKey: f.targetKey || String(f.id),
        questionId: f.questionId ?? null,
        hasBankQuestion: Boolean(bankDoc),
        questionCode: bankDoc ? getQuestionCode(bankDoc) : null,
        status: f.status || "open",
        question: bankDoc?.question ?? f.questionText ?? "",
        options: bankDoc?.options ?? f.options ?? null,
        correctAnswer: bankDoc?.correctAnswer ?? f.correctAnswer ?? null,
        explanation: bankDoc?.explanation ?? f.explanation ?? null,
        difficulty: bankDoc?.difficulty ?? "medium",
        marks: bankDoc?.marks ?? null,
        questionType: bankDoc?.questionType ?? "mcq",
        imageUrl: bankDoc?.imageUrl ?? null,
        boardName: bankDoc?.boardId != null ? (boardMap.get(String(bankDoc.boardId))?.name ?? null) : null,
        standardName: bankDoc?.standardId != null ? (standardMap.get(String(bankDoc.standardId))?.name ?? null) : null,
        subjectName: (subId != null ? subjectMap.get(String(subId))?.name : null) ?? f.subjectName ?? null,
        chapterName: (bankDoc?.chapterId != null ? chapterMap.get(String(bankDoc.chapterId))?.name : null) ?? f.chapterName ?? null,
        topicName: (bankDoc?.topicId != null ? topicMap.get(String(bankDoc.topicId))?.name : null) ?? f.topicName ?? null,
        usersReportedCount,
        reportsCount: f.reportsCount ?? reports.length,
        reports,
        lastReportedAt: f.lastReportedAt || f.updatedAt || f.createdAt || null,
        resolvedAt: f.resolvedAt || null,
        resolvedBy: f.resolvedBy || null,
      };
    });

    if (search) {
      items = items.filter((item) => {
        const hay = [
          item.question,
          item.subjectName,
          item.chapterName,
          item.topicName,
          item.questionCode,
          item.questionId != null ? String(item.questionId) : "",
          ...item.reports.map((r) => `${r.reason} ${r.comment} ${r.userName} ${r.userEmail}`),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(search);
      });
    }

    // Highest user report count first, then most recent report
    items.sort((a, b) => {
      if (b.usersReportedCount !== a.usersReportedCount) {
        return b.usersReportedCount - a.usersReportedCount;
      }
      return String(b.lastReportedAt || "").localeCompare(String(a.lastReportedAt || ""));
    });

    res.json({
      items,
      openCount,
      resolvedCount,
      total: items.length,
    });
  } catch (err: any) {
    req.log?.error?.({ err, message: err?.message }, "List flagged questions error");
    res.status(500).json({ error: err?.message || "Failed to load flagged questions" });
  }
});

// ── PATCH /admin/flagged-questions/:targetKey — resolve or reopen flag ───────
router.patch("/admin/flagged-questions/:targetKey", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user as { userId: number; email: string; role: string };
    if (!(await isSubAdminOrAdmin(caller))) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    const targetKey = String(req.params["targetKey"] || "").trim();
    const action = String(req.body?.action || "resolve").trim();
    if (!targetKey) {
      res.status(400).json({ error: "Missing targetKey" });
      return;
    }

    const ref = firestore.collection("questionFlags").doc(targetKey);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Flagged question record not found" });
      return;
    }

    const now = nowTs();
    const nextStatus = action === "reopen" ? "open" : "resolved";
    await ref.update({
      status: nextStatus,
      resolvedAt: nextStatus === "resolved" ? now : null,
      resolvedBy: nextStatus === "resolved" ? caller.email : null,
      updatedAt: now,
    });

    await logActivity({
      userId: caller.userId,
      userName: caller.email,
      userEmail: caller.email,
      userRole: caller.role,
      action: nextStatus === "resolved" ? "RESOLVE_QUESTION_FLAG" : "REOPEN_QUESTION_FLAG",
      resource: "questionFlags",
      details: { targetKey, status: nextStatus },
      ipAddress: req.ip,
    });

    res.json({ success: true, targetKey, status: nextStatus });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to update flag status" });
  }
});

// ── DELETE /admin/flagged-questions/:targetKey — delete flag (and optionally question) ─
router.delete("/admin/flagged-questions/:targetKey", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user as { userId: number; email: string; role: string };
    if (!(await isSubAdminOrAdmin(caller))) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    const targetKey = String(req.params["targetKey"] || "").trim();
    const deleteQuestion = String(req.query.deleteQuestion || "") === "true";

    const ref = firestore.collection("questionFlags").doc(targetKey);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Flagged question record not found" });
      return;
    }
    const data = snap.data() as any;

    if (deleteQuestion && data?.questionId) {
      await firestore.collection("questions").doc(String(data.questionId)).delete();
    }
    await ref.delete();

    await logActivity({
      userId: caller.userId,
      userName: caller.email,
      userEmail: caller.email,
      userRole: caller.role,
      action: deleteQuestion ? "DELETE_FLAGGED_QUESTION" : "DELETE_QUESTION_FLAG",
      resource: "questionFlags",
      details: { targetKey, questionId: data?.questionId ?? null, deleteQuestion },
      ipAddress: req.ip,
    });

    res.json({ success: true, targetKey, deletedQuestion: Boolean(deleteQuestion && data?.questionId) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to delete flagged record" });
  }
});

export default router;
