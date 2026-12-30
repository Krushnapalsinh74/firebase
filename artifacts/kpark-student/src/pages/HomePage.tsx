import React, { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Play,
  Sparkles,
  Trophy,
  User,
  X,
} from "lucide-react";
import { studentApi, type SubjectItem } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

const LOGO_SRC = `${import.meta.env.BASE_URL}logo.png`;

export function HomePage() {
  const [, setLocation] = useLocation();
  const {
    user,
    boardName,
    standardName,
    setBoardStandardNames,
    selectedSubjectIds,
    toggleSubjectSelection,
    setSelectedSubjectIds,
    setSelectedTopicIds,
    history,
    savedQuestions,
  } = useAppStore();

  const [heroSlide, setHeroSlide] = useState(0);

  const firstName = user?.name?.split(" ")[0] || "Learner";
  const heroSlides = [
    {
      eyebrow: "YOUR LEARNING DESK",
      title: `Make today count, ${firstName}.`,
      description: "One small step at a time brings you closer to your goals.",
      gradient: "from-[#C85C3E] to-[#9E3F2B]",
      kind: "books" as const,
      accentColor: "text-[#C85C3E]",
    },
    {
      eyebrow: "LEARN IT. SEE IT. REMEMBER IT.",
      title: "Turn big ideas into clear practice.",
      description: "Pick multiple subjects & topics and test yourself in two languages.",
      gradient: "from-[#526F67] to-[#344F49]",
      kind: "visual" as const,
      accentColor: "text-[#344F49]",
    },
    {
      eyebrow: "CUSTOM LIVE TESTS",
      title: "Practice by difficulty at your pace.",
      description: "Choose Easy, Medium, Hard or Advanced — random or manual per topic.",
      gradient: "from-[#4A596E] to-[#323E52]",
      kind: "test" as const,
      accentColor: "text-[#323E52]",
    },
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setHeroSlide((c) => (c + 1) % heroSlides.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [heroSlides.length]);

  const { data: bootstrap } = useQuery({
    queryKey: ["student-bootstrap"],
    queryFn: () => studentApi.getBootstrap(),
    staleTime: 120_000,
  });

  useEffect(() => {
    if (bootstrap && user?.boardId && user?.standardId && (!boardName || !standardName)) {
      const b = bootstrap.boards.find((x) => Number(x.id) === Number(user.boardId));
      const s = bootstrap.standards.find((x) => Number(x.id) === Number(user.standardId));
      if (b || s) {
        setBoardStandardNames(b?.name || boardName || "Board", s?.name || standardName || "Standard");
      }
    }
  }, [bootstrap, user?.boardId, user?.standardId, boardName, standardName, setBoardStandardNames]);

  const { data: curriculum, isLoading } = useQuery({
    queryKey: ["student-home-curriculum", user?.boardId, user?.standardId],
    queryFn: () => studentApi.getHomeCurriculum(user?.boardId, user?.standardId),
    enabled: Boolean(user?.standardId),
    staleTime: 60_000,
  });

  const subjects: SubjectItem[] = curriculum?.subjects ?? [];
  const totalBankQuestions = subjects.reduce((sum, s) => sum + s.totalQuestions, 0);
  const allSelected =
    subjects.length > 0 && subjects.every((s) => selectedSubjectIds.includes(Number(s.id)));

  const handleToggleAll = () => {
    if (allSelected) setSelectedSubjectIds([]);
    else setSelectedSubjectIds(subjects.map((s) => Number(s.id)));
  };

  const handleGoToTopics = () => {
    const validTopicSet = new Set<number>();
    subjects
      .filter((s) => selectedSubjectIds.includes(Number(s.id)))
      .forEach((s) => s.topics.forEach((t) => validTopicSet.add(Number(t.id))));
    setSelectedTopicIds(
      useAppStore.getState().selectedTopicIds.filter((tid) => validTopicSet.has(Number(tid)))
    );
    setLocation("/topics");
  };

  const handleGoDirectToTest = () => {
    setSelectedTopicIds([]);
    setLocation("/live-test-config");
  };

  const handleGoDirectToPdf = () => {
    setSelectedTopicIds([]);
    setLocation("/pdf-paper");
  };

  const slide = heroSlides[heroSlide]!;

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-40">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 space-y-5">
        {/* TOP APP BAR (matches Mobile-Asset-Hub) */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-white border border-[#DFD1C3]/80 px-2.5 py-1 rounded-xl shadow-2xs shrink-0">
              <img src={LOGO_SRC} alt="Knowledge Park" className="h-8 sm:h-9 w-auto object-contain" />
            </div>
            <button
              type="button"
              onClick={() => setLocation("/settings")}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#5E4B42] hover:border-[#C85C3E] transition-colors cursor-pointer"
            >
              <span className="h-2 w-2 rounded-full bg-[#4F936C]" />
              <span>
                {boardName || "Board"} • {standardName || "Standard"}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLocation("/history")}
              title="Exam History"
              className="h-9 w-9 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer"
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setLocation("/saved")}
              title="Saved Questions"
              className="relative h-9 w-9 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer"
            >
              <Bookmark className="h-4 w-4" />
              {savedQuestions.length > 0 && (
                <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-[#C85C3E] text-[#FFF8EF] text-[9px] font-extrabold flex items-center justify-center">
                  {savedQuestions.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLocation("/settings")}
              title="Settings & Profile"
              className="h-9 w-9 rounded-xl bg-[#FFF5EE] border border-[#F0D8C9] flex items-center justify-center text-[#C85C3E] overflow-hidden cursor-pointer"
            >
              {user?.photoUrl ? (
                <img src={user.photoUrl} alt={user.name} className="h-full w-full object-cover" />
              ) : (
                <User className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        {/* Mobile Board & Standard Pill */}
        <div className="sm:hidden flex items-center justify-between">
          <button
            type="button"
            onClick={() => setLocation("/settings")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#5E4B42] cursor-pointer"
          >
            <GraduationCap className="h-3.5 w-3.5 text-[#C85C3E]" />
            <span>
              {boardName || "Board"} • {standardName || "Standard"}
            </span>
          </button>
          <span className="text-[11px] font-bold text-[#8B786D]">
            {totalBankQuestions} Qs • {history.length} Exams
          </span>
        </div>

        {/* HERO CAROUSEL BANNER (matches Mobile-Asset-Hub) */}
        <section
          className={`relative overflow-hidden rounded-[22px] bg-gradient-to-br ${slide.gradient} text-[#FFF8EF] p-5 sm:p-7 shadow-[0_10px_28px_rgba(61,45,39,0.14)] transition-colors duration-300`}
        >
          <div className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full bg-[#FFF8EF]/10" />

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-lg">
              <span className="text-[10px] font-extrabold tracking-[0.14em] text-[#F6DFD2] uppercase">
                {slide.eyebrow}
              </span>
              <h1 className="font-serif-display text-xl sm:text-2xl font-extrabold leading-snug text-[#FFF8EF]">
                {slide.title}
              </h1>
              <p className="text-xs sm:text-sm text-[#FFF8EF]/90 leading-relaxed">
                {slide.description}
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedSubjectIds.length > 0) handleGoToTopics();
                    else if (subjects.length > 0) toggleSubjectSelection(Number(subjects[0]!.id));
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FFF8EF] ${slide.accentColor} text-xs font-extrabold shadow-sm hover:opacity-95 cursor-pointer`}
                >
                  <span>
                    {selectedSubjectIds.length > 0 ? "Explore Selected Topics" : "Select a Subject"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>

                <span className="text-[11px] font-semibold text-[#F6DFD2]">
                  {subjects.length} Subjects · {totalBankQuestions} Questions
                </span>
              </div>
            </div>

            {/* Right Decorative Card Artwork */}
            <div className="hidden sm:flex items-center justify-center w-44 h-32 relative shrink-0">
              <div className="absolute inset-2 rounded-2xl border border-[#FFF8EF]/25 bg-[#FFF8EF]/10 flex items-center justify-center">
                {slide.kind === "books" ? (
                  <div className="flex flex-col items-center gap-1.5">
                    <div className="h-12 w-12 rounded-2xl bg-[#FFF8EF] text-[#C85C3E] flex items-center justify-center shadow-sm">
                      <BookOpen className="h-6 w-6" />
                    </div>
                    <div className="flex gap-1">
                      <span className="h-1.5 w-6 rounded-full bg-[#F6D28B]" />
                      <span className="h-1.5 w-4 rounded-full bg-[#DCEBDD]" />
                      <span className="h-1.5 w-5 rounded-full bg-[#F6DFD2]" />
                    </div>
                  </div>
                ) : slide.kind === "visual" ? (
                  <div className="flex flex-col items-center gap-1.5">
                    <ImageIcon className="h-9 w-9 text-[#FFF8EF]" />
                    <span className="text-[10px] font-extrabold tracking-wider text-[#F6DFD2]">
                      BILINGUAL MODE
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-1.5">
                    <Trophy className="h-9 w-9 text-[#F6D28B]" />
                    <span className="text-[10px] font-extrabold tracking-wider text-[#F6DFD2]">
                      LIVE PRACTICE
                    </span>
                  </div>
                )}
              </div>
              <Sparkles className="h-4 w-4 text-[#F6D28B] absolute top-1 right-1" />
            </div>
          </div>

          {/* Carousel Controls */}
          <div className="relative z-10 flex items-center gap-2 mt-4">
            <button
              type="button"
              onClick={() => setHeroSlide((heroSlide + heroSlides.length - 1) % heroSlides.length)}
              className="h-6 w-6 rounded-full bg-[#FFF8EF]/15 hover:bg-[#FFF8EF]/25 flex items-center justify-center cursor-pointer"
              aria-label="Previous slide"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            {heroSlides.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setHeroSlide(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === heroSlide ? "w-5 bg-[#FFF8EF]" : "w-1.5 bg-[#FFF8EF]/40"
                }`}
                aria-label={`Slide ${idx + 1}`}
              />
            ))}
            <button
              type="button"
              onClick={() => setHeroSlide((heroSlide + 1) % heroSlides.length)}
              className="h-6 w-6 rounded-full bg-[#FFF8EF]/15 hover:bg-[#FFF8EF]/25 flex items-center justify-center cursor-pointer"
              aria-label="Next slide"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {/* MY SUBJECTS SECTION */}
        <section className="space-y-3.5 pt-1">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[#3D2D27]" />
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-[#3D2D27]">My Subjects</h2>
                <p className="text-[11px] text-[#8B786D]">
                  Tap one or multiple subjects for {standardName || "your class"}
                </p>
              </div>
            </div>

            {subjects.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAll}
                className="px-3 py-1.5 rounded-full bg-[#FFFDF9] border border-[#DFD1C3] hover:border-[#C85C3E] text-xs font-bold text-[#C85C3E] cursor-pointer shrink-0"
              >
                {allSelected ? "Clear All" : "Select All"}
              </button>
            )}
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-32 rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] animate-pulse"
                />
              ))}
            </div>
          ) : subjects.length === 0 ? (
            <div className="rounded-[22px] bg-[#FFFDF9] border border-dashed border-[#DFD1C3] p-10 text-center space-y-2">
              <BookOpen className="h-8 w-8 text-[#A49186] mx-auto" />
              <h3 className="text-sm font-bold text-[#3D2D27]">No subjects found</h3>
              <p className="text-xs text-[#76645B] max-w-sm mx-auto">
                No subjects are active for {boardName} • {standardName}. You can switch your Board &amp; Class in Settings.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {subjects.map((subject) => {
                const isSelected = selectedSubjectIds.includes(Number(subject.id));
                return (
                  <button
                    key={subject.id}
                    type="button"
                    onClick={() => toggleSubjectSelection(Number(subject.id))}
                    className={`text-left rounded-[20px] p-4 sm:p-5 border-2 transition-all cursor-pointer flex flex-col justify-between gap-4 shadow-[0_3px_12px_rgba(61,45,39,0.05)] ${
                      isSelected
                        ? "bg-[#FFF5EE] border-[#C85C3E]"
                        : "bg-[#FFFDF9] border-[#DFD1C3] hover:border-[#DDA07A]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="h-11 w-11 rounded-2xl bg-[#F6DFD2] text-[#C85C3E] flex items-center justify-center shrink-0">
                        <Layers className="h-5 w-5" />
                      </div>

                      <div
                        className={`h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? "bg-[#C85C3E] border-[#C85C3E] text-white"
                            : "bg-white border-[#DFD1C3]"
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <h3
                        className={`font-extrabold text-base truncate ${
                          isSelected ? "text-[#C85C3E]" : "text-[#3D2D27]"
                        }`}
                      >
                        {subject.name}
                      </h3>
                      <p className="text-xs text-[#76645B]">
                        {subject.topicsCount} Topics • {subject.chaptersCount} Chapters
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#DFD1C3]/60">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F8F0E7] text-[#5E4B42] text-[11px] font-bold">
                        <FileText className="h-3 w-3 text-[#C85C3E]" />
                        {subject.totalQuestions} Qs
                      </span>
                      <span className="text-[11px] font-semibold text-[#8B786D]">
                        {subject.languages?.length || 1} lang(s)
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* FLOATING BOTTOM MULTI-SELECT DOCK (matches Mobile-Asset-Hub) */}
      {selectedSubjectIds.length > 0 && (
        <div className="fixed bottom-20 inset-x-0 z-30 px-3 pointer-events-none">
          <div className="max-w-[520px] w-full mx-auto pointer-events-auto animate-float-up rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] shadow-[0_12px_32px_rgba(61,45,39,0.16)] p-3 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-8 w-8 rounded-xl bg-[#C85C3E] text-[#FFF8EF] font-extrabold text-xs flex items-center justify-center shrink-0">
                {selectedSubjectIds.length}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#3D2D27] truncate">
                  {selectedSubjectIds.length}{" "}
                  {selectedSubjectIds.length === 1 ? "Subject" : "Subjects"}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSubjectIds([])}
                  className="text-[10px] font-bold text-[#8B786D] hover:text-[#B84F3D] inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <X className="h-3 w-3" /> Clear
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleGoToTopics}
                className="px-3.5 py-2.5 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <ListChecks className="h-3.5 w-3.5" />
                <span>Topics</span>
              </button>

              <button
                type="button"
                onClick={handleGoDirectToTest}
                className="px-3.5 py-2.5 rounded-xl bg-[#C78549] hover:bg-[#B3733B] text-[#FFF8EF] font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Test</span>
              </button>

              <button
                type="button"
                onClick={handleGoDirectToPdf}
                className="px-3.5 py-2.5 rounded-xl bg-[#526F67] hover:bg-[#344F49] text-[#FFF8EF] font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
