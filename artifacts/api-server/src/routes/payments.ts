import { Router } from "express";
import { firestore, nextId, docToObj, nowTs } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";
import { buildStudentSubscriptionStatus } from "../lib/subscription.js";
import Razorpay from "razorpay";
import crypto from "crypto";

const router = Router();

async function getPaymentConfig() {
  const docSnap = await firestore.collection("settings").doc("payment").get();
  if (!docSnap.exists) {
    return { razorpayKeyId: "", razorpayKeySecret: "", webhookSecret: "" };
  }
  const data = docToObj(docSnap) as any;
  return {
    razorpayKeyId: data?.razorpayKeyId || "",
    razorpayKeySecret: data?.razorpayKeySecret || "",
    webhookSecret: data?.webhookSecret || "",
  };
}

async function getRazorpay() {
  const config = await getPaymentConfig();
  if (!config.razorpayKeyId || !config.razorpayKeySecret) {
    return null;
  }
  return new Razorpay({
    key_id: config.razorpayKeyId,
    key_secret: config.razorpayKeySecret,
  });
}

// ── GET /payments/config — Public/client config ──────────────────────────────
router.get("/payments/config", async (_req, res) => {
  try {
    const config = await getPaymentConfig();
    const isConfigured = Boolean(config.razorpayKeyId && config.razorpayKeySecret);
    res.json({
      razorpayKeyId: config.razorpayKeyId,
      isConfigured,
      currency: "INR",
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to get payment config" });
  }
});

// ── POST /payments/test-keys — Test Razorpay Credentials ─────────────────────
router.post("/payments/test-keys", requireAuth, async (req, res) => {
  try {
    const { razorpayKeyId, razorpayKeySecret } = req.body;
    let keyId = razorpayKeyId;
    let keySecret = razorpayKeySecret;

    if (!keyId || !keySecret || keySecret.startsWith("********")) {
      const config = await getPaymentConfig();
      keyId = keyId || config.razorpayKeyId;
      keySecret = (keySecret && !keySecret.startsWith("********")) ? keySecret : config.razorpayKeySecret;
    }

    if (!keyId || !keySecret) {
      res.status(400).json({ success: false, message: "Key ID and Key Secret are required" });
      return;
    }

    const instance = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

    // Make a lightweight call to test authorization
    await instance.orders.all({ count: 1 });

    res.json({ success: true, message: "Razorpay connection successful! Keys are valid." });
  } catch (err: any) {
    const errorMessage = err?.error?.description || err?.message || "Failed to authenticate with Razorpay";
    res.status(400).json({ success: false, message: `Razorpay Error: ${errorMessage}` });
  }
});

async function activateUserPlanFromOrder(orderData: any, paymentId: string) {
  const targetUserId = orderData?.userId;
  const targetEmail = String(orderData?.userEmail || "").trim().toLowerCase();
  const planId = orderData?.planId;
  if (!planId || !targetUserId) return;

  const planDoc = await firestore.collection("plans").doc(String(planId)).get();
  const plan = docToObj(planDoc) as any;

  const now = nowTs();
  const purchasedAtIso = new Date().toISOString();

  let expireAt: string | null = null;
  if (plan?.durationDays && Number(plan.durationDays) > 0) {
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + Number(plan.durationDays));
    expireAt = expiryDate.toISOString();
  }

  const rawLimit = plan?.questionLimit;
  const questionLimit: number | null =
    rawLimit === null || rawLimit === undefined || rawLimit === ""
      ? null
      : Number(rawLimit);
  const rawScope = String(plan?.accessScope || orderData?.accessScope || "all").toLowerCase();
  const accessScope: "all" | "board" | "standard" | "subject" | "chapter" =
    rawScope === "board" || rawScope === "standard" || rawScope === "subject" || rawScope === "chapter"
      ? rawScope
      : "all";
  const effectiveBoardId = plan?.boardId ?? orderData?.boardId ?? null;
  const effectiveStandardId = plan?.standardId ?? orderData?.standardId ?? null;
  const effectiveSubjectId = plan?.subjectId ?? orderData?.subjectId ?? null;
  const effectiveChapterId = plan?.chapterId ?? orderData?.chapterId ?? null;

  const unlockedBoardIds =
    accessScope === "board" && effectiveBoardId ? [String(effectiveBoardId)] : [];
  const unlockedStandardIds =
    accessScope === "standard" && effectiveStandardId ? [String(effectiveStandardId)] : [];
  const unlockedSubjectIds =
    (accessScope === "subject" || accessScope === "chapter") && effectiveSubjectId
      ? [String(effectiveSubjectId)]
      : [];
  const unlockedChapterIds =
    accessScope === "chapter" && effectiveChapterId ? [String(effectiveChapterId)] : [];

  const planPayload = {
    userId: targetUserId,
    userEmail: targetEmail,
    planId,
    planName: plan?.name || orderData?.planName || "Plan Subscription",
    accessScope,
    boardId: effectiveBoardId,
    standardId: effectiveStandardId,
    subjectId: effectiveSubjectId,
    chapterId: effectiveChapterId,
    unlockedBoardIds,
    unlockedStandardIds,
    unlockedSubjectIds,
    unlockedChapterIds,
    questionLimit,
    questionsUsed: 0,
    usedQuestionsCount: 0,
    questionsRemaining: questionLimit,
    aiTutorEnabled: plan?.aiTutorEnabled !== undefined ? Boolean(plan.aiTutorEnabled) : true,
    isActive: true,
    purchasedAt: purchasedAtIso,
    activatedAt: now,
    expireAt,
    lastUsedAt: null,
    orderId: orderData?.razorpayOrderId || orderData?.id || null,
    paymentId,
    amountPaid: Number(orderData?.amount ?? plan?.price ?? 0),
    currency: orderData?.currency || "INR",
    updatedAt: now,
  };

  const existingUserPlansSnap = await firestore
    .collection("user_plans")
    .where("userId", "==", targetUserId)
    .limit(1)
    .get();

  if (!existingUserPlansSnap.empty) {
    await existingUserPlansSnap.docs[0].ref.update(planPayload);
  } else {
    const userPlanId = await nextId("user_plans");
    await firestore.collection("user_plans").doc(String(userPlanId)).set({
      id: userPlanId,
      ...planPayload,
      createdAt: now,
    });
  }

  const userDocRef = firestore.collection("users").doc(String(targetUserId));
  const userDocSnap = await userDocRef.get();
  if (userDocSnap.exists) {
    await userDocRef.update({
      activePlanId: planId,
      activePlanName: planPayload.planName,
      questionLimit,
      questionsUsed: 0,
      usedQuestionsCount: 0,
      questionsRemaining: questionLimit,
      hasActivePlan: true,
      planPurchasedAt: purchasedAtIso,
      planExpireAt: expireAt,
      lastUsedAt: null,
      updatedAt: now,
    });
  }
}

async function reconcileOrderWithRazorpay(orderDoc: FirebaseFirestore.DocumentSnapshot, orderData: any) {
  if (!orderData?.razorpayOrderId || orderData?.status === "paid") {
    return {
      paid: orderData?.status === "paid",
      failed: false,
      failureReason: null as string | null,
      paymentId: orderData?.razorpayPaymentId || null,
    };
  }
  const razorpay = await getRazorpay();
  if (!razorpay) return { paid: false, failed: false, failureReason: null as string | null, paymentId: null };

  try {
    const paymentsRes: any = await razorpay.orders.fetchPayments(orderData.razorpayOrderId);
    const items: any[] = Array.isArray(paymentsRes?.items) ? paymentsRes.items : [];
    let paidPayment = items.find((p) => p?.status === "captured");

    if (!paidPayment) {
      const authPayment = items.find((p) => p?.status === "authorized");
      if (authPayment) {
        try {
          await razorpay.payments.capture(authPayment.id, authPayment.amount, authPayment.currency || "INR");
          paidPayment = { ...authPayment, status: "captured" };
        } catch {
          const refetched: any = await razorpay.payments.fetch(authPayment.id).catch(() => null);
          if (refetched?.status === "captured") {
            paidPayment = refetched;
          }
        }
      }
    }

    if (!paidPayment) {
      const rzpOrder: any = await razorpay.orders.fetch(orderData.razorpayOrderId).catch(() => null);
      if (rzpOrder?.status === "paid") {
        paidPayment = { id: `rzp_ord_${orderData.razorpayOrderId}`, status: "captured" };
      }
    }

    if (paidPayment) {
      const now = nowTs();
      await orderDoc.ref.update({
        razorpayPaymentId: paidPayment.id,
        status: "paid",
        paidAt: now,
        updatedAt: now,
      });
      await activateUserPlanFromOrder(orderData, paidPayment.id);
      return { paid: true, failed: false, failureReason: null, paymentId: paidPayment.id };
    }

    const failedPayment = items.find((p) => p?.status === "failed");
    if (failedPayment) {
      const reason =
        failedPayment.error_description ||
        failedPayment.error_reason ||
        failedPayment.error_code ||
        "Payment failed on Razorpay.";
      await orderDoc.ref.update({
        razorpayPaymentId: failedPayment.id,
        status: "failed",
        failureReason: reason,
        updatedAt: nowTs(),
      }).catch(() => {});
      return { paid: false, failed: true, failureReason: reason, paymentId: failedPayment.id };
    }
  } catch (err) {
    console.warn("Razorpay reconcile check failed:", (err as any)?.message || err);
  }
  return { paid: false, failed: false, failureReason: null, paymentId: null };
}

// ── POST /payments/order & /payments/create-order — Create Razorpay Order ───
router.post(["/payments/order", "/payments/create-order"], requireAuth, async (req, res) => {
  try {
    const { planId, promoCode, boardId, standardId, subjectId, chapterId, email, studentEmail } = req.body;
    const user = (req as any).user;
    const userEmail = String(user?.email || email || studentEmail || "").trim().toLowerCase();
    const userId = user?.userId || user?.id || user?.uid;

    if (!userId) {
      res.status(401).json({ error: "Authenticated student user required" });
      return;
    }

    if (!planId) {
      res.status(400).json({ error: "planId is required" });
      return;
    }

    const doc = await firestore.collection("plans").doc(String(planId)).get();
    const plan = docToObj(doc) as any;
    if (!plan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }

    const rawScope = String(plan.accessScope || "all").toLowerCase();
    const accessScope: "all" | "board" | "standard" | "subject" | "chapter" =
      rawScope === "board" || rawScope === "standard" || rawScope === "subject" || rawScope === "chapter"
        ? rawScope
        : "all";
    const resolvedBoardId =
      accessScope !== "all" ? (plan.boardId ?? boardId ?? null) : null;
    const resolvedStandardId =
      accessScope === "standard" || accessScope === "subject" || accessScope === "chapter"
        ? (plan.standardId ?? standardId ?? null)
        : null;
    const resolvedSubjectId =
      accessScope === "subject" || accessScope === "chapter"
        ? (plan.subjectId ?? subjectId ?? null)
        : null;
    const resolvedChapterId =
      accessScope === "chapter" ? (plan.chapterId ?? chapterId ?? null) : null;

    let price = Number(plan.price || 0);
    if (promoCode && plan.promoCode && String(promoCode).trim().toUpperCase() === String(plan.promoCode).trim().toUpperCase()) {
      const discount = Number(plan.discountPercent || 0);
      if (discount > 0 && discount <= 100) {
        price = price - (price * discount / 100);
      }
    }

    // Free Starter Plan (₹0) — instant server-side activation without Razorpay
    if (price <= 0) {
      const existingOrdersSnap = await firestore
        .collection("orders")
        .where("userId", "==", userId)
        .get();
      const alreadyClaimedFree = existingOrdersSnap.docs.some((d) => {
        const od = d.data() || {};
        return od.status === "paid" && Number(od.amount ?? 0) <= 0;
      });
      if (alreadyClaimedFree) {
        res.status(400).json({
          error: "Free starter plan has already been claimed on your account. Please select a paid plan to continue.",
        });
        return;
      }

      const orderId = await nextId("orders");
      const freePaymentId = `free_starter_${orderId}`;
      const now = nowTs();
      const orderData = {
        id: orderId,
        razorpayOrderId: null,
        razorpayPaymentId: freePaymentId,
        userId: userId,
        userEmail: userEmail,
        planId: planId,
        planName: plan.name || "Free Starter Plan",
        accessScope,
        boardId: resolvedBoardId,
        standardId: resolvedStandardId,
        subjectId: resolvedSubjectId,
        chapterId: resolvedChapterId,
        amount: 0,
        currency: "INR",
        status: "paid",
        gateway: "free_starter",
        receipt: `free_${orderId}`,
        paidAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await firestore.collection("orders").doc(String(orderId)).set(orderData);
      await activateUserPlanFromOrder(orderData, freePaymentId);

      res.status(201).json({
        id: null,
        orderId,
        amount: 0,
        amountInPaise: 0,
        currency: "INR",
        isFreeActivation: true,
        paid: true,
        plan: {
          id: plan.id,
          name: plan.name,
          accessScope: plan.accessScope || "all",
          questionLimit: plan.questionLimit ?? null,
          durationDays: plan.durationDays ?? null,
        },
      });
      return;
    }

    const config = await getPaymentConfig();
    if (!config.razorpayKeyId || !config.razorpayKeySecret) {
      res.status(500).json({ error: "Razorpay is not configured on the server" });
      return;
    }

    const razorpay = new Razorpay({
      key_id: config.razorpayKeyId,
      key_secret: config.razorpayKeySecret,
    });
    
    const amountInPaise = Math.max(100, Math.round(price * 100)); // Force minimum 1 Rupee (100 paise)
    const receipt = `rcpt_${Date.now()}_${String(userId).slice(-4)}`;

    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: receipt.slice(0, 40),
      payment_capture: true,
      notes: {
        planId: String(planId),
        planName: plan.name || "Plan Subscription",
        accessScope,
        boardId: resolvedBoardId ? String(resolvedBoardId) : "",
        standardId: resolvedStandardId ? String(resolvedStandardId) : "",
        subjectId: resolvedSubjectId ? String(resolvedSubjectId) : "",
        chapterId: resolvedChapterId ? String(resolvedChapterId) : "",
        userId: String(userId),
        userEmail: userEmail,
      },
    });

    const orderId = await nextId("orders");
    const now = nowTs();
    await firestore.collection("orders").doc(String(orderId)).set({
      id: orderId,
      razorpayOrderId: order.id,
      userId: userId,
      userEmail: userEmail,
      planId: planId,
      planName: plan.name || "Plan Subscription",
      accessScope,
      boardId: resolvedBoardId,
      standardId: resolvedStandardId,
      subjectId: resolvedSubjectId,
      chapterId: resolvedChapterId,
      amount: price,
      currency: "INR",
      status: "created",
      receipt: order.receipt,
      createdAt: now,
      updatedAt: now,
    });

    res.status(201).json({
      id: order.id,
      orderId: order.id,
      amount: price,
      amountInPaise,
      currency: "INR",
      keyId: config.razorpayKeyId,
      plan: {
        id: plan.id,
        name: plan.name,
        accessScope: plan.accessScope || "all",
        questionLimit: plan.questionLimit ?? null,
        durationDays: plan.durationDays ?? null,
      },
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Create order error");
    res.status(500).json({ error: err?.message || "Failed to create payment order" });
  }
});

// ── POST /payments/verify — Verify Razorpay Payment & Activate Plan ───────────
router.post("/payments/verify", requireAuth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const user = (req as any).user;
    const callerUserId = user?.userId || user?.id || user?.uid;
    const callerEmail = String(user?.email || "").trim().toLowerCase();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({ error: "Missing Razorpay payment verification parameters", success: false });
      return;
    }

    const config = await getPaymentConfig();
    if (!config.razorpayKeySecret) {
      res.status(500).json({ error: "Payment configuration is missing", success: false });
      return;
    }

    const hmac = crypto.createHmac("sha256", config.razorpayKeySecret);
    hmac.update(razorpay_order_id + "|" + razorpay_payment_id);
    const generatedSignature = hmac.digest("hex");

    if (generatedSignature !== razorpay_signature) {
      res.status(400).json({ error: "Invalid payment signature", success: false });
      return;
    }

    // Find the order
    const snap = await firestore.collection("orders").where("razorpayOrderId", "==", razorpay_order_id).limit(1).get();
    if (snap.empty) {
      res.status(404).json({ error: "Order not found", success: false });
      return;
    }

    const orderDoc = snap.docs[0];
    const orderData = docToObj(orderDoc) as any;

    if (
      user?.role !== "admin" &&
      user?.role !== "superadmin" &&
      String(orderData.userId) !== String(callerUserId) &&
      String(orderData.userEmail || "").toLowerCase() !== callerEmail
    ) {
      res.status(403).json({ error: "This payment order does not belong to your account", success: false });
      return;
    }

    if (orderData.status !== "paid") {
      const now = nowTs();
      await orderDoc.ref.update({
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status: "paid",
        paidAt: now,
        updatedAt: now,
      });

      await activateUserPlanFromOrder(
        {
          ...orderData,
          userId: orderData.userId || callerUserId,
          userEmail: orderData.userEmail || callerEmail,
        },
        razorpay_payment_id,
      );
    }

    const subscriptionStatus = await buildStudentSubscriptionStatus(
      orderData.userId || callerUserId,
      orderData.userEmail || callerEmail,
    );

    res.json({
      success: true,
      message: "Payment verified successfully! Your subscription has been activated.",
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      subscriptionStatus,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Verify payment error");
    res.status(500).json({ error: err?.message || "Failed to verify payment", success: false });
  }
});

// ── POST /payments/check-order — Poll / Reconcile Pending Razorpay Order ──
router.post("/payments/check-order", requireAuth, async (req, res) => {
  try {
    const { orderId } = req.body as { orderId?: string };
    const user = (req as any).user;
    const callerUserId = user?.userId || user?.id || user?.uid;
    const callerEmail = String(user?.email || "").trim().toLowerCase();

    if (!orderId) {
      res.status(400).json({ error: "orderId is required", paid: false });
      return;
    }

    const snap = await firestore.collection("orders").where("razorpayOrderId", "==", orderId).limit(1).get();
    if (snap.empty) {
      res.status(404).json({ error: "Order not found", paid: false });
      return;
    }

    const orderDoc = snap.docs[0];
    const orderData = docToObj(orderDoc) as any;

    if (
      user?.role !== "admin" &&
      user?.role !== "superadmin" &&
      String(orderData.userId) !== String(callerUserId) &&
      String(orderData.userEmail || "").toLowerCase() !== callerEmail
    ) {
      res.status(403).json({ error: "Unauthorized order check", paid: false });
      return;
    }

    const rec = await reconcileOrderWithRazorpay(orderDoc, orderData);
    const subscriptionStatus = await buildStudentSubscriptionStatus(
      orderData.userId || callerUserId,
      orderData.userEmail || callerEmail,
    );

    res.json({
      paid: rec.paid || subscriptionStatus.hasActivePlan,
      failed: rec.failed,
      failureReason: rec.failureReason,
      paymentId: rec.paymentId,
      orderId,
      subscriptionStatus,
    });
  } catch (err: any) {
    req.log?.error?.({ err }, "Check order status error");
    res.status(500).json({ error: err?.message || "Failed to check order status", paid: false });
  }
});

// ── GET /payments/status & /payments/my-subscription — Check Plan Purchase Done ───
router.get(["/payments/status", "/payments/my-subscription", "/payments/subscription"], requireAuth, async (req, res) => {
  try {
    const user = (req as any).user;
    const callerId = user?.userId || user?.id || user?.uid;
    const role = user?.role || "student";

    // Allow admins to inspect a specific student's subscription via ?userId=
    const queryUserId = req.query["userId"] ? Number(req.query["userId"]) : null;
    const targetUserId = (role === "admin" || role === "superadmin") && queryUserId ? queryUserId : callerId;
    const targetEmail = (role === "admin" || role === "superadmin") && queryUserId ? null : (user?.email || null);

    if (!targetUserId) {
      res.status(400).json({ error: "User ID not identified", hasActivePlan: false });
      return;
    }

    // Auto-reconcile any recent pending ("created") orders in case UPI QR / popup callback stayed pending
    const pendingSnap = await firestore
      .collection("orders")
      .where("userId", "==", targetUserId)
      .where("status", "==", "created")
      .get()
      .catch(() => null);
    if (pendingSnap && !pendingSnap.empty) {
      const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
      const recentPending = pendingSnap.docs
        .map((d) => ({ doc: d, data: docToObj(d) as any }))
        .filter((item) => {
          const ts = item.data?.createdAt?._seconds
            ? item.data.createdAt._seconds * 1000
            : new Date(item.data?.createdAt || 0).getTime();
          return ts >= cutoffMs;
        })
        .sort((a, b) => {
          const ta = a.data?.createdAt?._seconds ? a.data.createdAt._seconds * 1000 : 0;
          const tb = b.data?.createdAt?._seconds ? b.data.createdAt._seconds * 1000 : 0;
          return tb - ta;
        })
        .slice(0, 2);

      for (const item of recentPending) {
        await reconcileOrderWithRazorpay(item.doc, item.data);
      }
    }

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    const statusPayload = await buildStudentSubscriptionStatus(targetUserId, targetEmail);
    res.json(statusPayload);
  } catch (err: any) {
    req.log?.error?.({ err }, "Fetch subscription status error");
    res.status(500).json({ error: err?.message || "Failed to check subscription status", hasActivePlan: false });
  }
});

// ── GET /payments/history — Transaction History ──────────────────────────────
router.get("/payments/history", requireAuth, async (req, res) => {
  try {
    const user = (req as any).user;
    const userId = user?.userId || user?.id || user?.uid;
    const role = user?.role || "student";

    let query: FirebaseFirestore.Query = firestore.collection("orders");

    // If student, filter by their own userId
    if (role !== "admin" && role !== "superadmin") {
      query = query.where("userId", "==", userId);
    }

    const snap = await query.get();
    const orders = snap.docs
      .map((d) => ({ id: d.id, ...docToObj(d) }))
      .sort((a: any, b: any) => {
        const timeA = a.createdAt?._seconds ? a.createdAt._seconds * 1000 : new Date(a.createdAt || 0).getTime();
        const timeB = b.createdAt?._seconds ? b.createdAt._seconds * 1000 : new Date(b.createdAt || 0).getTime();
        return timeB - timeA;
      });

    res.json({ data: orders });
  } catch (err: any) {
    req.log?.error?.({ err }, "Fetch payment history error");
    res.status(500).json({ error: "Failed to fetch payment history" });
  }
});

// ── GET /payments/razorpay-recent — Admin inspection of recent Razorpay payments ──
router.get("/payments/razorpay-recent", requireAuth, async (req, res) => {
  try {
    const user = (req as any).user;
    if (user?.role !== "admin" && user?.role !== "superadmin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const razorpay = await getRazorpay();
    if (!razorpay) {
      res.status(500).json({ error: "Razorpay not configured" });
      return;
    }
    const recentPayments: any = await razorpay.payments.all({ count: 10 });
    const recentOrders: any = await razorpay.orders.all({ count: 10 });
    res.json({
      payments: (recentPayments?.items || []).map((p: any) => ({
        id: p.id,
        order_id: p.order_id,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        method: p.method,
        captured: p.captured,
        email: p.email,
        contact: p.contact,
        error_code: p.error_code,
        error_description: p.error_description,
        error_reason: p.error_reason,
        created_at: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
      })),
      orders: (recentOrders?.items || []).map((o: any) => ({
        id: o.id,
        amount: o.amount,
        amount_paid: o.amount_paid,
        amount_due: o.amount_due,
        status: o.status,
        attempts: o.attempts,
        notes: o.notes,
        created_at: o.created_at ? new Date(o.created_at * 1000).toISOString() : null,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to fetch Razorpay recent logs" });
  }
});

// ── POST /payments/webhook — Razorpay Webhook Handler ─────────────────────────
router.post("/payments/webhook", async (req, res) => {
  try {
    const signature = req.headers["x-razorpay-signature"] as string;
    const config = await getPaymentConfig();

    if (config.webhookSecret && signature) {
      const shasum = crypto.createHmac("sha256", config.webhookSecret);
      shasum.update(JSON.stringify(req.body));
      const digest = shasum.digest("hex");

      if (digest !== signature) {
        res.status(400).json({ error: "Invalid webhook signature" });
        return;
      }
    }

    const event = req.body.event;
    const payload = req.body.payload;

    if (event === "payment.captured" || event === "order.paid") {
      const paymentEntity = payload?.payment?.entity;
      const orderId = paymentEntity?.order_id || payload?.order?.entity?.id;

      if (orderId) {
        const snap = await firestore.collection("orders").where("razorpayOrderId", "==", orderId).limit(1).get();
        if (!snap.empty) {
          const orderDoc = snap.docs[0];
          const orderData = docToObj(orderDoc) as any;
          if (orderData.status !== "paid") {
            const now = nowTs();
            const paymentId = paymentEntity?.id || "webhook_captured";
            await orderDoc.ref.update({
              status: "paid",
              razorpayPaymentId: paymentId,
              paidAt: now,
              updatedAt: now,
            });
            await activateUserPlanFromOrder(orderData, paymentId);
          }
        }
      }
    }

    res.json({ status: "ok" });
  } catch (err: any) {
    res.status(500).json({ error: "Webhook processing error" });
  }
});

export const paymentsRouter = router;
