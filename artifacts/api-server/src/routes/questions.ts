import { Router } from "express";
import { FieldValue } from "@google-cloud/firestore";
import { firestore, docToObj, snapshotToArr, nowTs, toTs, nextId } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";
import { logActivity } from "../lib/audit.js";
import { verifyPlanBeforeAccess, consumeQuestionQuota, PlanAccessError } from "../lib/subscription.js";
import {
  formatQuestionCode,
  getQuestionCode,
  getTopicRangeKey,
  isCodeInRanges,
  loadUserSeenTopicRanges,
  markQuestionsSeenByTopic,
} from "../lib/questionSeen.js";

const router = Router();

const DUP_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "been", "have", "has",
  "find", "what", "which", "when", "where", "calculate", "value", "following", "correct", "option",
  "given", "then", "into", "about", "there", "their", "each", "between", "respectively", "equal",
]);

function detectQuestionLangCode(text: string, hint?: unknown): string {
  const s = String(text || "");
  if (/[\u0A80-\u0AFF]/.test(s)) return "gu";
  if (/[\u0900-\u097F]/.test(s)) return "hi";
  if (/[\u0980-\u09FF]/.test(s)) return "bn";
  if (/[\u0B80-\u0BFF]/.test(s)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(s)) return "te";
  if (/[\u0C80-\u0CFF]/.test(s)) return "kn";
  if (/[\u0D00-\u0D7F]/.test(s)) return "ml";
  const h = String(hint || "").trim().toLowerCase();
  if (h && h.length <= 5) return h;
  return "en";
}

function stripDiagramAndMarkupForDup(raw: string): string {
  return String(raw || "")
    .replace(/<diagram[^>]*>[\s\S]*?<\/diagram>/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\text\{([^}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^}]*)\}/g, "$1")
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, " ");
}

function normalizeExactDupStem(raw: string): string {
  return stripDiagramAndMarkupForDup(raw)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

function tokenizeDupWords(raw: string): string[] {
  return stripDiagramAndMarkupForDup(raw)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !DUP_STOPWORDS.has(w));
}

function extractNumbersSig(raw: string): string {
  const nums = stripDiagramAndMarkupForDup(raw).match(/\d+(?:\.\d+)?/g);
  return nums ? nums.join(",") : "";
}

function wordJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

async function enrichQuestion(q: Record<string, any>) {
  try {
    const [topicDoc, chapterDoc, subjectDoc, boardDoc, standardDoc] = await Promise.all([
      q.topicId   ? firestore.collection("topics").doc(String(q.topicId)).get().catch(() => null)     : Promise.resolve(null),
      q.chapterId ? firestore.collection("chapters").doc(String(q.chapterId)).get().catch(() => null) : Promise.resolve(null),
      q.subjectId ? firestore.collection("subjects").doc(String(q.subjectId)).get().catch(() => null) : Promise.resolve(null),
      q.boardId   ? firestore.collection("boards").doc(String(q.boardId)).get().catch(() => null)     : Promise.resolve(null),
      q.standardId? firestore.collection("standards").doc(String(q.standardId)).get().catch(() => null): Promise.resolve(null),
    ]);
    return {
      ...q,
      questionCode: getQuestionCode(q),
      topicName:    topicDoc?.exists    ? topicDoc.data()?.name    ?? null : null,
      chapterName:  chapterDoc?.exists  ? chapterDoc.data()?.name  ?? null : null,
      subjectName:  subjectDoc?.exists  ? subjectDoc.data()?.name  ?? null : null,
      boardName:    boardDoc?.exists    ? boardDoc.data()?.name    ?? null : null,
      standardName: standardDoc?.exists ? standardDoc.data()?.name ?? null : null,
    };
  } catch {
    return q;
  }
}

