import { Router } from "express";
import { firestore, docToObj, snapshotToArr, nextId, nowTs } from "@workspace/db";
import { signToken, requireAuth } from "../lib/auth.js";
import { logActivity } from "../lib/audit.js";
import { verifyPlanBeforeAccess, consumeQuestionQuota, PlanAccessError } from "../lib/subscription.js";
import {
  countCodesInRanges,
  getQuestionCode,
  getTopicRangeKey,
  isCodeInRanges,
  loadUserSeenTopicRanges,
  markQuestionsSeenByTopic,
  resetUserSeenTopicRanges,
} from "../lib/questionSeen.js";
import {
  fetchQuestionsForHierarchyFilter,
  getDocsByIdsCached,
  idListContains,
  querySubjectsForStandards,
} from "../lib/hierarchyLinks.js";

const router = Router();

const PORTAL_POOL_TTL_MS = 30_000;
let _portalPoolCache: {
  expiresAt: number;
  boards?: any[];
  standards?: any[];
  subjects: any[];
  chapters: any[];
  topics: any[];
  questions: any[];
} | null = null;
let _portalPoolInflight: Promise<{
  subjects: any[];
  chapters: any[];
  topics: any[];
  questions: any[];
}> | null = null;

async function loadStudentPortalPool() {
  if (_portalPoolCache && _portalPoolCache.expiresAt > Date.now()) {
    return _portalPoolCache;
  }
  if (_portalPoolInflight) return _portalPoolInflight;

  _portalPoolInflight = (async () => {
    try {
      const [subjectsSnap, chaptersSnap, topicsSnap, questionsSnap] = await Promise.all([
        firestore.collection("subjects").get(),
        firestore.collection("chapters").get(),
        firestore.collection("topics").get(),
        firestore.collection("questions").get(),
      ]);
      const data = {
        expiresAt: Date.now() + PORTAL_POOL_TTL_MS,
        subjects: snapshotToArr(subjectsSnap) as any[],
        chapters: snapshotToArr(chaptersSnap) as any[],
        topics: snapshotToArr(topicsSnap) as any[],
        questions: snapshotToArr(questionsSnap) as any[],
      };
      _portalPoolCache = data;
      return data;
    } finally {
      _portalPoolInflight = null;
    }
  })();
  return _portalPoolInflight;
}

