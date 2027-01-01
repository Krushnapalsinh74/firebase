import { firestore, nextId, docToObj, nowTs } from "@workspace/db";

export class PlanAccessError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function toIsoString(val: any): string | null {
  if (!val) return null;
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? val : d.toISOString();
  }
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val?.toDate === "function") {
    return val.toDate().toISOString();
  }
  if (typeof val?._seconds === "number") {
    return new Date(val._seconds * 1000).toISOString();
  }
  if (typeof val?.seconds === "number") {
    return new Date(val.seconds * 1000).toISOString();
  }
  return null;
}

export interface UsageLogRecord {
  id: number | string;
  action: string;
  questionsConsumed: number;
  questionsUsedAfter: number;
  questionsRemainingAfter: number | null;
  subjectId?: string | number | null;
  chapterId?: string | number | null;
  topicId?: string | number | null;
  usedAt: string;
}

function normalizeIdCandidates(userId: number | string | null | undefined): Array<number | string> {
  const candidates: Array<number | string> = [];
  if (userId === null || userId === undefined || userId === "") return candidates;
  const num = Number(userId);
  if (!isNaN(num) && isFinite(num)) candidates.push(num);
  const str = String(userId);
  if (!candidates.includes(str)) candidates.push(str);
  return candidates;
}

export async function findLatestUserPlanDoc(
  userId?: number | string | null,
  email?: string | null,
): Promise<{ ref: FirebaseFirestore.DocumentReference; data: any } | null> {
  const docsMap = new Map<string, { ref: FirebaseFirestore.DocumentReference; data: any }>();

  const candidates = normalizeIdCandidates(userId);
  if (candidates.length > 0) {
    const snaps = await Promise.all(
      candidates.map((cand) =>
        firestore.collection("user_plans").where("userId", "==", cand).get(),
      ),
    );
    snaps.forEach((snap) =>
      snap.docs.forEach((d) => {
        docsMap.set(d.id, { ref: d.ref, data: { id: d.id, ...docToObj(d) } });
      }),
    );
  }

  if (docsMap.size === 0 && email) {
    const normEmail = String(email).trim().toLowerCase();
    const snap = await firestore.collection("user_plans").where("userEmail", "==", normEmail).get();
    snap.docs.forEach((d) => {
      docsMap.set(d.id, { ref: d.ref, data: { id: d.id, ...docToObj(d) } });
    });
  }

  if (docsMap.size === 0) return null;

  const list = Array.from(docsMap.values()).sort((a, b) => {
    const activeDiff = (b.data.isActive ? 1 : 0) - (a.data.isActive ? 1 : 0);
    if (activeDiff !== 0) return activeDiff;
    const tA = new Date(toIsoString(a.data.purchasedAt || a.data.activatedAt || a.data.updatedAt || a.data.createdAt) || 0).getTime();
    const tB = new Date(toIsoString(b.data.purchasedAt || b.data.activatedAt || b.data.updatedAt || b.data.createdAt) || 0).getTime();
    return tB - tA;
  });

  return list[0] || null;
}

export async function fetchPaidOrdersForUser(
  userId?: number | string | null,
  email?: string | null,
): Promise<any[]> {
  const map = new Map<string, any>();

  const candidates = normalizeIdCandidates(userId);
  if (candidates.length > 0) {
    const snaps = await Promise.all(
      candidates.map((cand) =>
        firestore
          .collection("orders")
          .where("userId", "==", cand)
          .where("status", "==", "paid")
          .get(),
      ),
    );
    snaps.forEach((snap) =>
      snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...docToObj(d) })),
    );
  }

  if (map.size === 0 && email) {
    const normEmail = String(email).trim().toLowerCase();
    const snap = await firestore
      .collection("orders")
      .where("userEmail", "==", normEmail)
      .where("status", "==", "paid")
      .get();
    snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...docToObj(d) }));
  }

  return Array.from(map.values()).sort((a: any, b: any) => {
    const tA = new Date(toIsoString(a.paidAt || a.createdAt) || 0).getTime();
    const tB = new Date(toIsoString(b.paidAt || b.createdAt) || 0).getTime();
    return tB - tA;
  });
}

