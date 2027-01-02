import { Router } from "express";
import {
  requireAuth,
  signDangerToken,
  verifyAdminPasswordForUser,
  assertDangerZoneAuthorized,
} from "../lib/auth.js";
import { firestore, docToObj } from "@workspace/db";

const router = Router();

router.get("/settings/payment", requireAuth, async (req, res) => {
  try {
    const docSnap = await firestore.collection("settings").doc("payment").get();
    if (!docSnap.exists) {
      res.json({
        razorpayKeyId: "",
        razorpayKeySecret: "",
        webhookSecret: "",
        testAccountEmail: "",
        testAccountPassword: "",
      });
      return;
    }
    const data = docToObj(docSnap) as any;
    
    // Partially mask secrets for security when sending to frontend
    let maskedSecret = "";
    if (data?.razorpayKeySecret && data.razorpayKeySecret.length > 4) {
      maskedSecret = "********" + data.razorpayKeySecret.slice(-4);
    }

    let maskedWebhookSecret = "";
    if (data?.webhookSecret && data.webhookSecret.length > 4) {
      maskedWebhookSecret = "********" + data.webhookSecret.slice(-4);
    }

    res.json({
      razorpayKeyId: data?.razorpayKeyId || "",
      razorpayKeySecret: maskedSecret,
      webhookSecret: maskedWebhookSecret,
      testAccountEmail: data?.testAccountEmail || "",
      testAccountPassword: data?.testAccountPassword || "",
    });
  } catch (error) {
    console.error("Error fetching payment settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

router.put("/settings/payment", requireAuth, async (req, res) => {
  try {
    const {
      razorpayKeyId,
      razorpayKeySecret,
      webhookSecret,
      testAccountEmail,
      testAccountPassword,
    } = req.body;
    
    const docRef = firestore.collection("settings").doc("payment");
    const docSnap = await docRef.get();
    const existing = docSnap.exists ? docSnap.data() : {};
    
    const updates: any = {
      razorpayKeyId: razorpayKeyId ?? "",
      testAccountEmail: testAccountEmail ?? "",
      testAccountPassword: testAccountPassword ?? "",
    };
    
    // Only update the secret if it's not the masked string
    if (razorpayKeySecret && !razorpayKeySecret.startsWith("********")) {
      updates.razorpayKeySecret = razorpayKeySecret;
    } else if (razorpayKeySecret === "") {
      updates.razorpayKeySecret = "";
    } else if (existing?.razorpayKeySecret) {
      updates.razorpayKeySecret = existing.razorpayKeySecret;
    }

    if (webhookSecret && !webhookSecret.startsWith("********")) {
      updates.webhookSecret = webhookSecret;
    } else if (webhookSecret === "") {
      updates.webhookSecret = "";
    } else if (existing?.webhookSecret) {
      updates.webhookSecret = existing.webhookSecret;
    }
    
    await docRef.set(updates, { merge: true });
    
    res.json({
      razorpayKeyId: updates.razorpayKeyId,
      razorpayKeySecret: updates.razorpayKeySecret ? "********" + updates.razorpayKeySecret.slice(-4) : "",
      webhookSecret: updates.webhookSecret ? "********" + updates.webhookSecret.slice(-4) : "",
      testAccountEmail: updates.testAccountEmail,
      testAccountPassword: updates.testAccountPassword,
    });
  } catch (error) {
    console.error("Error saving payment settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Also create public config endpoint for student app/portal if needed
router.get("/settings/public-payment", async (_req, res) => {
  try {
    const docSnap = await firestore.collection("settings").doc("payment").get();
    if (!docSnap.exists) {
      res.json({ razorpayKeyId: "", isConfigured: false, testAccountEmail: "" });
      return;
    }
    const data = docToObj(docSnap) as any;
    res.json({
      razorpayKeyId: data?.razorpayKeyId || "",
      isConfigured: Boolean(data?.razorpayKeyId && data?.razorpayKeySecret),
      testAccountEmail: data?.testAccountEmail || "",
    });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

// Public settings endpoint for student mobile/web app (matches eduApi.getSettings / useAppSettings)
router.get("/settings", async (_req, res) => {
  try {
    const paymentSnap = await firestore.collection("settings").doc("payment").get();
    const paymentData = paymentSnap.exists ? paymentSnap.data() : {};

    const generalSnap = await firestore.collection("settings").doc("general").get();
    const generalData = generalSnap.exists ? generalSnap.data() : {};

    const razorpayKey = (paymentData?.razorpayKeyId as string) || "";

    res.json({
      appName: (generalData?.appName as string) || "Knowledge Park",
      razorpayKeyId: razorpayKey,
      razorpayKey: razorpayKey,
      paymentGateway: "razorpay",
      premiumPrice: (generalData?.premiumPrice as number) ?? 499,
      premiumCurrency: (generalData?.premiumCurrency as string) || "INR",
      aiApiKey: (generalData?.aiApiKey as string) || "",
      testAccountEmail: (paymentData?.testAccountEmail as string) || "",
      isConfigured: Boolean(paymentData?.razorpayKeyId && paymentData?.razorpayKeySecret),
      ...generalData,
      razorpayKeySecret: undefined,
      webhookSecret: undefined,
    });
  } catch (error) {
    console.error("Error fetching app settings:", error);
    res.json({
      appName: "Knowledge Park",
      razorpayKeyId: "",
      razorpayKey: "",
      paymentGateway: "razorpay",
      premiumPrice: 499,
      premiumCurrency: "INR",
      aiApiKey: "",
    });
  }
});

router.put("/settings", requireAuth, async (req, res) => {
  try {
    const { appName, premiumPrice, premiumCurrency, aiApiKey } = req.body;
    const docRef = firestore.collection("settings").doc("general");
    const updates: Record<string, any> = {};
    if (appName !== undefined) updates.appName = appName;
    if (premiumPrice !== undefined) updates.premiumPrice = Number(premiumPrice);
    if (premiumCurrency !== undefined) updates.premiumCurrency = premiumCurrency;
    if (aiApiKey !== undefined) updates.aiApiKey = aiApiKey;

    await docRef.set(updates, { merge: true });
    res.json({ success: true, ...updates });
  } catch (error) {
    console.error("Error updating settings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

async function deleteCollection(collectionName: string) {
  const snap = await firestore.collection(collectionName).get();
  if (snap.empty) return 0;
  
  let count = 0;
  const batches = [];
  let currentBatch = firestore.batch();
  let opCount = 0;

  for (const doc of snap.docs) {
    currentBatch.delete(doc.ref);
    opCount++;
    count++;
    if (opCount === 450) {
      batches.push(currentBatch.commit());
      currentBatch = firestore.batch();
      opCount = 0;
    }
  }
  if (opCount > 0) {
    batches.push(currentBatch.commit());
  }
  await Promise.all(batches);
  return count;
}

// ── POST /settings/verify-danger-password — unlock Danger Zone with admin password ─
router.post("/settings/verify-danger-password", requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user as { userId: number; email: string; role: string };
    if (caller?.role !== "admin" && caller?.role !== "superadmin") {
      res.status(403).json({ error: "Only admins can unlock the Danger Zone" });
      return;
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password) {
      res.status(400).json({ error: "Password is required" });
      return;
    }
    const ok = await verifyAdminPasswordForUser(caller, password);
    if (!ok) {
      res.status(401).json({ error: "Incorrect admin password" });
      return;
    }
    const dangerToken = signDangerToken(caller);
    res.json({ verified: true, dangerToken, expiresInSeconds: 900 });
  } catch (error) {
    console.error("Error verifying danger password:", error);
    res.status(500).json({ error: "Failed to verify password" });
  }
});

// ── POST /settings/reset-all-data — factory reset all educational repository data ─
router.post("/settings/reset-all-data", requireAuth, async (req, res) => {
  try {
    if (!(await assertDangerZoneAuthorized(req, res))) return;

    const collections = [
      "questions",
      "questionFlags",
      "papers",
      "topics",
      "chapters",
      "subjects",
      "standards",
      "boards",
      "generationJobs",
      "pdfExtractJobs",
      "activityLogs",
      "approvals",
    ];

    const results: Record<string, number> = {};
    for (const col of collections) {
      results[col] = await deleteCollection(col);
    }

    res.json({ success: true, message: "All educational data wiped successfully", results });
  } catch (error) {
    console.error("Error resetting data:", error);
    res.status(500).json({ message: "Failed to reset educational data" });
  }
});

export default router;