// ── 1. Student / Public Bootstrap (All taxonomies in 1 fast call) ────────────
router.get("/student/bootstrap", async (req, res) => {
  try {
    const [boardsSnap, standardsSnap, pool] = await Promise.all([
      firestore.collection("boards").where("isActive", "==", true).get().catch(() => firestore.collection("boards").get()),
      firestore.collection("standards").where("isActive", "==", true).get().catch(() => firestore.collection("standards").get()),
      loadStudentPortalPool(),
    ]);

    const boards = snapshotToArr(boardsSnap);
    const standards = snapshotToArr(standardsSnap);
    const subjects = pool.subjects.filter((s: any) => s.isActive !== false);
    const chapters = pool.chapters.filter((c: any) => c.isActive !== false);
    const topics = pool.topics.filter((t: any) => t.isActive !== false);
    const totalQuestions = pool.questions.length;

    res.json({
      boards,
      standards,
      subjects,
      chapters,
      topics,
      totalQuestions,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Student bootstrap error");
    res.status(500).json({ error: err.message || "Failed to load bootstrap data" });
  }
});

// ── 2. Google / Social Login for Student ──────────────────────────────────────
router.post("/student/auth/google", async (req, res) => {
  try {
    const { email, name, photoUrl, boardId, standardId } = req.body;

    if (!email) {
      return res.status(400).json({ error: "Email is required for Google login" });
    }

    const cleanEmail = email.toLowerCase().trim();
    let userSnap = await firestore.collection("users").where("email", "==", cleanEmail).limit(1).get();
    let studentUser: any;
    const now = nowTs();

    if (userSnap.empty) {
      // Create new student user
      const newUserId = await nextId("users");
      studentUser = {
        id: newUserId,
        email: cleanEmail,
        name: name || cleanEmail.split("@")[0],
        photoUrl: photoUrl || null,
        role: "student",
        boardId: boardId ? Number(boardId) : null,
        standardId: standardId ? Number(standardId) : null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await firestore.collection("users").doc(String(newUserId)).set(studentUser);
    } else {
      studentUser = docToObj(userSnap.docs[0]);
      if (boardId || standardId) {
        const updates: Record<string, any> = { updatedAt: now };
        if (boardId) updates.boardId = Number(boardId);
        if (standardId) updates.standardId = Number(standardId);
        await firestore.collection("users").doc(String(studentUser.id)).update(updates);
        studentUser = { ...studentUser, ...updates };
      }
    }

    const token = signToken({
      userId: studentUser.id,
      email: studentUser.email,
      role: studentUser.role || "student",
    });

    await logActivity({
      userId: studentUser.id,
      userName: studentUser.name || studentUser.email,
      userEmail: studentUser.email,
      userRole: "student",
      action: "STUDENT_GOOGLE_LOGIN",
      resource: "auth",
      details: { email: studentUser.email, boardId: studentUser.boardId, standardId: studentUser.standardId },
      ipAddress: req.ip,
    });

    res.status(200);
    return res.json({
      token,
      user: {
        id: studentUser.id,
        email: studentUser.email,
        name: studentUser.name,
        phone: studentUser.phone || null,
        photoUrl: studentUser.photoUrl,
        role: studentUser.role || "student",
        boardId: studentUser.boardId ?? null,
        boardName: studentUser.boardName ?? null,
        standardId: studentUser.standardId ?? null,
        standardName: studentUser.standardName ?? null,
        preferredLanguage: studentUser.preferredLanguage || "en",
        preferredLanguages: Array.isArray(studentUser.preferredLanguages)
          ? studentUser.preferredLanguages.map(String).filter(Boolean).slice(0, 2)
          : null,
      },
      isNewUser: !studentUser.boardId || !studentUser.standardId,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Student Google login error");
    res.status(500).json({ error: err.message || "Failed to log in with Google" });
  }
});

// ── 2a. Manual Student Registration (Email + Password + Profile) ─────────────
router.post("/student/auth/register", async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      phone,
      boardId,
      boardName,
      standardId,
      standardName,
      preferredLanguage = "en",
      preferredLanguages,
    } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      phone?: string;
      boardId?: string | number | null;
      boardName?: string | null;
      standardId?: string | number | null;
      standardName?: string | null;
      preferredLanguage?: string;
      preferredLanguages?: string[];
    };
    const normalizedLangs = Array.isArray(preferredLanguages)
      ? Array.from(new Set(preferredLanguages.map((l) => String(l ?? "").trim().toLowerCase()).filter(Boolean))).slice(0, 2)
      : null;

    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPhone = String(phone || "").trim();
    const cleanPassword = String(password || "");

    if (!cleanName || !cleanEmail) {
      return res.status(400).json({ error: "Full name and email are required." });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    }

    const bcrypt = (await import("bcryptjs")).default;
    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    const now = nowTs();

    const userSnap = await firestore.collection("users").where("email", "==", cleanEmail).limit(1).get();
    let studentUser: any;

    if (!userSnap.empty) {
      const existingDoc = userSnap.docs[0];
      const existing = docToObj(existingDoc) as any;
      if (existing.passwordHash) {
        return res.status(409).json({ error: "An account with this email already exists. Please sign in." });
      }
      const updates: Record<string, any> = {
        name: cleanName,
        phone: cleanPhone || existing.phone || null,
        phoneNumber: cleanPhone || existing.phoneNumber || null,
        passwordHash,
        authProvider: existing.authProvider || "password",
        preferredLanguage: normalizedLangs?.[0] || preferredLanguage || existing.preferredLanguage || "en",
        ...(normalizedLangs && normalizedLangs.length > 0 ? { preferredLanguages: normalizedLangs } : {}),
        updatedAt: now,
      };
      if (boardId) updates.boardId = String(boardId);
      if (boardName) updates.boardName = String(boardName);
      if (standardId) updates.standardId = String(standardId);
      if (standardName) updates.standardName = String(standardName);
      await existingDoc.ref.update(updates);
      studentUser = { ...existing, ...updates };
    } else {
      const newUserId = await nextId("users");
      studentUser = {
        id: newUserId,
        email: cleanEmail,
        name: cleanName,
        phone: cleanPhone || null,
        phoneNumber: cleanPhone || null,
        passwordHash,
        photoUrl: null,
        role: "student",
        authProvider: "password",
        boardId: boardId ? String(boardId) : null,
        boardName: boardName ? String(boardName) : null,
        standardId: standardId ? String(standardId) : null,
        standardName: standardName ? String(standardName) : null,
        preferredLanguage: normalizedLangs?.[0] || preferredLanguage || "en",
        ...(normalizedLangs && normalizedLangs.length > 0 ? { preferredLanguages: normalizedLangs } : {}),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await firestore.collection("users").doc(String(newUserId)).set(studentUser);
    }

    const token = signToken({
      userId: studentUser.id,
      email: studentUser.email,
      role: studentUser.role || "student",
    });

    await logActivity({
      userId: studentUser.id,
      userName: studentUser.name || studentUser.email,
      userEmail: studentUser.email,
      userRole: "student",
      action: "STUDENT_MANUAL_REGISTER",
      resource: "auth",
      details: {
        email: studentUser.email,
        phone: studentUser.phone,
        boardId: studentUser.boardId,
        standardId: studentUser.standardId,
      },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      token,
      user: {
        id: studentUser.id,
        email: studentUser.email,
        name: studentUser.name,
        phone: studentUser.phone || null,
        photoUrl: studentUser.photoUrl || null,
        role: studentUser.role || "student",
        boardId: studentUser.boardId ?? null,
        boardName: studentUser.boardName ?? null,
        standardId: studentUser.standardId ?? null,
        standardName: studentUser.standardName ?? null,
        preferredLanguage: studentUser.preferredLanguage || "en",
        preferredLanguages: Array.isArray(studentUser.preferredLanguages)
          ? studentUser.preferredLanguages.map(String).filter(Boolean).slice(0, 2)
          : null,
      },
      isNewUser: !studentUser.boardId || !studentUser.standardId,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Student manual registration error");
    return res.status(500).json({ error: err.message || "Failed to register student account" });
  }
});

// ── 2b. Current Student Profile ──────────────────────────────────────────────
router.get("/student/me", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const doc = await firestore.collection("users").doc(String(caller.userId)).get();
    const studentUser = docToObj(doc) as any;
    if (!studentUser) {
      return res.status(404).json({ error: "User not found" });
    }
    res.json({
      id: studentUser.id,
      email: studentUser.email,
      name: studentUser.name,
      photoUrl: studentUser.photoUrl || null,
      role: studentUser.role || "student",
      boardId: studentUser.boardId ?? null,
      standardId: studentUser.standardId ?? null,
      preferredLanguage: studentUser.preferredLanguage || "en",
      preferredLanguages: Array.isArray(studentUser.preferredLanguages)
        ? studentUser.preferredLanguages.map(String).filter(Boolean).slice(0, 2)
        : null,
      isNewUser: !studentUser.boardId || !studentUser.standardId,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Get student me error");
    res.status(500).json({ error: err.message || "Failed to load profile" });
  }
});

// ── 3. Save Student Board & Standard Onboarding Selection ───────────────────
router.post("/student/preferences", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const { boardId, standardId, preferredLanguage, preferredLanguages } = req.body;

    const updates: Record<string, any> = { updatedAt: nowTs() };
    if (boardId !== undefined) updates.boardId = boardId ? Number(boardId) : null;
    if (standardId !== undefined) updates.standardId = standardId ? Number(standardId) : null;
    if (Array.isArray(preferredLanguages)) {
      const normalized = Array.from(
        new Set(preferredLanguages.map((l: unknown) => String(l ?? "").trim().toLowerCase()).filter(Boolean)),
      ).slice(0, 2);
      if (normalized.length > 0) {
        updates.preferredLanguages = normalized;
        updates.preferredLanguage = normalized[0];
      }
    } else if (preferredLanguage) {
      updates.preferredLanguage = preferredLanguage;
    }

    await firestore.collection("users").doc(String(caller.userId)).update(updates);

    res.json({ success: true, message: "Preferences updated successfully", preferences: updates });
  } catch (err: any) {
    req.log?.error?.({ err }, "Update student preferences error");
    res.status(500).json({ error: err.message || "Failed to update preferences" });
  }
});

// ── 4. Student Question Feed with Filters & Language Translation ─────────────
router.get("/student/questions", requireAuth, async (req, res) => {
  try {
    const {
      boardId,
      standardId,
      subjectId,
      chapterId,
      topicId,
      difficulty,
      questionType,
      search,
      lang = "en",
      page = "1",
      limit = "30",
      includeSeen,
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 30));

    const caller = (req as any).user;
    const isPrivileged = caller?.role === "admin" || caller?.role === "superadmin";
    const resolvedBoardIds = new Set<string>(boardId ? [String(boardId)] : []);
    const resolvedStandardIds = new Set<string>(standardId ? [String(standardId)] : []);
    const resolvedSubjectIds = new Set<string>(subjectId ? [String(subjectId)] : []);
    const resolvedChapterIds = new Set<string>(chapterId ? [String(chapterId)] : []);
    if (!isPrivileged) {
      if (topicId) {
        const topDoc = await firestore.collection("topics").doc(String(topicId)).get().catch(() => null);
        if (topDoc?.exists) {
          const td = topDoc.data() || {};
          if (td.chapterId != null) resolvedChapterIds.add(String(td.chapterId));
          if (td.subjectId != null && !subjectId) resolvedSubjectIds.add(String(td.subjectId));
          if (td.standardId != null && !standardId) resolvedStandardIds.add(String(td.standardId));
          if (td.boardId != null && !boardId) resolvedBoardIds.add(String(td.boardId));
        }
      }
      if (resolvedChapterIds.size > 0) {
        const chapDocs = await Promise.all(
          Array.from(resolvedChapterIds).map((id) => firestore.collection("chapters").doc(String(id)).get().catch(() => null)),
        );
        for (const chapDoc of chapDocs) {
          if (chapDoc?.exists) {
            const cd = chapDoc.data() || {};
            if (cd.subjectId != null && !subjectId) resolvedSubjectIds.add(String(cd.subjectId));
            if (Array.isArray(cd.linkedSubjectIds) && !subjectId) {
              cd.linkedSubjectIds.forEach((lid: unknown) => resolvedSubjectIds.add(String(lid)));
            }
            if (cd.standardId != null && !standardId) resolvedStandardIds.add(String(cd.standardId));
            if (cd.boardId != null && !boardId) resolvedBoardIds.add(String(cd.boardId));
          }
        }
      }
      if (resolvedSubjectIds.size > 0) {
        const subDocs = await Promise.all(
          Array.from(resolvedSubjectIds).map((id) => firestore.collection("subjects").doc(String(id)).get().catch(() => null)),
        );
        for (const subDoc of subDocs) {
          if (subDoc?.exists) {
            const sd = subDoc.data() || {};
            if (sd.standardId != null && !standardId) resolvedStandardIds.add(String(sd.standardId));
            if (Array.isArray(sd.linkedStandardIds) && !standardId) {
              sd.linkedStandardIds.forEach((lid: unknown) => resolvedStandardIds.add(String(lid)));
            }
            if (sd.boardId != null && !boardId) resolvedBoardIds.add(String(sd.boardId));
          }
        }
      }
    }

    const planCheck = isPrivileged
      ? null
      : await verifyPlanBeforeAccess({
          caller,
          boardIds: Array.from(resolvedBoardIds),
          standardIds: Array.from(resolvedStandardIds),
          subjectIds: Array.from(resolvedSubjectIds),
          chapterIds: Array.from(resolvedChapterIds),
          requestedCount: limitNum,
        });
    const effectiveLimit = planCheck ? Math.min(limitNum, planCheck.maxAllowed) : limitNum;

    let questions = await fetchQuestionsForHierarchyFilter({
      reqBoardIds: boardId ? [String(boardId)] : [],
      reqStandardIds: standardId ? [String(standardId)] : [],
      reqSubjectIds: subjectId ? [String(subjectId)] : [],
      reqChapterIds: chapterId ? [String(chapterId)] : [],
      reqTopicIds: topicId ? [String(topicId)] : [],
      topicChapterOwners: new Set<string>(),
    });

    if (difficulty) questions = questions.filter((q) => q.difficulty === difficulty);
    if (questionType) questions = questions.filter((q) => q.questionType === questionType);
    if (search) {
      const s = search.toLowerCase();
      questions = questions.filter(
        (q) => q.question?.toLowerCase().includes(s) || q.explanation?.toLowerCase().includes(s)
      );
    }

    const preSeenCount = questions.length;
    let allSeen = false;
    if (!isPrivileged && caller?.userId && includeSeen !== "1" && preSeenCount > 0) {
      const seenTopicRanges = await loadUserSeenTopicRanges(caller.userId);
      questions = questions.filter((q) => {
        const code = getQuestionCode(q);
        const ranges = seenTopicRanges[getTopicRangeKey(q.topicId)];
        return !isCodeInRanges(code, ranges);
      });
      allSeen = questions.length === 0;
    }

    if (!isPrivileged) {
      // Serve students sequentially by 16-digit questionCode ("0000000000000001"..)
      questions.sort((a, b) => getQuestionCode(a).localeCompare(getQuestionCode(b)));
    } else {
      // Sort newest first
      questions.sort((a, b) => {
        const tA = a.generatedAt ? new Date(a.generatedAt).getTime() : Number(a.id) || 0;
        const tB = b.generatedAt ? new Date(b.generatedAt).getTime() : Number(b.id) || 0;
        return tB - tA;
      });
    }

    const total = questions.length;
    let paged = questions.slice((pageNum - 1) * limitNum, (pageNum - 1) * limitNum + effectiveLimit);

    // Apply translation if specified
    if (lang && lang !== "en") {
      paged = paged.map((q) => {
        const tr = q.translations?.[lang];
        if (tr) {
          return {
            ...q,
            question: tr.question || q.question,
            options: tr.options || q.options,
            correctAnswer: tr.correctAnswer || q.correctAnswer,
            explanation: tr.explanation || q.explanation,
          };
        }
        return q;
      });
    }

    // Enrich with names using cached batch lookups
    const [subjectMap, chapterMap] = await Promise.all([
      getDocsByIdsCached("subjects", paged.map((q) => q.subjectId)),
      getDocsByIdsCached("chapters", paged.map((q) => q.chapterId)),
    ]);
    const enriched = paged.map((q) => ({
      ...q,
      questionCode: getQuestionCode(q),
      subjectName: q.subjectId != null ? (subjectMap.get(String(q.subjectId))?.name ?? null) : null,
      chapterName: q.chapterId != null ? (chapterMap.get(String(q.chapterId))?.name ?? null) : null,
    }));

    if (allSeen) {
      res.setHeader("X-All-Seen", "1");
    }

    const shouldConsumeQuota = Boolean(!isPrivileged && planCheck && !planCheck.bypass && enriched.length > 0);
    const shouldMarkSeen = Boolean(!isPrivileged && caller?.userId && enriched.length > 0);
    let quota: any = null;
    if (shouldConsumeQuota || shouldMarkSeen) {
      const [usage] = await Promise.all([
        shouldConsumeQuota
          ? consumeQuestionQuota({
              caller,
              planRef: planCheck!.planRef,
              servedCount: enriched.length,
              action: "student_questions",
              subjectId: Array.from(resolvedSubjectIds)[0] ?? subjectId ?? null,
              chapterId: chapterId ?? null,
              topicId: topicId ?? null,
            })
          : Promise.resolve(null),
        shouldMarkSeen
          ? markQuestionsSeenByTopic({
              userId: caller.userId,
              questions: enriched,
            })
          : Promise.resolve(null),
      ]);
      quota = usage;
    }

    res.json({
      data: enriched,
      total,
      page: pageNum,
      limit: effectiveLimit,
      allSeen,
      ...(quota ? { quota } : {}),
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log?.error?.({ err }, "Student questions feed error");
    res.status(500).json({ error: err.message || "Failed to fetch questions" });
  }
});

// ── 4B. Student Seen Question Ranges (Topic-Wise 16-digit IDs) ───────────────
router.get("/student/seen", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    if (!caller?.userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const topicRanges = await loadUserSeenTopicRanges(caller.userId);
    const topicCounts: Record<string, number> = {};
    let totalSeenUnique = 0;
    for (const [k, ranges] of Object.entries(topicRanges)) {
      const cnt = countCodesInRanges(ranges);
      topicCounts[k] = cnt;
      totalSeenUnique += cnt;
    }
    res.json({
      userId: caller.userId,
      topicRanges,
      topicCounts,
      totalSeenUnique,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load seen question ranges" });
  }
});

router.post("/student/seen/reset", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    if (!caller?.userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const { topicId, topicIds, chapterIds } = (req.body || {}) as {
      topicId?: string | number | null;
      topicIds?: Array<string | number>;
      chapterIds?: Array<string | number>;
    };

    const resolvedTopicIds: Array<string | number> = [];
    if (topicId !== undefined && topicId !== null && String(topicId).trim() !== "") {
      resolvedTopicIds.push(topicId);
    }
    if (Array.isArray(topicIds)) {
      resolvedTopicIds.push(...topicIds);
    }
    if (resolvedTopicIds.length === 0 && Array.isArray(chapterIds) && chapterIds.length > 0) {
      const chSet = new Set(chapterIds.map((c) => String(c)));
      const topsSnap = await firestore.collection("topics").get();
      for (const d of topsSnap.docs) {
        const td = d.data() || {};
        if (chSet.has(String(td.chapterId ?? ""))) {
          resolvedTopicIds.push(td.id ?? d.id);
        }
      }
      resolvedTopicIds.push(0); // also clear untagged/chapter-level bucket "0" if any
    }

    const topicRanges = await resetUserSeenTopicRanges({
      userId: caller.userId,
      topicId: resolvedTopicIds.length === 0 ? (topicId ?? null) : null,
      topicIds: resolvedTopicIds.length > 0 ? resolvedTopicIds : null,
    });
    res.json({
      success: true,
      topicRanges,
      message: resolvedTopicIds.length > 0
        ? `Cleared seen history for selected topic(s). Plan quota usedQuestionsCount is preserved.`
        : "Cleared all topic seen history. Plan quota usedQuestionsCount is preserved.",
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to reset seen question ranges" });
  }
});

// ── 5. Student Mock Tests / Papers ──────────────────────────────────────────
router.get("/student/mock-tests", async (req, res) => {
  try {
    const { boardId, standardId, subjectId } = req.query as Record<string, string>;
    let query: FirebaseFirestore.Query = firestore.collection("papers");

    if (subjectId) {
      query = query.where("subjectId", "==", Number(subjectId));
    } else if (standardId) {
      query = query.where("standardId", "==", Number(standardId));
    }

    const snap = await query.get();
    let papers = snapshotToArr(snap) as any[];

    if (boardId) papers = papers.filter((p) => String(p.boardId) === String(boardId));
    if (standardId) papers = papers.filter((p) => String(p.standardId) === String(standardId));
    if (subjectId) papers = papers.filter((p) => String(p.subjectId) === String(subjectId));

    papers.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    res.json({ data: papers });
  } catch (err: any) {
    req.log?.error?.({ err }, "Student mock tests error");
    res.status(500).json({ error: err.message || "Failed to fetch mock tests" });
  }
});

// ── 7. Real Curriculum Tree with Question Counts per Chapter ─────────────────
router.get("/student/curriculum-tree", async (req, res) => {
  try {
    const { boardId, standardId } = req.query as Record<string, string>;

    const pool = await loadStudentPortalPool();
    const subjects = standardId
      ? pool.subjects.filter(
          (s) => String(s.standardId) === String(standardId) || idListContains(s.linkedStandardIds, standardId),
        )
      : pool.subjects;
    const allChapters = pool.chapters;
    const allTopics = pool.topics;
    const allQuestions = pool.questions;

    // Build question count lookup by chapterId and subjectId
    const countByChapter: Record<string, number> = {};
    const countBySubject: Record<string, number> = {};

    allQuestions.forEach((q) => {
      if (q.chapterId) {
        countByChapter[String(q.chapterId)] = (countByChapter[String(q.chapterId)] || 0) + 1;
      }
      if (q.subjectId) {
        countBySubject[String(q.subjectId)] = (countBySubject[String(q.subjectId)] || 0) + 1;
      }
    });

    const curriculum = subjects.map((sub) => {
      const subChapters = allChapters
        .filter((c) => String(c.subjectId) === String(sub.id) || idListContains(c.linkedSubjectIds, sub.id))
        .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0))
        .map((chap) => {
          const chapTopics = allTopics.filter((t) => String(t.chapterId) === String(chap.id));
          return {
            id: chap.id,
            name: chap.name,
            description: chap.description || null,
            questionCount: countByChapter[String(chap.id)] || 0,
            topics: chapTopics.map((t) => ({ id: t.id, name: t.name })),
          };
        });

      const linkedExtraQ = subChapters.reduce((acc, ch) => {
        const origChap = allChapters.find((c) => String(c.id) === String(ch.id));
        if (origChap && String(origChap.subjectId) !== String(sub.id)) {
          return acc + ch.questionCount;
        }
        return acc;
      }, 0);

      return {
        id: sub.id,
        name: sub.name,
        code: sub.code || null,
        totalQuestions: (countBySubject[String(sub.id)] || 0) + linkedExtraQ,
        chaptersCount: subChapters.length,
        chapters: subChapters,
      };
    });

    res.json({ data: curriculum });
  } catch (err: any) {
    req.log?.error?.({ err }, "Curriculum tree error");
    res.status(500).json({ error: err.message || "Failed to fetch curriculum tree" });
  }
});

// ── 8. Real Student Stats from Database Attempts ────────────────────────────
router.get("/student/stats", async (req, res) => {
  try {
    const { userId } = req.query as Record<string, string>;
    const uid = userId ? Number(userId) : 0;

    let query: FirebaseFirestore.Query = firestore.collection("student_attempts");
    if (uid > 0) {
      query = query.where("userId", "==", uid);
    }

    const snap = await query.get();
    const attempts = snapshotToArr(snap) as any[];

    const totalAttempted = attempts.length;
    const correctCount = attempts.filter((a) => a.isCorrect).length;
    const accuracy = totalAttempted > 0 ? Math.round((correctCount / totalAttempted) * 100) : 0;

    // Calculate real active streak days from distinct attempt dates
    const attemptDates = new Set(
      attempts
        .map((a) => {
          const d = a.attemptedAt ? new Date(a.attemptedAt).toISOString().split("T")[0] : null;
          return d;
        })
        .filter(Boolean)
    );

    const streakDays = Math.max(attemptDates.size > 0 ? attemptDates.size : 1, 1);

    res.json({
      totalAttempted,
      correctCount,
      accuracy,
      streakDays,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Student stats error");
    res.status(500).json({ error: err.message || "Failed to compute stats" });
  }
});

// ── 9. Submit Question Attempt ──────────────────────────────────────────────
router.post("/student/submit-attempt", async (req, res) => {
  try {
    const { userId, questionId, selectedOption, isCorrect, timeSpentSec, chapterId, subjectId } = req.body;

    const attemptId = await nextId("student_attempts");
    const record = {
      id: attemptId,
      userId: userId ? Number(userId) : null,
      questionId: questionId ? Number(questionId) : null,
      selectedOption: selectedOption || "",
      isCorrect: Boolean(isCorrect),
      timeSpentSec: timeSpentSec ? Number(timeSpentSec) : 0,
      chapterId: chapterId ? Number(chapterId) : null,
      subjectId: subjectId ? Number(subjectId) : null,
      attemptedAt: nowTs(),
    };

    await firestore.collection("student_attempts").doc(String(attemptId)).set(record);

    res.json({ success: true, attemptId, record });
  } catch (err: any) {
    req.log?.error?.({ err }, "Submit attempt error");
    res.status(500).json({ error: err.message || "Failed to record attempt" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers for Live Test Pool, Bilingual Formatting, History & Saved Questions
// ─────────────────────────────────────────────────────────────────────────────

type DifficultyKey = "easy" | "medium" | "hard" | "advanced";

const LANG_DISPLAY_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  gu: "Gujarati",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  fr: "French",
  de: "German",
  es: "Spanish",
  ar: "Arabic",
  zh: "Chinese (Simplified)",
  ja: "Japanese",
  ko: "Korean",
  ur: "Urdu",
  pa: "Punjabi",
};

function normalizeDiff(val: unknown): DifficultyKey {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "easy" || s === "medium" || s === "hard" || s === "advanced") return s;
  return "medium";
}

function emptyDiffCounts(): Record<DifficultyKey, number> {
  return { easy: 0, medium: 0, hard: 0, advanced: 0 };
}

function parseOptionsList(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === "string") return item.replace(/^[A-Ea-e][).:\]]\s*/, "").trim();
        if (item && typeof item === "object") {
          const txt = (item as any).text ?? (item as any).value ?? (item as any).label ?? "";
          return String(txt).replace(/^[A-Ea-e][).:\]]\s*/, "").trim();
        }
        return "";
      })
      .filter((s) => s.length > 0);
  }
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^[A-Ea-e][).:\]]\s*/, "").trim())
      .filter((s) => s.length > 0);
  }
  return [];
}

