import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  ExamResultRecord,
  GeneratedLiveTest,
  SavedQuestionRecord,
  StudentUser,
} from "@/lib/api";

interface AppStoreState {
  token: string | null;
  user: StudentUser | null;
  boardName: string | null;
  standardName: string | null;
  textSize: "normal" | "large";

  // Selection flow state
  selectedSubjectIds: number[];
  selectedTopicIds: number[];

  // Live test & active result view
  activeLiveTest: GeneratedLiveTest | null;
  activeResult: ExamResultRecord | null;

  // Cached history & saved questions (synced with backend)
  history: ExamResultRecord[];
  savedQuestions: SavedQuestionRecord[];

  setAuth: (token: string | null, user: StudentUser | null) => void;
  setBoardStandardNames: (boardName: string | null, standardName: string | null) => void;
  updateUserBoardStandard: (boardId: number, boardName: string, standardId: number, standardName: string) => void;
  setTextSize: (size: "normal" | "large") => void;

  toggleSubjectSelection: (id: number) => void;
  setSelectedSubjectIds: (ids: number[]) => void;
  toggleTopicSelection: (id: number) => void;
  setSelectedTopicIds: (ids: number[]) => void;
  clearSelections: () => void;

  setActiveLiveTest: (test: GeneratedLiveTest | null) => void;
  setActiveResult: (result: ExamResultRecord | null) => void;
  setHistory: (items: ExamResultRecord[]) => void;
  prependHistory: (item: ExamResultRecord) => void;
  updateHistorySaved: (id: number | string, isSaved: boolean) => void;
  setSavedQuestions: (items: SavedQuestionRecord[]) => void;
  upsertOrRemoveSavedQuestion: (saved: boolean, questionId: number | string, record?: SavedQuestionRecord) => void;

  logout: () => void;
}

export const useAppStore = create<AppStoreState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      boardName: null,
      standardName: null,
      textSize: "normal",

      selectedSubjectIds: [],
      selectedTopicIds: [],

      activeLiveTest: null,
      activeResult: null,

      history: [],
      savedQuestions: [],

      setAuth: (token, user) => set({ token, user }),
      setBoardStandardNames: (boardName, standardName) => set({ boardName, standardName }),
      updateUserBoardStandard: (boardId, boardName, standardId, standardName) =>
        set((state) => ({
          boardName,
          standardName,
          selectedSubjectIds: [],
          selectedTopicIds: [],
          user: state.user ? { ...state.user, boardId, standardId } : null,
        })),
      setTextSize: (textSize) => set({ textSize }),

      toggleSubjectSelection: (id) =>
        set((state) => {
          const exists = state.selectedSubjectIds.includes(id);
          return {
            selectedSubjectIds: exists
              ? state.selectedSubjectIds.filter((s) => s !== id)
              : [...state.selectedSubjectIds, id],
          };
        }),
      setSelectedSubjectIds: (selectedSubjectIds) => set({ selectedSubjectIds }),

      toggleTopicSelection: (id) =>
        set((state) => {
          const exists = state.selectedTopicIds.includes(id);
          return {
            selectedTopicIds: exists
              ? state.selectedTopicIds.filter((t) => t !== id)
              : [...state.selectedTopicIds, id],
          };
        }),
      setSelectedTopicIds: (selectedTopicIds) => set({ selectedTopicIds }),

      clearSelections: () => set({ selectedSubjectIds: [], selectedTopicIds: [] }),

      setActiveLiveTest: (activeLiveTest) => set({ activeLiveTest }),
      setActiveResult: (activeResult) => set({ activeResult }),
      setHistory: (history) => set({ history }),
      prependHistory: (item) =>
        set((state) => ({
          history: [item, ...state.history.filter((h) => String(h.id) !== String(item.id))],
        })),
      updateHistorySaved: (id, isSaved) =>
        set((state) => ({
          history: state.history.map((h) => (String(h.id) === String(id) ? { ...h, isSaved } : h)),
          activeResult:
            state.activeResult && String(state.activeResult.id) === String(id)
              ? { ...state.activeResult, isSaved }
              : state.activeResult,
        })),
      setSavedQuestions: (savedQuestions) => set({ savedQuestions }),
      upsertOrRemoveSavedQuestion: (saved, questionId, record) =>
        set((state) => {
          if (!saved) {
            return {
              savedQuestions: state.savedQuestions.filter(
                (item) => String(item.questionId) !== String(questionId)
              ),
            };
          }
          if (!record) return state;
          const withoutDup = state.savedQuestions.filter(
            (item) => String(item.questionId) !== String(questionId)
          );
          return { savedQuestions: [record, ...withoutDup] };
        }),

      logout: () =>
        set({
          token: null,
          user: null,
          boardName: null,
          standardName: null,
          selectedSubjectIds: [],
          selectedTopicIds: [],
          activeLiveTest: null,
          activeResult: null,
          history: [],
          savedQuestions: [],
        }),
    }),
    {
      name: "kpark_student_studio_v1",
      partialize: (state) => ({
        token: state.token,
        user: state.user,
        boardName: state.boardName,
        standardName: state.standardName,
        textSize: state.textSize,
      }),
    }
  )
);
