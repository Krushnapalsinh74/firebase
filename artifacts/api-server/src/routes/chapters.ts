import { Router } from "express";
import { firestore, nextId, nextNIds, docToObj, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth, simpleDecrypt } from "../lib/auth.js";
import { callAIWithTokens, extractJsonObject, parseJSON } from "../lib/pipeline.js";
import { idListContains, parseIdToken, queryChaptersForSubjects } from "../lib/hierarchyLinks.js";

const router = Router();

router.get("/chapters", requireAuth, async (req, res) => {
  try {
    const { subjectId, search, syllabus, page = "1", limit = "500" } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(1000, Math.max(1, parseInt(limit) || 500));

    let chapters: any[];
    if (subjectId) {
      chapters = await queryChaptersForSubjects([subjectId]);
      if (syllabus && syllabus !== "__none__") {
        chapters = chapters.filter((c) => c.syllabus === syllabus);
      }
    } else {
      let query: FirebaseFirestore.Query = firestore.collection("chapters");
      if (syllabus && syllabus !== "__none__") query = query.where("syllabus", "==", syllabus);
      chapters = snapshotToArr(await query.get()) as any[];
    }
    chapters.sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));

    if (syllabus === "__none__") {
      chapters = chapters.filter((c) => !c.syllabus || c.syllabus.trim() === "");
    }
    if (search) {
      const q = search.toLowerCase();
      chapters = chapters.filter((c) => String(c.name ?? "").toLowerCase().includes(q));
    }

    const total = chapters.length;
    const page_chapters = chapters.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    const withCounts = await Promise.all(
      page_chapters.map(async (c) => {
        const displaySubId = subjectId || c.subjectId;
        const [subjectDoc, primarySubDoc, topicCnt, qCnt] = await Promise.all([
          displaySubId ? firestore.collection("subjects").doc(String(displaySubId)).get() : Promise.resolve(null),
          subjectId && String(c.subjectId) !== String(subjectId) && c.subjectId
            ? firestore.collection("subjects").doc(String(c.subjectId)).get()
            : Promise.resolve(null),
          firestore.collection("topics").where("chapterId", "==", c.id).get().then((r) => r.size),
          firestore.collection("questions").where("chapterId", "==", c.id).get().then((r) => r.size),
        ]);
        const subjectName = subjectDoc?.exists ? subjectDoc.data()?.name ?? null : null;
        const primarySubjectName = primarySubDoc?.exists ? primarySubDoc.data()?.name ?? null : subjectName;
        const isLinked = Boolean(subjectId && String(c.subjectId) !== String(subjectId));
        return {
          ...c,
          isLinked,
          linkedSubjectIds: Array.isArray(c.linkedSubjectIds) ? c.linkedSubjectIds : [],
          subjectName,
          primarySubjectId: c.subjectId ?? null,
          primarySubjectName,
          topicsCount: topicCnt,
          questionsCount: qCnt,
        };
      })
    );

    res.json({ data: withCounts, total, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error({ err }, "List chapters error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/chapters/syllabus-categories", requireAuth, async (req, res) => {
  try {
    const snap = await firestore.collection("chapters").get();
    const customCategories = snap.docs
      .map((d) => d.data()?.syllabus as string | undefined)
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0);
    const defaults = ["JEE", "JEE Advanced"];
    const combined = Array.from(new Set([...defaults, ...customCategories]));
    res.json(combined);
  } catch (err) {
    req.log.error({ err }, "List syllabus categories error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/chapters", requireAuth, async (req, res) => {
  try {
    const { name, orderIndex = 0, subjectId, isActive = true, syllabus = null } = req.body;
    const id = await nextId("chapters");
    const now = nowTs();
    const data = { id, name, orderIndex, subjectId, isActive, syllabus, createdAt: now, updatedAt: now };
    await firestore.collection("chapters").doc(String(id)).set(data);
    res.status(201).json({ ...data, createdAt: now.toDate().toISOString(), updatedAt: now.toDate().toISOString(), subjectName: null, topicsCount: 0, questionsCount: 0 });
  } catch (err) {
    req.log.error({ err }, "Create chapter error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/chapters/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const { name, orderIndex, isActive, syllabus } = req.body;
    const ref = firestore.collection("chapters").doc(String(id));
    if (!(await ref.get()).exists) { res.status(404).json({ error: "Chapter not found" }); return; }
    const updates: Record<string, unknown> = { updatedAt: nowTs() };
    if (name !== undefined) updates["name"] = name;
    if (orderIndex !== undefined) updates["orderIndex"] = orderIndex;
    if (isActive !== undefined) updates["isActive"] = isActive;
    if (syllabus !== undefined) updates["syllabus"] = syllabus;
    await ref.update(updates);
    const c = docToObj(await ref.get())!;
    res.json({ ...c, subjectName: null, topicsCount: 0, questionsCount: 0 });
  } catch (err) {
    req.log.error({ err }, "Update chapter error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/chapters/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    await firestore.collection("chapters").doc(String(id)).delete();
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Delete chapter error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// AI-generate chapter suggestions for a subject (preview only, does not save)
router.post("/chapters/ai-generate", requireAuth, async (req, res) => {
  try {
    const { subjectId, providerId, model, syllabus } = req.body as {
      subjectId: number | string;
      providerId: number | string;
      model: string;
      syllabus?: string | null;
    };

    if (!subjectId || !providerId || !model) {
      res.status(400).json({ error: "subjectId, providerId, and model are required" });
      return;
    }

    const [subjectDoc, providerDoc] = await Promise.all([
      firestore.collection("subjects").doc(String(subjectId)).get(),
      firestore.collection("aiProviders").doc(String(providerId)).get(),
    ]);

    if (!subjectDoc.exists) { res.status(404).json({ error: "Subject not found" }); return; }
    if (!providerDoc.exists) { res.status(404).json({ error: "AI provider not found" }); return; }

    const subject = subjectDoc.data() as any;
    const provider = providerDoc.data() as any;

    const standardDoc = subject?.standardId ? await firestore.collection("standards").doc(String(subject.standardId)).get() : null;
    const standard = standardDoc?.exists ? standardDoc.data() as any : null;
    const boardDoc = standard?.boardId ? await firestore.collection("boards").doc(String(standard.boardId)).get() : null;
    const board = boardDoc?.exists ? boardDoc.data() as any : null;

    const rawToken = provider.encryptedToken ? simpleDecrypt(provider.encryptedToken) : (provider.apiKey || provider.accessToken || "");
    const token = String(rawToken || "").trim().replace(/^["']|["']$/g, "");

    const sIdNum = Number(subjectId);
    const existingSnap = await firestore.collection("chapters").where("subjectId", "==", isNaN(sIdNum) ? subjectId : sIdNum).get();
    const existingDocs = existingSnap.docs.map((d) => d.data() as any);
    const existingNames = existingDocs.map((d) => d.name).filter(Boolean).join(", ") || "none";
    const maxOrderIndex = existingDocs.reduce((mx, d) => Math.max(mx, typeof d.orderIndex === "number" ? d.orderIndex : 0), 0);

    const syllabusLine = syllabus && String(syllabus).trim() ? `\nTarget Exam / Syllabus Focus: ${String(syllabus).trim()}` : "";

    const systemPrompt = `You are an expert curriculum specialist for ${board?.name ?? "Indian"} board, ${standard?.name ?? ""}, ${subject?.name ?? ""}.
Generate complete, official textbook/curriculum-aligned chapter names in proper syllabus sequence. Output must be a valid JSON object.`;

    const userPrompt = `List ALL the real chapters in the curriculum for Subject: "${subject.name}" (${standard?.name ?? ""}, Board: ${board?.name ?? ""}).${syllabusLine}

Already existing chapters (avoid duplicating these): ${existingNames}

Requirements:
- Generate the exact official chapters that belong to this subject and grade/standard in sequence
- Order them from Chapter 1 onwards starting at orderIndex ${maxOrderIndex + 1} (or standard textbook chapter numbering if no chapters exist yet)
- Use clean, standard textbook/syllabus chapter titles (do NOT invent extra filler chapters)
- Include a brief one-sentence description of what each chapter covers

Return a JSON object containing a "chapters" array:
{
  "chapters": [
    {
      "orderIndex": ${maxOrderIndex + 1},
      "name": "Chapter name (concise, curriculum-standard title)",
      "description": "One sentence summarizing this chapter"
    }
  ]
}`;

    let raw = "";
    try {
      const aiResult = await callAIWithTokens(
        token,
        model,
        provider.providerType || "gemini",
        systemPrompt,
        userPrompt,
        0.4,
        4096,
        true,
        provider.baseUrl
      );
      raw = aiResult.content;
    } catch (aiErr: any) {
      req.log.error({ err: aiErr }, "AI provider call failed in chapters/ai-generate");
      res.status(502).json({ error: aiErr.message || "Failed to generate chapters from AI provider." });
      return;
    }

    let chapters: Array<{ name: string; orderIndex?: number; description?: string }> = [];
    try {
      const parsed = parseJSON(raw);
      if (Array.isArray(parsed)) {
        chapters = parsed;
      } else if (parsed && Array.isArray(parsed.chapters)) {
        chapters = parsed.chapters;
      } else if (typeof parsed === "object" && parsed !== null) {
        const found = Object.values(parsed).find(Array.isArray);
        if (found) chapters = found as any;
      }
    } catch {
      try {
        const jsonStr = extractJsonObject(raw);
        const parsed = JSON.parse(jsonStr.trim());
        if (Array.isArray(parsed)) {
          chapters = parsed;
        } else if (parsed && Array.isArray(parsed.chapters)) {
          chapters = parsed.chapters;
        }
      } catch {
        const match = raw.match(/\[[\s\S]*\]/);
        if (match) {
          try {
            chapters = JSON.parse(match[0]);
          } catch {
            // ignore
          }
        }
      }
    }

    const sanitizedChapters = (Array.isArray(chapters) ? chapters : [])
      .filter((c) => c && (c.name || typeof c === "string"))
      .map((c: any, idx: number) => ({
        name: typeof c === "string" ? c.trim() : String(c.name || "").trim(),
        orderIndex: typeof c?.orderIndex === "number" && c.orderIndex > 0 ? c.orderIndex : maxOrderIndex + idx + 1,
        description: typeof c === "string" ? "" : String(c.description || "").trim(),
      }))
      .filter((c) => c.name.length > 0);

    if (sanitizedChapters.length === 0) {
      res.status(502).json({ error: "AI returned unparseable response. Please try again or switch models." });
      return;
    }

    res.json({
      chapters: sanitizedChapters,
      subjectName: subject.name,
      standardName: standard?.name,
      boardName: board?.name,
    });
  } catch (err: any) {
    req.log.error({ err }, "AI generate chapters error");
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// Bulk-save AI-generated chapters
router.post("/chapters/bulk", requireAuth, async (req, res) => {
  try {
    const { chapters, subjectId, syllabus = null } = req.body as {
      subjectId: number | string;
      syllabus?: string | null;
      chapters: Array<{ name: string; orderIndex?: number; syllabus?: string | null }>;
    };

    if (!subjectId || !Array.isArray(chapters) || chapters.length === 0) {
      res.status(400).json({ error: "subjectId and chapters array are required" });
      return;
    }

    const sIdNum = Number(subjectId);
    const resolvedSubjectId = isNaN(sIdNum) ? subjectId : sIdNum;
    const ids = await nextNIds("chapters", chapters.length);
    const now = nowTs();
    const batch = firestore.batch();
    const inserted: any[] = [];

    chapters.forEach((c, i) => {
      const id = ids[i]!;
      const data = {
        id,
        name: String(c.name || "").trim(),
        orderIndex: typeof c.orderIndex === "number" ? c.orderIndex : i + 1,
        subjectId: resolvedSubjectId,
        isActive: true,
        syllabus: c.syllabus !== undefined ? c.syllabus : (syllabus ?? null),
        createdAt: now,
        updatedAt: now,
      };
      batch.set(firestore.collection("chapters").doc(String(id)), data);
      inserted.push({
        ...data,
        createdAt: now.toDate().toISOString(),
        updatedAt: now.toDate().toISOString(),
      });
    });

    await batch.commit();
    res.status(201).json({ saved: inserted.length, chapters: inserted });
  } catch (err) {
    req.log.error({ err }, "Bulk save chapters error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Link existing chapter(s) into another subject without duplicating chapters, topics, or questions
router.post("/chapters/link", requireAuth, async (req, res) => {
  try {
    const { chapterIds, targetSubjectId } = req.body as {
      chapterIds: Array<string | number>;
      targetSubjectId: string | number;
    };
    if (!targetSubjectId || !Array.isArray(chapterIds) || chapterIds.length === 0) {
      res.status(400).json({ error: "targetSubjectId and chapterIds array are required" });
      return;
    }

    const subDoc = await firestore.collection("subjects").doc(String(targetSubjectId)).get();
    if (!subDoc.exists) {
      res.status(404).json({ error: "Target subject not found" });
      return;
    }
    const resolvedTargetSubId = parseIdToken(subDoc.data()?.id ?? targetSubjectId);
    const now = nowTs();
    let linkedCount = 0;

    for (const rawChapId of chapterIds) {
      const ref = firestore.collection("chapters").doc(String(rawChapId));
      const snap = await ref.get();
      if (!snap.exists) continue;
      const cData = snap.data() as any;
      if (String(cData.subjectId) === String(resolvedTargetSubId)) continue;
      if (idListContains(cData.linkedSubjectIds, resolvedTargetSubId)) continue;
      const currentLinked = Array.isArray(cData.linkedSubjectIds) ? cData.linkedSubjectIds : [];
      await ref.update({
        linkedSubjectIds: [...currentLinked, resolvedTargetSubId],
        updatedAt: now,
      });
      linkedCount++;
    }

    res.json({ success: true, linkedCount, targetSubjectId: resolvedTargetSubId });
  } catch (err) {
    req.log.error({ err }, "Link chapters error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Unlink a shared chapter from a target subject (preserves original chapter, topics, and questions)
router.post("/chapters/unlink", requireAuth, async (req, res) => {
  try {
    const { chapterId, subjectId } = req.body as {
      chapterId: string | number;
      subjectId: string | number;
    };
    if (!chapterId || !subjectId) {
      res.status(400).json({ error: "chapterId and subjectId are required" });
      return;
    }
    const ref = firestore.collection("chapters").doc(String(chapterId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Chapter not found" });
      return;
    }
    const cData = snap.data() as any;
    if (String(cData.subjectId) === String(subjectId)) {
      res.status(400).json({ error: "Cannot unlink primary subject; delete the chapter instead." });
      return;
    }
    const nextLinked = (Array.isArray(cData.linkedSubjectIds) ? cData.linkedSubjectIds : []).filter(
      (id: unknown) => String(id) !== String(subjectId),
    );
    await ref.update({ linkedSubjectIds: nextLinked, updatedAt: nowTs() });
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Unlink chapter error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