function resolveCorrectOptionIndex(rawAnswer: unknown, options: string[]): number {
  const ans = String(rawAnswer ?? "").trim();
  if (!ans || options.length === 0) return 0;

  // Exact letter match like "A", "B)", "C.", "Option D"
  const optionWordMatch = ans.match(/^(?:option\s*)?([A-Ea-e])(?:\b|[).:\]])/);
  if (optionWordMatch) {
    const idx = optionWordMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) return idx;
  }

  // Exact text match
  const cleanAns = ans.replace(/^[A-Ea-e][).:\]]\s*/, "").trim().toLowerCase();
  const exactIdx = options.findIndex((o) => o.trim().toLowerCase() === cleanAns);
  if (exactIdx >= 0) return exactIdx;

  // Partial containment fallback
  const containsIdx = options.findIndex(
    (o) => o.trim().toLowerCase().includes(cleanAns) || cleanAns.includes(o.trim().toLowerCase())
  );
  if (containsIdx >= 0) return containsIdx;

  return 0;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function filterEligibleQuestions(
  allQuestions: any[],
  subjectIds: string[],
  topicIds: string[],
  standardId?: string | number | null,
  chapters: any[] = [],
  subjects: any[] = [],
): any[] {
  const subSet = new Set(subjectIds.map(String));
  const topSet = new Set(topicIds.map(String));
  const allowedChapterIds = new Set<string>();
  if (subSet.size > 0) {
    for (const c of chapters) {
      if (subSet.has(String(c.subjectId)) || (Array.isArray(c.linkedSubjectIds) && c.linkedSubjectIds.some((id: unknown) => subSet.has(String(id))))) {
        allowedChapterIds.add(String(c.id));
      }
    }
  }
  const hasLinkedSubjectInScope = subSet.size > 0 && subjects.some(
    (s) => subSet.has(String(s.id)) && standardId && String(s.standardId) !== String(standardId) && idListContains(s.linkedStandardIds, standardId),
  );

  return allQuestions.filter((q) => {
    if (q.isActive === false) return false;
    if (subSet.size > 0) {
      const matchesSub = subSet.has(String(q.subjectId)) || allowedChapterIds.has(String(q.chapterId));
      if (!matchesSub) return false;
    }
    if (topSet.size > 0 && !topSet.has(String(q.topicId))) return false;
    if (standardId && subSet.size === 0 && !hasLinkedSubjectInScope && q.standardId && String(q.standardId) !== String(standardId)) {
      return false;
    }
    const opts = parseOptionsList(q.options);
    return opts.length >= 2;
  });
}

