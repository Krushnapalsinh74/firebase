import { Router } from "express";
import { firestore, nextId, docToObj, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";

const router = Router();

router.get("/plans", async (req, res) => {
  try {
    const { subjectId, boardId, standardId, strict } = req.query as Record<string, string>;
    const [snap, bSnap, stSnap, subSnap, chSnap] = await Promise.all([
      firestore.collection("plans").get(),
      firestore.collection("boards").get(),
      firestore.collection("standards").get(),
      firestore.collection("subjects").get(),
      firestore.collection("chapters").get(),
    ]);
    let plans = snapshotToArr(snap) as any[];

    const toNameMap = (s: FirebaseFirestore.QuerySnapshot) => {
      const m = new Map<string, string>();
      s.docs.forEach((d: any) => {
        const data = d.data();
        const key = String(data?.id ?? d.id);
        if (data?.name) m.set(key, String(data.name));
      });
      return m;
    };
    const boardNames = toNameMap(bSnap);
    const stdNames = toNameMap(stSnap);
    const subNames = toNameMap(subSnap);
    const chapNames = toNameMap(chSnap);

    // If no plans exist yet in the database, seed standard admin plans so real plans are immediately available
    if (plans.length === 0) {
      const now = nowTs();
      const defaultAdminPlans = [
        {
          id: 1,
          name: "All-Subjects Full Access Pass",
          price: 999,
          questionLimit: 10000,
          accessScope: "all",
          durationDays: 365,
          subjectId: null,
          description: "Complete access to all subjects, chapters, questions and unlimited AI tutor assistance.",
          promoCode: "KPARK20",
          discountPercent: 20,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 2,
          name: "Single Subject Master Pass",
          price: 299,
          questionLimit: 2500,
          accessScope: "subject",
          durationDays: 365,
          subjectId: null,
          description: "Full chapter notes, exam question bank and practice quizzes for your chosen subject.",
          promoCode: "STUDENT10",
          discountPercent: 10,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 3,
          name: "Pro Exam Booster",
          price: 499,
          questionLimit: 5000,
          accessScope: "subject",
          durationDays: 180,
          subjectId: null,
          description: "High-yield mock exam papers, timer simulations, performance analytics & AI doubt solver.",
          promoCode: "EXAMPRO",
          discountPercent: 15,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ];

      for (const p of defaultAdminPlans) {
        await firestore.collection("plans").doc(String(p.id)).set(p);
      }
      plans = defaultAdminPlans;
    }

    plans = plans
      .filter((p: any) => p.isActive !== false)
      .map((p: any) => ({
        ...p,
        accessScope: p.accessScope || "all",
        boardName: p.boardId ? boardNames.get(String(p.boardId)) ?? null : null,
        standardName: p.standardId ? stdNames.get(String(p.standardId)) ?? null : null,
        subjectName: p.subjectId ? subNames.get(String(p.subjectId)) ?? null : null,
        chapterName: p.chapterId ? chapNames.get(String(p.chapterId)) ?? null : null,
      }));

    if (strict === "1") {
      if (boardId) {
        plans = plans.filter((p: any) => p.accessScope === "all" || !p.boardId || String(p.boardId) === String(boardId));
      }
      if (standardId) {
        plans = plans.filter((p: any) => p.accessScope === "all" || !p.standardId || String(p.standardId) === String(standardId));
      }
      if (subjectId) {
        plans = plans.filter((p: any) => p.accessScope === "all" || !p.subjectId || String(p.subjectId) === String(subjectId));
      }
    }

    plans.sort((a: any, b: any) => Number(a.price || 0) - Number(b.price || 0));

    res.json({ data: plans });
  } catch (err: any) {
    console.error("List plans error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/plans", requireAuth, async (req, res) => {
  try {
    const id = await nextId("plans");
    const now = nowTs();
    const data = {
      id,
      name: req.body.name,
      price: req.body.price,
      questionLimit: req.body.questionLimit,
      accessScope: req.body.accessScope || "all",
      durationDays: req.body.durationDays || null,
      boardId: req.body.boardId ?? null,
      standardId: req.body.standardId ?? null,
      subjectId: req.body.subjectId ?? null,
      chapterId: req.body.chapterId ?? null,
      promoCode: req.body.promoCode ?? null,
      discountPercent: req.body.discountPercent ?? null,
      aiTutorEnabled: req.body.aiTutorEnabled ?? true,
      isActive: req.body.isActive ?? true,
      createdAt: now,
      updatedAt: now
    };
    await firestore.collection("plans").doc(String(id)).set(data);
    res.status(201).json({ ...data, createdAt: now.toDate().toISOString(), updatedAt: now.toDate().toISOString() });
  } catch (err) {
    req.log.error({ err }, "Create plan error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/plans/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const doc = await firestore.collection("plans").doc(String(id)).get();
    const plan = docToObj(doc);
    if (!plan) { res.status(404).json({ error: "Plan not found" }); return; }
    res.json(plan);
  } catch (err) {
    req.log.error({ err }, "Get plan error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/plans/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);

    const ref = firestore.collection("plans").doc(String(id));
    const existing = await ref.get();
    if (!existing.exists) { res.status(404).json({ error: "Plan not found" }); return; }

    const updates: Record<string, unknown> = { updatedAt: nowTs() };
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.price !== undefined) updates.price = req.body.price;
    if (req.body.questionLimit !== undefined) updates.questionLimit = req.body.questionLimit;
    if (req.body.accessScope !== undefined) updates.accessScope = req.body.accessScope;
    if (req.body.durationDays !== undefined) updates.durationDays = req.body.durationDays;
    if (req.body.boardId !== undefined) updates.boardId = req.body.boardId;
    if (req.body.standardId !== undefined) updates.standardId = req.body.standardId;
    if (req.body.subjectId !== undefined) updates.subjectId = req.body.subjectId;
    if (req.body.chapterId !== undefined) updates.chapterId = req.body.chapterId;
    if (req.body.isActive !== undefined) updates.isActive = req.body.isActive;
    if (req.body.promoCode !== undefined) updates.promoCode = req.body.promoCode;
    if (req.body.discountPercent !== undefined) updates.discountPercent = req.body.discountPercent;
    if (req.body.aiTutorEnabled !== undefined) updates.aiTutorEnabled = Boolean(req.body.aiTutorEnabled);

    await ref.update(updates);
    const updated = docToObj(await ref.get())!;
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Update plan error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/plans/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    await firestore.collection("plans").doc(String(id)).delete();
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete plan error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export const plansRouter = router;
