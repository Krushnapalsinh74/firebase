import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  Printer,
  Shuffle,
  Sliders,
} from "lucide-react";
import {
  studentApi,
  type DifficultyKey,
  type LiveTestQuestion,
} from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { MathText } from "@/components/MathText";
import {
  buildQuestionPaperHtml,
  openHtmlInNewTab,
  printHtmlOnWeb,
  type PdfAnswerKeyMode,
} from "@/lib/pdfHtml";

const LOGO_SRC = `${import.meta.env.BASE_URL}logo.png`;

const DIFF_META: Array<{ key: DifficultyKey; label: string }> = [
  { key: "easy", label: "Easy" },
  { key: "medium", label: "Medium" },
  { key: "hard", label: "Hard" },
  { key: "advanced", label: "Advanced" },
];

export function QuestionsPdfPage() {
  const [, setLocation] = useLocation();
  const {
    user,
    boardName,
    standardName,
    selectedSubjectIds,
    selectedTopicIds,
  } = useAppStore();

  const [mobileTab, setMobileTab] = useState<"setup" | "preview">("setup");
  const [selectedDiffs, setSelectedDiffs] = useState<DifficultyKey[]>([
    "easy",
    "medium",
    "hard",
    "advanced",
  ]);
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(["en"]);
  const [shuffleKey, setShuffleKey] = useState<number>(0);

  // Paper Design Options (matching Mobile-Asset-Hub)
  const [paperTitle, setPaperTitle] = useState("Practice Question Paper");
  const [institution, setInstitution] = useState("Knowledge Park");
  const [showLogo, setShowLogo] = useState(true);
  const [examName, setExamName] = useState("Practice Test");
  const [grade, setGrade] = useState(standardName || "");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [instructions, setInstructions] = useState(
    "Answer all questions. Each question carries equal marks."
  );
  const [watermark, setWatermark] = useState("");
  const [footer, setFooter] = useState("Knowledge Park · Practice Paper");
  const [pageSize, setPageSize] = useState<"A4" | "Letter">("A4");
  const [showPageNumbers, setShowPageNumbers] = useState(true);
  const [showStudentFields, setShowStudentFields] = useState(true);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [answerKeyMode, setAnswerKeyMode] = useState<PdfAnswerKeyMode>("key_end");

  const { data: pool, isLoading: loadingPool } = useQuery({
    queryKey: [
      "pdf-pool-summary",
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

  const subjectLabel = useMemo(() => {
    if (!pool?.subjects?.length) return "Selected Subjects";
    return pool.subjects.map((s) => s.subjectName).join(", ");
  }, [pool?.subjects]);

  useEffect(() => {
    if (pool?.subjects?.length) {
      setPaperTitle(`${pool.subjects.map((s) => s.subjectName).join(" & ")} Practice Paper`);
    }
    if (pool?.availableLanguages?.length) {
      setSelectedLanguages((prev) => {
        const valid = prev.filter((c) => pool.availableLanguages.some((l) => l.code === c));
        return valid.length > 0 ? valid.slice(0, 2) : [pool.availableLanguages[0]!.code];
      });
    }
  }, [pool]);

  const maxAvailableForSelectedDiffs = useMemo(() => {
    if (!pool) return 0;
    return selectedDiffs.reduce((sum, d) => sum + (pool.byDifficulty[d] || 0), 0);
  }, [pool, selectedDiffs]);

  // Fetch matching paper questions whenever filter/count/language/shuffle changes
  const targetCount = Math.min(Math.max(1, questionCount), Math.max(1, maxAvailableForSelectedDiffs));

  const randomConfigPayload = useMemo(() => {
    if (!pool) return { easy: 0, medium: 0, hard: 0, advanced: 0 };
    let remaining = targetCount;
    const out: Record<DifficultyKey, number> = {
      easy: 0,
      medium: 0,
      hard: 0,
      advanced: 0,
    };
    const active = selectedDiffs.filter((d) => pool.byDifficulty[d] > 0);
    if (active.length === 0) return out;

    // Distribute evenly across selected difficulties up to available limits
    let progress = true;
    while (remaining > 0 && progress) {
      progress = false;
      for (const dk of active) {
        if (remaining <= 0) break;
        if (out[dk] < pool.byDifficulty[dk]) {
          out[dk]++;
          remaining--;
          progress = true;
        }
      }
    }
    return out;
  }, [pool, selectedDiffs, targetCount]);

  const { data: generatedPaper, isFetching: loadingQuestions } = useQuery({
    queryKey: [
      "pdf-paper-questions",
      selectedSubjectIds.join(","),
      selectedTopicIds.join(","),
      JSON.stringify(randomConfigPayload),
      selectedLanguages.join(","),
      shuffleKey,
    ],
    queryFn: () =>
      studentApi.generateLiveTest({
        boardId: user?.boardId,
        standardId: user?.standardId,
        subjectIds: selectedSubjectIds,
        topicIds: selectedTopicIds,
        mode: "random",
        randomConfig: randomConfigPayload,
        languages: selectedLanguages,
        durationMinutes: Number(durationMinutes) || 60,
      }),
    enabled: Boolean(pool && maxAvailableForSelectedDiffs > 0 && targetCount > 0),
  });

  const questions: LiveTestQuestion[] = generatedPaper?.questions ?? [];

  const toggleDifficulty = (dk: DifficultyKey) => {
    setSelectedDiffs((prev) => {
      if (prev.includes(dk)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== dk);
      }
      return [...prev, dk];
    });
  };

  const toggleLanguage = (code: string) => {
    setSelectedLanguages((prev) => {
      if (prev.includes(code)) {
        if (prev.length === 1) return prev;
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 2) return [prev[1]!, code];
      return [...prev, code];
    });
  };

  const buildHtml = () => {
    const absoluteLogo =
      typeof window !== "undefined" ? `${window.location.origin}${LOGO_SRC}` : LOGO_SRC;
    return buildQuestionPaperHtml({
      title: paperTitle,
      subjectLabel,
      institution,
      showLogo,
      logoUrl: absoluteLogo,
      examName,
      grade: grade || standardName || "",
      durationMinutes,
      instructions,
      watermark,
      footer,
      pageSize,
      showPageNumbers,
      showStudentFields,
      marksPerQuestion,
      answerKeyMode,
      languages: selectedLanguages,
      questions,
    });
  };

  const handlePrintPdf = () => {
    if (questions.length === 0) return;
    printHtmlOnWeb(buildHtml());
  };

  const handlePreviewNewTab = () => {
    if (questions.length === 0) return;
    openHtmlInNewTab(buildHtml());
  };

  if (selectedSubjectIds.length === 0) {
    return (
      <div className="min-h-screen bg-[#F4EEE5] pb-28 px-4 pt-8 flex items-center justify-center">
        <div className="max-w-md w-full bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-8 text-center space-y-4">
          <BookOpen className="h-10 w-10 text-[#C85C3E] mx-auto" />
          <h2 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
            Select subjects first
          </h2>
          <p className="text-xs text-[#76645B]">
            Pick one or more subjects on Home to build a printable PDF Question Paper.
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

  const totalMarks = questions.reduce(
    (sum, q) => sum + Number(q.marks || marksPerQuestion || 1),
    0
  );
  const priLang = selectedLanguages[0] || "en";
  const secLang = selectedLanguages[1] ?? null;

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-28">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-[#FFFDF9]/95 backdrop-blur border-b border-[#DFD1C3] px-4 sm:px-6 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setLocation(selectedTopicIds.length > 0 ? "/topics" : "/")}
              className="h-10 w-10 rounded-xl bg-[#F8F0E7] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="font-serif-display text-base sm:text-lg font-extrabold text-[#3D2D27] truncate">
                Question Paper Builder (PDF)
              </h1>
              <p className="text-[11px] text-[#76645B] truncate">
                {subjectLabel} · {questions.length} Qs · {totalMarks} Marks
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={questions.length === 0}
              onClick={handlePreviewNewTab}
              className="hidden sm:inline-flex px-3.5 py-2 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] hover:border-[#C85C3E] text-xs font-bold text-[#5E4B42] items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Preview</span>
            </button>

            <button
              type="button"
              disabled={questions.length === 0}
              onClick={handlePrintPdf}
              className="px-4 py-2 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-xs font-extrabold flex items-center gap-1.5 shadow-sm disabled:opacity-45 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Export PDF</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Tab Switcher */}
      <div className="lg:hidden px-4 pt-3">
        <div className="bg-[#FFFDF9] rounded-2xl p-1 border border-[#DFD1C3] grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => setMobileTab("setup")}
            className={`py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileTab === "setup" ? "bg-[#FFF5EE] text-[#C85C3E]" : "text-[#76645B]"
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Setup &amp; Design</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("preview")}
            className={`py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileTab === "preview" ? "bg-[#FFF5EE] text-[#C85C3E]" : "text-[#76645B]"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Paper Sheet ({questions.length})</span>
          </button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: SETUP & DESIGN */}
        <div
          className={`lg:col-span-5 space-y-4 ${
            mobileTab === "setup" ? "block" : "hidden lg:block"
          }`}
        >
          {/* 1. Question Selection & Filters */}
          <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 space-y-4 shadow-2xs">
            <h2 className="text-sm font-extrabold text-[#3D2D27] flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#C85C3E]" />
              <span>1. Question Selection</span>
            </h2>

            {loadingPool ? (
              <div className="py-6 flex items-center gap-2 text-xs text-[#76645B]">
                <Loader2 className="h-4 w-4 animate-spin text-[#C85C3E]" />
                <span>Loading question pool...</span>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-[#5E4B42]">Difficulty Filter</label>
                  <div className="flex flex-wrap gap-2">
                    {DIFF_META.map((d) => {
                      const active = selectedDiffs.includes(d.key);
                      const avail = pool?.byDifficulty[d.key] ?? 0;
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => toggleDifficulty(d.key)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                            active
                              ? "bg-[#FFF5EE] border-[#C85C3E] text-[#C85C3E]"
                              : "bg-[#FFFDF9] border-[#DFD1C3] text-[#76645B]"
                          }`}
                        >
                          {d.label} ({avail})
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <div>
                    <div className="text-xs font-bold text-[#5E4B42]">Questions in Paper</div>
                    <div className="text-[11px] text-[#8B786D]">
                      Max {maxAvailableForSelectedDiffs} available
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, maxAvailableForSelectedDiffs)}
                      value={questionCount}
                      onChange={(e) => setQuestionCount(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 h-9 text-center rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] text-sm font-extrabold text-[#3D2D27]"
                    />
                    <button
                      type="button"
                      onClick={() => setShuffleKey((k) => k + 1)}
                      title="Shuffle questions"
                      className="h-9 px-3 rounded-xl bg-[#F8F0E7] hover:bg-[#F1E8DE] border border-[#DFD1C3] text-xs font-bold text-[#C85C3E] flex items-center gap-1 cursor-pointer"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                      <span>Shuffle</span>
                    </button>
                  </div>
                </div>

                {pool && pool.availableLanguages.length > 1 && (
                  <div className="space-y-2 pt-2 border-t border-[#DFD1C3]/60">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-[#5E4B42] flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-[#526F67]" />
                        <span>Paper Language (Up to 2)</span>
                      </label>
                      <span className="text-[10px] font-bold text-[#326B4A]">
                        {selectedLanguages.length}/2
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {pool.availableLanguages.map((lang) => {
                        const sel = selectedLanguages.includes(lang.code);
                        return (
                          <button
                            key={lang.code}
                            type="button"
                            onClick={() => toggleLanguage(lang.code)}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                              sel
                                ? "bg-[#EFF6F3] border-[#526F67] text-[#344F49]"
                                : "bg-[#FFFDF9] border-[#DFD1C3] text-[#76645B]"
                            }`}
                          >
                            <span>{lang.name}</span>
                            {sel && <Check className="h-3 w-3" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* 2. Paper Header & Layout */}
          <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 space-y-3.5 shadow-2xs">
            <h2 className="text-sm font-extrabold text-[#3D2D27] flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#C85C3E]" />
              <span>2. Paper Details &amp; Branding</span>
            </h2>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-bold text-[#5E4B42] block mb-1">Paper Title</label>
                <input
                  value={paperTitle}
                  onChange={(e) => setPaperTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                />
              </div>
              <div>
                <label className="font-bold text-[#5E4B42] block mb-1">Institution Name</label>
                <input
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Exam Name</label>
                  <input
                    value={examName}
                    onChange={(e) => setExamName(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Grade / Class</label>
                  <input
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    placeholder={boardName || "Standard"}
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Duration (mins)</label>
                  <input
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value.replace(/[^0-9]/g, ""))}
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Marks / Question</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={marksPerQuestion}
                    onChange={(e) => setMarksPerQuestion(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-[#5E4B42] block mb-1">General Instructions</label>
                <textarea
                  rows={2}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-medium text-[#3D2D27]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Watermark (Optional)</label>
                  <input
                    value={watermark}
                    onChange={(e) => setWatermark(e.target.value)}
                    placeholder="e.g. PRACTICE"
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#5E4B42] block mb-1">Footer Note</label>
                  <input
                    value={footer}
                    onChange={(e) => setFooter(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] font-semibold text-[#3D2D27]"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 3. Answer Key & Page Layout Mode (4 Modes from Mobile-Asset-Hub) */}
          <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 space-y-3.5 shadow-2xs">
            <h2 className="text-sm font-extrabold text-[#3D2D27] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#C85C3E]" />
              <span>3. Answer Key &amp; Layout Mode</span>
            </h2>

            <div className="space-y-2">
              {[
                {
                  mode: "none" as PdfAnswerKeyMode,
                  title: "1. Questions Only",
                  sub: "Pure student exam paper (no answers anywhere)",
                },
                {
                  mode: "key_end" as PdfAnswerKeyMode,
                  title: "2. Answer Key on Separate End Page",
                  sub: "Page break at the end with compact Answer Key grid",
                },
                {
                  mode: "solutions_end" as PdfAnswerKeyMode,
                  title: "3. Solutions on Separate End Page",
                  sub: "Page break at the end with step-by-step explanations",
                },
                {
                  mode: "inline" as PdfAnswerKeyMode,
                  title: "4. Teacher / Study Master Mode",
                  sub: "Answer & explanation directly underneath each question",
                },
              ].map((opt) => {
                const active = answerKeyMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => setAnswerKeyMode(opt.mode)}
                    className={`w-full text-left p-3 rounded-2xl border-2 transition-all cursor-pointer ${
                      active
                        ? "border-[#C85C3E] bg-[#FFF5EE]"
                        : "border-[#DFD1C3] bg-[#FFFDF9] hover:border-[#DDA07A]"
                    }`}
                  >
                    <div className="text-xs font-extrabold text-[#3D2D27]">{opt.title}</div>
                    <div className="text-[11px] text-[#76645B] mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[#DFD1C3]/60 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#5E4B42]">Page Size</span>
                <div className="flex gap-1.5">
                  {(["A4", "Letter"] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setPageSize(sz)}
                      className={`px-3 py-1 rounded-lg font-bold border cursor-pointer ${
                        pageSize === sz
                          ? "bg-[#C85C3E] text-white border-[#C85C3E]"
                          : "bg-[#FFF8EF] text-[#5E4B42] border-[#DFD1C3]"
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="font-bold text-[#5E4B42]">Show Knowledge Park Logo</span>
                <input
                  type="checkbox"
                  checked={showLogo}
                  onChange={(e) => setShowLogo(e.target.checked)}
                  className="accent-[#C85C3E] h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="font-bold text-[#5E4B42]">Student Name &amp; Date Blanks</span>
                <input
                  type="checkbox"
                  checked={showStudentFields}
                  onChange={(e) => setShowStudentFields(e.target.checked)}
                  className="accent-[#C85C3E] h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="font-bold text-[#5E4B42]">Show Page Numbers</span>
                <input
                  type="checkbox"
                  checked={showPageNumbers}
                  onChange={(e) => setShowPageNumbers(e.target.checked)}
                  className="accent-[#C85C3E] h-4 w-4"
                />
              </label>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: LIVE A4 PAPER SHEET PREVIEW */}
        <div
          className={`lg:col-span-7 space-y-4 ${
            mobileTab === "preview" ? "block" : "hidden lg:block"
          }`}
        >
          <div className="bg-white rounded-[22px] border border-[#DFD1C3] shadow-[0_10px_28px_rgba(61,45,39,0.08)] p-6 sm:p-8 space-y-6">
            {/* Sheet Header */}
            <div className="text-center border-b-2 border-[#C85C3E] pb-4 space-y-1.5">
              {showLogo && (
                <img
                  src={LOGO_SRC}
                  alt="Logo"
                  className="h-10 w-auto object-contain mx-auto mb-1"
                />
              )}
              {institution.trim() && (
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#5E4B42]">
                  {institution}
                </div>
              )}
              <h2 className="font-serif-display text-xl font-extrabold text-[#3D2D27]">
                {paperTitle || "Practice Question Paper"}
              </h2>
              <p className="text-xs font-semibold text-[#76645B]">
                {subjectLabel} • {[grade || standardName, examName, durationMinutes ? `${durationMinutes} mins` : ""].filter(Boolean).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-[#5E4B42] font-semibold">
                <span>
                  {questions.length} Questions · {totalMarks} Marks
                </span>
                {showStudentFields && <span>Name: __________________ · Date: ________</span>}
              </div>
              {instructions.trim() && (
                <div className="mt-3 text-left text-xs text-[#5E4B42] bg-[#FAF6F2] p-2.5 rounded-lg border-l-3 border-[#C85C3E]">
                  <strong>Instructions:</strong> {instructions}
                </div>
              )}
            </div>

            {/* Questions List Preview */}
            {loadingQuestions ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-[#8B786D]">
                <Loader2 className="h-6 w-6 animate-spin text-[#C85C3E]" />
                <span className="text-xs font-semibold">Preparing paper questions...</span>
              </div>
            ) : questions.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#8B786D]">
                No questions match the current filters. Try enabling more difficulty levels.
              </div>
            ) : (
              <div className="space-y-5">
                {questions.map((q, idx) => {
                  const pri = q.localized[priLang] ?? Object.values(q.localized)[0];
                  const sec = secLang ? q.localized[secLang] : null;
                  const marks = Number(q.marks || marksPerQuestion || 1);
                  return (
                    <div
                      key={`${q.id}-${idx}`}
                      className="pb-4 border-b border-[#DFD1C3]/50 last:border-b-0 space-y-2"
                    >
                      <div className="flex items-start gap-2 text-xs sm:text-sm">
                        <span className="font-extrabold text-[#C85C3E] shrink-0">{idx + 1}.</span>
                        <div className="flex-1 min-w-0 font-semibold text-[#3D2D27]">
                          <MathText text={pri?.question} block />
                          {sec && sec.question && sec.question !== pri?.question && (
                            <div className="mt-1 text-xs text-[#344F49] font-medium">
                              <MathText text={sec.question} block />
                            </div>
                          )}
                        </div>
                        <span className="text-[11px] font-bold text-[#8B786D] shrink-0">
                          [{marks}m]
                        </span>
                      </div>

                      {q.imageUrl && (
                        <img
                          src={q.imageUrl}
                          alt="Diagram"
                          className="max-h-44 rounded-lg border border-[#DFD1C3] ml-5"
                        />
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5 text-xs text-[#3D2D27]">
                        {(pri?.options ?? []).map((opt, oIdx) => {
                          const secOpt = sec?.options?.[oIdx];
                          return (
                            <div key={oIdx} className="flex items-start gap-1.5">
                              <span className="font-bold text-[#76645B]">
                                {String.fromCharCode(65 + oIdx)}.
                              </span>
                              <div className="min-w-0">
                                <MathText text={opt} />
                                {secOpt && secOpt !== opt && (
                                  <div className="text-[11px] text-[#344F49]">
                                    <MathText text={secOpt} />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {answerKeyMode === "inline" && (
                        <div className="ml-5 mt-2 rounded-xl bg-[#F8F0E7] p-2.5 text-xs space-y-1">
                          <div className="font-bold text-[#326B4A]">
                            Answer: ({q.correctLetter}) {pri?.options?.[q.correctIndex] || ""}
                          </div>
                          {pri?.explanation && (
                            <div className="text-[#5E4B42]">
                              <MathText text={pri.explanation} />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Separate End Page Preview */}
                {answerKeyMode === "key_end" && (
                  <div className="pt-4 space-y-3">
                    <div className="border-t-2 border-dashed border-[#C85C3E] pt-3 text-center">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#C85C3E]">
                        Separate Page — Official Answer Key
                      </span>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {questions.map((q, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#F8F0E7] border border-[#DFD1C3] text-xs font-bold"
                        >
                          <span className="text-[#76645B]">Q{idx + 1}</span>
                          <span className="text-[#C85C3E]">({q.correctLetter})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {answerKeyMode === "solutions_end" && (
                  <div className="pt-4 space-y-3">
                    <div className="border-t-2 border-dashed border-[#C85C3E] pt-3 text-center">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#C85C3E]">
                        Separate Page — Step-by-Step Solutions
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {questions.map((q, idx) => {
                        const pri = q.localized[priLang] ?? Object.values(q.localized)[0];
                        return (
                          <div
                            key={idx}
                            className="rounded-xl bg-[#FAF6F2] border border-[#DFD1C3] p-3 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-[#9E3F2B]">Question {idx + 1}</span>
                              <span className="px-2 py-0.5 rounded-md bg-[#DCEBDD] text-[#326B4A] font-bold">
                                ({q.correctLetter})
                              </span>
                            </div>
                            <div className="text-[#3D2D27]">
                              <MathText
                                text={
                                  pri?.explanation ||
                                  `The correct choice is (${q.correctLetter}).`
                                }
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={questions.length === 0}
              onClick={handlePrintPdf}
              className="w-full py-3.5 px-5 rounded-2xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-sm font-extrabold flex items-center justify-center gap-2 shadow-md disabled:opacity-45 cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print / Save as PDF · {totalMarks} Marks</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
