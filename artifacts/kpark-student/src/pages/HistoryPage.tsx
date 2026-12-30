import React, { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Award, Bookmark, ChevronRight, Clock, FileCheck2, Loader2, Play } from "lucide-react";
import { studentApi, type ExamResultRecord } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

function formatDur(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function HistoryPage() {
  const [, setLocation] = useLocation();
  const { token, history, setHistory, setActiveResult } = useAppStore();

  const { data, isLoading } = useQuery({
    queryKey: ["student-test-history"],
    queryFn: () => studentApi.getTestHistory(),
    enabled: Boolean(token),
  });

  useEffect(() => {
    if (data?.data) setHistory(data.data);
  }, [data?.data, setHistory]);

  const items: ExamResultRecord[] = data?.data ?? history;

  const avgAccuracy =
    items.length > 0
      ? Math.round(items.reduce((s, r) => s + (r.accuracy || 0), 0) / items.length)
      : 0;
  const totalSolved = items.reduce((s, r) => s + (r.totalQuestions || 0), 0);

  const openResult = (item: ExamResultRecord) => {
    setActiveResult(item);
    setLocation("/result");
  };

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-28">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        <header className="space-y-1">
          <h1 className="font-serif-display text-xl sm:text-2xl font-extrabold text-[#3D2D27]">
            Exam History
          </h1>
          <p className="text-xs text-[#76645B]">
            All exams you have attended — tap any exam to review answers &amp; explanations
          </p>
        </header>

        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] p-4 text-center shadow-2xs">
            <div className="text-[11px] font-semibold text-[#8B786D]">Exams Taken</div>
            <div className="text-xl font-extrabold text-[#3D2D27] mt-0.5">{items.length}</div>
          </div>
          <div className="rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] p-4 text-center shadow-2xs">
            <div className="text-[11px] font-semibold text-[#8B786D]">Avg Accuracy</div>
            <div className="text-xl font-extrabold text-[#4F936C] mt-0.5">{avgAccuracy}%</div>
          </div>
          <div className="rounded-[20px] bg-[#FFFDF9] border border-[#DFD1C3] p-4 text-center shadow-2xs">
            <div className="text-[11px] font-semibold text-[#8B786D]">Total Qs</div>
            <div className="text-xl font-extrabold text-[#C85C3E] mt-0.5">{totalSolved}</div>
          </div>
        </div>

        {isLoading && items.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#8B786D]">
            <Loader2 className="h-7 w-7 animate-spin text-[#C85C3E]" />
            <span className="text-xs font-medium">Loading your attended exams...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-[22px] bg-[#FFFDF9] border border-dashed border-[#DFD1C3] p-10 text-center space-y-3">
            <Award className="h-10 w-10 text-[#A49186] mx-auto" />
            <h2 className="text-base font-extrabold text-[#3D2D27]">No exams attended yet</h2>
            <p className="text-xs text-[#76645B] max-w-sm mx-auto">
              Select subjects from Home to take your first live test. Your detailed results will appear here automatically.
            </p>
            <button
              type="button"
              onClick={() => setLocation("/")}
              className="px-5 py-2.5 rounded-xl bg-[#C85C3E] text-[#FFF8EF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Start a Test</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openResult(item)}
                className="w-full text-left bg-[#FFFDF9] rounded-[20px] border border-[#DFD1C3] hover:border-[#C85C3E] p-4 sm:p-5 shadow-2xs transition-all flex items-center justify-between gap-4 cursor-pointer"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="h-11 w-11 rounded-2xl bg-[#F6DFD2] text-[#C85C3E] flex items-center justify-center shrink-0">
                    <FileCheck2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="font-extrabold text-sm sm:text-base text-[#3D2D27] truncate">
                        {item.title}
                      </h3>
                      {item.isSaved && (
                        <Bookmark className="h-3.5 w-3.5 text-[#C78549] fill-[#C78549] shrink-0" />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#76645B]">
                      <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDur(item.timeTakenSec)}
                      </span>
                      <span>
                        {item.correctCount}/{item.totalQuestions} correct
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                      item.accuracy >= 70
                        ? "bg-[#DCEBDD] text-[#326B4A]"
                        : item.accuracy >= 40
                        ? "bg-[#F8E4C9] text-[#8D5822]"
                        : "bg-[#FDF2F0] text-[#B84F3D]"
                    }`}
                  >
                    {item.accuracy}%
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#8B786D]" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
