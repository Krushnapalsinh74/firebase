import { firestore, nowTs } from "@workspace/db";

export const QUESTION_CODE_LENGTH = 16;

interface CodeInterval {
  start: bigint;
  end: bigint;
}

function parsePositiveBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") {
    return value > 0n ? value : null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return BigInt(Math.trunc(value));
  }
  const raw = String(value ?? "").trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = BigInt(raw);
  return parsed > 0n ? parsed : null;
}

/**
 * Formats a numeric question ID as a fixed 16-digit zero-padded string
 * (e.g. 1 -> "0000000000000001").
 */
export function formatQuestionCode(id: number | string): string {
  const n = parsePositiveBigInt(id);
  if (!n) return "0".repeat(QUESTION_CODE_LENGTH);
  const str = n.toString();
  if (str.length >= QUESTION_CODE_LENGTH) return str;
  return str.padStart(QUESTION_CODE_LENGTH, "0");
}

/**
 * Returns the canonical 16-digit questionCode for a stored question record,
 * falling back to formatting its numeric `id`.
 */
export function getQuestionCode(q: { id?: unknown; questionCode?: unknown }): string {
  const fromCode = parsePositiveBigInt(q?.questionCode);
  if (fromCode) return formatQuestionCode(fromCode.toString());
  const fromId = parsePositiveBigInt(q?.id);
  if (fromId) return formatQuestionCode(fromId.toString());
  return "0".repeat(QUESTION_CODE_LENGTH);
}

function parseRangeToken(token: string): CodeInterval | null {
  const trimmed = String(token || "").trim();
  if (!trimmed) return null;
  const parts = trimmed.split("-").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    const val = parsePositiveBigInt(parts[0]);
    return val ? { start: val, end: val } : null;
  }
  if (parts.length === 2) {
    const a = parsePositiveBigInt(parts[0]);
    const b = parsePositiveBigInt(parts[1]);
    if (!a || !b) return null;
    return a <= b ? { start: a, end: b } : { start: b, end: a };
  }
  return null;
}

function formatInterval(interval: CodeInterval): string {
  const startStr = formatQuestionCode(interval.start.toString());
  if (interval.start === interval.end) return startStr;
  return `${startStr}-${formatQuestionCode(interval.end.toString())}`;
}

export function parseCodeRanges(ranges?: string[]): CodeInterval[] {
  if (!Array.isArray(ranges) || ranges.length === 0) return [];
  const parsed: CodeInterval[] = [];
  for (const r of ranges) {
    const item = parseRangeToken(r);
    if (item) parsed.push(item);
  }
  if (parsed.length <= 1) return parsed;
  parsed.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  const merged: CodeInterval[] = [parsed[0]!];
  for (let i = 1; i < parsed.length; i++) {
    const cur = parsed[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.start <= last.end + 1n) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export function isCodeInRanges(code: string | number, ranges?: string[]): boolean {
  const val = parsePositiveBigInt(code);
  if (!val || !Array.isArray(ranges) || ranges.length === 0) return false;
  for (const r of ranges) {
    const interval = parseRangeToken(r);
    if (interval && val >= interval.start && val <= interval.end) {
      return true;
    }
  }
  return false;
}

/**
 * Merges individual 16-digit question codes into sorted, contiguous
 * "0000000000000001-0000000000000005" range strings.
 */
export function mergeCodeIntoRanges(existing: string[], codes: Array<string | number>): string[] {
  const intervals: CodeInterval[] = parseCodeRanges(existing);
  for (const c of codes) {
    const val = parsePositiveBigInt(c);
    if (val) intervals.push({ start: val, end: val });
  }
  if (intervals.length === 0) return [];
  intervals.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));

  const merged: CodeInterval[] = [{ ...intervals[0]! }];
  for (let i = 1; i < intervals.length; i++) {
    const cur = intervals[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.start <= last.end + 1n) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push({ ...cur });
    }
  }
  return merged.map(formatInterval);
}

export function countCodesInRanges(ranges?: string[]): number {
  const merged = parseCodeRanges(ranges);
  let total = 0n;
  for (const interval of merged) {
    total += interval.end - interval.start + 1n;
  }
  return Number(total);
}

export function getTopicRangeKey(topicId: unknown): string {
  const parsed = Number(topicId);
  if (Number.isFinite(parsed) && parsed > 0) return String(Math.trunc(parsed));
  return "0";
}