export async function fetchUsageLogsForUser(
  userId?: number | string | null,
  email?: string | null,
  limit = 20,
): Promise<UsageLogRecord[]> {
  const map = new Map<string, any>();

  const candidates = normalizeIdCandidates(userId);
  if (candidates.length > 0) {
    const snaps = await Promise.all(
      candidates.map((cand) =>
        firestore.collection("plan_usage_logs").where("userId", "==", cand).get(),
      ),
    );
    snaps.forEach((snap) =>
      snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...docToObj(d) })),
    );
  }

  if (map.size === 0 && email) {
    const normEmail = String(email).trim().toLowerCase();
    const snap = await firestore.collection("plan_usage_logs").where("userEmail", "==", normEmail).get();
    snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...docToObj(d) }));
  }

  return Array.from(map.values())
    .sort((a: any, b: any) => {
      const tA = new Date(toIsoString(a.usedAt || a.createdAt) || 0).getTime();
      const tB = new Date(toIsoString(b.usedAt || b.createdAt) || 0).getTime();
      return tB - tA;
    })
    .slice(0, limit)
    .map((item: any) => ({
      id: item.id,
      action: item.action || "questions",
      questionsConsumed: Number(item.questionsConsumed || 0),
      questionsUsedAfter: Number(item.questionsUsedAfter || 0),
      questionsRemainingAfter:
        item.questionsRemainingAfter === null || item.questionsRemainingAfter === undefined
          ? null
          : Number(item.questionsRemainingAfter),
      subjectId: item.subjectId ?? null,
      chapterId: item.chapterId ?? null,
      topicId: item.topicId ?? null,
      usedAt: toIsoString(item.usedAt || item.createdAt) || new Date().toISOString(),
    }));
}

