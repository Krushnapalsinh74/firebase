import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import { studentApi } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { MathText } from "@/components/MathText";

export function SavedPage() {
  const [, setLocation] = useLocation();
  const {
    token,
    savedQuestions,
    setSavedQuestions,
    upsertOrRemoveSavedQuestion,
    history,
    setActiveResult,
  } = useAppStore();

  const [tab, setTab] = useState<"questions" | "exams">("questions");
  const [search, setSearch] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const { data, isLoading } = useQuery({
    queryKey: ["student-saved-questions"],
    queryFn: () => studentApi.getSavedQuestions(),
    enabled: Boolean(token),
  });

  useEffect(() => {
    if (data?.data) setSavedQuestions(data.data);
  }, [data?.data, setSavedQuestions]);

  const items = data?.data ?? savedQuestions;
  const savedExams = useMemo(() => history.filter((h) => h.isSaved), [history]);

  const filteredQuestions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const firstLoc = Object.values(item.question.localized || {})[0];
      return (
        item.question.subjectName?.toLowerCase().includes(q) ||
        item.question.topicName?.toLowerCase().includes(q) ||
        firstLoc?.question?.toLowerCase().includes(q)
      );
    });
  }, [items, search]);

  const handleRemove = async (question: any) => {
    try {
      const res = await studentApi.toggleSavedQuestion(question);
      upsertOrRemoveSavedQuestion(res.saved, res.questionId, res.record);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-28">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        <header className="space-y-1">
          <h1 className="font-serif-display text-xl sm:text-2xl font-extrabold text-[#3D2D27]">
            Saved Library
          </h1>
          <p className="text-xs text-[#76645B]">
            Revisit your bookmarked questions, solutions, and saved exam reports
          </p>
        </header>

        <div className="bg-[#FFFDF9] rounded-[20px] p-1.5 border border-[#DFD1C3] grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setTab("questions")}
            className={`py-2.5 rounded-[14px] text-xs font-extrabold transition-colors cursor-pointer ${
              tab === "questions"
                ? "bg-[#C85C3E] text-[#FFF8EF]"
                : "text-[#76645B] hover:bg-[#F8F0E7]"
            }`}
          >
            Saved Questions ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("exams")}
            className={`py-2.5 rounded-[14px] text-xs font-extrabold transition-colors cursor-pointer ${
              tab === "exams"
                ? "bg-[#C85C3E] text-[#FFF8EF]"
                : "text-[#76645B] hover:bg-[#F8F0E7]"
            }`}
          >
            Saved Exams ({savedExams.length})
          </button>
        </div>

        {tab === "questions" ? (
          <>
            {items.length > 0 && (
              <div className="relative">
                <Search className="h-4 w-4 text-[#8B786D] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search saved questions, subjects, or topics..."
                  className="w-full h-11 pl-10 pr-4 rounded-2xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-medium text-[#3D2D27] focus:outline-none focus:border-[#C85C3E]"
                />
              </div>
            )}

            {isLoading && items.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#8B786D]">
                <Loader2 className="h-7 w-7 animate-spin text-[#C85C3E]" />
                <span className="text-xs font-medium">Loading saved questions...</span>
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div className="rounded-[22px] bg-[#FFFDF9] border border-dashed border-[#DFD1C3] p-10 text-center space-y-3">
                <Bookmark className="h-10 w-10 text-[#A49186] mx-auto" />
                <h2 className="text-base font-extrabold text-[#3D2D27]">No saved questions yet</h2>
                <p className="text-xs text-[#76645B] max-w-sm mx-auto">
                  Tap Save during any Live Test or on the Result Review page to bookmark questions for quick revision.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredQuestions.map((rec) => {
                  const q = rec.question;
                  const langs = Object.keys(q.localized || {});
                  const primary =
                    q.localized[langs[0] || "en"] ?? Object.values(q.localized || {})[0];
                  const secondary = langs[1] ? q.localized[langs[1]] : null;
                  const isOpen = Boolean(expandedIds[String(rec.id)]);

                  return (
                    <article
                      key={rec.id}
                      className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 space-y-3 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-1 rounded-full bg-[#F6DFD2] text-[#9E3F2B] text-[11px] font-bold">
                            {q.subjectName}
                          </span>
                          <span className="text-[11px] text-[#76645B]">{q.topicName}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#F8F0E7] text-[#5E4B42] text-[10px] font-bold uppercase">
                            {q.difficulty}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleRemove(q)}
                          className="h-8 w-8 rounded-xl bg-[#FDF2F0] hover:bg-[#F6DFD2] text-[#B84F3D] flex items-center justify-center cursor-pointer"
                          title="Remove from saved"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="text-sm font-semibold text-[#3D2D27] overflow-x-auto">
                        <MathText text={primary?.question} block />
                      </div>
                      {secondary && secondary.question !== primary?.question && (
                        <div className="text-xs text-[#344F49] bg-[#FFF8EF] rounded-xl p-3 border border-[#DFD1C3]">
                          <MathText text={secondary.question} block />
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [String(rec.id)]: !isOpen }))
                        }
                        className="w-full py-2 px-3 rounded-xl bg-[#F8F0E7] hover:bg-[#F1E8DE] text-xs font-bold text-[#C85C3E] flex items-center justify-between cursor-pointer"
                      >
                        <span>
                          {isOpen ? "Hide Answer & Explanation" : "View Answer & Explanation"}
                        </span>
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="pt-2 space-y-3 border-t border-[#DFD1C3]/70">
                          <div className="space-y-1.5">
                            {(primary?.options ?? []).map((opt, idx) => {
                              const isCorrect = idx === q.correctIndex;
                              return (
                                <div
                                  key={idx}
                                  className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                                    isCorrect
                                      ? "bg-[#DCEBDD]/70 border-[#4F936C] font-bold text-[#326B4A]"
                                      : "bg-[#FFF8EF] border-[#DFD1C3]/70 text-[#5E4B42]"
                                  }`}
                                >
                                  <span>
                                    {String.fromCharCode(65 + idx)}. <MathText text={opt} />
                                  </span>
                                  {isCorrect && (
                                    <CheckCircle2 className="h-4 w-4 text-[#4F936C] shrink-0" />
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {primary?.explanation && (
                            <div className="rounded-2xl bg-[#FFF8EF] border border-[#DFD1C3] p-3.5 text-xs text-[#3D2D27] leading-relaxed">
                              <div className="font-extrabold text-[#C85C3E] mb-1 uppercase text-[10px]">
                                Explanation
                              </div>
                              <MathText text={primary.explanation} block />
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        ) : savedExams.length === 0 ? (
          <div className="rounded-[22px] bg-[#FFFDF9] border border-dashed border-[#DFD1C3] p-10 text-center space-y-2">
            <Bookmark className="h-10 w-10 text-[#A49186] mx-auto" />
            <h2 className="text-base font-extrabold text-[#3D2D27]">No saved exam reports</h2>
            <p className="text-xs text-[#76645B]">
              Tap "Save Result" on any exam report to pin it here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {savedExams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => {
                  setActiveResult(exam);
                  setLocation("/result");
                }}
                className="w-full text-left bg-[#FFFDF9] rounded-[20px] border border-[#DFD1C3] hover:border-[#C85C3E] p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer"
              >
                <div>
                  <div className="font-extrabold text-sm text-[#3D2D27]">{exam.title}</div>
                  <div className="text-xs text-[#76645B] mt-0.5">
                    {new Date(exam.createdAt).toLocaleDateString()} • {exam.correctCount}/
                    {exam.totalQuestions} correct ({exam.accuracy}%)
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[#8B786D]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