router.get("/questions", requireAuth, async (req, res) => {
  try {
    const {
      page = "1",
      limit = "50",
      search,
      boardId,
      standardId,
      subjectId,
      chapterId,
      chapter,
      topicId,
      topic,
      difficulty,
      questionType,
      model,
      dateFrom,
      dateTo,
      lang,
      random,
      hideTotal,
      includeSeen,
    } = req.query as Record<string, string>;
    const effChapterId = chapterId || chapter;
    const effTopicId = topicId || topic;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const parseIdList = (raw?: string): string[] =>
      Array.from(
        new Set(
          String(raw || "")
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      );
    const toFirestoreValues = (ids: string[]): Array<string | number> => {
      const vals = new Set<string | number>();
      for (const id of ids) {
        vals.add(id);
        const num = Number(id);
        if (id !== "" && !isNaN(num)) vals.add(num);
      }
      return Array.from(vals);
    };

    const reqBoardIds = parseIdList(boardId);
    const reqStandardIds = parseIdList(standardId);
    const reqSubjectIds = parseIdList(subjectId);
    const reqChapterIds = parseIdList(effChapterId);
    const reqTopicIds = parseIdList(effTopicId);

    const caller = (req as any).user;
    const callerRole = caller?.role || "student";
    const isPrivileged = callerRole === "admin" || callerRole === "superadmin";

    const topicChapterOwners = new Set<string>();
    const resolvedBoardIds = new Set<string>(reqBoardIds);
    const resolvedStandardIds = new Set<string>(reqStandardIds);
    const resolvedSubjectIds = new Set<string>(reqSubjectIds);
    const resolvedChapterIds = new Set<string>(reqChapterIds);

    if (reqTopicIds.length > 0 && (reqChapterIds.length > 0 || !isPrivileged)) {
      const topDocs = await Promise.all(
        reqTopicIds.map((id) => firestore.collection("topics").doc(String(id)).get().catch(() => null)),
      );
      for (const topDoc of topDocs) {
        if (topDoc?.exists) {
          const td = topDoc.data() || {};
          if (td.chapterId != null) {
            topicChapterOwners.add(String(td.chapterId));
            if (reqChapterIds.length === 0) resolvedChapterIds.add(String(td.chapterId));
          }
          if (td.subjectId != null && reqSubjectIds.length === 0) resolvedSubjectIds.add(String(td.subjectId));
          if (td.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(td.standardId));
          if (td.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(td.boardId));
        }
      }
    }

    let planCheck: Awaited<ReturnType<typeof verifyPlanBeforeAccess>> | null = null;
    if (!isPrivileged) {
      if (resolvedChapterIds.size > 0 && (resolvedSubjectIds.size === 0 || resolvedStandardIds.size === 0 || resolvedBoardIds.size === 0)) {
        const chapDocs = await Promise.all(
          Array.from(resolvedChapterIds).map((id) => firestore.collection("chapters").doc(String(id)).get().catch(() => null)),
        );
        for (const chapDoc of chapDocs) {
          if (chapDoc?.exists) {
            const cd = chapDoc.data() || {};
            if (cd.subjectId != null && reqSubjectIds.length === 0) resolvedSubjectIds.add(String(cd.subjectId));
            if (cd.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(cd.standardId));
            if (cd.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(cd.boardId));
          }
        }
      }
      if (resolvedSubjectIds.size > 0 && (resolvedStandardIds.size === 0 || resolvedBoardIds.size === 0)) {
        const subDocs = await Promise.all(
          Array.from(resolvedSubjectIds).map((id) => firestore.collection("subjects").doc(String(id)).get().catch(() => null)),
        );
        for (const subDoc of subDocs) {
          if (subDoc?.exists) {
            const sd = subDoc.data() || {};
            if (sd.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(sd.standardId));
            if (sd.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(sd.boardId));
          }
        }
      }

      planCheck = await verifyPlanBeforeAccess({
        caller,
        boardIds: Array.from(resolvedBoardIds),
        standardIds: Array.from(resolvedStandardIds),
        subjectIds: Array.from(resolvedSubjectIds),
        chapterIds: Array.from(resolvedChapterIds),
        requestedCount: limitNum,
      });
    }

    const effectiveLimit = planCheck ? Math.min(limitNum, planCheck.maxAllowed) : limitNum;

    // Query Firestore collection without composite index orderBy to prevent 500 errors
    let query: FirebaseFirestore.Query = firestore.collection("questions");
    const topicVals = toFirestoreValues(reqTopicIds);
    const chapterVals = toFirestoreValues(reqChapterIds);
    const subjectVals = toFirestoreValues(reqSubjectIds);
    const boardVals = toFirestoreValues(reqBoardIds);
    const canQueryByTopic = reqTopicIds.length > 0 && topicVals.length <= 30 && topicChapterOwners.size >= reqChapterIds.length;
    if (canQueryByTopic) {
      query = topicVals.length === 1
        ? query.where("topicId", "==", topicVals[0])
        : query.where("topicId", "in", topicVals);
    } else if (reqChapterIds.length > 0 && chapterVals.length <= 30) {
      query = chapterVals.length === 1
        ? query.where("chapterId", "==", chapterVals[0])
        : query.where("chapterId", "in", chapterVals);
    } else if (reqSubjectIds.length > 0 && subjectVals.length <= 30) {
      query = subjectVals.length === 1
        ? query.where("subjectId", "==", subjectVals[0])
        : query.where("subjectId", "in", subjectVals);
    } else if (reqBoardIds.length > 0 && boardVals.length <= 30) {
      query = boardVals.length === 1
        ? query.where("boardId", "==", boardVals[0])
        : query.where("boardId", "in", boardVals);
    }

    const snap = await query.get();
    let questions = snapshotToArr(snap) as any[];

    // JS-side filters for robust matching (supports string/number IDs & comma-separated multi-IDs)
    if (reqBoardIds.length > 0)    questions = questions.filter((q) => reqBoardIds.includes(String(q.boardId)));
    if (reqStandardIds.length > 0) questions = questions.filter((q) => reqStandardIds.includes(String(q.standardId)));
    if (reqSubjectIds.length > 0)  questions = questions.filter((q) => reqSubjectIds.includes(String(q.subjectId)));
    if (reqChapterIds.length > 0)  questions = questions.filter((q) => reqChapterIds.includes(String(q.chapterId)));
    if (reqTopicIds.length > 0) {
      questions = questions.filter((q) => {
        const qCid = String(q.chapterId ?? "");
        const qTid = String(q.topicId ?? "");
        if (reqChapterIds.length > 0 && topicChapterOwners.size > 0 && !topicChapterOwners.has(qCid)) {
          return true;
        }
        return reqTopicIds.includes(qTid);
      });
    }
    if (difficulty) {
      const allowedDiffs = difficulty.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
      if (allowedDiffs.length > 0) {
        questions = questions.filter((q) => allowedDiffs.includes(String(q.difficulty || "").toLowerCase()));
      }
    }
    if (questionType) questions = questions.filter((q) => q.questionType === questionType);
    if (model)        questions = questions.filter((q) => q.modelUsed === model);
    if (search) {
      const sq = search.toLowerCase();
      questions = questions.filter((q) => q.question?.toLowerCase().includes(sq));
    }
    if (dateFrom) {
      const from = new Date(dateFrom).getTime();
      questions = questions.filter((q) => {
        const d = q.generatedAt ? new Date(q.generatedAt).getTime() : 0;
        return d >= from;
      });
    }
    if (dateTo) {
      const to = new Date(dateTo).getTime();
      questions = questions.filter((q) => {
        const d = q.generatedAt ? new Date(q.generatedAt).getTime() : Infinity;
        return d <= to;
      });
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

    if (random === "1" || random === "true") {
      for (let i = questions.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [questions[i], questions[j]] = [questions[j], questions[i]];
      }
    } else if (!isPrivileged) {
      // Serve students sequentially by 16-digit questionCode ("0000000000000001"..)
      // so contiguous blocks collapse cleanly into per-topic ranges.
      questions.sort((a, b) => getQuestionCode(a).localeCompare(getQuestionCode(b)));
    } else {
      // Sort in memory by generatedAt descending (newest questions first)
      questions.sort((a, b) => {
        const timeA = a.generatedAt ? new Date(a.generatedAt).getTime() : (Number(a.id) || 0);
        const timeB = b.generatedAt ? new Date(b.generatedAt).getTime() : (Number(b.id) || 0);
        return timeB - timeA;
      });
    }

    if (hideTotal === "1") {
      const seenTexts = new Set<string>();
      questions = questions.filter((q) => {
        const translated = lang && lang !== "en" ? q.translations?.[lang] : null;
        const qText = String(translated?.question || q.question || "").trim().toLowerCase();
        if (!qText) return false;
        const rawOpts = translated?.options ?? q.options ?? "";
        const optSig = Array.isArray(rawOpts)
          ? rawOpts.map((o: any) => String(typeof o === "object" ? (o?.text ?? o?.label ?? o?.value ?? "") : (o ?? "")).trim().toLowerCase()).sort().join("|")
          : String(rawOpts).trim().toLowerCase();
        const key = `${qText}::${optSig}`;
        if (seenTexts.has(key)) return false;
        seenTexts.add(key);
        return true;
      });
    }

    const total = hideTotal === "1" ? Math.min(effectiveLimit, questions.length) : questions.length;
    let page_questions = questions.slice((pageNum - 1) * limitNum, (pageNum - 1) * limitNum + effectiveLimit);

    // Swap translations if requested
    if (lang && lang !== "en") {
      page_questions = page_questions.map(q => {
        const translations = q.translations as Record<string, any> | undefined;
        const translated = translations?.[lang];
        if (translated) {
          if (translated.question) q.question = translated.question;
          if (translated.options) q.options = translated.options;
          if (translated.correctAnswer) q.correctAnswer = translated.correctAnswer;
          if (translated.explanation) q.explanation = translated.explanation;
        }
        return q;
      });
    }

    const enriched = await Promise.all(page_questions.map(enrichQuestion));

    if (allSeen) {
      res.setHeader("X-All-Seen", "1");
    }

    if (!isPrivileged && planCheck && !planCheck.bypass && enriched.length > 0) {
      const usage = await consumeQuestionQuota({
        caller,
        planRef: planCheck.planRef,
        servedCount: enriched.length,
        action: "question_bank",
        subjectId: Array.from(resolvedSubjectIds).join(",") || subjectId || null,
        chapterId: effChapterId ?? null,
        topicId: effTopicId ?? null,
      });
      if (usage) {
        res.setHeader("X-Quota-Used", String(usage.usedQuestionsCount ?? usage.questionsUsed));
        res.setHeader(
          "X-Quota-Remaining",
          usage.questionsRemaining === null ? "unlimited" : String(usage.questionsRemaining),
        );
      }
    }

    if (!isPrivileged && caller?.userId && enriched.length > 0) {
      await markQuestionsSeenByTopic({
        userId: caller.userId,
        questions: enriched,
      });
    }

    res.json({ data: enriched, total, page: pageNum, limit: effectiveLimit, allSeen });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log.error({ err, message: err?.message }, "List questions error");
    res.status(500).json({ error: err?.message || "Internal server error" });
  }
});

// ── Quality Ranking Helper for Teacher Quality-Cards Deck ────────────────────
export function computeQuestionQualityRank(q: Record<string, any>): number {
  const text = String(q?.question || "").trim();
  let completeness = 5.5;
  if (text.length >= 25) completeness += 1.0;
  if (text.length >= 65) completeness += 0.6;
  if (text.length > 0 && text.length < 12) completeness -= 1.5;

  const opts = q?.options;
  if (Array.isArray(opts)) {
    const validOpts = opts.filter((o: any) => {
      const s = typeof o === "object" ? (o?.text ?? o?.label ?? o?.value ?? "") : o;
      return String(s || "").trim().length > 0;
    });
    if (validOpts.length >= 4) completeness += 1.1;
    else if (validOpts.length >= 2) completeness += 0.4;
    else completeness -= 1.2;
  } else if (String(q?.questionType || "").toLowerCase() !== "mcq") {
    completeness += 0.6;
  }

  if (String(q?.explanation || "").trim().length >= 15) completeness += 0.8;
  if (q?.correctAnswer !== undefined && q?.correctAnswer !== null && String(q.correctAnswer).trim() !== "") {
    completeness += 0.5;
  }
  if (q?.imageUrl || /\$[^$]+\$/.test(text)) completeness += 0.5;
  if (q?.approvedBy) completeness += 0.3;

  const clampedCompleteness = Math.min(10, Math.max(1, completeness));
  const rawScore = Number(q?.qualityScore);
  const hasExplicitScore = Number.isFinite(rawScore) && rawScore > 0;

  if (hasExplicitScore && rawScore < 10) {
    const blended = Math.min(10, Math.max(0, rawScore)) * 0.75 + clampedCompleteness * 0.25;
    return Number(blended.toFixed(1));
  }
  const base = hasExplicitScore ? Math.min(10, Math.max(0, rawScore)) : 6.5;
  const rank = base * 0.45 + clampedCompleteness * 0.55;
  return Number(Math.min(10, Math.max(1, rank)).toFixed(1));
}

function qualityTierLabel(avgScore: number, cardIndex: number): string {
  if (cardIndex === 1 || avgScore >= 9.0) return "Top Quality";
  if (avgScore >= 7.8) return "High Quality";
  if (avgScore >= 6.5) return "Good Quality";
  return "Standard";
}

function parseIdListParam(raw?: string): string[] {
  return Array.from(
    new Set(
      String(raw || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
}

function toFirestoreInValues(ids: string[]): Array<string | number> {
  const vals = new Set<string | number>();
  for (const id of ids) {
    vals.add(id);
    const num = Number(id);
    if (id !== "" && !isNaN(num)) vals.add(num);
  }
  return Array.from(vals);
}

async function resolveHierarchyAndQueryQuestions(params: {
  caller: any;
  isPrivileged: boolean;
  boardId?: string;
  standardId?: string;
  subjectId?: string;
  chapterId?: string;
  topicId?: string;
  difficulty?: string;
  questionType?: string;
  search?: string;
}) {
  const reqBoardIds = parseIdListParam(params.boardId);
  const reqStandardIds = parseIdListParam(params.standardId);
  const reqSubjectIds = parseIdListParam(params.subjectId);
  const reqChapterIds = parseIdListParam(params.chapterId);
  const reqTopicIds = parseIdListParam(params.topicId);

  const topicChapterOwners = new Set<string>();
  const resolvedBoardIds = new Set<string>(reqBoardIds);
  const resolvedStandardIds = new Set<string>(reqStandardIds);
  const resolvedSubjectIds = new Set<string>(reqSubjectIds);
  const resolvedChapterIds = new Set<string>(reqChapterIds);

  if (reqTopicIds.length > 0 && (reqChapterIds.length > 0 || !params.isPrivileged)) {
    const topDocs = await Promise.all(
      reqTopicIds.map((id) => firestore.collection("topics").doc(String(id)).get().catch(() => null)),
    );
    for (const topDoc of topDocs) {
      if (topDoc?.exists) {
        const td = topDoc.data() || {};
        if (td.chapterId != null) {
          topicChapterOwners.add(String(td.chapterId));
          if (reqChapterIds.length === 0) resolvedChapterIds.add(String(td.chapterId));
        }
        if (td.subjectId != null && reqSubjectIds.length === 0) resolvedSubjectIds.add(String(td.subjectId));
        if (td.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(td.standardId));
        if (td.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(td.boardId));
      }
    }
  }

  if (!params.isPrivileged) {
    if (resolvedChapterIds.size > 0 && (resolvedSubjectIds.size === 0 || resolvedStandardIds.size === 0 || resolvedBoardIds.size === 0)) {
      const chapDocs = await Promise.all(
        Array.from(resolvedChapterIds).map((id) => firestore.collection("chapters").doc(String(id)).get().catch(() => null)),
      );
      for (const chapDoc of chapDocs) {
        if (chapDoc?.exists) {
          const cd = chapDoc.data() || {};
          if (cd.subjectId != null && reqSubjectIds.length === 0) resolvedSubjectIds.add(String(cd.subjectId));
          if (cd.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(cd.standardId));
          if (cd.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(cd.boardId));
        }
      }
    }
    if (resolvedSubjectIds.size > 0 && (resolvedStandardIds.size === 0 || resolvedBoardIds.size === 0)) {
      const subDocs = await Promise.all(
        Array.from(resolvedSubjectIds).map((id) => firestore.collection("subjects").doc(String(id)).get().catch(() => null)),
      );
      for (const subDoc of subDocs) {
        if (subDoc?.exists) {
          const sd = subDoc.data() || {};
          if (sd.standardId != null && reqStandardIds.length === 0) resolvedStandardIds.add(String(sd.standardId));
          if (sd.boardId != null && reqBoardIds.length === 0) resolvedBoardIds.add(String(sd.boardId));
        }
      }
    }
  }

  let query: FirebaseFirestore.Query = firestore.collection("questions");
  const topicVals = toFirestoreInValues(reqTopicIds);
  const chapterVals = toFirestoreInValues(reqChapterIds);
  const subjectVals = toFirestoreInValues(reqSubjectIds);
  const boardVals = toFirestoreInValues(reqBoardIds);
  const canQueryByTopic = reqTopicIds.length > 0 && topicVals.length <= 30 && topicChapterOwners.size >= reqChapterIds.length;

  if (canQueryByTopic) {
    query = topicVals.length === 1
      ? query.where("topicId", "==", topicVals[0])
      : query.where("topicId", "in", topicVals);
  } else if (reqChapterIds.length > 0 && chapterVals.length <= 30) {
    query = chapterVals.length === 1
      ? query.where("chapterId", "==", chapterVals[0])
      : query.where("chapterId", "in", chapterVals);
  } else if (reqSubjectIds.length > 0 && subjectVals.length <= 30) {
    query = subjectVals.length === 1
      ? query.where("subjectId", "==", subjectVals[0])
      : query.where("subjectId", "in", subjectVals);
  } else if (reqBoardIds.length > 0 && boardVals.length <= 30) {
    query = boardVals.length === 1
      ? query.where("boardId", "==", boardVals[0])
      : query.where("boardId", "in", boardVals);
  }

  const snap = await query.get();
  let questions = snapshotToArr(snap) as any[];

  if (reqBoardIds.length > 0)    questions = questions.filter((q) => reqBoardIds.includes(String(q.boardId)));
  if (reqStandardIds.length > 0) questions = questions.filter((q) => reqStandardIds.includes(String(q.standardId)));
  if (reqSubjectIds.length > 0)  questions = questions.filter((q) => reqSubjectIds.includes(String(q.subjectId)));
  if (reqChapterIds.length > 0)  questions = questions.filter((q) => reqChapterIds.includes(String(q.chapterId)));
  if (reqTopicIds.length > 0) {
    questions = questions.filter((q) => {
      const qCid = String(q.chapterId ?? "");
      const qTid = String(q.topicId ?? "");
      if (reqChapterIds.length > 0 && topicChapterOwners.size > 0 && !topicChapterOwners.has(qCid)) {
        return true;
      }
      return reqTopicIds.includes(qTid);
    });
  }
  if (params.difficulty) {
    const allowedDiffs = params.difficulty.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
    if (allowedDiffs.length > 0) {
      questions = questions.filter((q) => allowedDiffs.includes(String(q.difficulty || "").toLowerCase()));
    }
  }
  if (params.questionType) {
    questions = questions.filter((q) => q.questionType === params.questionType);
  }
  if (params.search) {
    const sq = params.search.toLowerCase();
    questions = questions.filter((q) => String(q.question || "").toLowerCase().includes(sq));
  }

  return {
    questions,
    resolvedBoardIds,
    resolvedStandardIds,
    resolvedSubjectIds,
    resolvedChapterIds,
  };
}

// ── Quality-Ranked Cards Preview (0 quota deducted until committed) ──────────
router.get("/questions/quality-cards", requireAuth, async (req, res) => {
  try {
    const {
      boardId,
      standardId,
      subjectId,
      chapterId,
      chapter,
      topicId,
      topic,
      difficulty,
      questionType,
      search,
      lang,
      perCard = "5",
      cardCount = "10",
      includeSeen,
    } = req.query as Record<string, string>;

    const perCardNum = Math.min(20, Math.max(1, parseInt(perCard, 10) || 5));
    const cardCountNum = Math.min(15, Math.max(1, parseInt(cardCount, 10) || 10));
    const effChapterId = chapterId || chapter;
    const effTopicId = topicId || topic;

    const caller = (req as any).user;
    const isPrivileged = caller?.role === "admin" || caller?.role === "superadmin";

    const {
      questions: rawMatched,
      resolvedBoardIds,
      resolvedStandardIds,
      resolvedSubjectIds,
      resolvedChapterIds,
    } = await resolveHierarchyAndQueryQuestions({
      caller,
      isPrivileged,
      boardId,
      standardId,
      subjectId,
      chapterId: effChapterId,
      topicId: effTopicId,
      difficulty,
      questionType,
      search,
    });

    if (!isPrivileged) {
      await verifyPlanBeforeAccess({
        caller,
        boardIds: Array.from(resolvedBoardIds),
        standardIds: Array.from(resolvedStandardIds),
        subjectIds: Array.from(resolvedSubjectIds),
        chapterIds: Array.from(resolvedChapterIds),
        requestedCount: 1,
      });
    }

    let pool = rawMatched;
    let allSeen = false;
    if (!isPrivileged && caller?.userId && includeSeen !== "1" && pool.length > 0) {
      const seenTopicRanges = await loadUserSeenTopicRanges(caller.userId);
      pool = pool.filter((q) => {
        const code = getQuestionCode(q);
        const ranges = seenTopicRanges[getTopicRangeKey(q.topicId)];
        return !isCodeInRanges(code, ranges);
      });
      allSeen = pool.length === 0;
    }

    // Deduplicate stem + options cleanly before ranking
    const seenSigs = new Set<string>();
    const deduped: any[] = [];
    for (const q of pool) {
      const tr = lang && lang !== "en" ? q.translations?.[lang] : null;
      const qText = String(tr?.question || q.question || "").trim().toLowerCase();
      if (!qText) continue;
      const rawOpts = tr?.options ?? q.options ?? "";
      const optSig = Array.isArray(rawOpts)
        ? rawOpts.map((o: any) => String(typeof o === "object" ? (o?.text ?? o?.label ?? o?.value ?? "") : (o ?? "")).trim().toLowerCase()).sort().join("|")
        : String(rawOpts).trim().toLowerCase();
      const sig = `${qText}::${optSig}`;
      if (seenSigs.has(sig)) continue;
      seenSigs.add(sig);
      deduped.push(q);
    }

    // Score & sort descending: highest quality in Card 1, lower in subsequent cards
    const scored = deduped
      .map((q) => ({ q, qualityRank: computeQuestionQualityRank(q) }))
      .sort((a, b) => {
        if (b.qualityRank !== a.qualityRank) return b.qualityRank - a.qualityRank;
        return getQuestionCode(a.q).localeCompare(getQuestionCode(b.q));
      });

    const maxCandidates = Math.min(scored.length, perCardNum * cardCountNum, 200);
    const candidates = scored.slice(0, maxCandidates);

    // Batch-fetch taxonomy names once for all candidate questions
    const topicIds = new Set<string>();
    const chapterIds = new Set<string>();
    const subjectIds = new Set<string>();
    for (const { q } of candidates) {
      if (q.topicId != null) topicIds.add(String(q.topicId));
      if (q.chapterId != null) chapterIds.add(String(q.chapterId));
      if (q.subjectId != null) subjectIds.add(String(q.subjectId));
    }

    const [topicDocs, chapterDocs, subjectDocs] = await Promise.all([
      Promise.all(Array.from(topicIds).map((id) => firestore.collection("topics").doc(id).get().catch(() => null))),
      Promise.all(Array.from(chapterIds).map((id) => firestore.collection("chapters").doc(id).get().catch(() => null))),
      Promise.all(Array.from(subjectIds).map((id) => firestore.collection("subjects").doc(id).get().catch(() => null))),
    ]);

    const topicNameMap = new Map<string, string | null>(
      topicDocs.filter((d) => d?.exists).map((d) => [d!.id, d!.data()?.name ?? null]),
    );
    const chapterNameMap = new Map<string, string | null>(
      chapterDocs.filter((d) => d?.exists).map((d) => [d!.id, d!.data()?.name ?? null]),
    );
    const subjectNameMap = new Map<string, string | null>(
      subjectDocs.filter((d) => d?.exists).map((d) => [d!.id, d!.data()?.name ?? null]),
    );

    const previewItems = candidates.map(({ q, qualityRank }) => {
      const tr = lang && lang !== "en" ? q.translations?.[lang] : null;
      const base: Record<string, any> = {
        id: q.id,
        questionCode: getQuestionCode(q),
        question: tr?.question || q.question,
        options: tr?.options || q.options || null,
        questionType: q.questionType || "mcq",
        difficulty: q.difficulty || "medium",
        marks: q.marks ?? 1,
        imageUrl: q.imageUrl || null,
        boardId: q.boardId ?? null,
        standardId: q.standardId ?? null,
        subjectId: q.subjectId ?? null,
        chapterId: q.chapterId ?? null,
        topicId: q.topicId ?? null,
        subjectName: q.subjectId != null ? (subjectNameMap.get(String(q.subjectId)) ?? null) : null,
        chapterName: q.chapterId != null ? (chapterNameMap.get(String(q.chapterId)) ?? null) : null,
        topicName: q.topicId != null ? (topicNameMap.get(String(q.topicId)) ?? null) : null,
        qualityScore: qualityRank,
        qualityRank,
      };
      if (isPrivileged) {
        base.correctAnswer = tr?.correctAnswer || q.correctAnswer || null;
        base.explanation = tr?.explanation || q.explanation || null;
      }
      return base;
    });

    const cards: Array<{
      cardIndex: number;
      label: string;
      tier: string;
      minScore: number;
      maxScore: number;
      avgScore: number;
      questions: any[];
    }> = [];

    for (let i = 0; i < previewItems.length; i += perCardNum) {
      const slice = previewItems.slice(i, i + perCardNum);
      if (slice.length === 0) break;
      const cardIndex = cards.length + 1;
      const scores = slice.map((item) => Number(item.qualityRank || 0));
      const minScore = Number(Math.min(...scores).toFixed(1));
      const maxScore = Number(Math.max(...scores).toFixed(1));
      const avgScore = Number((scores.reduce((s, v) => s + v, 0) / scores.length).toFixed(1));
      const tier = qualityTierLabel(avgScore, cardIndex);
      cards.push({
        cardIndex,
        label: `Card ${cardIndex} · ${tier}`,
        tier,
        minScore,
        maxScore,
        avgScore,
        questions: slice,
      });
    }

    res.json({
      cards,
      perCard: perCardNum,
      cardCount: cards.length,
      totalAvailable: deduped.length,
      totalShown: previewItems.length,
      allSeen,
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log.error({ err, message: err?.message }, "Quality cards error");
    res.status(500).json({ error: err?.message || "Failed to generate quality cards" });
  }
});

// ── Commit Teacher-Selected Questions (deducts quota ONLY for selected IDs) ──
router.post("/questions/commit-selected", requireAuth, async (req, res) => {
  try {
    const {
      ids,
      lang,
      subjectId,
      chapterId,
      topicId,
    } = (req.body || {}) as {
      ids?: Array<string | number>;
      lang?: string;
      subjectId?: string;
      chapterId?: string;
      topicId?: string;
    };

    const uniqueIds = Array.from(
      new Set((Array.isArray(ids) ? ids : []).map((id) => String(id).trim()).filter(Boolean)),
    ).slice(0, 100);

    if (uniqueIds.length === 0) {
      res.status(400).json({ error: "Select at least one question to add." });
      return;
    }

    const caller = (req as any).user;
    const isPrivileged = caller?.role === "admin" || caller?.role === "superadmin";

    const docs = await Promise.all(
      uniqueIds.map((id) => firestore.collection("questions").doc(id).get().catch(() => null)),
    );
    let selected = docs.filter((d) => d?.exists).map((d) => ({ id: d!.id, ...(d!.data() as any) }));

    if (selected.length === 0) {
      res.status(404).json({ error: "Selected questions could not be found." });
      return;
    }

    const resolvedBoardIds = new Set<string>();
    const resolvedStandardIds = new Set<string>();
    const resolvedSubjectIds = new Set<string>(parseIdListParam(subjectId));
    const resolvedChapterIds = new Set<string>(parseIdListParam(chapterId));
    for (const q of selected) {
      if (q.boardId != null) resolvedBoardIds.add(String(q.boardId));
      if (q.standardId != null) resolvedStandardIds.add(String(q.standardId));
      if (q.subjectId != null) resolvedSubjectIds.add(String(q.subjectId));
      if (q.chapterId != null) resolvedChapterIds.add(String(q.chapterId));
    }

    let planCheck: Awaited<ReturnType<typeof verifyPlanBeforeAccess>> | null = null;
    if (!isPrivileged) {
      planCheck = await verifyPlanBeforeAccess({
        caller,
        boardIds: Array.from(resolvedBoardIds),
        standardIds: Array.from(resolvedStandardIds),
        subjectIds: Array.from(resolvedSubjectIds),
        chapterIds: Array.from(resolvedChapterIds),
        requestedCount: selected.length,
      });
      if (selected.length > planCheck.maxAllowed) {
        selected = selected.slice(0, planCheck.maxAllowed);
      }
    }

    if (lang && lang !== "en") {
      selected = selected.map((q) => {
        const translated = q.translations?.[lang];
        if (translated) {
          return {
            ...q,
            question: translated.question || q.question,
            options: translated.options || q.options,
            correctAnswer: translated.correctAnswer || q.correctAnswer,
            explanation: translated.explanation || q.explanation,
          };
        }
        return q;
      });
    }

    const enriched = await Promise.all(selected.map(enrichQuestion));

    let quota: any = null;
    if (!isPrivileged && planCheck && !planCheck.bypass && enriched.length > 0) {
      quota = await consumeQuestionQuota({
        caller,
        planRef: planCheck.planRef,
        servedCount: enriched.length,
        action: "question_bank_quality_pick",
        subjectId: Array.from(resolvedSubjectIds).join(",") || subjectId || null,
        chapterId: chapterId ?? null,
        topicId: topicId ?? null,
      });
      if (quota) {
        res.setHeader("X-Quota-Used", String(quota.usedQuestionsCount ?? quota.questionsUsed));
        res.setHeader(
          "X-Quota-Remaining",
          quota.questionsRemaining === null ? "unlimited" : String(quota.questionsRemaining),
        );
      }
    }

    if (!isPrivileged && caller?.userId && enriched.length > 0) {
      await markQuestionsSeenByTopic({
        userId: caller.userId,
        questions: enriched,
      });
    }

    res.json({
      data: enriched,
      committedCount: enriched.length,
      ...(quota ? { quota } : {}),
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log.error({ err, message: err?.message }, "Commit selected questions error");
    res.status(500).json({ error: err?.message || "Failed to commit selected questions" });
  }
});

// ── Non-AI Duplicate Scanner across ALL Questions ────────────────────────────
router.get("/questions/scan-duplicates", requireAuth, async (req, res) => {
  try {
    const [qSnap, bSnap, stdSnap, subSnap, chapSnap, topSnap] = await Promise.all([
      firestore.collection("questions").get(),
      firestore.collection("boards").get(),
      firestore.collection("standards").get(),
      firestore.collection("subjects").get(),
      firestore.collection("chapters").get(),
      firestore.collection("topics").get(),
    ]);

    const nameLookup = (snap: FirebaseFirestore.QuerySnapshot) => {
      const m = new Map<string, string>();
      snap.docs.forEach((d) => {
        const data = d.data();
        const key = String(data.id ?? d.id);
        if (data.name) m.set(key, String(data.name));
      });
      return m;
    };

    const boardNames = nameLookup(bSnap);
    const stdNames = nameLookup(stdSnap);
    const subNames = nameLookup(subSnap);
    const chapNames = nameLookup(chapSnap);
    const topNames = nameLookup(topSnap);

    const allQs = snapshotToArr(qSnap) as any[];
    const n = allQs.length;

    interface IndexedQ {
      idx: number;
      doc: any;
      primaryLang: string;
      languages: string[];
      exactKeys: string[];
      wordSet: Set<string>;
      numSig: string;
    }

    const indexed: IndexedQ[] = allQs.map((q, idx) => {
      const primaryText = String(q.question || "").trim();
      const primaryLang = detectQuestionLangCode(primaryText, q.detectedLanguage);
      const transObj = q.translations && typeof q.translations === "object" ? q.translations : {};
      const transLangs = Object.keys(transObj).filter(
        (k) => transObj[k] && String(transObj[k].question || "").trim().length > 0
      );
      const languages = Array.from(new Set([primaryLang, ...transLangs]));

      const exactKeys = new Set<string>();
      const pNorm = normalizeExactDupStem(primaryText);
      if (pNorm.length >= 12) exactKeys.add(pNorm);

      // Also index English / other translations so an English-primary Q matches a Gujarati-primary Q that holds an EN translation
      let compareText = primaryText;
      if (transObj.en?.question) {
        const enNorm = normalizeExactDupStem(String(transObj.en.question));
        if (enNorm.length >= 12) exactKeys.add(enNorm);
        if (primaryLang !== "en") compareText = `${primaryText} ${String(transObj.en.question)}`;
      }
      for (const k of transLangs) {
        const tNorm = normalizeExactDupStem(String(transObj[k]?.question || ""));
        if (tNorm.length >= 12) exactKeys.add(tNorm);
      }

      const words = tokenizeDupWords(compareText);
      return {
        idx,
        doc: q,
        primaryLang,
        languages,
        exactKeys: Array.from(exactKeys),
        wordSet: new Set(words),
        numSig: extractNumbersSig(primaryText),
      };
    });

    // Union-Find for duplicate clustering
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]!]!;
        x = parent[x]!;
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const exactEdges = new Set<string>();
    const pairSimilarity = new Map<string, number>();

    // 1. Exact stem / translation buckets (O(N))
    const exactBuckets = new Map<string, number[]>();
    for (const item of indexed) {
      for (const key of item.exactKeys) {
        let arr = exactBuckets.get(key);
        if (!arr) {
          arr = [];
          exactBuckets.set(key, arr);
        }
        arr.push(item.idx);
      }
    }
    for (const list of exactBuckets.values()) {
      if (list.length < 2) continue;
      const base = list[0]!;
      for (let i = 1; i < list.length; i++) {
        const cur = list[i]!;
        union(base, cur);
        const ek = base < cur ? `${base}:${cur}` : `${cur}:${base}`;
        exactEdges.add(ek);
        pairSimilarity.set(ek, 100);
      }
    }

    // 2. Token-bucketed high similarity scan (non-AI, O(N) average)
    const tokenInverted = new Map<string, number[]>();
    for (const item of indexed) {
      if (item.wordSet.size < 5) continue;
      const tokens = Array.from(item.wordSet).sort((a, b) => b.length - a.length).slice(0, 6);
      for (const tok of tokens) {
        let arr = tokenInverted.get(tok);
        if (!arr) {
          arr = [];
          tokenInverted.set(tok, arr);
        }
        if (arr.length < 60) arr.push(item.idx);
      }
    }

    const checkedPairs = new Set<string>();
    for (const list of tokenInverted.values()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++) {
        const aIdx = list[i]!;
        const a = indexed[aIdx]!;
        for (let j = i + 1; j < list.length; j++) {
          const bIdx = list[j]!;
          const pk = aIdx < bIdx ? `${aIdx}:${bIdx}` : `${bIdx}:${aIdx}`;
          if (checkedPairs.has(pk) || find(aIdx) === find(bIdx)) continue;
          checkedPairs.add(pk);
          const b = indexed[bIdx]!;
          if (a.numSig !== b.numSig) continue;
          const sim = wordJaccard(a.wordSet, b.wordSet);
          if (sim >= 0.84) {
            union(aIdx, bIdx);
            pairSimilarity.set(pk, Math.round(sim * 100));
          }
        }
      }
    }

    // Collect components of size >= 2
    const comps = new Map<number, IndexedQ[]>();
    for (const item of indexed) {
      const root = find(item.idx);
      let arr = comps.get(root);
      if (!arr) {
        arr = [];
        comps.set(root, arr);
      }
      arr.push(item);
    }

    const groups: any[] = [];
    let extraDuplicatesCount = 0;
    let mixedLanguageGroupsCount = 0;

    for (const items of comps.values()) {
      if (items.length < 2) continue;

      // Score each copy so the multi-language / richest copy is recommended to Keep
      const scored = items.map((it) => {
        const q = it.doc;
        const hasExpl = Boolean(q.explanation && String(q.explanation).trim().length > 10);
        const hasDiag = Boolean(q.imageUrl || String(q.question || "").includes("<diagram"));
        const hasOpts = Array.isArray(q.options) ? q.options.length > 0 : Boolean(q.options);
        const hasAns = q.correctAnswer != null && String(q.correctAnswer).trim().length > 0;
        const hasTopic = Boolean(q.topicId && q.chapterId);
        const richnessScore =
          it.languages.length * 100 +
          (hasExpl ? 25 : 0) +
          (hasOpts ? 15 : 0) +
          (hasDiag ? 15 : 0) +
          (hasAns ? 10 : 0) +
          (hasTopic ? 10 : 0);
        return { it, richnessScore, hasExpl, hasDiag, hasOpts, hasAns };
      });

      scored.sort((a, b) => {
        if (b.richnessScore !== a.richnessScore) return b.richnessScore - a.richnessScore;
        return (Number(b.it.doc.id) || 0) - (Number(a.it.doc.id) || 0);
      });

      const best = scored[0]!;
      const bestLangSet = new Set(best.it.languages);
      const uniqueLangCounts = new Set(scored.map((s) => s.it.languages.length));
      const hasMixedLanguageCopies = uniqueLangCounts.size > 1;
      if (hasMixedLanguageCopies) mixedLanguageGroupsCount++;

      let groupSim = 100;
      let isExactGroup = false;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i]!.idx;
          const b = items[j]!.idx;
          const pk = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (exactEdges.has(pk)) isExactGroup = true;
          const s = pairSimilarity.get(pk);
          if (s && s < groupSim) groupSim = s;
        }
      }
      if (!isExactGroup && groupSim === 100) groupSim = 90;

      extraDuplicatesCount += scored.length - 1;

      const formattedItems = scored.map(({ it, richnessScore, hasExpl, hasDiag }) => {
        const q = it.doc;
        const transObj = q.translations && typeof q.translations === "object" ? q.translations : {};
        const translationPreviews: Record<string, string> = {};
        for (const l of it.languages) {
          if (l !== it.primaryLang && transObj[l]?.question) {
            translationPreviews[l] = String(transObj[l].question).slice(0, 140);
          }
        }
        const isLanguageSubset =
          q.id !== best.it.doc.id &&
          it.languages.length < bestLangSet.size &&
          it.languages.every((l) => bestLangSet.has(l));

        const genAtIso =
          q.generatedAt && typeof q.generatedAt?.toDate === "function"
            ? q.generatedAt.toDate().toISOString()
            : q.generatedAt || null;

        return {
          id: q.id,
          question: String(q.question || ""),
          questionType: q.questionType || "mcq",
          difficulty: q.difficulty || "medium",
          marks: q.marks ?? null,
          options: q.options ?? null,
          correctAnswer: q.correctAnswer ?? null,
          explanation: q.explanation ?? null,
          imageUrl: q.imageUrl ?? null,
          boardId: q.boardId ?? null,
          standardId: q.standardId ?? null,
          subjectId: q.subjectId ?? null,
          chapterId: q.chapterId ?? null,
          topicId: q.topicId ?? null,
          boardName: q.boardId != null ? boardNames.get(String(q.boardId)) ?? null : null,
          standardName: q.standardId != null ? stdNames.get(String(q.standardId)) ?? null : null,
          subjectName: q.subjectId != null ? subNames.get(String(q.subjectId)) ?? null : null,
          chapterName: q.chapterId != null ? chapNames.get(String(q.chapterId)) ?? null : null,
          topicName: q.topicId != null ? topNames.get(String(q.topicId)) ?? null : null,
          primaryLang: it.primaryLang,
          languages: it.languages,
          translationPreviews,
          hasExplanation: hasExpl,
          hasDiagram: hasDiag,
          richnessScore,
          isRecommendedKeep: q.id === best.it.doc.id,
          isLanguageSubset,
          generatedAt: genAtIso,
        };
      });

      groups.push({
        groupId: `dup_${best.it.doc.id}`,
        matchType: isExactGroup ? "exact" : "similar",
        similarity: isExactGroup ? 100 : groupSim,
        hasMixedLanguageCopies,
        recommendedKeepId: best.it.doc.id,
        items: formattedItems,
      });
    }

    // Prioritize mixed-language duplicate groups (EN-only vs EN+other languages) and exact matches first
    groups.sort((a, b) => {
      if (a.hasMixedLanguageCopies !== b.hasMixedLanguageCopies) {
        return a.hasMixedLanguageCopies ? -1 : 1;
      }
      if (a.matchType !== b.matchType) {
        return a.matchType === "exact" ? -1 : 1;
      }
      return b.items.length - a.items.length;
    });

    res.json({
      totalScanned: n,
      groupCount: groups.length,
      extraDuplicatesCount,
      mixedLanguageGroupsCount,
      groups: groups.slice(0, 250),
    });
  } catch (err: any) {
    req.log?.error?.({ err, message: err?.message }, "Scan duplicates error");
    res.status(500).json({ error: err?.message || "Failed to scan duplicate questions" });
  }
});

async function mergeDuplicatesIntoKeepDoc(keepId: string | number, cleanDeleteIds: string[]): Promise<number> {
  if (cleanDeleteIds.length === 0) return 0;
  const keepRef = firestore.collection("questions").doc(String(keepId));
  const [keepSnap, ...dupSnaps] = await Promise.all([
    keepRef.get(),
    ...cleanDeleteIds.map((id) => firestore.collection("questions").doc(id).get()),
  ]);
  if (!keepSnap.exists) return 0;

  const keepData = keepSnap.data() as Record<string, any>;
  const keepLang = detectQuestionLangCode(String(keepData.question || ""), keepData.detectedLanguage);
  const mergedTranslations: Record<string, any> = {
    ...(keepData.translations && typeof keepData.translations === "object" ? keepData.translations : {}),
  };
  const updates: Record<string, any> = { updatedAt: nowTs() };

  for (const ds of dupSnaps) {
    if (!ds.exists) continue;
    const d = ds.data() as Record<string, any>;
    const dLang = detectQuestionLangCode(String(d.question || ""), d.detectedLanguage);

    if (d.translations && typeof d.translations === "object") {
      for (const [langKey, val] of Object.entries(d.translations)) {
        if (
          val &&
          typeof val === "object" &&
          String((val as any).question || "").trim() &&
          (!mergedTranslations[langKey] || !String(mergedTranslations[langKey]?.question || "").trim())
        ) {
          mergedTranslations[langKey] = val;
        }
      }
    }

    if (dLang !== keepLang && String(d.question || "").trim() && !mergedTranslations[dLang]?.question) {
      mergedTranslations[dLang] = {
        question: String(d.question || ""),
        options: d.options ?? null,
        explanation: d.explanation ? String(d.explanation) : "",
        ...(d.correctAnswer != null ? { correctAnswer: String(d.correctAnswer) } : {}),
      };
    }

    if ((!keepData.explanation || !String(keepData.explanation).trim()) && d.explanation) {
      updates.explanation = d.explanation;
      keepData.explanation = d.explanation;
    }
    if (!keepData.imageUrl && d.imageUrl) {
      updates.imageUrl = d.imageUrl;
      keepData.imageUrl = d.imageUrl;
    }
    if ((!keepData.options || (Array.isArray(keepData.options) && keepData.options.length === 0)) && d.options) {
      updates.options = d.options;
      keepData.options = d.options;
    }
    if ((keepData.correctAnswer == null || String(keepData.correctAnswer).trim() === "") && d.correctAnswer != null) {
      updates.correctAnswer = d.correctAnswer;
      keepData.correctAnswer = d.correctAnswer;
    }
  }

  if (Object.keys(mergedTranslations).length > 0) {
    updates.translations = JSON.parse(JSON.stringify(mergedTranslations));
  }
  await keepRef.set(updates, { merge: true });
  return 1;
}

async function deleteQuestionDocsInBatches(ids: string[]): Promise<number> {
  let deletedCount = 0;
  for (let i = 0; i < ids.length; i += 400) {
    const batch = firestore.batch();
    const slice = ids.slice(i, i + 400);
    for (const id of slice) {
      batch.delete(firestore.collection("questions").doc(id));
      deletedCount++;
    }
    await batch.commit();
  }
  return deletedCount;
}

async function applyDuplicateResolution(params: {
  action: "keep_one_delete_others" | "merge_and_delete" | "delete_selected";
  keepId?: string | number;
  deleteIds: Array<string | number>;
}): Promise<{ mergedCount: number; deletedCount: number }> {
  const { action, keepId, deleteIds } = params;
  const cleanDeleteIds = Array.from(new Set((deleteIds || []).map((id) => String(id)))).filter(
    (id) => keepId == null || id !== String(keepId)
  );

  const mergedCount =
    action === "merge_and_delete" && keepId != null && cleanDeleteIds.length > 0
      ? await mergeDuplicatesIntoKeepDoc(keepId, cleanDeleteIds)
      : 0;

  const deletedCount = await deleteQuestionDocsInBatches(cleanDeleteIds);
  return { mergedCount, deletedCount };
}

router.post("/questions/resolve-duplicates", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const { action, keepId, deleteIds, resolutions } = req.body as {
      action: "keep_one_delete_others" | "merge_and_delete" | "delete_selected" | "bulk_resolve";
      keepId?: string | number;
      deleteIds?: Array<string | number>;
      resolutions?: Array<{
        action: "keep_one_delete_others" | "merge_and_delete";
        keepId: string | number;
        deleteIds: Array<string | number>;
      }>;
    };

    let totalMerged = 0;
    let totalDeleted = 0;

    if (action === "bulk_resolve" && Array.isArray(resolutions)) {
      const allIdsToDelete = new Set<string>();
      const mergeItems = resolutions.filter((r) => r.action === "merge_and_delete" && r.keepId != null);
      for (let i = 0; i < mergeItems.length; i += 10) {
        const wave = mergeItems.slice(i, i + 10);
        const results = await Promise.all(
          wave.map(async (item) => {
            const dIds = Array.from(new Set((item.deleteIds || []).map((id) => String(id)))).filter(
              (id) => id !== String(item.keepId)
            );
            dIds.forEach((id) => allIdsToDelete.add(id));
            return mergeDuplicatesIntoKeepDoc(item.keepId, dIds);
          })
        );
        totalMerged += results.reduce((s, c) => s + c, 0);
      }

      for (const item of resolutions) {
        if (item.action !== "merge_and_delete") {
          for (const id of item.deleteIds || []) {
            if (item.keepId == null || String(id) !== String(item.keepId)) {
              allIdsToDelete.add(String(id));
            }
          }
        }
      }

      totalDeleted = await deleteQuestionDocsInBatches(Array.from(allIdsToDelete));
    } else if (
      (action === "keep_one_delete_others" || action === "merge_and_delete" || action === "delete_selected") &&
      Array.isArray(deleteIds) &&
      deleteIds.length > 0
    ) {
      const r = await applyDuplicateResolution({ action, keepId, deleteIds });
      totalMerged += r.mergedCount;
      totalDeleted += r.deletedCount;
    } else {
      return res.status(400).json({ error: "Invalid duplicate resolution payload." });
    }

    await logActivity({
      userId: caller.userId,
      userName: caller.email,
      userEmail: caller.email,
      userRole: caller.role,
      action: "RESOLVE_DUPLICATE_QUESTIONS",
      resource: "questions",
      details: { action, totalMerged, totalDeleted },
      ipAddress: req.ip,
    });

    res.json({ success: true, mergedCount: totalMerged, deletedCount: totalDeleted });
  } catch (err: any) {
    req.log?.error?.({ err, message: err?.message }, "Resolve duplicates error");
    res.status(500).json({ error: err?.message || "Failed to resolve duplicate questions" });
  }
});

// ── Create Question (Manual Entry with LaTeX, Diagram & Options) ─────────────
router.post("/questions", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const {
      question,
      questionType = "mcq",
      difficulty = "medium",
      difficultyScore = 5,
      marks = 1,
      options,
      correctAnswer,
      explanation,
      imageUrl,
      boardId,
      standardId,
      subjectId,
      chapterId,
      topicId,
      submitForApproval = false,
    } = req.body;

    if (!question || !question.trim()) {
      return res.status(400).json({ error: "Question statement is required." });
    }

    const now = nowTs();
    const qId = await nextId("questions");

    const newQuestion = {
      id: qId,
      questionCode: formatQuestionCode(qId),
      question: question.trim(),
      questionType: questionType || "mcq",
      difficulty: difficulty || "medium",
      difficultyScore: Number(difficultyScore) || 5,
      marks: marks !== undefined && marks !== null ? Number(marks) : 1,
      options: options || null,
      correctAnswer: correctAnswer ?? null,
      explanation: explanation || null,
      imageUrl: imageUrl || null,
      boardId: boardId ? Number(boardId) : null,
      standardId: standardId ? Number(standardId) : null,
      subjectId: subjectId ? Number(subjectId) : null,
      chapterId: chapterId ? Number(chapterId) : null,
      topicId: topicId ? Number(topicId) : null,
      createdBy: caller.userId,
      createdByName: caller.email,
      approvedBy: caller.role === "admin" || caller.role === "superadmin" ? caller.userId : null,
      modelUsed: "manual_entry",
      qualityScore: 10,
      generatedAt: now,
      updatedAt: now,
    };

    // If sub-admin wants or requires approval:
    if (caller.role === "subadmin" && submitForApproval) {
      const reqId = await nextId("approvalRequests");
      await firestore.collection("approvalRequests").doc(String(reqId)).set({
        id: reqId,
        subAdminId: Number(caller.userId),
        subAdminName: caller.email?.split("@")[0] || "Sub-Admin",
        subAdminEmail: caller.email || "",
        actionType: "CREATE_QUESTIONS",
        entityType: "questions",
        payload: {
          questions: [newQuestion],
          questionIds: [qId],
        },
        summary: `${caller.email} created new question manually (Pending Approval)`,
        status: "pending",
        createdAt: now,
      });
    }

    // Save question to collection
    await firestore.collection("questions").doc(String(qId)).set(newQuestion);

    await logActivity({
      userId: caller.userId,
      userName: caller.email,
      userEmail: caller.email,
      userRole: caller.role,
      action: "CREATE_QUESTION_MANUAL",
      resource: "questions",
      details: { questionId: qId, question: question.slice(0, 80), submitForApproval },
      ipAddress: req.ip,
    });

    const enriched = await enrichQuestion(newQuestion);
    res.status(201).json(enriched);
  } catch (err: any) {
    req.log?.error?.({ err }, "Create question error");
    res.status(500).json({ error: err?.message || "Internal server error" });
  }
});

