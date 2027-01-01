import { firestore, snapshotToArr } from "@workspace/db";

export function parseIdToken(raw: string | number): string | number {
  const s = String(raw ?? "").trim();
  if (/^\d+$/.test(s)) return Number(s);
  return s;
}

export function toIdVariants(ids: Array<string | number>): Array<string | number> {
  const out = new Set<string | number>();
  for (const id of ids) {
    const s = String(id ?? "").trim();
    if (!s) continue;
    out.add(s);
    const n = Number(s);
    if (!isNaN(n)) out.add(n);
  }
  return Array.from(out);
}

export function idListContains(list: unknown, targetId: string | number): boolean {
  if (!Array.isArray(list)) return false;
  const target = String(targetId);
  return list.some((item) => String(item) === target);
}

const TAXONOMY_CACHE_TTL_MS = 5 * 60 * 1000;
const taxonomyDocCache = new Map<string, { data: Record<string, any> | null; expiresAt: number }>();

/**
 * Fetches documents from a taxonomy collection (boards, standards, subjects,
 * chapters, topics) by ID using a short-lived in-memory cache + batched reads.
 */
export async function getDocsByIdsCached(
  collection: string,
  ids: Array<string | number | null | undefined>,
): Promise<Map<string, Record<string, any> | null>> {
  const result = new Map<string, Record<string, any> | null>();
  const uniqueIds = Array.from(
    new Set(
      ids
        .map((id) => String(id ?? "").trim())
        .filter((s) => s.length > 0),
    ),
  );
  if (uniqueIds.length === 0) return result;

  const now = Date.now();
  const missing: string[] = [];
  for (const id of uniqueIds) {
    const key = `${collection}:${id}`;
    const hit = taxonomyDocCache.get(key);
    if (hit && hit.expiresAt > now) {
      result.set(id, hit.data);
    } else {
      missing.push(id);
    }
  }

  if (missing.length > 0) {
    const refs = missing.map((id) => firestore.collection(collection).doc(id));
    let snaps: FirebaseFirestore.DocumentSnapshot[] = [];
    try {
      snaps = typeof (firestore as any).getAll === "function"
        ? await firestore.getAll(...refs)
        : await Promise.all(refs.map((r) => r.get()));
    } catch {
      snaps = await Promise.all(
        refs.map((r) => r.get().catch(() => null as unknown as FirebaseFirestore.DocumentSnapshot)),
      );
    }
    const expiresAt = Date.now() + TAXONOMY_CACHE_TTL_MS;
    missing.forEach((id, i) => {
      const snap = snaps[i];
      const data = snap && snap.exists ? ((snap.data() as Record<string, any>) ?? null) : null;
      taxonomyDocCache.set(`${collection}:${id}`, { data, expiresAt });
      result.set(id, data);
    });
  }

  return result;
}

export function invalidateTaxonomyDocCache(collection?: string, id?: string | number): void {
  if (!collection) {
    taxonomyDocCache.clear();
    return;
  }
  if (id !== undefined && id !== null) {
    taxonomyDocCache.delete(`${collection}:${String(id)}`);
    return;
  }
  const prefix = `${collection}:`;
  for (const k of Array.from(taxonomyDocCache.keys())) {
    if (k.startsWith(prefix)) taxonomyDocCache.delete(k);
  }
}

async function runInChunks<T>(
  values: Array<string | number>,
  chunkSize: number,
  runner: (chunk: Array<string | number>) => Promise<T[]>,
): Promise<T[]> {
  if (values.length === 0) return [];
  const chunks: Array<Array<string | number>> = [];
  for (let i = 0; i < values.length; i += chunkSize) {
    chunks.push(values.slice(i, i + chunkSize));
  }
  const batches = await Promise.all(chunks.map((chunk) => runner(chunk)));
  return batches.flat();
}

