import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Layers,
  PlayCircle,
  Sparkles,
  X,
} from "lucide-react";
import { studentApi, type SubjectItem } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

export function TopicsPage() {
  const [, setLocation] = useLocation();
  const {
    user,
    selectedSubjectIds,
    selectedTopicIds,
    toggleTopicSelection,
    setSelectedTopicIds,
  } = useAppStore();

  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyStep, setVerifyStep] = useState<"verify" | "mode">("verify");
  const [expandedSubjectIds, setExpandedSubjectIds] = useState<number[]>([]);

  const { data: curriculum, isLoading } = useQuery({
    queryKey: ["student-home-curriculum", user?.boardId, user?.standardId],
    queryFn: () => studentApi.getHomeCurriculum(user?.boardId, user?.standardId),
    enabled: Boolean(user?.standardId),
    staleTime: 60_000,
  });

  const selectedSubjects: SubjectItem[] = useMemo(() => {
    const all = curriculum?.subjects ?? [];
    if (selectedSubjectIds.length === 0) return [];
    return all.filter((s) => selectedSubjectIds.includes(Number(s.id)));
  }, [curriculum?.subjects, selectedSubjectIds]);

  const selectedTopicsBySubject = useMemo(() => {
    const topSet = new Set(selectedTopicIds.map(Number));
    return selectedSubjects.map((sub) => ({
      subject: sub,
      topics: sub.topics.filter((t) => topSet.has(Number(t.id))),
    }));
  }, [selectedSubjects, selectedTopicIds]);

  const activeSubjectCount = selectedTopicsBySubject.filter((g) => g.topics.length > 0).length;

  const toggleSubjectAllTopics = (sub: SubjectItem) => {
    const subTopicIds = sub.topics.map((t) => Number(t.id));
    const allIn = subTopicIds.length > 0 && subTopicIds.every((id) => selectedTopicIds.includes(id));
    if (allIn) {
      setSelectedTopicIds(selectedTopicIds.filter((id) => !subTopicIds.includes(Number(id))));
    } else {
      const merged = new Set([...selectedTopicIds, ...subTopicIds]);
      setSelectedTopicIds(Array.from(merged));
    }
  };

  const toggleAccordionSubject = (subId: number) => {
    setExpandedSubjectIds((prev) =>
      prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
    );
  };

  const openVerificationSheet = () => {
    setVerifyStep("verify");
    setExpandedSubjectIds([]);
    setVerifyOpen(true);
  };

  if (selectedSubjectIds.length === 0) {
    return (
      <div className="min-h-screen bg-[#F4EEE5] pb-28 px-4 pt-8 flex items-center justify-center">
        <div className="max-w-md w-full bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-8 text-center space-y-4 shadow-sm">
          <BookOpen className="h-10 w-10 text-[#C85C3E] mx-auto" />
          <h2 className="font-serif-display text-lg font-extrabold text-[#3D2D27]">
            No subjects selected yet
          </h2>
          <p className="text-xs text-[#76645B]">
            Please pick at least one subject from Home first so we can show its topics.
          </p>
          <button
            type="button"
            onClick={() => setLocation("/")}
            className="px-5 py-2.5 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold cursor-pointer"
          >
            Go Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-40">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {/* Header */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setLocation("/")}
              className="h-10 w-10 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] flex items-center justify-center text-[#3D2D27] hover:border-[#C85C3E] cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <h1 className="font-serif-display text-lg sm:text-xl font-extrabold text-[#3D2D27]">
                Select Topics
              </h1>
              <p className="text-xs text-[#76645B]">
                Topics are grouped separately for each of your {selectedSubjects.length} subjects
              </p>
            </div>
          </div>

          {selectedTopicIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedTopicIds([])}
              className="text-xs font-bold text-[#8B786D] hover:text-[#B84F3D] px-3 py-1.5 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] cursor-pointer"
            >
              Clear ({selectedTopicIds.length})
            </button>
          )}
        </header>

        {isLoading ? (
          <div className="space-y-4">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-44 rounded-[22px] bg-[#FFFDF9] border border-[#DFD1C3] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            {selectedSubjects.map((sub) => {
              const subTopicIds = sub.topics.map((t) => Number(t.id));
              const selectedInSubCount = subTopicIds.filter((id) =>
                selectedTopicIds.includes(id)
              ).length;
              const allInSub =
                subTopicIds.length > 0 && selectedInSubCount === subTopicIds.length;

              return (
                <section
                  key={sub.id}
                  className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] shadow-[0_3px_12px_rgba(61,45,39,0.05)] p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#DFD1C3]/70">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-10 w-10 rounded-xl bg-[#F6DFD2] text-[#C85C3E] flex items-center justify-center shrink-0">
                        <Layers className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-extrabold text-base text-[#3D2D27] truncate">
                          {sub.name}
                        </h2>
                        <p className="text-xs text-[#76645B]">
                          {selectedInSubCount} of {sub.topics.length} topics selected
                        </p>
                      </div>
                    </div>

                    {sub.topics.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleSubjectAllTopics(sub)}
                        className="text-xs font-bold px-3 py-1.5 rounded-xl bg-[#FFF5EE] hover:bg-[#F6DFD2] text-[#C85C3E] border border-[#F0D8C9] transition-colors cursor-pointer shrink-0"
                      >
                        {allInSub ? "Unselect All" : "Select All"}
                      </button>
                    )}
                  </div>

                  {sub.topics.length === 0 ? (
                    <div className="rounded-2xl bg-[#F8F0E7] p-4 text-center text-xs text-[#8B786D]">
                      No topics found under {sub.name}.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {sub.topics.map((topic) => {
                        const isSelected = selectedTopicIds.includes(Number(topic.id));
                        return (
                          <button
                            key={topic.id}
                            type="button"
                            onClick={() => toggleTopicSelection(Number(topic.id))}
                            className={`text-left p-3.5 rounded-[16px] border-2 transition-all flex items-center justify-between gap-3 cursor-pointer ${
                              isSelected
                                ? "border-[#C85C3E] bg-[#FFF5EE]"
                                : "border-[#DFD1C3]/80 bg-[#FFFDF9] hover:border-[#DDA07A]"
                            }`}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-bold text-sm text-[#3D2D27] truncate">
                                {topic.name}
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-[#8B786D]">
                                {topic.chapterName && (
                                  <span className="truncate max-w-[160px]">{topic.chapterName}</span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[#C85C3E] font-bold shrink-0">
                                  <FileText className="h-3 w-3" />
                                  {topic.questionCount} Qs
                                </span>
                              </div>
                            </div>

                            <div
                              className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                isSelected
                                  ? "bg-[#C85C3E] border-[#C85C3E] text-white"
                                  : "bg-white border-[#DFD1C3]"
                              }`}
                            >
                              {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact Bottom Pop-up (opens Verification Drawer on tap) */}
      {selectedTopicIds.length > 0 && !verifyOpen && (
        <div className="fixed bottom-20 inset-x-0 z-30 px-3 pointer-events-none">
          <button
            type="button"
            onClick={openVerificationSheet}
            className="w-full max-w-[520px] mx-auto pointer-events-auto animate-float-up rounded-[20px] bg-gradient-to-r from-[#C85C3E] to-[#9E3F2B] text-[#FFF8EF] shadow-[0_14px_32px_rgba(61,45,39,0.28)] px-5 py-3.5 flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="flex items-center gap-3 text-left">
              <div className="h-9 w-9 rounded-xl bg-[#FFF8EF]/20 flex items-center justify-center font-extrabold text-sm">
                {selectedTopicIds.length}
              </div>
              <div>
                <div className="text-xs font-extrabold">
                  {selectedTopicIds.length}{" "}
                  {selectedTopicIds.length === 1 ? "Topic" : "Topics"} across {activeSubjectCount}{" "}
                  {activeSubjectCount === 1 ? "Subject" : "Subjects"}
                </div>
                <div className="text-[11px] text-[#F6DFD2]">
                  Tap to verify subjects &amp; topics
                </div>
              </div>
            </div>
            <ChevronUp className="h-5 w-5 shrink-0" />
          </button>
        </div>
      )}

      {/* Verification & Mode Sheet */}
      {verifyOpen && (
        <div className="fixed inset-0 z-50 bg-[#3D2D27]/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-lg bg-[#FFFDF9] rounded-t-[24px] sm:rounded-[24px] shadow-2xl border border-[#DFD1C3] max-h-[85vh] flex flex-col overflow-hidden animate-float-up">
            <div className="px-6 py-4 border-b border-[#DFD1C3]/80 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-serif-display text-base font-extrabold text-[#3D2D27]">
                  {verifyStep === "verify" ? "Verify Selected Topics" : "Choose Exam Mode"}
                </h3>
                <p className="text-xs text-[#76645B]">
                  {verifyStep === "verify"
                    ? "Tap any subject below to drop down its selected topics"
                    : "Proceed to configure your live test"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVerifyOpen(false)}
                className="h-8 w-8 rounded-full bg-[#F8F0E7] hover:bg-[#F1E8DE] text-[#5E4B42] flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              {verifyStep === "verify" ? (
                selectedTopicsBySubject
                  .filter((g) => g.topics.length > 0)
                  .map(({ subject, topics }) => {
                    const isExpanded = expandedSubjectIds.includes(Number(subject.id));
                    return (
                      <div
                        key={subject.id}
                        className="rounded-2xl border border-[#DFD1C3] bg-[#FFF8EF] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => toggleAccordionSubject(Number(subject.id))}
                          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8F0E7] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="h-7 w-7 rounded-xl bg-[#F6DFD2] text-[#C85C3E] font-bold text-xs flex items-center justify-center shrink-0">
                              {topics.length}
                            </span>
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-[#3D2D27] truncate">
                                {subject.name}
                              </div>
                              <div className="text-[11px] text-[#76645B]">
                                {topics.length} {topics.length === 1 ? "topic" : "topics"} selected
                              </div>
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 text-[#8B786D] shrink-0" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[#8B786D] shrink-0" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="px-4 pb-3 pt-2 border-t border-[#DFD1C3]/60 bg-[#FFFDF9] space-y-1.5">
                            {topics.map((t) => (
                              <div
                                key={t.id}
                                className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-xl bg-[#F8F0E7]/70 text-xs"
                              >
                                <span className="font-semibold text-[#3D2D27] truncate">
                                  {t.name}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[11px] text-[#76645B]">
                                    {t.questionCount} Qs
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleTopicSelection(Number(t.id))}
                                    className="text-[#8B786D] hover:text-[#B84F3D] cursor-pointer"
                                    title="Remove topic"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
              ) : (
                <div className="space-y-3 py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setVerifyOpen(false);
                      setLocation("/live-test-config");
                    }}
                    className="w-full text-left p-5 rounded-[20px] bg-gradient-to-br from-[#FFF5EE] via-[#FFFDF9] to-[#F8F0E7] border-2 border-[#C85C3E] shadow-sm transition-all flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="h-12 w-12 rounded-2xl bg-[#C85C3E] text-[#FFF8EF] flex items-center justify-center shrink-0">
                        <PlayCircle className="h-6 w-6" />
                      </div>
                      <div className="space-y-1">
                        <div className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#C85C3E]">
                          <Sparkles className="h-3 w-3" />
                          Interactive Exam
                        </div>
                        <h4 className="text-base font-extrabold text-[#3D2D27]">Live Test</h4>
                        <p className="text-xs text-[#76645B] leading-relaxed">
                          Choose Random or Manual difficulty split per subject &amp; topic, timer, and up to 2 languages.
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-5 w-5 text-[#C85C3E] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setVerifyOpen(false);
                      setLocation("/pdf-paper");
                    }}
                    className="w-full text-left p-5 rounded-[20px] bg-[#FFFDF9] hover:bg-[#FFF8EF] border-2 border-[#DFD1C3] hover:border-[#526F67] shadow-2xs transition-all flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="h-12 w-12 rounded-2xl bg-[#526F67] text-[#FFF8EF] flex items-center justify-center shrink-0">
                        <FileText className="h-6 w-6" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#526F67]">
                          Printable Sheet
                        </div>
                        <h4 className="text-base font-extrabold text-[#3D2D27]">
                          Question Paper (PDF)
                        </h4>
                        <p className="text-xs text-[#76645B] leading-relaxed">
                          Generate a customizable A4/Letter PDF paper with Answer Key or Solutions page.
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-5 w-5 text-[#526F67] shrink-0" />
                  </button>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-[#DFD1C3]/80 bg-[#F8F0E7]/60 flex items-center justify-between gap-3">
              {verifyStep === "verify" ? (
                <>
                  <button
                    type="button"
                    onClick={() => setVerifyOpen(false)}
                    className="px-4 py-2.5 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#5E4B42] cursor-pointer"
                  >
                    Edit Topics
                  </button>
                  <button
                    type="button"
                    disabled={selectedTopicIds.length === 0}
                    onClick={() => setVerifyStep("mode")}
                    className="px-6 py-2.5 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    <span>Next</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setVerifyStep("verify")}
                  className="px-4 py-2.5 rounded-xl bg-[#FFFDF9] border border-[#DFD1C3] text-xs font-bold text-[#5E4B42] flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to Verify</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