// ── 10. Home Curriculum (Subjects + Topics + Counts for Selected Standard) ──
router.get("/student/home-curriculum", async (req, res) => {
  try {
    const { boardId, standardId } = req.query as Record<string, string>;

    const pool = await loadStudentPortalPool();
    let subjects = pool.subjects.filter((s: any) => s.isActive !== false);
    const chapters = pool.chapters.filter((c: any) => c.isActive !== false);
    const topics = pool.topics.filter((t: any) => t.isActive !== false);
    const questions = pool.questions.filter((q: any) => q.isActive !== false);

    if (standardId) {
      subjects = subjects.filter(
        (s) => String(s.standardId) === String(standardId) || idListContains(s.linkedStandardIds, standardId),
      );
    } else if (boardId) {
      subjects = subjects.filter((s) => !s.boardId || String(s.boardId) === String(boardId));
    }

    subjects.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

    // Index questions by subjectId and topicId
    const playableQuestions = questions.filter((q) => parseOptionsList(q.options).length >= 2);

    const subjectData = subjects.map((sub) => {
      const subIdStr = String(sub.id);
      const subChapters = chapters
        .filter((c) => String(c.subjectId) === subIdStr || idListContains(c.linkedSubjectIds, subIdStr))
        .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));

      const chapterMap = new Map<string, any>();
      subChapters.forEach((c) => chapterMap.set(String(c.id), c));

      const subTopics = topics
        .filter((t) => chapterMap.has(String(t.chapterId)) || String(t.subjectId) === subIdStr)
        .sort((a, b) => {
          const oa = typeof a.orderIndex === "number" ? a.orderIndex : Number.MAX_SAFE_INTEGER;
          const ob = typeof b.orderIndex === "number" ? b.orderIndex : Number.MAX_SAFE_INTEGER;
          if (oa !== ob) return oa - ob;
          return (a.name ?? "").localeCompare(b.name ?? "");
        });

      const subQuestions = playableQuestions.filter(
        (q) => String(q.subjectId) === subIdStr || chapterMap.has(String(q.chapterId)),
      );
      const subDiff = emptyDiffCounts();
      const subLangSet = new Set<string>(["en"]);
      const topicQuestionMap = new Map<string, any[]>();

      subQuestions.forEach((q) => {
        subDiff[normalizeDiff(q.difficulty)]++;
        if (q.translations && typeof q.translations === "object") {
          Object.entries(q.translations).forEach(([code, val]: [string, any]) => {
            if (val && typeof val === "object" && val.question) subLangSet.add(code);
          });
        }
        const tKey = String(q.topicId ?? "");
        if (tKey) {
          const list = topicQuestionMap.get(tKey) || [];
          list.push(q);
          topicQuestionMap.set(tKey, list);
        }
      });

      const enrichedTopics = subTopics.map((t) => {
        const tQuestions = topicQuestionMap.get(String(t.id)) || [];
        const tDiff = emptyDiffCounts();
        tQuestions.forEach((q) => {
          tDiff[normalizeDiff(q.difficulty)]++;
        });
        const chap = chapterMap.get(String(t.chapterId));
        return {
          id: t.id,
          name: t.name,
          chapterId: t.chapterId,
          chapterName: chap?.name || t.chapterName || null,
          subjectId: sub.id,
          subjectName: sub.name,
          questionCount: tQuestions.length,
          byDifficulty: tDiff,
        };
      });

      return {
        id: sub.id,
        name: sub.name,
        code: sub.code || null,
        chaptersCount: subChapters.length,
        topicsCount: enrichedTopics.length,
        totalQuestions: subQuestions.length,
        byDifficulty: subDiff,
        languages: Array.from(subLangSet),
        topics: enrichedTopics,
      };
    });

    res.json({ subjects: subjectData });
  } catch (err: any) {
    req.log?.error?.({ err }, "Home curriculum error");
    res.status(500).json({ error: err.message || "Failed to load curriculum" });
  }
});