export async function querySubjectsForStandards(
  standardIds: Array<string | number>,
): Promise<any[]> {
  const variants = toIdVariants(standardIds);
  if (variants.length === 0) return [];

  const [primaryRows, linkedRows] = await Promise.all([
    runInChunks(variants, 30, async (chunk) => {
      const q =
        chunk.length === 1
          ? firestore.collection("subjects").where("standardId", "==", chunk[0])
          : firestore.collection("subjects").where("standardId", "in", chunk);
      return snapshotToArr(await q.get()) as any[];
    }),
    runInChunks(variants, 30, async (chunk) => {
      const q = firestore
        .collection("subjects")
        .where("linkedStandardIds", "array-contains-any", chunk);
      return snapshotToArr(await q.get()) as any[];
    }).catch(() => [] as any[]),
  ]);

  const byId = new Map<string, any>();
  for (const s of [...primaryRows, ...linkedRows]) {
    if (s && s.id !== undefined) byId.set(String(s.id), s);
  }
  return Array.from(byId.values());
}

export async function queryChaptersForSubjects(
  subjectIds: Array<string | number>,
): Promise<any[]> {
  const variants = toIdVariants(subjectIds);
  if (variants.length === 0) return [];

  const [primaryRows, linkedRows] = await Promise.all([
    runInChunks(variants, 30, async (chunk) => {
      const q =
        chunk.length === 1
          ? firestore.collection("chapters").where("subjectId", "==", chunk[0])
          : firestore.collection("chapters").where("subjectId", "in", chunk);
      return snapshotToArr(await q.get()) as any[];
    }),
    runInChunks(variants, 30, async (chunk) => {
      const q = firestore
        .collection("chapters")
        .where("linkedSubjectIds", "array-contains-any", chunk);
      return snapshotToArr(await q.get()) as any[];
    }).catch(() => [] as any[]),
  ]);

  const byId = new Map<string, any>();
  for (const c of [...primaryRows, ...linkedRows]) {
    if (c && c.id !== undefined) byId.set(String(c.id), c);
  }
  return Array.from(byId.values());
}

export async function queryStandardsForBoards(
  boardIds: Array<string | number>,
): Promise<any[]> {
  const variants = toIdVariants(boardIds);
  if (variants.length === 0) return [];
  const rows = await runInChunks(variants, 30, async (chunk) => {
    const q =
      chunk.length === 1
        ? firestore.collection("standards").where("boardId", "==", chunk[0])
        : firestore.collection("standards").where("boardId", "in", chunk);
    return snapshotToArr(await q.get()) as any[];
  });
  const byId = new Map<string, any>();
  for (const st of rows) {
    if (st && st.id !== undefined) byId.set(String(st.id), st);
  }
  return Array.from(byId.values());
}

