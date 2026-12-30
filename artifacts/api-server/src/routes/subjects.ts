import { Router } from "express";
import { firestore, nextId, docToObj, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";
import {
  idListContains,
  parseIdToken,
  queryChaptersForSubjects,
  querySubjectsForStandards,
} from "../lib/hierarchyLinks.js";

const router = Router();

router.get("/subjects", requireAuth, async (req, res) => {
  try {
    const { standardId, search, page = "1", limit = "500" } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(1000, Math.max(1, parseInt(limit) || 500));

    let subjects: any[];
    if (standardId) {
      subjects = await querySubjectsForStandards([standardId]);
    } else {
      subjects = snapshotToArr(await firestore.collection("subjects").get()) as any[];
    }
    subjects.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    if (search) {
      const q = search.toLowerCase();
      subjects = subjects.filter((s) => String(s.name ?? "").toLowerCase().includes(q));
    }

    const total = subjects.length;
    const page_subjects = subjects.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    const withCounts = await Promise.all(
      page_subjects.map(async (s) => {
        const displayStdId = standardId || s.standardId;
        const [displayStdDoc, primaryStdDoc, chaptersForSub, primaryQCnt] = await Promise.all([
          displayStdId ? firestore.collection("standards").doc(String(displayStdId)).get() : Promise.resolve(null),
          standardId && String(s.standardId) !== String(standardId) && s.standardId
            ? firestore.collection("standards").doc(String(s.standardId)).get()
            : Promise.resolve(null),
          queryChaptersForSubjects([s.id]),
          firestore.collection("questions").where("subjectId", "==", s.id).get().then((r) => r.size),
        ]);
        const linkedChaptersOnly = chaptersForSub.filter((c) => String(c.subjectId) !== String(s.id));
        let extraQCnt = 0;
        if (linkedChaptersOnly.length > 0) {
          const counts = await Promise.all(
            linkedChaptersOnly.map((c) =>
              firestore.collection("questions").where("chapterId", "==", c.id).get().then((r) => r.size),
            ),
          );
          extraQCnt = counts.reduce((sum, n) => sum + n, 0);
        }
        const displayStd = displayStdDoc?.exists ? displayStdDoc.data() : null;
        const displayBoard = displayStd?.boardId
          ? (await firestore.collection("boards").doc(String(displayStd.boardId)).get()).data()
          : null;
        const primaryStd = primaryStdDoc?.exists ? primaryStdDoc.data() : displayStd;
        const primaryBoard =
          primaryStd && primaryStd.boardId && String(primaryStd.boardId) !== String(displayStd?.boardId ?? "")
            ? (await firestore.collection("boards").doc(String(primaryStd.boardId)).get()).data()
            : displayBoard;
        const isLinked = Boolean(standardId && String(s.standardId) !== String(standardId));
        return {
          ...s,
          isLinked,
          linkedStandardIds: Array.isArray(s.linkedStandardIds) ? s.linkedStandardIds : [],
          standardName: displayStd?.name ?? null,
          boardId: displayStd?.boardId ?? null,
          boardName: displayBoard?.name ?? null,
          primaryStandardId: s.standardId ?? null,
          primaryStandardName: primaryStd?.name ?? null,
          primaryBoardName: primaryBoard?.name ?? null,
          chaptersCount: chaptersForSub.length,
          questionsCount: primaryQCnt + extraQCnt,
        };
      })
    );

    res.json({ data: withCounts, total, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error({ err }, "List subjects error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/subjects", requireAuth, async (req, res) => {
  try {
    const { name, code, standardId, isActive = true } = req.body;
    const id = await nextId("subjects");
    const now = nowTs();
    const data = { id, name, code, standardId, isActive, createdAt: now, updatedAt: now };
    await firestore.collection("subjects").doc(String(id)).set(data);
    res.status(201).json({ ...data, createdAt: now.toDate().toISOString(), updatedAt: now.toDate().toISOString(), standardName: null, boardId: null, boardName: null, chaptersCount: 0, questionsCount: 0 });
  } catch (err) {
    req.log.error({ err }, "Create subject error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/subjects/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const { name, code, isActive } = req.body;
    const ref = firestore.collection("subjects").doc(String(id));
    if (!(await ref.get()).exists) { res.status(404).json({ error: "Subject not found" }); return; }
    const updates: Record<string, unknown> = { updatedAt: nowTs() };
    if (name !== undefined) updates["name"] = name;
    if (code !== undefined) updates["code"] = code;
    if (isActive !== undefined) updates["isActive"] = isActive;
    await ref.update(updates);
    const s = docToObj(await ref.get())!;
    res.json({ ...s, standardName: null, boardId: null, boardName: null, chaptersCount: 0, questionsCount: 0 });
  } catch (err) {
    req.log.error({ err }, "Update subject error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/subjects/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    await firestore.collection("subjects").doc(String(id)).delete();
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete subject error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Link existing subject(s) into another standard without duplicating data
router.post("/subjects/link", requireAuth, async (req, res) => {
  try {
    const { subjectIds, targetStandardId } = req.body as {
      subjectIds: Array<string | number>;
      targetStandardId: string | number;
    };
    if (!targetStandardId || !Array.isArray(subjectIds) || subjectIds.length === 0) {
      res.status(400).json({ error: "targetStandardId and subjectIds array are required" });
      return;
    }

    const stdDoc = await firestore.collection("standards").doc(String(targetStandardId)).get();
    if (!stdDoc.exists) {
      res.status(404).json({ error: "Target standard not found" });
      return;
    }
    const resolvedTargetStdId = parseIdToken(stdDoc.data()?.id ?? targetStandardId);
    const now = nowTs();
    let linkedCount = 0;

    for (const rawSubId of subjectIds) {
      const ref = firestore.collection("subjects").doc(String(rawSubId));
      const snap = await ref.get();
      if (!snap.exists) continue;
      const sData = snap.data() as any;
      if (String(sData.standardId) === String(resolvedTargetStdId)) continue;
      if (idListContains(sData.linkedStandardIds, resolvedTargetStdId)) continue;
      const currentLinked = Array.isArray(sData.linkedStandardIds) ? sData.linkedStandardIds : [];
      await ref.update({
        linkedStandardIds: [...currentLinked, resolvedTargetStdId],
        updatedAt: now,
      });
      linkedCount++;
    }

    res.json({ success: true, linkedCount, targetStandardId: resolvedTargetStdId });
  } catch (err) {
    req.log.error({ err }, "Link subjects error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Unlink a shared subject from a target standard (preserves original subject & content)
router.post("/subjects/unlink", requireAuth, async (req, res) => {
  try {
    const { subjectId, standardId } = req.body as {
      subjectId: string | number;
      standardId: string | number;
    };
    if (!subjectId || !standardId) {
      res.status(400).json({ error: "subjectId and standardId are required" });
      return;
    }
    const ref = firestore.collection("subjects").doc(String(subjectId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Subject not found" });
      return;
    }
    const sData = snap.data() as any;
    if (String(sData.standardId) === String(standardId)) {
      res.status(400).json({ error: "Cannot unlink primary standard; delete the subject instead." });
      return;
    }
    const nextLinked = (Array.isArray(sData.linkedStandardIds) ? sData.linkedStandardIds : []).filter(
      (id: unknown) => String(id) !== String(standardId),
    );
    await ref.update({ linkedStandardIds: nextLinked, updatedAt: nowTs() });
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Unlink subject error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
