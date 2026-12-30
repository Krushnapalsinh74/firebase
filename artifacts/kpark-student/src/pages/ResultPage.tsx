import React, { useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  Award,
  Bookmark,
  CheckCircle2,
  Clock,
  HelpCircle,
  Home,
  Printer,
  Sparkles,
  XCircle,
} from "lucide-react";
import { studentApi, type DifficultyKey, type ExamResultQuestionSnapshot } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { MathText } from "@/components/MathText";
import { buildResultReportHtml, printHtmlOnWeb } from "@/lib/pdfHtml";

const LANG_LABEL: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  gu: "Gujarati",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
};

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function ResultPage() {
  const [, setLocation] = useLocation();
  const {
    activeResult,
    history,
    updateHistorySaved,
    savedQuestions,
    upsertOrRemoveSavedQuestion,
  } = useAppStore();

  const result = activeResult || history[0] || null;
  const [filterStatus, setFilterStatus] = useState<"all" | "correct" | "incorrect" | "skipped">(
    "all"
  );
  const [filterSubject, setFilterSubject] = useState<string>("__all__");
  const [togglingResultSave, setTogglingResultSave] = useState(false);

  const filteredQuestions = useMemo(() => {
    if (!result) return [];
    return result.questions.filter((q) => {
      if (filterSubject !== "__all__" && q.subjectName !== filterSubject) return false;
      if (filterStatus === "correct") return q.isCorrect;
      if (filterStatus === "incorrect") return q.selectedIndex !== null && !q.isCorrect;
      if (filterStatus === "skipped") return q.selectedIndex === null;
      return true;
    });
  }, [result, filterStatus, filterSubject]);

  if (!result) {
    return (
      <div className="min-h-screen bg-[#F4EEE5] pb-28 flex items-center justify-center p-5">
        <div className="max-w-md w-full bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-8 text-center space-y-4">
          <Award className="h-10 w-10 text-[#C85C3E] mx-auto" />
          <h2 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
            No exam result selected
          </h2>
          <p className="text-xs text-[#76645B]">
            Take a live test or open a past exam from History to view detailed solutions.
          </p>
          <button
            type="button"
            onClick={() => setLocation("/")}
            className="px-5 py-2.5 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold cursor-pointer"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const handleToggleResultSave = async () => {
    if (String(result.id).startsWith("local_")) {
      updateHistorySaved(result.id, !result.isSaved);
      return;
    }
    setTogglingResultSave(true);
    try {
      const res = await studentApi.toggleSaveTestHistory(result.id);
      updateHistorySaved(res.id, res.isSaved);
    } catch {
      updateHistorySaved(result.id, !result.isSaved);
    } finally {
      setTogglingResultSave(false);
    }
  };

  const handleToggleQuestionSave = async (q: ExamResultQuestionSnapshot) => {
    try {
      const res = await studentApi.toggleSavedQuestion(q);
      upsertOrRemoveSavedQuestion(res.saved, res.questionId, res.record);
    } catch {
      // ignore
    }
  };

  const langs = result.languages?.length ? result.languages : ["en"];
  const primaryLang = langs[0]!;
  const secondaryLang = langs[1] ?? null;

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-28">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setLocation("/history")}
              className="h-10 w-10 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="font-serif-display text-lg sm:text-xl font-extrabold text-[#3D2D27] truncate">
                {result.title}
              </h1>
              <p className="text-xs text-[#76645B]">
                {new Date(result.createdAt).toLocaleString()} •{" "}
                {langs.map((l) => LANG_LABEL[l] || l.toUpperCase()).join(" + ")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const logoUrl =
                  typeof window !== "undefined"
                    ? `${window.location.origin}${import.meta.env.BASE_URL}logo.png`
                    : "";
                printHtmlOnWeb(buildResultReportHtml(result, logoUrl));
              }}
              className="px-3 py-2 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] hover:border-[#526F67] text-xs font-bold text-[#344F49] flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export PDF</span>
            </button>

            <button
              type="button"
              disabled={togglingResultSave}
              onClick={handleToggleResultSave}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
                result.isSaved
                  ? "bg-[#F8E4C9] border-[#C78549] text-[#8D5822]"
                  : "bg-[#FFFDF9] border-[#DFD1C3] text-[#5E4B42] hover:border-[#C85C3E]"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${result.isSaved ? "fill-current" : ""}`} />
              <span>{result.isSaved ? "Saved Result" : "Save Result"}</span>
            </button>

            <button
              type="button"
              onClick={() => setLocation("/")}
              className="h-9 px-3 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Home className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Home</span>
            </button>
          </div>
        </header>

        {/* Score Summary Card */}
        <section className="rounded-[22px] bg-[#FFFDF9] border border-[#DFD1C3] p-6 sm:p-7 shadow-[0_6px_20px_rgba(61,45,39,0.06)] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F6DFD2] text-[#9E3F2B] text-xs font-bold">
                <Sparkles className="h-3.5 w-3.5" />
                Performance Report
              </span>
              <div className="flex items-baseline gap-2.5">
                <span className="text-4xl sm:text-5xl font-extrabold text-[#3D2D27]">
                  {result.accuracy}%
                </span>
                <span className="text-sm font-bold text-[#76645B]">
                  Score {result.score} / {result.maxScore}
                </span>
              </div>
              <p className="text-xs text-[#76645B] flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[#C85C3E]" />
                Time taken:{" "}
                <strong className="text-[#3D2D27]">{formatDuration(result.timeTakenSec)}</strong> of{" "}
                {result.durationMinutes}m allotted
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 shrink-0">
              <div className="rounded-2xl bg-[#DCEBDD] border border-[#BBD8BF] px-4 py-3 text-center">
                <div className="text-[11px] font-bold text-[#326B4A]">Correct</div>
                <div className="text-xl font-extrabold text-[#326B4A]">{result.correctCount}</div>
              </div>
              <div className="rounded-2xl bg-[#FDF2F0] border border-[#F0C8C2] px-4 py-3 text-center">
                <div className="text-[11px] font-bold text-[#B84F3D]">Wrong</div>
                <div className="text-xl font-extrabold text-[#B84F3D]">
                  {result.incorrectCount}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F8F0E7] border border-[#DFD1C3] px-4 py-3 text-center">
                <div className="text-[11px] font-bold text-[#76645B]">Skipped</div>
                <div className="text-xl font-extrabold text-[#3D2D27]">{result.skippedCount}</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#DFD1C3]/70">
            <div className="space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#8B786D]">
                By Subject
              </h3>
              <div className="space-y-2">
                {result.subjectBreakdown.map((sub) => {
                  const pct = sub.total > 0 ? Math.round((sub.correct / sub.total) * 100) : 0;
                  return (
                    <div
                      key={sub.subjectName}
                      className="rounded-2xl bg-[#FFF8EF] border border-[#DFD1C3]/80 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-[#3D2D27]">
                        <span>{sub.subjectName}</span>
                        <span className="text-[#C85C3E]">
                          {sub.correct}/{sub.total} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F1E8DE] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#C85C3E]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#8B786D]">
                By Difficulty
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {(["easy", "medium", "hard", "advanced"] as DifficultyKey[]).map((dk) => {
                  const stat = result.difficultyBreakdown?.[dk] ?? { total: 0, correct: 0 };
                  const pct = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
                  return (
                    <div
                      key={dk}
                      className="rounded-2xl bg-[#FFF8EF] border border-[#DFD1C3]/80 p-3 space-y-1"
                    >
                      <div className="text-[11px] font-bold capitalize text-[#76645B]">{dk}</div>
                      <div className="text-sm font-extrabold text-[#3D2D27]">
                        {stat.correct} / {stat.total}
                      </div>
                      <div className="text-[10px] font-semibold text-[#8B786D]">
                        {stat.total > 0 ? `${pct}% accuracy` : "Not included"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Detailed Question Review */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-display text-base sm:text-lg font-extrabold text-[#3D2D27]">
                Detailed Question Review &amp; Explanations
              </h2>
              <p className="text-xs text-[#76645B]">
                See every answer, what you selected, and save important questions
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(["all", "correct", "incorrect", "skipped"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterStatus(tab)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold capitalize transition-colors cursor-pointer ${
                    filterStatus === tab
                      ? "bg-[#C85C3E] text-[#FFF8EF]"
                      : "bg-[#FFFDF9] border border-[#DFD1C3] text-[#5E4B42] hover:border-[#C85C3E]"
                  }`}
                >
                  {tab}
                </button>
              ))}

              {result.subjectNames.length > 1 && (
                <select
                  value={filterSubject}
                  onChange={(e) => setFilterSubject(e.target.value)}
                  className="h-8 px-3 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#3D2D27]"
                >
                  <option value="__all__">All Subjects</option>
                  {result.subjectNames.map((sn) => (
                    <option key={sn} value={sn}>
                      {sn}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {filteredQuestions.map((q) => {
              const originalIndex = result.questions.indexOf(q);
              const pri = q.localized[primaryLang] ?? Object.values(q.localized)[0];
              const sec = secondaryLang ? q.localized[secondaryLang] : null;
              const isQSaved = savedQuestions.some(
                (item) => String(item.questionId) === String(q.id)
              );

              return (
                <article
                  key={`${q.id}-${originalIndex}`}
                  className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-4 shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DFD1C3]/70">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-1 rounded-xl bg-[#F8F0E7] text-[#3D2D27] text-xs font-extrabold">
                        Q{originalIndex + 1}
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-[#F6DFD2] text-[#9E3F2B] text-[11px] font-bold">
                        {q.subjectName}
                      </span>
                      <span className="text-[11px] font-medium text-[#76645B]">
                        {q.topicName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#FFF8EF] border border-[#DFD1C3] text-[10px] font-bold uppercase text-[#5E4B42]">
                        {q.difficulty}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {q.selectedIndex === null ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F8F0E7] text-[#76645B] text-xs font-bold">
                          <HelpCircle className="h-3.5 w-3.5" />
                          Not Answered
                        </span>
                      ) : q.isCorrect ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#DCEBDD] text-[#326B4A] text-xs font-bold">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Correct
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FDF2F0] text-[#B84F3D] text-xs font-bold">
                          <XCircle className="h-3.5 w-3.5" />
                          Incorrect
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleToggleQuestionSave(q)}
                        className={`px-3 py-1 rounded-full text-xs font-bold border flex items-center gap-1 cursor-pointer ${
                          isQSaved
                            ? "bg-[#F8E4C9] border-[#C78549] text-[#8D5822]"
                            : "bg-[#FFFDF9] border-[#DFD1C3] text-[#76645B] hover:text-[#3D2D27]"
                        }`}
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${isQSaved ? "fill-current" : ""}`} />
                        <span>{isQSaved ? "Saved" : "Save"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-sm font-semibold text-[#3D2D27] overflow-x-auto">
                      <MathText text={pri?.question} block />
                    </div>
                    {sec && sec.question && sec.question !== pri?.question && (
                      <div className="rounded-2xl bg-[#FFF8EF] border border-[#DFD1C3] p-3 text-xs sm:text-sm text-[#344F49] overflow-x-auto">
                        <span className="text-[10px] font-extrabold uppercase text-[#526F67] block mb-1">
                          {LANG_LABEL[secondaryLang!] || secondaryLang!.toUpperCase()}
                        </span>
                        <MathText text={sec.question} block />
                      </div>
                    )}
                  </div>

                  {q.imageUrl && (
                    <div className="flex justify-center">
                      <img
                        src={q.imageUrl}
                        alt="Diagram"
                        className="max-h-52 rounded-xl border border-[#DFD1C3]"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    {(pri?.options ?? []).map((optText, oIdx) => {
                      const letter = String.fromCharCode(65 + oIdx);
                      const isCorrectOpt = oIdx === q.correctIndex;
                      const isUserSelected = oIdx === q.selectedIndex;
                      const secOpt = sec?.options?.[oIdx];

                      let cardCls = "border-[#DFD1C3] bg-[#FFFDF9]";
                      if (isCorrectOpt) {
                        cardCls = "border-[#4F936C] bg-[#DCEBDD]/55";
                      } else if (isUserSelected && !isCorrectOpt) {
                        cardCls = "border-[#B84F3D] bg-[#FDF2F0]";
                      }

                      return (
                        <div
                          key={oIdx}
                          className={`rounded-2xl border-2 p-3 flex items-start justify-between gap-3 ${cardCls}`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`h-6 w-6 rounded-lg text-xs font-extrabold flex items-center justify-center shrink-0 ${
                                isCorrectOpt
                                  ? "bg-[#4F936C] text-white"
                                  : isUserSelected
                                  ? "bg-[#B84F3D] text-white"
                                  : "bg-[#F8F0E7] text-[#5E4B42]"
                              }`}
                            >
                              {letter}
                            </span>
                            <div className="min-w-0 space-y-1">
                              <div className="text-xs sm:text-sm font-semibold text-[#3D2D27]">
                                <MathText text={optText} />
                              </div>
                              {secOpt && secOpt !== optText && (
                                <div className="text-xs text-[#344F49]">
                                  <MathText text={secOpt} />
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isUserSelected && (
                              <span
                                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                  isCorrectOpt
                                    ? "bg-[#4F936C] text-white"
                                    : "bg-[#B84F3D] text-white"
                                }`}
                              >
                                Your Answer
                              </span>
                            )}
                            {isCorrectOpt && (
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#DCEBDD] text-[#326B4A]">
                                Correct Answer
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {(pri?.explanation || sec?.explanation) && (
                    <div className="rounded-2xl bg-[#FFF8EF] border border-[#DFD1C3] p-4 space-y-2">
                      <div className="text-xs font-extrabold text-[#C85C3E] uppercase tracking-wider">
                        Explanation
                      </div>
                      {pri?.explanation && (
                        <div className="text-xs sm:text-sm text-[#3D2D27] leading-relaxed overflow-x-auto">
                          <MathText text={pri.explanation} block />
                        </div>
                      )}
                      {sec?.explanation && sec.explanation !== pri?.explanation && (
                        <div className="pt-2 border-t border-[#DFD1C3] text-xs sm:text-sm text-[#344F49] leading-relaxed overflow-x-auto">
                          <MathText text={sec.explanation} block />
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
