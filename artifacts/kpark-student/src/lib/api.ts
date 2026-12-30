export type DifficultyKey = "easy" | "medium" | "hard" | "advanced";

export interface Board {
  id: number;
  name: string;
  code?: string;
  description?: string;
}

export interface Standard {
  id: number;
  name: string;
  boardId?: number;
  level?: number;
}

export interface TopicItem {
  id: number;
  name: string;
  chapterId?: number;
  chapterName?: string | null;
  subjectId: number;
  subjectName: string;
  questionCount: number;
  byDifficulty: Record<DifficultyKey, number>;
}

export interface SubjectItem {
  id: number;
  name: string;
  code?: string | null;
  chaptersCount: number;
  topicsCount: number;
  totalQuestions: number;
  byDifficulty: Record<DifficultyKey, number>;
  languages: string[];
  topics: TopicItem[];
}

export interface StudentUser {
  id: number;
  email: string;
  name: string;
  photoUrl?: string | null;
  role: string;
  boardId?: number | null;
  standardId?: number | null;
  preferredLanguage?: string;
}

export interface LanguageAvailability {
  code: string;
  name: string;
  count: number;
}

export interface PoolTopicSummary {
  topicId: number;
  topicName: string;
  chapterName?: string | null;
  totalAvailable: number;
  byDifficulty: Record<DifficultyKey, number>;
}

export interface PoolSubjectSummary {
  subjectId: number;
  subjectName: string;
  totalAvailable: number;
  byDifficulty: Record<DifficultyKey, number>;
  topics: PoolTopicSummary[];
}

export interface TestPoolSummary {
  totalAvailable: number;
  byDifficulty: Record<DifficultyKey, number>;
  availableLanguages: LanguageAvailability[];
  subjects: PoolSubjectSummary[];
}

export interface LocalizedQuestionContent {
  question: string;
  options: string[];
  explanation: string;
  isFallback?: boolean;
}

export interface LiveTestQuestion {
  id: number | string;
  difficulty: DifficultyKey;
  marks: number;
  questionType: string;
  imageUrl?: string | null;
  diagram?: any;
  textDiagram?: string | null;
  subjectId?: number | null;
  subjectName: string;
  chapterId?: number | null;
  chapterName?: string | null;
  topicId?: number | null;
  topicName: string;
  correctIndex: number;
  correctLetter: string;
  localized: Record<string, LocalizedQuestionContent>;
}

export interface GeneratedLiveTest {
  testId: string;
  createdAt: string;
  mode?: "random" | "manual";
  durationMinutes: number;
  languages: string[];
  totalQuestions: number;
  questions: LiveTestQuestion[];
}

export type QuestionVisitStatus = "not_visited" | "not_answered" | "answered" | "do_later";

export interface ExamResultQuestionSnapshot extends LiveTestQuestion {
  selectedIndex: number | null;
  status: QuestionVisitStatus;
  isCorrect: boolean;
}

export interface ExamResultRecord {
  id: number | string;
  testId: string;
  title: string;
  boardId?: number | null;
  standardId?: number | null;
  subjectNames: string[];
  mode: "random" | "manual";
  languages: string[];
  durationMinutes: number;
  timeTakenSec: number;
  score: number;
  maxScore: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  totalQuestions: number;
  accuracy: number;
  subjectBreakdown: Array<{
    subjectName: string;
    total: number;
    correct: number;
    incorrect: number;
    skipped: number;
  }>;
  difficultyBreakdown: Record<DifficultyKey, { total: number; correct: number }>;
  questions: ExamResultQuestionSnapshot[];
  isSaved: boolean;
  createdAt: string;
}

export interface SavedQuestionRecord {
  id: string;
  questionId: number | string;
  question: LiveTestQuestion;
  savedAt: string;
}

const API_BASE =
  (import.meta as any).env?.VITE_API_URL ||
  (typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "/api"
    : "https://kpark-edu.web.app/api");

let _tokenGetter: () => string | null = () => null;
export function setApiTokenGetter(fn: () => string | null) {
  _tokenGetter = fn;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = _tokenGetter();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      msg = body.error ?? body.message ?? msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const studentApi = {
  loginGoogle(payload: { email: string; name: string; photoUrl?: string | null }) {
    return apiFetch<{ token: string; user: StudentUser; isNewUser: boolean }>(
      "/student/auth/google",
      { method: "POST", body: JSON.stringify(payload) }
    );
  },

  getMe() {
    return apiFetch<StudentUser & { isNewUser: boolean }>("/student/me");
  },

  getBootstrap() {
    return apiFetch<{
      boards: Board[];
      standards: Standard[];
      totalQuestions: number;
    }>("/student/bootstrap");
  },

  savePreferences(payload: { boardId?: number | null; standardId?: number | null; preferredLanguage?: string }) {
    return apiFetch<{ success: boolean }>("/student/preferences", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getHomeCurriculum(boardId?: number | null, standardId?: number | null) {
    const qs = new URLSearchParams();
    if (boardId) qs.set("boardId", String(boardId));
    if (standardId) qs.set("standardId", String(standardId));
    return apiFetch<{ subjects: SubjectItem[] }>(`/student/home-curriculum?${qs.toString()}`);
  },

  getTestPoolSummary(payload: {
    boardId?: number | null;
    standardId?: number | null;
    subjectIds: number[];
    topicIds?: number[];
  }) {
    return apiFetch<TestPoolSummary>("/student/test-pool-summary", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  generateLiveTest(payload: {
    boardId?: number | null;
    standardId?: number | null;
    subjectIds: number[];
    topicIds?: number[];
    mode: "random" | "manual";
    randomConfig?: Partial<Record<DifficultyKey, number>>;
    manualConfig?: {
      subjects: Array<{
        subjectId: number;
        totalCount: number;
        byDifficulty?: Partial<Record<DifficultyKey, number>>;
        topicAllocations?: Array<{
          topicId: number;
          totalCount?: number;
          byDifficulty?: Partial<Record<DifficultyKey, number>>;
        }>;
      }>;
    };
    languages: string[];
    durationMinutes: number;
  }) {
    return apiFetch<GeneratedLiveTest>("/student/generate-live-test", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  saveTestHistory(record: Omit<ExamResultRecord, "id" | "createdAt">) {
    return apiFetch<ExamResultRecord>("/student/test-history", {
      method: "POST",
      body: JSON.stringify(record),
    });
  },

  getTestHistory() {
    return apiFetch<{ data: ExamResultRecord[] }>("/student/test-history");
  },

  toggleSaveTestHistory(id: number | string) {
    return apiFetch<{ id: number | string; isSaved: boolean }>(`/student/test-history/${id}/toggle-save`, {
      method: "PATCH",
    });
  },

  getSavedQuestions() {
    return apiFetch<{ data: SavedQuestionRecord[] }>("/student/saved-questions");
  },

  toggleSavedQuestion(question: LiveTestQuestion) {
    return apiFetch<{ saved: boolean; questionId: number | string; record?: SavedQuestionRecord }>(
      "/student/saved-questions/toggle",
      {
        method: "POST",
        body: JSON.stringify({ question }),
      }
    );
  },
};