router.get("/questions/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const lang = req.query.lang as string;
    const doc = await firestore.collection("questions").doc(String(id)).get();
    const q = docToObj(doc);
    if (!q) { res.status(404).json({ error: "Question not found" }); return; }

    // Swap translations if requested
    if (lang && lang !== "en") {
      const translations = q.translations as Record<string, any> | undefined;
      const translated = translations?.[lang];
      if (translated) {
        if (translated.question) q.question = translated.question;
        if (translated.options) q.options = translated.options;
        if (translated.correctAnswer) q.correctAnswer = translated.correctAnswer;
        if (translated.explanation) q.explanation = translated.explanation;
      }
    }

    res.json(await enrichQuestion(q));
  } catch (err) {
    req.log.error({ err }, "Get question error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/questions/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const { question, correctAnswer, options, explanation, difficulty, difficultyScore, learningObjective, marks } = req.body;
    const ref = firestore.collection("questions").doc(String(id));
    if (!(await ref.get()).exists) { res.status(404).json({ error: "Question not found" }); return; }
    const updates: Record<string, unknown> = { updatedAt: nowTs() };
    if (question !== undefined)          updates["question"]          = question;
    if (correctAnswer !== undefined)     updates["correctAnswer"]     = correctAnswer;
    if (options !== undefined)           updates["options"]           = options;
    if (explanation !== undefined)       updates["explanation"]       = explanation;
    if (difficulty !== undefined)        updates["difficulty"]        = difficulty;
    if (difficultyScore !== undefined)   updates["difficultyScore"]   = difficultyScore;
    if (learningObjective !== undefined) updates["learningObjective"] = learningObjective;
    if (marks !== undefined)             updates["marks"]             = marks === null ? null : Number(marks);
    await ref.update(updates);
    const q = docToObj(await ref.get())!;
    res.json(await enrichQuestion(q));
  } catch (err) {
    req.log.error({ err }, "Update question error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Bulk Marks ──────────────────────────────────────────────────────────────
router.patch("/questions/bulk-marks", requireAuth, async (req, res) => {
  try {
    const { ids, marks } = req.body as { ids: number[]; marks: number | null };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: "ids must be a non-empty array" });
      return;
    }
    const marksValue = marks === null || marks === undefined ? null : Number(marks);
    const updatedAt = nowTs();
    // Firestore batch limit is 500 per commit
    const BATCH_SIZE = 500;
    let updated = 0;
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = firestore.batch();
      const chunk = ids.slice(i, i + BATCH_SIZE);
      for (const id of chunk) {
        const ref = firestore.collection("questions").doc(String(id));
        batch.update(ref, { marks: marksValue, updatedAt });
        updated++;
      }
      await batch.commit();
    }
    res.json({ updated });
  } catch (err) {
    req.log.error({ err }, "Bulk marks update error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/questions", requireAuth, async (req, res) => {
  try {
    // Delete all questions in batches of 500 (Firestore limit)
    const snap = await firestore.collection("questions").get();
    const batchSize = 500;
    for (let i = 0; i < snap.docs.length; i += batchSize) {
      const batch = firestore.batch();
      snap.docs.slice(i, i + batchSize).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete all questions error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/questions/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    await firestore.collection("questions").doc(String(id)).delete();
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete question error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/questions/:id/translations/:lang", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const lang = req.params["lang"] as string;
    
    if (!id || !lang) {
      res.status(400).json({ error: "Missing id or language" });
      return;
    }
    
    const ref = firestore.collection("questions").doc(String(id));
    if (!(await ref.get()).exists) {
      res.status(404).json({ error: "Question not found" });
      return;
    }
    
    await ref.update({
      [`translations.${lang}`]: FieldValue.delete()
    });
    
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete translation error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