export async function buildStudentSubscriptionStatus(
  userId?: number | string | null,
  email?: string | null,
) {
  const [planEntry, paidOrders, usageLogs] = await Promise.all([
    findLatestUserPlanDoc(userId, email),
    fetchPaidOrdersForUser(userId, email),
    fetchUsageLogsForUser(userId, email, 20),
  ]);

  const userPlan = planEntry?.data || null;
  const lastPaidOrder = paidOrders[0] || null;

  const rawLimit = userPlan?.questionLimit;
  const questionLimit: number | null =
    rawLimit === null || rawLimit === undefined || rawLimit === ""
      ? null
      : Number(rawLimit);
  const questionsUsed = Math.max(0, Number(userPlan?.usedQuestionsCount ?? userPlan?.questionsUsed ?? 0));
  const questionsRemaining: number | null =
    questionLimit !== null && questionLimit > 0
      ? Math.max(0, questionLimit - questionsUsed)
      : null;

  const expireAtIso = toIsoString(userPlan?.expireAt);
  const purchasedAtIso = toIsoString(userPlan?.purchasedAt || userPlan?.activatedAt || lastPaidOrder?.paidAt);
  const activatedAtIso = toIsoString(userPlan?.activatedAt || purchasedAtIso);
  const lastUsedAtIso = toIsoString(userPlan?.lastUsedAt || usageLogs[0]?.usedAt);

  let isExpired = false;
  let isQuotaExhausted = false;
  let hasActivePlan = false;
  let daysRemaining = 0;
  let reason: "NO_ACTIVE_PLAN" | "PLAN_EXPIRED" | "QUOTA_EXCEEDED" | null = null;

  if (!userPlan) {
    reason = "NO_ACTIVE_PLAN";
  } else {
    if (expireAtIso) {
      const expMs = new Date(expireAtIso).getTime();
      const nowMs = Date.now();
      if (nowMs > expMs) {
        isExpired = true;
        daysRemaining = 0;
      } else {
        daysRemaining = Math.max(1, Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24)));
      }
    } else if (userPlan.isActive) {
      daysRemaining = 9999;
    }

    if (questionLimit !== null && questionLimit > 0 && questionsUsed >= questionLimit) {
      isQuotaExhausted = true;
    }

    if (userPlan.isActive && !isExpired && !isQuotaExhausted) {
      hasActivePlan = true;
      reason = null;
    } else if (isExpired) {
      reason = "PLAN_EXPIRED";
    } else if (isQuotaExhausted) {
      reason = "QUOTA_EXCEEDED";
    } else {
      reason = "NO_ACTIVE_PLAN";
    }
  }

  const rawScope = String(userPlan?.accessScope || "all").toLowerCase();
  const accessScope: "all" | "board" | "standard" | "subject" | "chapter" =
    rawScope === "board" || rawScope === "standard" || rawScope === "subject" || rawScope === "chapter"
      ? rawScope
      : "all";
  const unlockedBoardIds: string[] = Array.isArray(userPlan?.unlockedBoardIds)
    ? userPlan.unlockedBoardIds.map(String).filter(Boolean)
    : userPlan?.boardId
      ? [String(userPlan.boardId)]
      : [];
  const unlockedStandardIds: string[] = Array.isArray(userPlan?.unlockedStandardIds)
    ? userPlan.unlockedStandardIds.map(String).filter(Boolean)
    : userPlan?.standardId
      ? [String(userPlan.standardId)]
      : [];
  const unlockedSubjectIds: string[] = Array.isArray(userPlan?.unlockedSubjectIds)
    ? userPlan.unlockedSubjectIds.map(String).filter(Boolean)
    : userPlan?.subjectId
      ? [String(userPlan.subjectId)]
      : [];
  const unlockedChapterIds: string[] = Array.isArray(userPlan?.unlockedChapterIds)
    ? userPlan.unlockedChapterIds.map(String).filter(Boolean)
    : userPlan?.chapterId
      ? [String(userPlan.chapterId)]
      : [];

  return {
    hasActivePlan,
    isPurchaseDone: Boolean(lastPaidOrder || userPlan),
    isExpired,
    isQuotaExhausted,
    reason,
    daysRemaining,
    subscription: userPlan
      ? {
          planId: userPlan.planId ?? lastPaidOrder?.planId ?? null,
          planName: userPlan.planName ?? lastPaidOrder?.planName ?? "Subscription Plan",
          accessScope,
          unlockedBoardIds,
          unlockedStandardIds,
          unlockedSubjectIds,
          unlockedChapterIds,
          boardId: userPlan.boardId ?? null,
          standardId: userPlan.standardId ?? null,
          subjectId: userPlan.subjectId ?? null,
          chapterId: userPlan.chapterId ?? null,
          questionLimit,
          questionsUsed,
          usedQuestionsCount: questionsUsed,
          questionsRemaining,
          isActive: hasActivePlan,
          isExpired,
          isQuotaExhausted,
          daysRemaining,
          purchasedAt: purchasedAtIso,
          activatedAt: activatedAtIso,
          expireAt: expireAtIso,
          lastUsedAt: lastUsedAtIso,
          orderId: userPlan.orderId || lastPaidOrder?.razorpayOrderId || lastPaidOrder?.id || null,
          paymentId: userPlan.paymentId || lastPaidOrder?.razorpayPaymentId || null,
          amountPaid: userPlan.amountPaid ?? lastPaidOrder?.amount ?? null,
          currency: userPlan.currency || lastPaidOrder?.currency || "INR",
        }
      : null,
    lastOrder: lastPaidOrder
      ? {
          orderId: lastPaidOrder.razorpayOrderId || lastPaidOrder.id,
          paymentId: lastPaidOrder.razorpayPaymentId || null,
          amount: lastPaidOrder.amount,
          currency: lastPaidOrder.currency || "INR",
          status: lastPaidOrder.status,
          planName: lastPaidOrder.planName,
          paidAt: toIsoString(lastPaidOrder.paidAt || lastPaidOrder.createdAt),
        }
      : null,
    usageLogs,
    totalPaidOrders: paidOrders.length,
  };
}

export interface VerifiedPlanContext {
  bypass: boolean;
  planRef: FirebaseFirestore.DocumentReference | null;
  maxAllowed: number;
  questionsRemaining: number | null;
}