/**
 * Loads topic-wise seen 16-digit questionCode ranges for a user from
 * `student_seen_questions/{userId}`.
 */
export async function loadUserSeenTopicRanges(userId: number | string): Promise<Record<string, string[]>> {
  const snap = await firestore.collection("student_seen_questions").doc(String(userId)).get();
  if (!snap.exists) return {};
  const data = snap.data() || {};
  const raw = data.topicRanges;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) {
      out[String(k)] = v.map((item) => String(item)).filter(Boolean);
    }
  }
  return out;
}

/**
 * Transactionally records served questions' 16-digit codes into per-topic merged ranges
 * on `student_seen_questions/{userId}`.
 * Never stores userIds on question docs and never modifies `user_plans.usedQuestionsCount`.
 */
export async function markQuestionsSeenByTopic(opts: {
  userId: number | string;
  questions: Array<Record<string, any>>;
}): Promise<Record<string, string[]>> {
  const { userId, questions } = opts;
  if (!userId || !Array.isArray(questions) || questions.length === 0) {
    return {};
  }

  const byTopic = new Map<string, string[]>();
  for (const q of questions) {
    const code = getQuestionCode(q);
    if (code === "0".repeat(QUESTION_CODE_LENGTH)) continue;
    const topicKey = getTopicRangeKey(q.topicId);
    const list = byTopic.get(topicKey) || [];
    list.push(code);
    byTopic.set(topicKey, list);
  }

  if (byTopic.size === 0) return {};

  const docRef = firestore.collection("student_seen_questions").doc(String(userId));
  const updatedRanges = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existingData = snap.exists ? (snap.data() || {}) : {};
    const nextRanges: Record<string, string[]> = {};
    if (existingData.topicRanges && typeof existingData.topicRanges === "object") {
      for (const [k, v] of Object.entries(existingData.topicRanges)) {
        if (Array.isArray(v)) {
          nextRanges[String(k)] = v.map((item) => String(item)).filter(Boolean);
        }
      }
    }

    for (const [topicKey, codes] of byTopic.entries()) {
      nextRanges[topicKey] = mergeCodeIntoRanges(nextRanges[topicKey] || [], codes);
    }

    tx.set(
      docRef,
      {
        userId: Number(userId) || String(userId),
        topicRanges: nextRanges,
        updatedAt: nowTs(),
      },
      { merge: true }
    );

    return nextRanges;
  });

  return updatedRanges;
}

/**
 * Clears seen ranges for a single topic or all topics for a user so they can revisit
 * questions. Deliberately does NOT touch `user_plans.usedQuestionsCount` / `questionsUsed`.
 */
export async function resetUserSeenTopicRanges(opts: {
  userId: number | string;
  topicId?: string | number | null;
  topicIds?: Array<string | number> | null;
}): Promise<Record<string, string[]>> {
  const { userId, topicId, topicIds } = opts;
  const docRef = firestore.collection("student_seen_questions").doc(String(userId));
  return await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existingData = snap.exists ? (snap.data() || {}) : {};
    const nextRanges: Record<string, string[]> = {};
    if (existingData.topicRanges && typeof existingData.topicRanges === "object") {
      for (const [k, v] of Object.entries(existingData.topicRanges)) {
        if (Array.isArray(v)) {
          nextRanges[String(k)] = v.map((item) => String(item)).filter(Boolean);
        }
      }
    }

    const targets = new Set<string>();
    if (topicId !== undefined && topicId !== null && String(topicId).trim() !== "") {
      targets.add(getTopicRangeKey(topicId));
    }
    if (Array.isArray(topicIds)) {
      for (const tid of topicIds) {
        if (tid !== undefined && tid !== null && String(tid).trim() !== "") {
          targets.add(getTopicRangeKey(tid));
        }
      }
    }

    if (targets.size > 0) {
      for (const key of targets) {
        delete nextRanges[key];
      }
    } else {
      for (const key of Object.keys(nextRanges)) {
        delete nextRanges[key];
      }
    }

    tx.set(
      docRef,
      {
        userId: Number(userId) || String(userId),
        topicRanges: nextRanges,
        updatedAt: nowTs(),
      },
      { merge: true }
    );

    return nextRanges;
  });
}
