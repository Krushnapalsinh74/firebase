import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  AlertCircle,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Flag,
  Languages,
  Loader2,
  Send,
  Type,
} from "lucide-react";
import {
  studentApi,
  type DifficultyKey,
  type ExamResultQuestionSnapshot,
  type QuestionVisitStatus,
} from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { MathText } from "@/components/MathText";

const LANG_LABEL: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  gu: "Gujarati",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  fr: "French",
  de: "German",
  es: "Spanish",
  ar: "Arabic",
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
  ur: "Urdu",
  pa: "Punjabi",
};

function formatTimer(totalSec: number) {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function LiveTestPage() {
  const [, setLocation] = useLocation();
  const {
    user,
    activeLiveTest,
    setActiveLiveTest,
    setActiveResult,
    prependHistory,
    savedQuestions,
    upsertOrRemoveSavedQuestion,
    textSize,
    setTextSize,
  } = useAppStore();

  const questions = activeLiveTest?.questions ?? [];
  const languages = activeLiveTest?.languages ?? ["en"];

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number | null>>({});
  const [statuses, setStatuses] = useState<Record<number, QuestionVisitStatus>>(() => {
    const init: Record<number, QuestionVisitStatus> = {};
    if (questions.length > 0) init[0] = "not_answered";
    return init;
  });
  const [secondsLeft, setSecondsLeft] = useState<number>(
    (activeLiveTest?.durationMinutes ?? 30) * 60
  );
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const paletteRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const startTimeRef = useRef<number>(Date.now());
  const hasAutoSubmittedRef = useRef(false);

  useEffect(() => {
    setStatuses((prev) => {
      const cur = prev[currentIndex];
      if (!cur || cur === "not_visited") {
        return { ...prev, [currentIndex]: "not_answered" };
      }
      return prev;
    });
    const el = paletteRefs.current[currentIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [currentIndex]);

  useEffect(() => {
    if (!activeLiveTest || submitting) return;
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          if (!hasAutoSubmittedRef.current) {
            hasAutoSubmittedRef.current = true;
            void handleFinalSubmit();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [activeLiveTest, submitting]);

  const countsSummary = useMemo(() => {
    let answered = 0;
    let notAnswered = 0;
    let doLater = 0;
    let notVisited = 0;
    for (let i = 0; i < questions.length; i++) {
      const st = statuses[i] ?? "not_visited";
      if (st === "answered") answered++;
      else if (st === "do_later") doLater++;
      else if (st === "not_answered") notAnswered++;
      else notVisited++;
    }
    return { answered, notAnswered, doLater, notVisited };
  }, [questions.length, statuses]);

  if (!activeLiveTest || questions.length === 0) {
    return (
      <div className="min-h-screen bg-[#F4EEE5] flex items-center justify-center p-5">
        <div className="max-w-md w-full bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-8 text-center space-y-4">
          <AlertCircle className="h-10 w-10 text-[#C78549] mx-auto" />
          <h2 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
            No active live test
          </h2>
          <p className="text-xs text-[#76645B]">Configure a new test from Home to begin.</p>
          <button
            type="button"
            onClick={() => setLocation("/")}
            className="px-5 py-2.5 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold cursor-pointer"
          >
            Go to Home
          </button>
        </div>
      </div>
    );
  }

  const currentQ = questions[currentIndex]!;
  const currentSelected = answers[currentIndex] ?? null;
  const currentStatus = statuses[currentIndex] ?? "not_answered";

  const isSaved = savedQuestions.some((s) => String(s.questionId) === String(currentQ.id));

  const handleSelectOption = (optIdx: number) => {
    setAnswers((prev) => ({ ...prev, [currentIndex]: optIdx }));
    setStatuses((prev) => ({
      ...prev,
      [currentIndex]: prev[currentIndex] === "do_later" ? "do_later" : "answered",
    }));
  };

  const handleClearResponse = () => {
    setAnswers((prev) => ({ ...prev, [currentIndex]: null }));
    setStatuses((prev) => ({
      ...prev,
      [currentIndex]: prev[currentIndex] === "do_later" ? "do_later" : "not_answered",
    }));
  };

  const handleToggleDoLater = () => {
    setStatuses((prev) => {
      const cur = prev[currentIndex];
      if (cur === "do_later") {
        return {
          ...prev,
          [currentIndex]: answers[currentIndex] != null ? "answered" : "not_answered",
        };
      }
      return { ...prev, [currentIndex]: "do_later" };
    });
  };

  const handleToggleBookmark = async () => {
    try {
      const res = await studentApi.toggleSavedQuestion(currentQ);
      upsertOrRemoveSavedQuestion(res.saved, res.questionId, res.record);
    } catch {
      // ignore
    }
  };

  const handleFinalSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitModalOpen(false);

    const totalSecAllotted = activeLiveTest.durationMinutes * 60;
    const elapsedSec = Math.min(
      totalSecAllotted,
      Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000))
    );

    let score = 0;
    let maxScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let skippedCount = 0;

    const subjectStatsMap = new Map<
      string,
      { subjectName: string; total: number; correct: number; incorrect: number; skipped: number }
    >();

    const diffStats: Record<DifficultyKey, { total: number; correct: number }> = {
      easy: { total: 0, correct: 0 },
      medium: { total: 0, correct: 0 },
      hard: { total: 0, correct: 0 },
      advanced: { total: 0, correct: 0 },
    };

    const snapshots: ExamResultQuestionSnapshot[] = questions.map((q, idx) => {
      const sel = answers[idx] ?? null;
      const st = statuses[idx] ?? "not_visited";
      const isCorrect = sel !== null && sel === q.correctIndex;
      const marks = Number(q.marks || 1);
      maxScore += marks;
      if (sel === null) skippedCount++;
      else if (isCorrect) {
        correctCount++;
        score += marks;
      } else {
        incorrectCount++;
      }

      const subKey = q.subjectName || "Subject";
      const subRow = subjectStatsMap.get(subKey) ?? {
        subjectName: subKey,
        total: 0,
        correct: 0,
        incorrect: 0,
        skipped: 0,
      };
      subRow.total++;
      if (sel === null) subRow.skipped++;
      else if (isCorrect) subRow.correct++;
      else subRow.incorrect++;
      subjectStatsMap.set(subKey, subRow);

      const dk = q.difficulty || "medium";
      if (diffStats[dk]) {
        diffStats[dk].total++;
        if (isCorrect) diffStats[dk].correct++;
      }

      return { ...q, selectedIndex: sel, status: st, isCorrect };
    });

    const accuracy =
      questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 0;
    const subjectNames = Array.from(subjectStatsMap.keys());
    const title =
      subjectNames.length === 1
        ? `${subjectNames[0]} Live Test`
        : `${subjectNames.slice(0, 2).join(" & ")}${
            subjectNames.length > 2 ? ` +${subjectNames.length - 2}` : ""
          } Test`;

    const payload = {
      testId: activeLiveTest.testId,
      title,
      boardId: user?.boardId ?? null,
      standardId: user?.standardId ?? null,
      subjectNames,
      mode: activeLiveTest.mode ?? ("random" as const),
      languages,
      durationMinutes: activeLiveTest.durationMinutes,
      timeTakenSec: elapsedSec,
      score,
      maxScore,
      correctCount,
      incorrectCount,
      skippedCount,
      totalQuestions: questions.length,
      accuracy,
      subjectBreakdown: Array.from(subjectStatsMap.values()),
      difficultyBreakdown: diffStats,
      questions: snapshots,
      isSaved: false,
    };

    try {
      const savedRecord = await studentApi.saveTestHistory(payload);
      prependHistory(savedRecord);
      setActiveResult(savedRecord);
    } catch {
      const fallbackRecord = {
        ...payload,
        id: `local_${Date.now()}`,
        createdAt: new Date().toISOString(),
      };
      prependHistory(fallbackRecord);
      setActiveResult(fallbackRecord);
    } finally {
      setActiveLiveTest(null);
      setSubmitting(false);
      setLocation("/result");
    }
  };

  const primaryLang = languages[0] || "en";
  const secondaryLang = languages[1] || null;
  const primaryContent = currentQ.localized[primaryLang] ?? Object.values(currentQ.localized)[0];
  const secondaryContent = secondaryLang ? currentQ.localized[secondaryLang] : null;
  const optionsList = primaryContent?.options ?? [];

  const textCls =
    textSize === "large"
      ? "text-[15px] sm:text-base leading-relaxed"
      : "text-sm leading-relaxed";

  return (
    <div className="h-screen flex flex-col bg-[#F4EEE5] text-[#3D2D27] overflow-hidden">
      {/* 1. Pinned Top Exam Bar */}
      <header className="shrink-0 bg-[#FFFDF9] border-b border-[#DFD1C3] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="px-2.5 py-1 rounded-xl bg-[#F6DFD2] text-[#9E3F2B] text-xs font-extrabold shrink-0">
            Q {currentIndex + 1} / {questions.length}
          </div>
          <div className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-[#76645B] truncate">
            <span className="truncate">{currentQ.subjectName}</span>
            <span>•</span>
            <span className="truncate text-[#8B786D]">{currentQ.topicName}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTextSize(textSize === "normal" ? "large" : "normal")}
            title="Toggle text size"
            className="h-8 px-2.5 rounded-xl bg-[#F8F0E7] border border-[#DFD1C3] text-[#5E4B42] text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Type className="h-3.5 w-3.5" />
            <span>{textSize === "large" ? "A+" : "A"}</span>
          </button>

          <div
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border ${
              secondsLeft <= 60
                ? "bg-[#FDF2F0] text-[#B84F3D] border-[#E6BFAE] animate-pulse"
                : secondsLeft <= 300
                ? "bg-[#F8E4C9] text-[#8D5822] border-[#E8CAA1]"
                : "bg-[#FFF8EF] text-[#3D2D27] border-[#DFD1C3]"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span className="tabular-nums">{formatTimer(secondsLeft)}</span>
          </div>

          <button
            type="button"
            onClick={() => setSubmitModalOpen(true)}
            disabled={submitting}
            className="px-3.5 py-1.5 rounded-xl bg-[#4F936C] hover:bg-[#417D5B] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Submit</span>
          </button>
        </div>
      </header>

      {/* 2. Pinned Horizontal Scrollable Question Palette Boxes */}
      <div className="shrink-0 bg-[#FFFDF9]/95 border-b border-[#DFD1C3] px-3 sm:px-6 py-2.5 space-y-2 z-10">
        <div className="flex items-center gap-2 overflow-x-auto palette-scroll pb-1">
          {questions.map((q, idx) => {
            const st = statuses[idx] ?? "not_visited";
            const hasAns = answers[idx] != null;
            const isActive = idx === currentIndex;

            let boxCls = "bg-white border-[#DFD1C3] text-[#8B786D]"; // not_visited (empty)
            if (st === "answered") {
              boxCls = "bg-[#4F936C] border-[#4F936C] text-white";
            } else if (st === "not_answered") {
              boxCls = "bg-[#B84F3D] border-[#B84F3D] text-white";
            } else if (st === "do_later") {
              boxCls = "bg-[#F59E0B] border-[#D97706] text-[#3D2D27]";
            }

            return (
              <button
                key={`${q.id}-${idx}`}
                ref={(el) => {
                  paletteRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                className={`relative h-8 min-w-[34px] px-2 rounded-xl border text-xs font-extrabold flex items-center justify-center shrink-0 transition-all cursor-pointer ${boxCls} ${
                  isActive ? "ring-2 ring-[#C85C3E] ring-offset-2 scale-105" : "hover:opacity-90"
                }`}
              >
                {idx + 1}
                {st === "do_later" && hasAns && (
                  <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-[#4F936C] border border-white" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-semibold text-[#76645B]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#4F936C] inline-block" />
            Answered ({countsSummary.answered})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#B84F3D] inline-block" />
            Not Answered ({countsSummary.notAnswered})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#F59E0B] inline-block" />
            Do Later ({countsSummary.doLater})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-white border border-[#DFD1C3] inline-block" />
            Not Visited ({countsSummary.notVisited})
          </span>
        </div>
      </div>

      {/* 3. Scrollable Main Bilingual Question Viewport */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5">
        <div className="max-w-5xl mx-auto space-y-4 pb-6">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-1 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-[11px] font-bold text-[#3D2D27]">
                {currentQ.subjectName}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-[11px] font-medium text-[#76645B]">
                {currentQ.topicName}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#F6DFD2] text-[#9E3F2B] text-[11px] font-bold capitalize">
                {currentQ.difficulty}
              </span>
              {languages.length === 2 && (
                <span className="px-2.5 py-1 rounded-full bg-[#DCEBDD] text-[#326B4A] text-[11px] font-bold inline-flex items-center gap-1">
                  <Languages className="h-3 w-3" />
                  {LANG_LABEL[primaryLang] || primaryLang.toUpperCase()} +{" "}
                  {LANG_LABEL[secondaryLang!] || secondaryLang!.toUpperCase()}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleBookmark}
              className={`px-3 py-1 rounded-full text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                isSaved
                  ? "bg-[#F8E4C9] border-[#C78549] text-[#8D5822]"
                  : "bg-[#FFFDF9] border-[#DFD1C3] text-[#76645B] hover:text-[#3D2D27]"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isSaved ? "fill-current" : ""}`} />
              <span>{isSaved ? "Saved" : "Save"}</span>
            </button>
          </div>

          <div
            className={`grid gap-3 ${
              secondaryContent ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
            }`}
          >
            <div className="bg-[#FFFDF9] rounded-[20px] border border-[#DFD1C3] p-4 sm:p-5 shadow-2xs space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#F6DFD2] text-[#9E3F2B]">
                  {LANG_LABEL[primaryLang] || primaryLang.toUpperCase()}
                </span>
                <span className="text-[11px] font-bold text-[#8B786D]">
                  +{currentQ.marks} Mark{currentQ.marks > 1 ? "s" : ""}
                </span>
              </div>
              <div className={`text-[#3D2D27] font-medium overflow-x-auto ${textCls}`}>
                <MathText text={primaryContent?.question} block />
              </div>
            </div>

            {secondaryContent && (
              <div className="bg-[#FFF8EF] rounded-[20px] border border-[#DFD1C3] p-4 sm:p-5 shadow-2xs space-y-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#DCEBDD] text-[#326B4A]">
                    {LANG_LABEL[secondaryLang!] || secondaryLang!.toUpperCase()}
                  </span>
                  {secondaryContent.isFallback && (
                    <span className="text-[10px] font-semibold text-[#C78549]">
                      Translation pending — showing default
                    </span>
                  )}
                </div>
                <div className={`text-[#3D2D27] font-medium overflow-x-auto ${textCls}`}>
                  <MathText text={secondaryContent.question} block />
                </div>
              </div>
            )}
          </div>

          {currentQ.imageUrl && (
            <div className="bg-[#FFFDF9] rounded-[20px] border border-[#DFD1C3] p-4 flex justify-center">
              <img
                src={currentQ.imageUrl}
                alt="Question diagram"
                className="max-h-60 w-auto object-contain rounded-xl"
              />
            </div>
          )}

          <div className="space-y-2.5">
            {optionsList.map((optText, optIdx) => {
              const letter = String.fromCharCode(65 + optIdx);
              const isSelected = currentSelected === optIdx;
              const secOptText = secondaryContent?.options?.[optIdx];
              const showDualOption =
                Boolean(secondaryContent) &&
                Boolean(secOptText) &&
                secOptText !== optText;

              return (
                <button
                  key={optIdx}
                  type="button"
                  onClick={() => handleSelectOption(optIdx)}
                  className={`w-full text-left rounded-[16px] border-2 p-3.5 sm:p-4 transition-all flex items-start gap-3 cursor-pointer ${
                    isSelected
                      ? "border-[#C85C3E] bg-[#FFF5EE]"
                      : "border-[#DFD1C3] bg-[#FFFDF9] hover:border-[#DDA07A]"
                  }`}
                >
                  <span
                    className={`h-7 w-7 rounded-xl text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                      isSelected
                        ? "bg-[#C85C3E] text-white"
                        : "bg-[#F8F0E7] text-[#5E4B42]"
                    }`}
                  >
                    {letter}
                  </span>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className={`font-semibold text-[#3D2D27] overflow-x-auto ${textCls}`}>
                      <MathText text={optText} />
                    </div>
                    {showDualOption && (
                      <div className="pt-1 border-t border-[#DFD1C3]/60 text-xs sm:text-sm text-[#344F49] font-medium overflow-x-auto">
                        <MathText text={secOptText} />
                      </div>
                    )}
                  </div>

                  {isSelected && (
                    <span className="h-6 w-6 rounded-full bg-[#C85C3E] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </main>

      {/* 4. Pinned Bottom Controls */}
      <footer className="shrink-0 bg-[#FFFDF9] border-t border-[#DFD1C3] px-3 sm:px-6 py-3 z-20">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              className="px-3.5 py-2.5 rounded-xl bg-[#F8F0E7] hover:bg-[#F1E8DE] text-[#5E4B42] text-xs font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Previous</span>
            </button>

            <button
              type="button"
              onClick={handleToggleDoLater}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                currentStatus === "do_later"
                  ? "bg-[#F59E0B] border-[#D97706] text-[#3D2D27]"
                  : "bg-[#F8E4C9] border-[#E8CAA1] text-[#8D5822]"
              }`}
            >
              <Flag className="h-3.5 w-3.5" />
              <span>{currentStatus === "do_later" ? "Marked Later" : "Do Later"}</span>
            </button>

            <button
              type="button"
              disabled={currentSelected === null}
              onClick={handleClearResponse}
              className="px-3 py-2.5 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-[#76645B] hover:bg-[#F8F0E7] text-xs font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          </div>

          {currentIndex < questions.length - 1 ? (
            <button
              type="button"
              onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
              className="px-5 py-2.5 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-xs sm:text-sm font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSubmitModalOpen(true)}
              className="px-5 py-2.5 rounded-xl bg-[#4F936C] hover:bg-[#417D5B] text-white text-xs sm:text-sm font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Send className="h-4 w-4" />
              <span>Finish Test</span>
            </button>
          )}
        </div>
      </footer>

      {/* Submit Confirmation Modal */}
      {submitModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#3D2D27]/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#FFFDF9] rounded-[24px] border border-[#DFD1C3] p-6 space-y-5 shadow-2xl animate-float-up">
            <div className="space-y-1">
              <h3 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
                Submit Live Test?
              </h3>
              <p className="text-xs text-[#76645B]">
                Review your question status summary before finalizing your result.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl bg-[#DCEBDD] border border-[#BBD8BF] p-3">
                <div className="text-[11px] font-bold text-[#326B4A]">Answered</div>
                <div className="text-xl font-extrabold text-[#326B4A]">
                  {countsSummary.answered}
                </div>
              </div>
              <div className="rounded-2xl bg-[#FDF2F0] border border-[#F0C8C2] p-3">
                <div className="text-[11px] font-bold text-[#B84F3D]">Not Answered</div>
                <div className="text-xl font-extrabold text-[#B84F3D]">
                  {countsSummary.notAnswered}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F8E4C9] border border-[#E8CAA1] p-3">
                <div className="text-[11px] font-bold text-[#8D5822]">Do Later</div>
                <div className="text-xl font-extrabold text-[#8D5822]">
                  {countsSummary.doLater}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F8F0E7] border border-[#DFD1C3] p-3">
                <div className="text-[11px] font-bold text-[#76645B]">Not Visited</div>
                <div className="text-xl font-extrabold text-[#3D2D27]">
                  {countsSummary.notVisited}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-[#F8F0E7] text-[#5E4B42] text-xs font-bold cursor-pointer"
              >
                Continue Test
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinalSubmit()}
                className="px-5 py-2.5 rounded-xl bg-[#4F936C] hover:bg-[#417D5B] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Submit &amp; View Result</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
