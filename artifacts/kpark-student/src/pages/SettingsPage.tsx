import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { signOut } from "firebase/auth";
import { Check, GraduationCap, Loader2, LogOut, Type } from "lucide-react";
import { auth } from "@/lib/firebase";
import { studentApi } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

export function SettingsPage() {
  const queryClient = useQueryClient();
  const {
    user,
    boardName,
    standardName,
    updateUserBoardStandard,
    textSize,
    setTextSize,
    logout,
  } = useAppStore();

  const [selectedBoardId, setSelectedBoardId] = useState<number | null>(
    user?.boardId ? Number(user.boardId) : null
  );
  const [selectedStandardId, setSelectedStandardId] = useState<number | null>(
    user?.standardId ? Number(user.standardId) : null
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const { data: bootstrap } = useQuery({
    queryKey: ["student-bootstrap"],
    queryFn: () => studentApi.getBootstrap(),
    staleTime: 120_000,
  });

  const boards = bootstrap?.boards ?? [];
  const standards = useMemo(() => {
    if (!selectedBoardId) return [];
    return (bootstrap?.standards ?? [])
      .filter((s) => !s.boardId || Number(s.boardId) === Number(selectedBoardId))
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
  }, [bootstrap?.standards, selectedBoardId]);

  const handleSaveBoardStandard = async () => {
    if (!selectedBoardId || !selectedStandardId) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      await studentApi.savePreferences({
        boardId: selectedBoardId,
        standardId: selectedStandardId,
      });
      const bName = boards.find((b) => Number(b.id) === Number(selectedBoardId))?.name || "Board";
      const sName =
        standards.find((s) => Number(s.id) === Number(selectedStandardId))?.name || "Standard";
      updateUserBoardStandard(selectedBoardId, bName, selectedStandardId, sName);
      queryClient.invalidateQueries({ queryKey: ["student-home-curriculum"] });
      setSavedNotice(`Updated to ${bName} • ${sName}`);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    logout();
    queryClient.clear();
  };

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] pb-28">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        <header className="space-y-1">
          <h1 className="font-serif-display text-xl sm:text-2xl font-extrabold text-[#3D2D27]">
            Settings
          </h1>
          <p className="text-xs text-[#76645B]">
            Manage your profile, Board &amp; Standard, and study comfort preferences
          </p>
        </header>

        {/* Profile Card */}
        <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 flex items-center gap-4 shadow-2xs">
          {user?.photoUrl ? (
            <img
              src={user.photoUrl}
              alt={user.name}
              className="h-14 w-14 rounded-2xl object-cover border border-[#DFD1C3] shrink-0"
            />
          ) : (
            <div className="h-14 w-14 rounded-2xl bg-[#F6DFD2] text-[#C85C3E] font-extrabold text-xl flex items-center justify-center shrink-0">
              {(user?.name || "S").charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="font-extrabold text-base text-[#3D2D27] truncate">{user?.name}</h2>
            <p className="text-xs text-[#76645B] truncate">{user?.email}</p>
            <span className="inline-flex items-center gap-1 mt-1.5 px-2.5 py-0.5 rounded-full bg-[#F6DFD2] text-[#9E3F2B] text-[11px] font-bold">
              {boardName || "Board"} • {standardName || "Standard"}
            </span>
          </div>
        </section>

        {/* Board & Standard Update */}
        <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-4 shadow-2xs">
          <div className="flex items-center gap-2">
            <GraduationCap className="h-5 w-5 text-[#C85C3E]" />
            <h3 className="text-base font-extrabold text-[#3D2D27]">
              Change Board &amp; Standard
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#5E4B42]">Education Board</label>
              <select
                value={selectedBoardId ?? ""}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : null;
                  setSelectedBoardId(val);
                  setSelectedStandardId(null);
                  setSavedNotice(null);
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] text-xs font-bold text-[#3D2D27]"
              >
                <option value="">Select Board</option>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#5E4B42]">Standard / Class</label>
              <select
                value={selectedStandardId ?? ""}
                disabled={!selectedBoardId}
                onChange={(e) => {
                  setSelectedStandardId(e.target.value ? Number(e.target.value) : null);
                  setSavedNotice(null);
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FFF8EF] border border-[#DFD1C3] text-xs font-bold text-[#3D2D27] disabled:opacity-50"
              >
                <option value="">Select Standard</option>
                {standards.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {savedNotice && (
            <div className="rounded-xl bg-[#DCEBDD] border border-[#BBD8BF] px-3.5 py-2.5 text-xs font-bold text-[#326B4A] flex items-center gap-1.5">
              <Check className="h-4 w-4" />
              <span>{savedNotice}</span>
            </div>
          )}

          <button
            type="button"
            disabled={!selectedBoardId || !selectedStandardId || saving}
            onClick={() => void handleSaveBoardStandard()}
            className="px-5 py-2.5 rounded-xl bg-[#C85C3E] hover:bg-[#B44F33] text-[#FFF8EF] text-xs font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save Curriculum</span>
          </button>
        </section>

        {/* Reading Comfort */}
        <section className="bg-[#FFFDF9] rounded-[22px] border border-[#DFD1C3] p-5 sm:p-6 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Type className="h-5 w-5 text-[#526F67]" />
              <div>
                <h3 className="text-sm font-extrabold text-[#3D2D27]">Question Text Size</h3>
                <p className="text-[11px] text-[#76645B]">
                  Helpful when reading lengthy bilingual questions
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-[#F8F0E7] p-1 rounded-xl border border-[#DFD1C3]">
              <button
                type="button"
                onClick={() => setTextSize("normal")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  textSize === "normal"
                    ? "bg-[#FFFDF9] text-[#3D2D27] shadow-2xs"
                    : "text-[#8B786D]"
                }`}
              >
                Normal
              </button>
              <button
                type="button"
                onClick={() => setTextSize("large")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  textSize === "large"
                    ? "bg-[#FFFDF9] text-[#3D2D27] shadow-2xs"
                    : "text-[#8B786D]"
                }`}
              >
                Large
              </button>
            </div>
          </div>
        </section>

        {/* Logout */}
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full py-3.5 px-5 rounded-[20px] bg-[#FDF2F0] hover:bg-[#F6DFD2] border border-[#F0C8C2] text-[#B84F3D] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
}