export async function verifyPlanBeforeAccess(opts: {
  caller: { userId?: number | string; email?: string; role?: string } | undefined;
  boardIds?: Array<string | number>;
  standardIds?: Array<string | number>;
  subjectIds?: Array<string | number>;
  chapterIds?: Array<string | number>;
  requestedCount?: number;
  requireSubjectCheck?: boolean;
}): Promise<VerifiedPlanContext> {
  const {
    caller,
    boardIds = [],
    standardIds = [],
    subjectIds = [],
    chapterIds = [],
    requestedCount = 50,
    requireSubjectCheck = true,
  } = opts;

  if (!caller) {
    throw new PlanAccessError(401, "AUTH_REQUIRED", "Authentication required to access questions.");
  }

  if (caller.role === "admin" || caller.role === "superadmin") {
    return {
      bypass: true,
      planRef: null,
      maxAllowed: requestedCount,
      questionsRemaining: null,
    };
  }

  const planEntry = await findLatestUserPlanDoc(caller.userId, caller.email);
  if (!planEntry) {
    throw new PlanAccessError(
      402,
      "NO_ACTIVE_PLAN",
      "No active paid plan found. Please purchase a plan to access questions.",
    );
  }

  const plan = planEntry.data;
  const expireAtIso = toIsoString(plan.expireAt);
  if (expireAtIso && Date.now() > new Date(expireAtIso).getTime()) {
    await planEntry.ref.update({ isActive: false, updatedAt: nowTs() }).catch(() => {});
    throw new PlanAccessError(
      402,
      "PLAN_EXPIRED",
      "Your subscription plan has expired. Please renew your plan to continue.",
    );
  }

  const questionLimit: number | null =
    plan.questionLimit === null || plan.questionLimit === undefined || plan.questionLimit === ""
      ? null
      : Number(plan.questionLimit);
  const questionsUsed = Math.max(0, Number(plan.usedQuestionsCount ?? plan.questionsUsed ?? 0));

  if (questionLimit !== null && questionLimit > 0 && questionsUsed >= questionLimit) {
    await planEntry.ref.update({ isActive: false, updatedAt: nowTs() }).catch(() => {});
    throw new PlanAccessError(
      402,
      "QUOTA_EXCEEDED",
      `You have used all ${questionLimit} questions in your plan. Please upgrade or buy a new plan.`,
    );
  }

  if (!plan.isActive) {
    throw new PlanAccessError(
      402,
      "NO_ACTIVE_PLAN",
      "Your plan is inactive. Please purchase or renew a plan.",
    );
  }

  const rawScope = String(plan.accessScope || "all").toLowerCase();
  const accessScope: "all" | "board" | "standard" | "subject" | "chapter" =
    rawScope === "board" || rawScope === "standard" || rawScope === "subject" || rawScope === "chapter"
      ? rawScope
      : "all";

  if (requireSubjectCheck && accessScope === "board") {
    const unlocked = Array.isArray(plan.unlockedBoardIds)
      ? plan.unlockedBoardIds.map(String)
      : plan.boardId
        ? [String(plan.boardId)]
        : [];
    const reqBoards = boardIds.map(String).filter(Boolean);
    if (unlocked.length > 0 && (reqBoards.length === 0 || reqBoards.some((bid) => !unlocked.includes(bid)))) {
      throw new PlanAccessError(
        402,
        "SUBJECT_LOCKED",
        "Your current board plan does not cover this board.",
      );
    }
  } else if (requireSubjectCheck && accessScope === "standard") {
    const unlocked = Array.isArray(plan.unlockedStandardIds)
      ? plan.unlockedStandardIds.map(String)
      : plan.standardId
        ? [String(plan.standardId)]
        : [];
    const reqStds = standardIds.map(String).filter(Boolean);
    if (unlocked.length > 0 && (reqStds.length === 0 || reqStds.some((sid) => !unlocked.includes(sid)))) {
      throw new PlanAccessError(
        402,
        "SUBJECT_LOCKED",
        "Your current class/standard plan does not cover this class.",
      );
    }
  } else if (requireSubjectCheck && accessScope === "subject") {
    const unlocked = Array.isArray(plan.unlockedSubjectIds)
      ? plan.unlockedSubjectIds.map(String)
      : plan.subjectId
        ? [String(plan.subjectId)]
        : [];
    const reqSubs = subjectIds.map(String).filter(Boolean);
    if (reqSubs.length === 0 || reqSubs.some((sid) => !unlocked.includes(sid))) {
      throw new PlanAccessError(
        402,
        "SUBJECT_LOCKED",
        "Your current single-subject plan does not cover this subject. Please upgrade to All-Subjects or unlock this subject.",
      );
    }
  } else if (requireSubjectCheck && accessScope === "chapter") {
    const unlocked = Array.isArray(plan.unlockedChapterIds)
      ? plan.unlockedChapterIds.map(String)
      : plan.chapterId
        ? [String(plan.chapterId)]
        : [];
    const reqChaps = chapterIds.map(String).filter(Boolean);
    if (reqChaps.length === 0 || reqChaps.some((cid) => !unlocked.includes(cid))) {
      throw new PlanAccessError(
        402,
        "SUBJECT_LOCKED",
        "Your current chapter plan does not cover this chapter.",
      );
    }
  }

  const remaining =
    questionLimit !== null && questionLimit > 0 ? Math.max(0, questionLimit - questionsUsed) : null;
  const maxAllowed = remaining !== null ? Math.min(requestedCount, remaining) : requestedCount;

  return {
    bypass: false,
    planRef: planEntry.ref,
    maxAllowed,
    questionsRemaining: remaining,
  };
}

