import { Router, type NextFunction, type Request, type Response } from "express";
import { firestore, nextId, nowTs, snapshotToArr } from "@workspace/db";
import { requireAuth } from "../lib/auth.js";

const router = Router();

const collections = {
  boards: "mevadaSchoolBoards",
  standards: "mevadaSchoolStandards",
  subjects: "mevadaSchoolSubjects",
  chapters: "mevadaSchoolChapters",
  topics: "mevadaSchoolTopics",
} as const;

type FolderLevel = keyof typeof collections;

function isFolderLevel(value: unknown): value is FolderLevel {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(collections, value);
}

const parentCollections: Partial<Record<FolderLevel, { field: string; collection: string }>> = {
  standards: { field: "boardId", collection: collections.boards },
  subjects: { field: "standardId", collection: collections.standards },
  chapters: { field: "subjectId", collection: collections.subjects },
  topics: { field: "chapterId", collection: collections.chapters },
};

async function requireMevadaAdmin(req: Request, res: Response, next: NextFunction) {
  const caller = (req as Request & { user?: { userId: number; role: string } }).user;
  if (!caller) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (caller.role === "admin" || caller.role === "superadmin") {
    next();
    return;
  }

  try {
    const user = await firestore.collection("users").doc(String(caller.userId)).get();
    const permissions = user.data()?.permissions;
    if (Array.isArray(permissions) && permissions.includes("hierarchy")) {
      next();
      return;
    }
    res.status(403).json({ error: "Access denied. School folder permissions are required." });
  } catch (error) {
    req.log.error({ err: error }, "Verify Mevada School admin permission error");
    res.status(500).json({ error: "Could not verify school folder permissions." });
  }
}

router.get("/mevada-school/data", async (req, res) => {
  try {
    const [boards, standards, subjects, chapters, topics] = await Promise.all([
      firestore.collection(collections.boards).get(),
      firestore.collection(collections.standards).get(),
      firestore.collection(collections.subjects).get(),
      firestore.collection(collections.chapters).get(),
      firestore.collection(collections.topics).get(),
    ]);

    res.json({
      boards: snapshotToArr(boards),
      standards: snapshotToArr(standards),
      subjects: snapshotToArr(subjects),
      chapters: snapshotToArr(chapters),
      topics: snapshotToArr(topics),
      questions: [],
    });
  } catch (error) {
    req.log.error({ err: error }, "Mevada School data read error");
    res.status(500).json({ error: "Could not load Mevada School folders." });
  }
});

router.post("/mevada-school/folders", requireAuth, requireMevadaAdmin, async (req, res) => {
  try {
    const body: Record<string, unknown> =
      req.body && typeof req.body === "object" ? req.body : {};
    const folderType = body["folderType"];
    const name = body["name"];
    const code = body["code"];
    const description = body["description"];
    const orderIndex = body["orderIndex"];

    if (!isFolderLevel(folderType)) {
      res.status(400).json({ error: "A valid folder level is required." });
      return;
    }
    const level = folderType;
    const folderName = typeof name === "string" ? name.trim() : "";
    if (!folderName || folderName.length > 120) {
      res.status(400).json({ error: "Folder name is required and must be 120 characters or fewer." });
      return;
    }

    const gradeLevel = level === "standards" ? Number(body["level"]) : undefined;
    if (level === "standards" && (gradeLevel === undefined || !Number.isInteger(gradeLevel) || gradeLevel < 0)) {
      res.status(400).json({ error: "A valid grade or standard level is required." });
      return;
    }

    const parent = parentCollections[level];
    let parentId: string | number | undefined;
    if (parent) {
      const parentValue = body[parent.field];
      if ((typeof parentValue !== "string" && typeof parentValue !== "number") || String(parentValue).trim() === "") {
        res.status(400).json({ error: `${parent.field} is required.` });
        return;
      }
      parentId = parentValue;
      const parentDoc = await firestore.collection(parent.collection).doc(String(parentId)).get();
      if (!parentDoc.exists) {
        res.status(400).json({ error: "The selected parent folder does not exist in Mevada School." });
        return;
      }
    }

    const collection = collections[level];
    const id = await nextId(collection);
    const now = nowTs();
    const data: Record<string, unknown> = {
      id,
      name: folderName,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    if (level === "boards" || level === "subjects") {
      if (typeof code === "string" && code.trim()) data["code"] = code.trim().slice(0, 24);
    }
    if (level === "boards" || level === "topics") {
      if (typeof description === "string" && description.trim()) data["description"] = description.trim().slice(0, 500);
    }
    if (level === "standards") data["level"] = gradeLevel;
    if (level === "chapters" || level === "topics") {
      const numericOrder = Number(orderIndex);
      data["orderIndex"] = Number.isFinite(numericOrder) && numericOrder >= 0 ? numericOrder : 0;
    }
    if (parent) data[parent.field] = parentId;
    if (level === "topics") {
      const chapter = await firestore.collection(collections.chapters).doc(String(parentId)).get();
      data["chapterName"] = chapter.data()?.name ?? null;
    }

    await firestore.collection(collection).doc(String(id)).set(data);
    res.status(201).json({
      ...data,
      createdAt: now.toDate().toISOString(),
      updatedAt: now.toDate().toISOString(),
    });
  } catch (error) {
    req.log.error({ err: error }, "Mevada School folder create error");
    res.status(500).json({ error: "Could not save the Mevada School folder." });
  }
});

export default router;
