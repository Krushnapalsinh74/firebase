import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Globe,
  Loader2,
  Minus,
  Play,
  Plus,
  Shuffle,
  Sliders,
} from "lucide-react";
import {
  studentApi,
  type DifficultyKey,
  type PoolSubjectSummary,
} from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

const DIFF_META: Array<{
  key: DifficultyKey;
  label: string;
  badgeCls: string;
}> = [
  {
    key: "easy",
    label: "Easy",
    badgeCls: "bg-[#DCEBDD] text-[#326B4A] border-[#BBD8BF]",
  },
  {
    key: "medium",
    label: "Medium",
    badgeCls: "bg-[#F8E4C9] text-[#8D5822] border-[#E8CAA1]",
  },
  {
    key: "hard",
    label: "Hard",
    badgeCls: "bg-[#F6DFD2] text-[#9E3F2B] border-[#E6BFAE]",
  },
  {
    key: "advanced",
    label: "Advanced",
    badgeCls: "bg-[#ECE3F3] text-[#5C3D7A] border-[#D7C4E6]",
  },
];

interface ManualTopicAlloc {
  totalCount: number;
  useDiffSplit: boolean;
  byDifficulty: Record<DifficultyKey, number>;
}

interface ManualSubjectConfig {
  totalCount: number;
  useDiffSplit: boolean;
  byDifficulty: Record<DifficultyKey, number>;
  topicsExpanded: boolean;
  topics: Record<number, ManualTopicAlloc>;
}

function zeroDiff(): Record<DifficultyKey, number> {
  return { easy: 0, medium: 0, hard: 0, advanced: 0 };
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : 0));
}