export async function fetchQuestionsForHierarchyFilter(params: {
  reqBoardIds: string[];
  reqStandardIds: string[];
  reqSubjectIds: string[];
  reqChapterIds: string[];
  reqTopicIds: string[];
  topicChapterOwners: Set<string>;
}): Promise<any[]> {
  const {
    reqBoardIds,
    reqStandardIds,
    reqSubjectIds,
    reqChapterIds,
    reqTopicIds,
    topicChapterOwners,
  } = params;

  const dedupeById = (rows: any[]): any[] => {
    const map = new Map<string, any>();
    for (const q of rows) {
      if (q && q.id !== undefined) map.set(String(q.id), q);
    }
    return Array.from(map.values());
  };

  const topicVals = toIdVariants(reqTopicIds);
  const chapterVals = toIdVariants(reqChapterIds);
  const canQueryByTopic =
    reqTopicIds.length > 0 &&
    topicVals.length <= 30 &&
    topicChapterOwners.size >= reqChapterIds.length;

  let questions: any[] = [];

  if (canQueryByTopic) {
    const rows = await runInChunks(topicVals, 30, async (chunk) => {
      const q =
        chunk.length === 1
          ? firestore.collection("questions").where("topicId", "==", chunk[0])
          : firestore.collection("questions").where("topicId", "in", chunk);
      return snapshotToArr(await q.get()) as any[];
    });
    questions = dedupeById(rows);
  } else if (reqChapterIds.length > 0) {
    const rows = await runInChunks(chapterVals, 30, async (chunk) => {
      const q =
        chunk.length === 1
          ? firestore.collection("questions").where("chapterId", "==", chunk[0])
          : firestore.collection("questions").where("chapterId", "in", chunk);
      return snapshotToArr(await q.get()) as any[];
    });
    questions = dedupeById(rows);
  } else if (reqSubjectIds.length > 0) {
    const chaptersForSubs = await queryChaptersForSubjects(reqSubjectIds);
    const subSet = new Set(reqSubjectIds.map(String));
    const linkedChapterIds = chaptersForSubs
      .filter((c) => !subSet.has(String(c.subjectId)))
      .map((c) => String(c.id));

    const [bySubRows, byChapRows] = await Promise.all([
      runInChunks(toIdVariants(reqSubjectIds), 30, async (chunk) => {
        const q =
          chunk.length === 1
            ? firestore.collection("questions").where("subjectId", "==", chunk[0])
            : firestore.collection("questions").where("subjectId", "in", chunk);
        return snapshotToArr(await q.get()) as any[];
      }),
      linkedChapterIds.length > 0
        ? runInChunks(toIdVariants(linkedChapterIds), 30, async (chunk) => {
            const q =
              chunk.length === 1
                ? firestore.collection("questions").where("chapterId", "==", chunk[0])
                : firestore.collection("questions").where("chapterId", "in", chunk);
            return snapshotToArr(await q.get()) as any[];
          })
        : Promise.resolve([] as any[]),
    ]);
    questions = dedupeById([...bySubRows, ...byChapRows]);
  } else if (reqStandardIds.length > 0 || reqBoardIds.length > 0) {
    let targetStandardIds = [...reqStandardIds];
    if (targetStandardIds.length === 0 && reqBoardIds.length > 0) {
      const stds = await queryStandardsForBoards(reqBoardIds);
      targetStandardIds = stds.map((s) => String(s.id));
    }

    const subjects = targetStandardIds.length > 0
      ? await querySubjectsForStandards(targetStandardIds)
      : [];
    const subjectIds = subjects.map((s) => String(s.id));
    const chapters = subjectIds.length > 0
      ? await queryChaptersForSubjects(subjectIds)
      : [];
    const subjectSet = new Set(subjectIds);
    const linkedChapterIds = chapters
      .filter((c) => !subjectSet.has(String(c.subjectId)))
      .map((c) => String(c.id));

    const queries: Promise<any[]>[] = [];
    if (reqStandardIds.length > 0) {
      queries.push(
        runInChunks(toIdVariants(reqStandardIds), 30, async (chunk) => {
          const q =
            chunk.length === 1
              ? firestore.collection("questions").where("standardId", "==", chunk[0])
              : firestore.collection("questions").where("standardId", "in", chunk);
          return snapshotToArr(await q.get()) as any[];
        }),
      );
    } else if (reqBoardIds.length > 0) {
      queries.push(
        runInChunks(toIdVariants(reqBoardIds), 30, async (chunk) => {
          const q =
            chunk.length === 1
              ? firestore.collection("questions").where("boardId", "==", chunk[0])
              : firestore.collection("questions").where("boardId", "in", chunk);
          return snapshotToArr(await q.get()) as any[];
        }),
      );
    }
    if (subjectIds.length > 0) {
      queries.push(
        runInChunks(toIdVariants(subjectIds), 30, async (chunk) => {
          const q =
            chunk.length === 1
              ? firestore.collection("questions").where("subjectId", "==", chunk[0])
              : firestore.collection("questions").where("subjectId", "in", chunk);
          return snapshotToArr(await q.get()) as any[];
        }),
      );
    }
    if (linkedChapterIds.length > 0) {
      queries.push(
        runInChunks(toIdVariants(linkedChapterIds), 30, async (chunk) => {
          const q =
            chunk.length === 1
              ? firestore.collection("questions").where("chapterId", "==", chunk[0])
              : firestore.collection("questions").where("chapterId", "in", chunk);
          return snapshotToArr(await q.get()) as any[];
        }),
      );
    }
    const batches = await Promise.all(queries);
    questions = dedupeById(batches.flat());
  } else {
    questions = snapshotToArr(await firestore.collection("questions").get()) as any[];
  }

  // Apply only the most specific requested ID filters so linked content is preserved
  if (reqChapterIds.length > 0) {
    questions = questions.filter((q) => reqChapterIds.includes(String(q.chapterId)));
  }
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

  return questions;
}
