import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  Globe,
  Loader2,
  Lock,
  Sparkles,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { studentApi } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

const LOGO_SRC = `${import.meta.env.BASE_URL}logo.png`;

function getBoardSubtitle(name: string): string {
  const l = name.toLowerCase();
  if (l.includes("gseb") || l.includes("gujarat"))
    return "Gujarat Secondary & Higher Secondary";
  if (l.includes("cbse") || l.includes("central"))
    return "Central Board of Secondary Education";
  if (l.includes("icse")) return "Indian Certificate of Secondary Education";
  if (l.includes("state")) return "State education board";
  return "Curriculum Board";
}

function getClassNum(name: string) {
  const m = name.match(/\d+/);
  return m ? m[0] : name;
}

export function OnboardingPage({ onComplete }: { onComplete?: () => void }) {
  const { user, updateUserBoardStandard } = useAppStore();
  const [selectedBoardId, setSelectedBoardId] = useState<number | null>(
    user?.boardId ? Number(user.boardId) : null
  );
  const [selectedStandardId, setSelectedStandardId] = useState<number | null>(
    user?.standardId ? Number(user.standardId) : null
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: bootstrap, isLoading } = useQuery({
    queryKey: ["student-bootstrap"],
    queryFn: () => studentApi.getBootstrap(),
  });

  const boards = bootstrap?.boards ?? [];
  const allStandards = bootstrap?.standards ?? [];

  const filteredStandards = useMemo(() => {
    if (!selectedBoardId) return [];
    const matching = allStandards.filter(
      (s) => !s.boardId || Number(s.boardId) === Number(selectedBoardId)
    );
    return matching.sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
  }, [allStandards, selectedBoardId]);

  const handleContinue = async () => {
    if (!selectedBoardId || !selectedStandardId) {
      setError("Please select both your Board and Class to continue.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await studentApi.savePreferences({
        boardId: selectedBoardId,
        standardId: selectedStandardId,
      });
      const bName = boards.find((b) => Number(b.id) === Number(selectedBoardId))?.name || "Board";
      const sName =
        allStandards.find((s) => Number(s.id) === Number(selectedStandardId))?.name || "Standard";
      updateUserBoardStandard(selectedBoardId, bName, selectedStandardId, sName);
      onComplete?.();
    } catch (err: any) {
      setError(err?.message || "Failed to save preferences.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] py-4 px-3 sm:px-6 flex items-center justify-center">
      <div className="w-full max-w-5xl flex flex-col lg:flex-row items-stretch gap-5">
        {/* Desktop Left Terracotta Brand Panel */}
        <section className="hidden lg:flex lg:w-[46%] relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#C85C3E] to-[#9E3F2B] text-[#FFF8EF] p-9 flex-col justify-between shadow-[0_12px_28px_rgba(61,45,39,0.12)]">
          <div className="pointer-events-none absolute -top-20 -right-20 h-48 w-48 rounded-full bg-[#F6DFD2]/25" />

          <div className="space-y-5 relative z-10">
            <div className="inline-flex bg-white px-3.5 py-2 rounded-xl shadow-sm">
              <img src={LOGO_SRC} alt="Knowledge Park" className="h-11 w-auto object-contain" />
            </div>

            <div className="space-y-2 pt-2">
              <p className="text-[11px] font-extrabold tracking-[0.14em] text-[#F6DFD2]">
                YOUR LEARNING JOURNEY
              </p>
              <h2 className="font-serif-display text-3xl font-extrabold leading-tight text-[#FFF8EF]">
                Your success
                <br />
                starts here.
              </h2>
              <p className="text-sm text-[#FFF8EF]/90 leading-relaxed max-w-xs">
                Choose the right board and class to make your learning experience personal.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              {[
                { icon: Sparkles, label: "Personalized learning" },
                { icon: Trophy, label: "Practice with confidence" },
                { icon: TrendingUp, label: "See your progress" },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="flex items-center gap-3">
                    <span className="h-8 w-8 rounded-xl bg-[#FFF8EF] text-[#C85C3E] flex items-center justify-center">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="text-sm font-semibold">{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="relative z-10 flex items-center gap-3 pt-8">
            <BookOpen className="h-9 w-9 text-[#F6DFD2]" />
            <div className="text-base font-bold italic text-[#F6DFD2] leading-tight">
              Learn today.
              <br />
              Lead tomorrow.
            </div>
          </div>
        </section>

        {/* Right / Main Selection Form Panel */}
        <section className="flex-1 bg-[#FFFDF9] border border-[#DFD1C3] rounded-[22px] p-5 sm:p-8 shadow-[0_12px_28px_rgba(61,45,39,0.08)] space-y-6">
          {/* Mobile Brand Header */}
          <div className="lg:hidden inline-flex bg-white border border-[#DFD1C3]/70 px-3 py-1.5 rounded-xl">
            <img src={LOGO_SRC} alt="Knowledge Park" className="h-9 w-auto object-contain" />
          </div>

          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F6DFD2] text-[#8E422E]">
              <Lock className="h-3 w-3 text-[#C85C3E]" />
              <span className="text-[10px] font-extrabold tracking-wider">
                PERSONALIZE YOUR EXPERIENCE
              </span>
            </div>
            <h1 className="font-serif-display text-2xl sm:text-[26px] font-extrabold text-[#3D2D27] pt-1">
              Build your learning path
            </h1>
            <p className="text-xs sm:text-sm text-[#76645B]">
              Choose your education board and class to get started.
            </p>
          </div>

          {isLoading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2 text-[#8B786D]">
              <Loader2 className="h-7 w-7 animate-spin text-[#C85C3E]" />
              <span className="text-xs font-semibold">Loading boards &amp; classes...</span>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Step 01: Board */}
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <span className="h-7 w-7 rounded-xl bg-[#F6DFD2] text-[#C85C3E] text-xs font-extrabold flex items-center justify-center">
                    01
                  </span>
                  <div>
                    <h2 className="text-sm font-extrabold text-[#3D2D27]">Choose your board</h2>
                    <p className="text-[11px] text-[#8B786D]">Select the curriculum you study.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {boards.map((b) => {
                    const isSelected = Number(selectedBoardId) === Number(b.id);
                    const Icon = b.name.toLowerCase().includes("gseb") ? Building2 : Globe;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setSelectedBoardId(Number(b.id));
                          setSelectedStandardId(null);
                          setError(null);
                        }}
                        className={`p-3.5 rounded-[16px] border-2 text-left flex items-center gap-3 transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#C85C3E] bg-[#FFF5EE]"
                            : "border-[#DFD1C3] bg-[#FFFDF9] hover:border-[#DDA07A]"
                        }`}
                      >
                        <span
                          className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isSelected
                              ? "bg-[#C85C3E] text-[#FFF8EF]"
                              : "bg-[#F6DFD2] text-[#C85C3E]"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-bold text-[#3D2D27] truncate">{b.name}</div>
                          <div className="text-[10px] text-[#8B786D] truncate">
                            {getBoardSubtitle(b.name)}
                          </div>
                        </div>
                        <span
                          className={`h-5 w-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? "bg-[#C85C3E] border-[#C85C3E] text-white"
                              : "border-[#DFD1C3] bg-white"
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 02: Class / Standard */}
              {selectedBoardId && (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="h-7 w-7 rounded-xl bg-[#F6DFD2] text-[#C85C3E] text-xs font-extrabold flex items-center justify-center">
                      02
                    </span>
                    <div>
                      <h2 className="text-sm font-extrabold text-[#3D2D27]">Choose your class</h2>
                      <p className="text-[11px] text-[#8B786D]">
                        Your grade in{" "}
                        {boards.find((b) => Number(b.id) === Number(selectedBoardId))?.name}.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                    {filteredStandards.map((s) => {
                      const isSelected = Number(selectedStandardId) === Number(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSelectedStandardId(Number(s.id));
                            setError(null);
                          }}
                          className={`p-3 rounded-[16px] border-2 text-center transition-all relative cursor-pointer ${
                            isSelected
                              ? "border-[#C85C3E] bg-[#C85C3E] text-[#FFF8EF] shadow-sm"
                              : "border-[#DFD1C3] bg-[#FFFDF9] text-[#3D2D27] hover:border-[#DDA07A]"
                          }`}
                        >
                          <div
                            className={`text-[9px] font-extrabold tracking-wider ${
                              isSelected ? "text-[#F6DFD2]" : "text-[#8B786D]"
                            }`}
                          >
                            CLASS
                          </div>
                          <div className="text-lg font-extrabold mt-0.5">{getClassNum(s.name)}</div>
                          {isSelected && (
                            <span className="absolute top-1.5 right-1.5 h-4 w-4 rounded-full bg-[#FFF8EF] text-[#C85C3E] flex items-center justify-center">
                              <Check className="h-2.5 w-2.5 stroke-[3]" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-[#FDF2F0] border border-[#F0C8C2] px-4 py-2.5 text-xs font-semibold text-[#B84F3D]">
                  {error}
                </div>
              )}

              <button
                type="button"
                disabled={!selectedBoardId || !selectedStandardId || saving}
                onClick={handleContinue}
                className="w-full h-13 px-6 rounded-[14px] bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] font-bold text-sm shadow-[0_6px_18px_rgba(200,92,62,0.25)] flex items-center justify-center gap-2 transition-all disabled:opacity-45 cursor-pointer"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Saving your path...</span>
                  </>
                ) : (
                  <>
                    <span>Continue to Study</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