// ── 11. Test Pool Summary (Difficulty & Language Availability for Selection) ─
router.post("/student/test-pool-summary", async (req, res) => {
  try {
    const { standardId, subjectIds = [], topicIds = [] } = req.body as {
      boardId?: number | string;
      standardId?: number | string;
      subjectIds: Array<number | string>;
      topicIds?: Array<number | string>;
    };

    const pool = await loadStudentPortalPool();
    const subjects = pool.subjects;
    const chapters = pool.chapters;
    const topics = pool.topics;
    const allQuestions = pool.questions;

    const subIdsStr = subjectIds.map(String);
    const topIdsStr = topicIds.map(String);

    const eligible = filterEligibleQuestions(allQuestions, subIdsStr, topIdsStr, standardId, chapters, subjects);

    const totalByDiff = emptyDiffCounts();
    const langCounts: Record<string, number> = { en: eligible.length };

    eligible.forEach((q) => {
      totalByDiff[normalizeDiff(q.difficulty)]++;
      if (q.translations && typeof q.translations === "object") {
        Object.entries(q.translations).forEach(([code, val]: [string, any]) => {
          if (code !== "en" && val && typeof val === "object" && String(val.question || "").trim()) {
            langCounts[code] = (langCounts[code] || 0) + 1;
          }
        });
      }
    });

    const availableLanguages = Object.entries(langCounts)
      .filter(([, count]) => count > 0)
      .sort((a, b) => {
        if (a[0] === "en") return -1;
        if (b[0] === "en") return 1;
        return b[1] - a[1];
      })
      .map(([code, count]) => ({
        code,
        name: LANG_DISPLAY_NAMES[code] || code.toUpperCase(),
        count,
      }));

    const chapterMap = new Map<string, any>();
    chapters.forEach((c) => chapterMap.set(String(c.id), c));

    const topicMap = new Map<string, any>();
    topics.forEach((t) => topicMap.set(String(t.id), t));

    const subjectBreakdown = subIdsStr.map((subIdStr) => {
      const subDoc = subjects.find((s) => String(s.id) === subIdStr);
      const linkedChapIds = new Set(
        chapters
          .filter((c) => String(c.subjectId) === subIdStr || idListContains(c.linkedSubjectIds, subIdStr))
          .map((c) => String(c.id)),
      );
      const subQuestions = eligible.filter(
        (q) => String(q.subjectId) === subIdStr || linkedChapIds.has(String(q.chapterId)),
      );
      const subDiff = emptyDiffCounts();
      const byTopicMap = new Map<string, any[]>();

      subQuestions.forEach((q) => {
        subDiff[normalizeDiff(q.difficulty)]++;
        const tIdStr = String(q.topicId ?? "0");
        const arr = byTopicMap.get(tIdStr) || [];
        arr.push(q);
        byTopicMap.set(tIdStr, arr);
      });

      // Gather relevant topics (either explicitly selected for this subject or topics that belong to this subject)
      const relevantTopicIds = new Set<string>();
      if (topIdsStr.length > 0) {
        topIdsStr.forEach((tid) => {
          const t = topicMap.get(tid);
          const chap = t ? chapterMap.get(String(t.chapterId)) : null;
          if (
            (t && String(t.subjectId) === subIdStr) ||
            (chap && (String(chap.subjectId) === subIdStr || idListContains(chap.linkedSubjectIds, subIdStr))) ||
            byTopicMap.has(tid)
          ) {
            relevantTopicIds.add(tid);
          }
        });
      } else {
        topics.forEach((t) => {
          const chap = chapterMap.get(String(t.chapterId));
          if (
            String(t.subjectId) === subIdStr ||
            (chap && (String(chap.subjectId) === subIdStr || idListContains(chap.linkedSubjectIds, subIdStr)))
          ) {
            relevantTopicIds.add(String(t.id));
          }
        });
      }

      const topicSummaries = Array.from(relevantTopicIds)
        .map((tid) => {
          const tDoc = topicMap.get(tid);
          const chap = tDoc ? chapterMap.get(String(tDoc.chapterId)) : null;
          const tQuestions = byTopicMap.get(tid) || [];
          const tDiff = emptyDiffCounts();
          tQuestions.forEach((q) => {
            tDiff[normalizeDiff(q.difficulty)]++;
          });
          return {
            topicId: tDoc?.id ?? (isNaN(Number(tid)) ? tid : Number(tid)),
            topicName: tDoc?.name || "Topic",
            chapterName: chap?.name || tDoc?.chapterName || null,
            totalAvailable: tQuestions.length,
            byDifficulty: tDiff,
          };
        })
        .sort((a, b) => b.totalAvailable - a.totalAvailable || a.topicName.localeCompare(b.topicName));

      return {
        subjectId: subDoc?.id ?? (isNaN(Number(subIdStr)) ? subIdStr : Number(subIdStr)),
        subjectName: subDoc?.name || "Subject",
        totalAvailable: subQuestions.length,
        byDifficulty: subDiff,
        topics: topicSummaries,
      };
    });

    res.json({
      totalAvailable: eligible.length,
      byDifficulty: totalByDiff,
      availableLanguages,
      subjects: subjectBreakdown,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Test pool summary error");
    res.status(500).json({ error: err.message || "Failed to compute test pool summary" });
  }
});

// ── 12. Generate Live Test Questions (Random or Manual Mode, Bilingual) ──────
router.post("/student/generate-live-test", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const isPrivileged = caller?.role === "admin" || caller?.role === "superadmin";
    const {
      standardId,
      subjectIds = [],
      topicIds = [],
      mode = "random",
      randomConfig,
      manualConfig,
      languages = ["en"],
      durationMinutes = 30,
    } = req.body as {
      boardId?: number | string;
      standardId?: number | string;
      subjectIds: Array<number | string>;
      topicIds?: Array<number | string>;
      mode: "random" | "manual";
      randomConfig?: Partial<Record<DifficultyKey, number>>;
      manualConfig?: {
        subjects: Array<{
          subjectId: number | string;
          totalCount: number;
          byDifficulty?: Partial<Record<DifficultyKey, number>>;
          topicAllocations?: Array<{
            topicId: number | string;
            totalCount?: number;
            byDifficulty?: Partial<Record<DifficultyKey, number>>;
          }>;
        }>;
      };
      languages?: string[];
      durationMinutes?: number;
    };

    const pool = await loadStudentPortalPool();
    const subjects = pool.subjects;
    const chapters = pool.chapters;
    const topics = pool.topics;
    const allQuestions = pool.questions;

    const subjectMap = new Map<string, any>();
    subjects.forEach((s) => subjectMap.set(String(s.id), s));
    const chapterMap = new Map<string, any>();
    chapters.forEach((c) => chapterMap.set(String(c.id), c));
    const topicMap = new Map<string, any>();
    topics.forEach((t) => topicMap.set(String(t.id), t));

    const eligible = shuffleArray(
      filterEligibleQuestions(
        allQuestions,
        subjectIds.map(String),
        topicIds.map(String),
        standardId,
        chapters,
        subjects,
      )
    );

    const usedIds = new Set<string>();
    const selected: any[] = [];

    const takeFromPool = (pool: any[], count: number) => {
      let taken = 0;
      for (const q of pool) {
        if (taken >= count) break;
        const qid = String(q.id);
        if (usedIds.has(qid)) continue;
        usedIds.add(qid);
        selected.push(q);
        taken++;
      }
      return taken;
    };

    if (mode === "random") {
      const diffs: DifficultyKey[] = ["easy", "medium", "hard", "advanced"];
      const hasSpecificCounts = diffs.some((d) => Number(randomConfig?.[d] || 0) > 0);
      if (hasSpecificCounts) {
        for (const diff of diffs) {
          const want = Math.max(0, Number(randomConfig?.[diff] || 0));
          if (want > 0) {
            const pool = eligible.filter((q) => normalizeDiff(q.difficulty) === diff);
            takeFromPool(pool, want);
          }
        }
      } else {
        takeFromPool(eligible, Math.min(20, eligible.length));
      }
    } else if (manualConfig?.subjects?.length) {
      for (const subCfg of manualConfig.subjects) {
        const subIdStr = String(subCfg.subjectId);
        const linkedChapIds = new Set(
          chapters
            .filter((c) => String(c.subjectId) === subIdStr || idListContains(c.linkedSubjectIds, subIdStr))
            .map((c) => String(c.id)),
        );
        const subPool = eligible.filter(
          (q) => String(q.subjectId) === subIdStr || linkedChapIds.has(String(q.chapterId)),
        );
        const targetSubTotal = Math.max(0, Number(subCfg.totalCount || 0));

        const pickedInSubjectByDiff = emptyDiffCounts();
        let pickedInSubjectTotal = 0;

        // A. Topic-level allocations first (optional)
        if (Array.isArray(subCfg.topicAllocations)) {
          for (const tAlloc of subCfg.topicAllocations) {
            const tidStr = String(tAlloc.topicId);
            const topicPool = subPool.filter((q) => String(q.topicId) === tidStr);
            let pickedInTopic = 0;

            // A1. Topic-level difficulty pins
            const diffs: DifficultyKey[] = ["easy", "medium", "hard", "advanced"];
            for (const diff of diffs) {
              const wantDiff = Math.max(0, Number(tAlloc.byDifficulty?.[diff] || 0));
              if (wantDiff > 0) {
                const diffPool = topicPool.filter((q) => normalizeDiff(q.difficulty) === diff);
                const got = takeFromPool(diffPool, wantDiff);
                pickedInTopic += got;
                pickedInSubjectByDiff[diff] += got;
                pickedInSubjectTotal += got;
              }
            }

            // A2. Topic-level remaining totalCount (if user specified topic total without difficulty split)
            const wantTopicTotal = Math.max(0, Number(tAlloc.totalCount || 0));
            if (wantTopicTotal > pickedInTopic) {
              const need = wantTopicTotal - pickedInTopic;
              for (const q of topicPool) {
                if (pickedInTopic >= wantTopicTotal) break;
                const qid = String(q.id);
                if (usedIds.has(qid)) continue;
                usedIds.add(qid);
                selected.push(q);
                pickedInTopic++;
                pickedInSubjectByDiff[normalizeDiff(q.difficulty)]++;
                pickedInSubjectTotal++;
              }
            }
          }
        }

        // B. Subject-level difficulty targets (fill remaining needed for each difficulty)
        if (subCfg.byDifficulty) {
          const diffs: DifficultyKey[] = ["easy", "medium", "hard", "advanced"];
          for (const diff of diffs) {
            const wantSubDiff = Math.max(0, Number(subCfg.byDifficulty[diff] || 0));
            const remaining = Math.max(0, wantSubDiff - pickedInSubjectByDiff[diff]);
            if (remaining > 0) {
              const diffPool = subPool.filter((q) => normalizeDiff(q.difficulty) === diff);
              const got = takeFromPool(diffPool, remaining);
              pickedInSubjectByDiff[diff] += got;
              pickedInSubjectTotal += got;
            }
          }
        }

        // C. Subject-level remaining totalCount (if totalCount > what was pinned)
        if (targetSubTotal > pickedInSubjectTotal) {
          const need = targetSubTotal - pickedInSubjectTotal;
          const got = takeFromPool(subPool, need);
          pickedInSubjectTotal += got;
        }
      }
    }

    const activeLangs = (languages.length > 0 ? languages : ["en"]).slice(0, 2);

    const planCheck = isPrivileged
      ? null
      : await verifyPlanBeforeAccess({
          caller,
          boardIds: req.body?.boardId ? [req.body.boardId] : [],
          standardIds: standardId ? [standardId] : [],
          subjectIds,
          chapterIds: Array.from(
            new Set([
              ...topicIds
                .map((tid) => topicMap.get(String(tid))?.chapterId)
                .filter(Boolean),
              ...selected.map((q) => q.chapterId).filter(Boolean),
            ])
          ),
          requestedCount: Math.max(1, selected.length || 20),
        });

    const cappedSelected =
      planCheck && !planCheck.bypass ? selected.slice(0, planCheck.maxAllowed) : selected;

    const formattedQuestions = cappedSelected.map((q) => {
      const enOptions = parseOptionsList(q.options);
      const correctIdx = resolveCorrectOptionIndex(q.correctAnswer, enOptions);
      const correctLetter = String.fromCharCode(65 + correctIdx);

      const localized: Record<
        string,
        { question: string; options: string[]; explanation: string; isFallback?: boolean }
      > = {};

      for (const code of activeLangs) {
        if (code === "en") {
          localized["en"] = {
            question: String(q.question || ""),
            options: enOptions,
            explanation: String(q.explanation || ""),
            isFallback: false,
          };
        } else {
          const tr = q.translations?.[code];
          const trOpts = tr?.options ? parseOptionsList(tr.options) : [];
          const hasTrQuestion = Boolean(tr && String(tr.question || "").trim());
          localized[code] = {
            question: hasTrQuestion ? String(tr.question) : String(q.question || ""),
            options: trOpts.length === enOptions.length ? trOpts : enOptions,
            explanation:
              tr && String(tr.explanation || "").trim()
                ? String(tr.explanation)
                : String(q.explanation || ""),
            isFallback: !hasTrQuestion,
          };
        }
      }

      const sub = subjectMap.get(String(q.subjectId));
      const chap = chapterMap.get(String(q.chapterId));
      const top = topicMap.get(String(q.topicId));

      return {
        id: q.id,
        difficulty: normalizeDiff(q.difficulty),
        marks: Number(q.marks || 1),
        questionType: q.questionType || "mcq",
        imageUrl: q.imageUrl || q.diagram?.url || null,
        diagram: q.diagram || null,
        textDiagram: q.textDiagram || null,
        subjectId: q.subjectId ?? null,
        subjectName: sub?.name || q.subjectName || "Subject",
        chapterId: q.chapterId ?? null,
        chapterName: chap?.name || q.chapterName || null,
        topicId: q.topicId ?? null,
        topicName: top?.name || q.topicName || "Topic",
        correctIndex: correctIdx,
        correctLetter,
        localized,
      };
    });

    let quota: any = null;
    if (!isPrivileged && planCheck && !planCheck.bypass && formattedQuestions.length > 0) {
      quota = await consumeQuestionQuota({
        caller,
        planRef: planCheck.planRef,
        servedCount: formattedQuestions.length,
        action: "live_test",
        subjectId: subjectIds[0] ?? null,
        topicId: topicIds[0] ?? null,
      });
    }

    res.json({
      testId: `test_${Date.now()}`,
      createdAt: new Date().toISOString(),
      durationMinutes: Math.max(1, Number(durationMinutes || 30)),
      languages: activeLangs,
      totalQuestions: formattedQuestions.length,
      questions: formattedQuestions,
      ...(quota ? { quota } : {}),
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log?.error?.({ err }, "Generate live test error");
    res.status(500).json({ error: err.message || "Failed to generate live test" });
  }
});

// ── 13. Student Test History (Save & List Attended Exams) ───────────────────
router.post("/student/test-history", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const payload = req.body as Record<string, any>;
    const id = await nextId("student_test_history");
    const now = nowTs();

    const record = {
      ...payload,
      id,
      userId: Number(caller.userId),
      isSaved: Boolean(payload.isSaved),
      createdAt: now,
    };

    await firestore.collection("student_test_history").doc(String(id)).set(record);
    res.status(201).json({ ...record, createdAt: new Date().toISOString() });
  } catch (err: any) {
    req.log?.error?.({ err }, "Save test history error");
    res.status(500).json({ error: err.message || "Failed to save test history" });
  }
});