export async function consumeQuestionQuota(opts: {
  caller: { userId?: number | string; email?: string; role?: string } | undefined;
  planRef: FirebaseFirestore.DocumentReference | null;
  servedCount: number;
  action: string;
  subjectId?: string | number | null;
  chapterId?: string | number | null;
  topicId?: string | number | null;
}) {
  const { caller, planRef, servedCount, action, subjectId, chapterId, topicId } = opts;
  if (!planRef || servedCount <= 0) return null;

  const logId = await nextId("plan_usage_logs");
  const nowIso = new Date().toISOString();
  const nowStamp = nowTs();

  return firestore.runTransaction(async (tx) => {
    const planSnap = await tx.get(planRef);
    if (!planSnap.exists) {
      throw new PlanAccessError(402, "NO_ACTIVE_PLAN", "Active plan no longer exists.");
    }

    const planData = docToObj(planSnap) as any;
    const expireAtIso = toIsoString(planData.expireAt);
    if (expireAtIso && Date.now() > new Date(expireAtIso).getTime()) {
      tx.update(planRef, { isActive: false, updatedAt: nowStamp });
      throw new PlanAccessError(402, "PLAN_EXPIRED", "Your subscription plan has expired.");
    }

    if (!planData.isActive) {
      throw new PlanAccessError(402, "NO_ACTIVE_PLAN", "Your subscription plan is inactive.");
    }

    const questionLimit: number | null =
      planData.questionLimit === null || planData.questionLimit === undefined || planData.questionLimit === ""
        ? null
        : Number(planData.questionLimit);
    const currentUsed = Math.max(0, Number(planData.usedQuestionsCount ?? planData.questionsUsed ?? 0));

    let actualDeduct = servedCount;
    let newUsed = currentUsed + servedCount;
    let newRemaining: number | null = null;
    let exhausted = false;

    if (questionLimit !== null && questionLimit > 0) {
      const remainingBefore = Math.max(0, questionLimit - currentUsed);
      if (remainingBefore <= 0) {
        tx.update(planRef, { isActive: false, updatedAt: nowStamp });
        throw new PlanAccessError(
          402,
          "QUOTA_EXCEEDED",
          `You have used all ${questionLimit} questions in your plan.`,
        );
      }
      actualDeduct = Math.min(servedCount, remainingBefore);
      newUsed = currentUsed + actualDeduct;
      newRemaining = Math.max(0, questionLimit - newUsed);
      exhausted = newRemaining <= 0;
    }

    const userIdVal = planData.userId ?? caller?.userId ?? null;
    const userDocRef = userIdVal ? firestore.collection("users").doc(String(userIdVal)) : null;
    const userDocSnap = userDocRef ? await tx.get(userDocRef) : null;

    tx.update(planRef, {
      questionsUsed: newUsed,
      usedQuestionsCount: newUsed,
      questionsRemaining: newRemaining,
      lastUsedAt: nowIso,
      updatedAt: nowStamp,
      ...(exhausted ? { isActive: false, exhaustedAt: nowIso } : {}),
    });

    if (userDocRef && userDocSnap?.exists) {
      tx.update(userDocRef, {
        questionsUsed: newUsed,
        usedQuestionsCount: newUsed,
        questionsRemaining: newRemaining,
        questionLimit,
        lastUsedAt: nowIso,
        hasActivePlan: !exhausted,
        updatedAt: nowStamp,
      });
    }

    const logRef = firestore.collection("plan_usage_logs").doc(String(logId));
    tx.set(logRef, {
      id: logId,
      userPlanId: planData.id ?? planRef.id,
      userId: userIdVal,
      userEmail: planData.userEmail || caller?.email || "",
      planId: planData.planId ?? null,
      planName: planData.planName ?? "Subscription Plan",
      action,
      questionsConsumed: actualDeduct,
      questionsUsedBefore: currentUsed,
      questionsUsedAfter: newUsed,
      questionLimit,
      questionsRemainingAfter: newRemaining,
      subjectId: subjectId ?? null,
      chapterId: chapterId ?? null,
      topicId: topicId ?? null,
      usedAt: nowIso,
      createdAt: nowStamp,
    });

    return {
      actualDeduct,
      questionLimit,
      questionsUsed: newUsed,
      usedQuestionsCount: newUsed,
      questionsRemaining: newRemaining,
      lastUsedAt: nowIso,
      exhausted,
    };
  });
}