export function LiveTestConfigPage() {
  const [, setLocation] = useLocation();
  const { user, selectedSubjectIds, selectedTopicIds, setActiveLiveTest } = useAppStore();

  const [mode, setMode] = useState<"random" | "manual">("random");
  const [randomCounts, setRandomCounts] = useState<Record<DifficultyKey, number>>(zeroDiff());
  const [manualBySubject, setManualBySubject] = useState<Record<number, ManualSubjectConfig>>({});
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(["en"]);
  const [langNotice, setLangNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: pool, isLoading } = useQuery({
    queryKey: [
      "student-pool-summary",
      user?.boardId,
      user?.standardId,
      selectedSubjectIds.join(","),
      selectedTopicIds.join(","),
    ],
    queryFn: () =>
      studentApi.getTestPoolSummary({
        boardId: user?.boardId,
        standardId: user?.standardId,
        subjectIds: selectedSubjectIds,
        topicIds: selectedTopicIds,
      }),
    enabled: selectedSubjectIds.length > 0,
  });

  useEffect(() => {
    if (!pool) return;
    setRandomCounts((prev) => {
      const existingSum = prev.easy + prev.medium + prev.hard + prev.advanced;
      if (existingSum > 0) return prev;
      return {
        easy: Math.min(5, pool.byDifficulty.easy),
        medium: Math.min(5, pool.byDifficulty.medium),
        hard: Math.min(5, pool.byDifficulty.hard),
        advanced: Math.min(5, pool.byDifficulty.advanced),
      };
    });

    setManualBySubject((prev) => {
      const next: Record<number, ManualSubjectConfig> = { ...prev };
      pool.subjects.forEach((sub) => {
        if (!next[sub.subjectId]) {
          const initialTopics: Record<number, ManualTopicAlloc> = {};
          sub.topics.forEach((t) => {
            initialTopics[t.topicId] = {
              totalCount: 0,
              useDiffSplit: false,
              byDifficulty: zeroDiff(),
            };
          });
          next[sub.subjectId] = {
            totalCount: Math.min(10, sub.totalAvailable),
            useDiffSplit: false,
            byDifficulty: zeroDiff(),
            topicsExpanded: false,
            topics: initialTopics,
          };
        }
      });
      return next;
    });

    if (pool.availableLanguages.length > 0) {
      setSelectedLanguages((prev) => {
        const valid = prev.filter((c) => pool.availableLanguages.some((l) => l.code === c));
        return valid.length > 0 ? valid.slice(0, 2) : [pool.availableLanguages[0]!.code];
      });
    }
  }, [pool]);

  const randomTotal =
    randomCounts.easy + randomCounts.medium + randomCounts.hard + randomCounts.advanced;

  const manualTotal = useMemo(() => {
    if (!pool) return 0;
    return pool.subjects.reduce((sum, sub) => {
      const cfg = manualBySubject[sub.subjectId];
      if (!cfg) return sum;
      return (
        sum +
        (cfg.useDiffSplit
          ? cfg.byDifficulty.easy +
            cfg.byDifficulty.medium +
            cfg.byDifficulty.hard +
            cfg.byDifficulty.advanced
          : cfg.totalCount)
      );
    }, 0);
  }, [pool, manualBySubject]);

  const totalQuestionsToGenerate = mode === "random" ? randomTotal : manualTotal;

  const updateRandomDiff = (diff: DifficultyKey, val: number) => {
    const maxVal = pool?.byDifficulty[diff] ?? 0;
    setRandomCounts((prev) => ({ ...prev, [diff]: clamp(val, 0, maxVal) }));
  };

  const updateManualSubject = (
    sub: PoolSubjectSummary,
    updater: (prev: ManualSubjectConfig) => ManualSubjectConfig
  ) => {
    setManualBySubject((prev) => {
      const cur = prev[sub.subjectId] ?? {
        totalCount: 0,
        useDiffSplit: false,
        byDifficulty: zeroDiff(),
        topicsExpanded: false,
        topics: {},
      };
      return { ...prev, [sub.subjectId]: updater(cur) };
    });
  };

  const getSubjectPinnedTopicTotal = (cfg: ManualSubjectConfig) => {
    return Object.values(cfg.topics).reduce((sum, t) => {
      const tCount = t.useDiffSplit
        ? t.byDifficulty.easy + t.byDifficulty.medium + t.byDifficulty.hard + t.byDifficulty.advanced
        : t.totalCount;
      return sum + tCount;
    }, 0);
  };

  const toggleLanguage = (code: string) => {
    setLangNotice(null);
    setSelectedLanguages((prev) => {
      if (prev.includes(code)) {
        if (prev.length === 1) {
          setLangNotice("At least 1 language must stay selected.");
          return prev;
        }
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 2) {
        setLangNotice("Maximum 2 languages can be selected at once. Deselect one to switch.");
        return prev;
      }
      return [...prev, code];
    });
  };

  const handleStartTest = async () => {
    if (!pool || totalQuestionsToGenerate <= 0) {
      setError("Please select at least 1 question to start the test.");
      return;
    }
    if (selectedLanguages.length === 0) {
      setError("Please choose at least 1 language.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const manualSubjects = pool.subjects.map((sub) => {
        const cfg = manualBySubject[sub.subjectId];
        if (!cfg) return { subjectId: sub.subjectId, totalCount: 0 };

        const topicAllocations = sub.topics
          .map((t) => {
            const ta = cfg.topics[t.topicId];
            if (!ta) return null;
            if (ta.useDiffSplit) {
              const sum =
                ta.byDifficulty.easy +
                ta.byDifficulty.medium +
                ta.byDifficulty.hard +
                ta.byDifficulty.advanced;
              if (sum <= 0) return null;
              return { topicId: t.topicId, totalCount: sum, byDifficulty: ta.byDifficulty };
            }
            if (ta.totalCount > 0) {
              return { topicId: t.topicId, totalCount: ta.totalCount };
            }
            return null;
          })
          .filter(Boolean) as Array<{
          topicId: number;
          totalCount?: number;
          byDifficulty?: Partial<Record<DifficultyKey, number>>;
        }>;

        const targetTotal = cfg.useDiffSplit
          ? cfg.byDifficulty.easy +
            cfg.byDifficulty.medium +
            cfg.byDifficulty.hard +
            cfg.byDifficulty.advanced
          : cfg.totalCount;

        return {
          subjectId: sub.subjectId,
          totalCount: targetTotal,
          byDifficulty: cfg.useDiffSplit ? cfg.byDifficulty : undefined,
          topicAllocations,
        };
      });

      const generated = await studentApi.generateLiveTest({
        boardId: user?.boardId,
        standardId: user?.standardId,
        subjectIds: selectedSubjectIds,
        topicIds: selectedTopicIds,
        mode,
        randomConfig: mode === "random" ? randomCounts : undefined,
        manualConfig: mode === "manual" ? { subjects: manualSubjects } : undefined,
        languages: selectedLanguages,
        durationMinutes: Math.max(1, durationMinutes),
      });

      if (!generated.questions || generated.questions.length === 0) {
        throw new Error("No questions matched your criteria. Try adjusting counts.");
      }

      setActiveLiveTest({ ...generated, mode });
      setLocation("/live-test");
    } catch (err: any) {
      setError(err?.message || "Failed to generate live test.");
    } finally {
      setStarting(false);
    }
  };

  if (selectedSubjectIds.length === 0) {
    return (
      <div className="min-h-screen bg-[#F4EEE5] pb-28 px-4 pt-8 flex items-center justify-center">
        <div className="max-w-md w-full bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-8 text-center space-y-4">
          <BookOpen className="h-10 w-10 text-[#C85C3E] mx-auto" />
          <h2 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
            Select subjects first
          </h2>
          <p className="text-xs text-[#76645B]">Head back to Home to pick subjects for your test.</p>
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

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-44">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setLocation(selectedTopicIds.length > 0 ? "/topics" : "/")}
              className="h-10 w-10 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <h1 className="font-serif-display text-lg sm:text-xl font-extrabold text-[#3D2D27]">
                Live Test Setup
              </h1>
              <p className="text-xs text-[#76645B]">
                Customize difficulty levels, topic weights, duration &amp; languages
              </p>
            </div>
          </div>

          {pool && (
            <div className="px-3.5 py-1.5 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#5E4B42] shrink-0">
              Pool: <span className="text-[#C85C3E]">{pool.totalAvailable}</span> Qs
            </div>
          )}
        </header>

        {isLoading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#8B786D]">
            <Loader2 className="h-7 w-7 animate-spin text-[#C85C3E]" />
            <span className="text-xs font-semibold">Checking available questions &amp; languages...</span>
          </div>
        ) : !pool || pool.totalAvailable === 0 ? (
          <div className="rounded-[22px] bg-[#FFFDF9] border border-dashed border-[#DFD1C3] p-10 text-center space-y-3">
            <h3 className="text-base font-extrabold text-[#3D2D27]">
              No playable MCQ questions available
            </h3>
            <p className="text-xs text-[#76645B] max-w-md mx-auto">
              There are no multiple-choice questions matching your selection yet. Try selecting additional topics or subjects.
            </p>
            <button
              type="button"
              onClick={() => setLocation("/")}
              className="px-5 py-2.5 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold cursor-pointer"
            >
              Back to Subjects
            </button>
          </div>
        ) : (
          <>
            {/* Mode Switcher */}
            <div className="bg-[#FFFDF9] rounded-[20px] p-1.5 border border-[#DFD1C3] grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setMode("random")}
                className={`py-3 px-4 rounded-[14px] text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  mode === "random"
                    ? "bg-[#C85C3E] text-[#FFF8EF] shadow-xs"
                    : "text-[#76645B] hover:bg-[#F8F0E7]"
                }`}
              >
                <Shuffle className="h-4 w-4" />
                <span>Random Mode (By Level)</span>
              </button>

              <button
                type="button"
                onClick={() => setMode("manual")}
                className={`py-3 px-4 rounded-[14px] text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  mode === "manual"
                    ? "bg-[#C85C3E] text-[#FFF8EF] shadow-xs"
                    : "text-[#76645B] hover:bg-[#F8F0E7]"
                }`}
              >
                <Sliders className="h-4 w-4" />
                <span>Manual Mode (Custom)</span>
              </button>
            </div>

            {/* RANDOM MODE */}
            {mode === "random" && (
              <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-5 shadow-[0_3px_12px_rgba(61,45,39,0.05)]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-[#3D2D27]">
                      Questions by Difficulty Level
                    </h2>
                    <p className="text-xs text-[#76645B]">
                      Pick how many questions you want from Easy, Medium, Hard &amp; Advanced
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRandomCounts({
                          easy: Math.min(10, pool.byDifficulty.easy),
                          medium: Math.min(10, pool.byDifficulty.medium),
                          hard: Math.min(10, pool.byDifficulty.hard),
                          advanced: Math.min(10, pool.byDifficulty.advanced),
                        })
                      }
                      className="text-[11px] font-bold px-3 py-1.5 rounded-xl bg-[#FFF5EE] border border-[#F0D8C9] text-[#C85C3E] cursor-pointer"
                    >
                      Up to 10 each
                    </button>
                    <button
                      type="button"
                      onClick={() => setRandomCounts(zeroDiff())}
                      className="text-[11px] font-bold px-3 py-1.5 rounded-xl bg-[#F8F0E7] text-[#5E4B42] cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {DIFF_META.map((d) => {
                    const avail = pool.byDifficulty[d.key];
                    const val = randomCounts[d.key];
                    return (
                      <div
                        key={d.key}
                        className="rounded-2xl border border-[#DFD1C3] bg-[#FFF8EF]/60 p-4 flex items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold border ${d.badgeCls}`}
                          >
                            {d.label}
                          </span>
                          <div className="text-xs text-[#76645B] font-medium">
                            Available: <strong className="text-[#3D2D27]">{avail}</strong>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateRandomDiff(d.key, val - 1)}
                            disabled={val <= 0}
                            className="h-9 w-9 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#5E4B42] disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={avail}
                            value={val}
                            onChange={(e) => updateRandomDiff(d.key, Number(e.target.value))}
                            className="w-14 h-9 text-center rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-sm font-extrabold text-[#3D2D27]"
                          />
                          <button
                            type="button"
                            onClick={() => updateRandomDiff(d.key, val + 1)}
                            disabled={val >= avail}
                            className="h-9 w-9 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#5E4B42] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* MANUAL MODE */}
            {mode === "manual" && (
              <section className="space-y-4">
                {pool.subjects.map((sub) => {
                  const cfg = manualBySubject[sub.subjectId] ?? {
                    totalCount: 0,
                    useDiffSplit: false,
                    byDifficulty: zeroDiff(),
                    topicsExpanded: false,
                    topics: {},
                  };
                  const subTargetTotal = cfg.useDiffSplit
                    ? cfg.byDifficulty.easy +
                      cfg.byDifficulty.medium +
                      cfg.byDifficulty.hard +
                      cfg.byDifficulty.advanced
                    : cfg.totalCount;
                  const pinnedTopicSum = getSubjectPinnedTopicTotal(cfg);

                  return (
                    <div
                      key={sub.subjectId}
                      className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-4 shadow-[0_3px_12px_rgba(61,45,39,0.05)]"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-[#DFD1C3]/70">
                        <div className="space-y-1">
                          <h3 className="text-base font-extrabold text-[#3D2D27]">
                            {sub.subjectName}
                          </h3>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#76645B]">
                            <span>Available: {sub.totalAvailable}</span>
                            <span>•</span>
                            <span className="text-[#326B4A] font-bold">
                              Easy {sub.byDifficulty.easy}
                            </span>
                            <span className="text-[#8D5822] font-bold">
                              Med {sub.byDifficulty.medium}
                            </span>
                            <span className="text-[#9E3F2B] font-bold">
                              Hard {sub.byDifficulty.hard}
                            </span>
                            <span className="text-[#5C3D7A] font-bold">
                              Adv {sub.byDifficulty.advanced}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold text-[#5E4B42]">Questions:</span>
                          <button
                            type="button"
                            disabled={cfg.useDiffSplit || cfg.totalCount <= 0}
                            onClick={() =>
                              updateManualSubject(sub, (prev) => ({
                                ...prev,
                                totalCount: clamp(
                                  prev.totalCount - 1,
                                  pinnedTopicSum,
                                  sub.totalAvailable
                                ),
                              }))
                            }
                            className="h-9 w-9 rounded-xl bg-[#F8F0E7] border border-[#DFD1C3] flex items-center justify-center text-[#5E4B42] disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min={pinnedTopicSum}
                            max={sub.totalAvailable}
                            disabled={cfg.useDiffSplit}
                            value={subTargetTotal}
                            onChange={(e) =>
                              updateManualSubject(sub, (prev) => ({
                                ...prev,
                                totalCount: clamp(
                                  Number(e.target.value),
                                  pinnedTopicSum,
                                  sub.totalAvailable
                                ),
                              }))
                            }
                            className="w-16 h-9 text-center rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-sm font-extrabold text-[#3D2D27] disabled:bg-[#F8F0E7]"
                          />
                          <button
                            type="button"
                            disabled={cfg.useDiffSplit || cfg.totalCount >= sub.totalAvailable}
                            onClick={() =>
                              updateManualSubject(sub, (prev) => ({
                                ...prev,
                                totalCount: clamp(
                                  prev.totalCount + 1,
                                  pinnedTopicSum,
                                  sub.totalAvailable
                                ),
                              }))
                            }
                            className="h-9 w-9 rounded-xl bg-[#F8F0E7] border border-[#DFD1C3] flex items-center justify-center text-[#5E4B42] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Optional Subject Difficulty Split */}
                      <div className="space-y-2.5">
                        <label className="inline-flex items-center gap-2 text-xs font-bold text-[#5E4B42] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfg.useDiffSplit}
                            onChange={(e) =>
                              updateManualSubject(sub, (prev) => {
                                const checked = e.target.checked;
                                if (
                                  checked &&
                                  prev.byDifficulty.easy +
                                    prev.byDifficulty.medium +
                                    prev.byDifficulty.hard +
                                    prev.byDifficulty.advanced ===
                                    0
                                ) {
                                  let rem = prev.totalCount;
                                  const nextD = zeroDiff();
                                  (["easy", "medium", "hard", "advanced"] as DifficultyKey[]).forEach(
                                    (dk) => {
                                      const take = Math.min(rem, sub.byDifficulty[dk]);
                                      nextD[dk] = take;
                                      rem -= take;
                                    }
                                  );
                                  return { ...prev, useDiffSplit: true, byDifficulty: nextD };
                                }
                                return {
                                  ...prev,
                                  useDiffSplit: checked,
                                  totalCount: checked
                                    ? prev.totalCount
                                    : prev.byDifficulty.easy +
                                      prev.byDifficulty.medium +
                                      prev.byDifficulty.hard +
                                      prev.byDifficulty.advanced,
                                };
                              })
                            }
                            className="rounded border-[#DFD1C3] accent-[#C85C3E]"
                          />
                          <span>Customize Difficulty Split for {sub.subjectName} (Optional)</span>
                        </label>

                        {cfg.useDiffSplit && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                            {DIFF_META.map((d) => {
                              const avail = sub.byDifficulty[d.key];
                              const minPinnedForDiff = Object.values(cfg.topics).reduce(
                                (s, t) => s + (t.useDiffSplit ? t.byDifficulty[d.key] : 0),
                                0
                              );
                              return (
                                <div
                                  key={d.key}
                                  className="rounded-2xl border border-[#DFD1C3] bg-[#FFF8EF] p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="font-bold text-[#3D2D27]">{d.label}</span>
                                    <span className="text-[#8B786D]">/{avail}</span>
                                  </div>
                                  <input
                                    type="number"
                                    min={minPinnedForDiff}
                                    max={avail}
                                    value={cfg.byDifficulty[d.key]}
                                    onChange={(e) =>
                                      updateManualSubject(sub, (prev) => ({
                                        ...prev,
                                        byDifficulty: {
                                          ...prev.byDifficulty,
                                          [d.key]: clamp(
                                            Number(e.target.value),
                                            minPinnedForDiff,
                                            avail
                                          ),
                                        },
                                      }))
                                    }
                                    className="w-full h-8 text-center rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-extrabold text-[#3D2D27]"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Optional Topics Dropdown */}
                      {sub.topics.length > 0 && (
                        <div className="rounded-2xl border border-[#DFD1C3] bg-[#F8F0E7]/60 overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              updateManualSubject(sub, (prev) => ({
                                ...prev,
                                topicsExpanded: !prev.topicsExpanded,
                              }))
                            }
                            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#F1E8DE] transition-colors cursor-pointer"
                          >
                            <div>
                              <span className="text-xs font-bold text-[#3D2D27]">
                                Topic-wise Breakdown (Optional)
                              </span>
                              <span className="block text-[11px] text-[#76645B]">
                                {pinnedTopicSum > 0
                                  ? `${pinnedTopicSum} pinned across topics • ${Math.max(
                                      0,
                                      subTargetTotal - pinnedTopicSum
                                    )} auto-picked from remaining`
                                  : `Expand to pick questions or difficulty per topic (${sub.topics.length} topics)`}
                              </span>
                            </div>
                            {cfg.topicsExpanded ? (
                              <ChevronUp className="h-4 w-4 text-[#8B786D] shrink-0" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-[#8B786D] shrink-0" />
                            )}
                          </button>

                          {cfg.topicsExpanded && (
                            <div className="p-3 space-y-2.5 border-t border-[#DFD1C3]/70 bg-[#FFFDF9]">
                              {sub.topics.map((t) => {
                                const ta = cfg.topics[t.topicId] ?? {
                                  totalCount: 0,
                                  useDiffSplit: false,
                                  byDifficulty: zeroDiff(),
                                };
                                const tCurrentTotal = ta.useDiffSplit
                                  ? ta.byDifficulty.easy +
                                    ta.byDifficulty.medium +
                                    ta.byDifficulty.hard +
                                    ta.byDifficulty.advanced
                                  : ta.totalCount;

                                const updateTopicAlloc = (
                                  fn: (old: ManualTopicAlloc) => ManualTopicAlloc
                                ) => {
                                  updateManualSubject(sub, (prev) => {
                                    const updatedTopic = fn(
                                      prev.topics[t.topicId] ?? {
                                        totalCount: 0,
                                        useDiffSplit: false,
                                        byDifficulty: zeroDiff(),
                                      }
                                    );
                                    const nextTopics = {
                                      ...prev.topics,
                                      [t.topicId]: updatedTopic,
                                    };
                                    const newPinnedSum = Object.values(nextTopics).reduce(
                                      (s, item) =>
                                        s +
                                        (item.useDiffSplit
                                          ? item.byDifficulty.easy +
                                            item.byDifficulty.medium +
                                            item.byDifficulty.hard +
                                            item.byDifficulty.advanced
                                          : item.totalCount),
                                      0
                                    );
                                    const nextSubDiff = { ...prev.byDifficulty };
                                    if (prev.useDiffSplit) {
                                      (["easy", "medium", "hard", "advanced"] as DifficultyKey[]).forEach(
                                        (dk) => {
                                          const diffPinned = Object.values(nextTopics).reduce(
                                            (s, item) =>
                                              s + (item.useDiffSplit ? item.byDifficulty[dk] : 0),
                                            0
                                          );
                                          if (nextSubDiff[dk] < diffPinned) {
                                            nextSubDiff[dk] = Math.min(
                                              diffPinned,
                                              sub.byDifficulty[dk]
                                            );
                                          }
                                        }
                                      );
                                    }
                                    return {
                                      ...prev,
                                      topics: nextTopics,
                                      byDifficulty: nextSubDiff,
                                      totalCount: Math.max(prev.totalCount, newPinnedSum),
                                    };
                                  });
                                };

                                return (
                                  <div
                                    key={t.topicId}
                                    className="rounded-2xl border border-[#DFD1C3]/80 p-3 space-y-2.5 bg-[#FFF8EF]/50"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <div className="text-xs font-bold text-[#3D2D27] truncate">
                                          {t.topicName}
                                        </div>
                                        <div className="text-[11px] text-[#76645B]">
                                          Avail: {t.totalAvailable} (E:{t.byDifficulty.easy} · M:
                                          {t.byDifficulty.medium} · H:{t.byDifficulty.hard} · A:
                                          {t.byDifficulty.advanced})
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        <label className="text-[11px] font-bold text-[#C85C3E] flex items-center gap-1 cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={ta.useDiffSplit}
                                            onChange={(e) =>
                                              updateTopicAlloc((old) => ({
                                                ...old,
                                                useDiffSplit: e.target.checked,
                                                totalCount: e.target.checked
                                                  ? old.totalCount
                                                  : old.byDifficulty.easy +
                                                    old.byDifficulty.medium +
                                                    old.byDifficulty.hard +
                                                    old.byDifficulty.advanced,
                                              }))
                                            }
                                            className="rounded border-[#DFD1C3] accent-[#C85C3E]"
                                          />
                                          By Level
                                        </label>

                                        {!ta.useDiffSplit && (
                                          <input
                                            type="number"
                                            min={0}
                                            max={t.totalAvailable}
                                            value={tCurrentTotal}
                                            onChange={(e) =>
                                              updateTopicAlloc((old) => ({
                                                ...old,
                                                totalCount: clamp(
                                                  Number(e.target.value),
                                                  0,
                                                  t.totalAvailable
                                                ),
                                              }))
                                            }
                                            className="w-14 h-8 text-center rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-extrabold text-[#3D2D27]"
                                          />
                                        )}
                                      </div>
                                    </div>

                                    {ta.useDiffSplit && (
                                      <div className="grid grid-cols-4 gap-2">
                                        {DIFF_META.map((d) => (
                                          <div key={d.key} className="space-y-1">
                                            <div className="text-[10px] font-bold text-[#76645B] flex justify-between">
                                              <span>{d.label.slice(0, 3)}</span>
                                              <span>/{t.byDifficulty[d.key]}</span>
                                            </div>
                                            <input
                                              type="number"
                                              min={0}
                                              max={t.byDifficulty[d.key]}
                                              value={ta.byDifficulty[d.key]}
                                              onChange={(e) =>
                                                updateTopicAlloc((old) => ({
                                                  ...old,
                                                  byDifficulty: {
                                                    ...old.byDifficulty,
                                                    [d.key]: clamp(
                                                      Number(e.target.value),
                                                      0,
                                                      t.byDifficulty[d.key]
                                                    ),
                                                  },
                                                }))
                                              }
                                              className="w-full h-7 text-center rounded-lg bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold"
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* OTHER INFO: DURATION & LANGUAGES (UP TO 2) */}
            <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-5 shadow-[0_3px_12px_rgba(61,45,39,0.05)]">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#3D2D27] flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#C85C3E]" />
                    Test Duration (Minutes)
                  </h3>
                  <span className="text-xs font-bold text-[#C85C3E]">{durationMinutes} mins</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {[10, 15, 30, 45, 60, 90, 180].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDurationMinutes(m)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        durationMinutes === m
                          ? "bg-[#C85C3E] text-[#FFF8EF] border-[#C85C3E]"
                          : "bg-[#FFF8EF] text-[#5E4B42] border-[#DFD1C3] hover:border-[#C85C3E]"
                      }`}
                    >
                      {m} min
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5 ml-auto">
                    <span className="text-[11px] font-semibold text-[#76645B]">Custom:</span>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(clamp(Number(e.target.value), 1, 300))}
                      className="w-16 h-8 text-center rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-extrabold text-[#3D2D27]"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-[#DFD1C3]/70">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#3D2D27] flex items-center gap-2">
                      <Globe className="h-4 w-4 text-[#526F67]" />
                      Question Languages (Select up to 2)
                    </h3>
                    <p className="text-[11px] text-[#76645B]">
                      Languages available in your selected question bank
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#DCEBDD] text-[#326B4A] text-[11px] font-extrabold shrink-0">
                    {selectedLanguages.length} / 2 selected
                  </span>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {pool.availableLanguages.map((lang) => {
                    const isSelected = selectedLanguages.includes(lang.code);
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => toggleLanguage(lang.code)}
                        className={`px-4 py-2.5 rounded-2xl border-2 text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#526F67] bg-[#EFF6F3] text-[#344F49]"
                            : "border-[#DFD1C3] bg-[#FFFDF9] text-[#5E4B42] hover:border-[#526F67]/50"
                        }`}
                      >
                        <span>{lang.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white text-[#76645B] border border-[#DFD1C3]">
                          {lang.count} Qs
                        </span>
                        {isSelected && <Check className="h-3.5 w-3.5 text-[#344F49] stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>

                {langNotice && (
                  <p className="text-xs font-semibold text-[#8D5822] bg-[#F8E4C9] border border-[#E8CAA1] rounded-xl px-3 py-2">
                    {langNotice}
                  </p>
                )}
              </div>
            </section>

            {error && (
              <div className="rounded-xl bg-[#FDF2F0] border border-[#F0C8C2] px-4 py-3 text-xs font-semibold text-[#B84F3D]">
                {error}
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Start Live Test Bar */}
      {pool && pool.totalAvailable > 0 && (
        <div className="fixed bottom-20 inset-x-0 z-30 px-3 pointer-events-none">
          <div className="max-w-[520px] mx-auto pointer-events-auto rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] shadow-[0_12px_32px_rgba(61,45,39,0.16)] p-3.5 px-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-extrabold text-[#3D2D27]">
                {totalQuestionsToGenerate} Questions
              </div>
              <div className="text-[11px] text-[#76645B]">
                {durationMinutes} min • {selectedLanguages.map((l) => l.toUpperCase()).join(" + ")}
              </div>
            </div>

            <button
              type="button"
              disabled={starting || totalQuestionsToGenerate <= 0}
              onClick={handleStartTest}
              className="px-5 py-3 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-xs sm:text-sm font-extrabold shadow-sm flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {starting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Preparing...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>Start Live Test</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