router.get("/student/test-history", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const snap = await firestore
      .collection("student_test_history")
      .where("userId", "==", Number(caller.userId))
      .get();

    const list = snapshotToArr(snap) as any[];
    list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    res.json({ data: list });
  } catch (err: any) {
    req.log?.error?.({ err }, "List test history error");
    res.status(500).json({ error: err.message || "Failed to fetch test history" });
  }
});

router.patch("/student/test-history/:id/toggle-save", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const id = String(req.params["id"]);
    const ref = firestore.collection("student_test_history").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Test history item not found" });
    const existing = snap.data() as any;
    if (Number(existing.userId) !== Number(caller.userId)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const nextSaved = !Boolean(existing.isSaved);
    await ref.update({ isSaved: nextSaved });
    return res.json({ id: existing.id, isSaved: nextSaved });
  } catch (err: any) {
    req.log?.error?.({ err }, "Toggle save test history error");
    return res.status(500).json({ error: err.message || "Failed to update saved status" });
  }
});

// ── 14. Student Saved / Bookmarked Questions ────────────────────────────────
router.get("/student/saved-questions", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const snap = await firestore
      .collection("student_saved_questions")
      .where("userId", "==", Number(caller.userId))
      .get();
    const list = snapshotToArr(snap) as any[];
    list.sort((a, b) => new Date(b.savedAt || 0).getTime() - new Date(a.savedAt || 0).getTime());
    res.json({ data: list });
  } catch (err: any) {
    req.log?.error?.({ err }, "List saved questions error");
    res.status(500).json({ error: err.message || "Failed to fetch saved questions" });
  }
});

router.post("/student/saved-questions/toggle", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const { question } = req.body as { question: any };
    if (!question || !question.id) {
      return res.status(400).json({ error: "question.id is required" });
    }
    const docId = `${caller.userId}_${question.id}`;
    const ref = firestore.collection("student_saved_questions").doc(docId);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.delete();
      return res.json({ saved: false, questionId: question.id });
    }
    const record = {
      id: docId,
      userId: Number(caller.userId),
      questionId: question.id,
      question,
      savedAt: new Date().toISOString(),
    };
    await ref.set(record);
    return res.json({ saved: true, questionId: question.id, record });
  } catch (err: any) {
    req.log?.error?.({ err }, "Toggle saved question error");
    return res.status(500).json({ error: err.message || "Failed to toggle saved question" });
  }
});

export default router;
