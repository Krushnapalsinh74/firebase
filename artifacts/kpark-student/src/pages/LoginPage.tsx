import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Loader2,
  Lock,
  Sparkles,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { getRedirectResult, signInWithPopup, signInWithRedirect } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import { studentApi } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

const LOGO_SRC = `${import.meta.env.BASE_URL}logo.png`;

export function LoginPage() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setAuth = useAppStore((s) => s.setAuth);

  const finalizeGoogleSignIn = async (email: string, name: string, photoUrl: string | null) => {
    const res = await studentApi.loginGoogle({ email, name, photoUrl });
    setAuth(res.token, res.user);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const result = await getRedirectResult(auth);
        if (active && result?.user?.email) {
          setLoading(true);
          await finalizeGoogleSignIn(
            result.user.email,
            result.user.displayName || result.user.email.split("@")[0],
            result.user.photoURL || null
          );
        }
      } catch (err: any) {
        if (active) {
          setError(err?.message || "Could not complete Google sign-in. Please try again.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleContinue = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const fbUser = result.user;
      const email = fbUser.email;
      if (!email) {
        throw new Error("Google did not return an email address.");
      }
      await finalizeGoogleSignIn(
        email,
        fbUser.displayName || email.split("@")[0],
        fbUser.photoURL || null
      );
    } catch (err: any) {
      const code = err?.code || "";
      if (
        code === "auth/popup-blocked" ||
        code === "auth/cancelled-popup-request" ||
        code === "auth/operation-not-supported-in-this-environment"
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirErr: any) {
          setError(redirErr?.message || "Google sign-in redirect failed.");
        }
      } else if (code !== "auth/popup-closed-by-user") {
        setError(err?.message || "Sign-in failed. Please try again.");
      }
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4EEE5] text-[#3D2D27] flex flex-col lg:flex-row lg:items-stretch lg:justify-center gap-3 lg:gap-5 p-2.5 sm:p-4">
      {/* LEFT / TOP BRAND HERO PANEL (matches Mobile-Asset-Hub) */}
      <section className="relative overflow-hidden rounded-[20px] lg:rounded-[22px] bg-gradient-to-br from-[#C85C3E] to-[#9E3F2B] text-[#FFF8EF] p-5 sm:p-7 lg:p-10 lg:flex-1 flex flex-col justify-between shadow-[0_8px_24px_rgba(61,45,39,0.12)]">
        {/* Decorative background curves */}
        <div className="pointer-events-none absolute -top-20 -right-20 h-48 w-48 rounded-full bg-[#F6DFD2]/25" />
        <div className="pointer-events-none hidden lg:block absolute -left-24 -bottom-24 h-60 w-60 rounded-full bg-[#B84F35]/50" />

        {/* Mobile Header Layout */}
        <div className="lg:hidden relative z-10 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex bg-white px-3 py-1.5 rounded-xl shadow-sm">
                <img
                  src={LOGO_SRC}
                  alt="Knowledge Park"
                  className="h-10 sm:h-11 w-auto object-contain"
                />
              </div>
              <p className="text-[11px] font-semibold text-[#F6DFD2]">
                Refine skills, Reform career
              </p>
            </div>

            <div className="text-right shrink-0 flex flex-col items-end">
              <span className="text-xs font-bold italic leading-tight text-[#FFF8EF] -rotate-6 mb-1.5">
                Your
                <br />
                Success
                <br />
                Our Mission
              </span>
              <BookOpen className="h-11 w-11 text-[#F6DFD2]/90" />
            </div>
          </div>

          <div className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#FFF8EF] border border-[#F0D8C9] text-[#8E422E]">
            <span className="h-6 w-6 rounded-lg bg-[#F6DFD2] flex items-center justify-center">
              <Sparkles className="h-3.5 w-3.5 text-[#C85C3E]" />
            </span>
            <span className="text-[11px] font-bold">Your next learning win starts here</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#C85C3E]" />
          </div>
        </div>

        {/* Desktop Header Layout */}
        <div className="hidden lg:flex flex-col justify-between h-full relative z-10 space-y-6">
          <div className="space-y-5">
            <div className="inline-flex bg-white px-3.5 py-2 rounded-2xl shadow-md">
              <img
                src={LOGO_SRC}
                alt="Knowledge Park"
                className="h-12 w-auto object-contain"
              />
            </div>
            <p className="text-xs font-semibold text-[#F6DFD2]">
              Refine skills, Reform career
            </p>

            <p className="text-lg leading-relaxed text-[#FFF8EF] max-w-xs font-medium">
              Your focused space to learn, practice, and make progress every day.
            </p>

            <div className="space-y-3 pt-1">
              {[
                { icon: Sparkles, label: "Personalized learning" },
                { icon: Trophy, label: "Practice with confidence" },
                { icon: BarChart3, label: "See your progress" },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="flex items-center gap-3">
                    <span className="h-8 w-8 rounded-xl bg-[#FFF8EF] text-[#C85C3E] flex items-center justify-center shrink-0">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="text-sm font-semibold text-[#FFF8EF]">{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-center gap-4 py-2">
            <span className="text-xl font-bold italic text-[#FFF8EF] leading-snug -rotate-6">
              Your
              <br />
              Success
              <br />
              Our Mission
            </span>
            <BookOpen className="h-16 w-16 text-[#F6DFD2]/90" />
          </div>

          {/* Weekly Study Snapshot Card */}
          <div className="rounded-[18px] p-4 bg-[#FFF8EF]/15 border border-[#FFF8EF]/25 backdrop-blur-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-extrabold tracking-[0.12em] text-[#F6DFD2]">
                THIS WEEK
              </span>
              <TrendingUp className="h-4 w-4 text-[#FFF8EF]" />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="text-lg font-extrabold text-[#FFF8EF]">12.5h</div>
                <div className="text-[10px] text-[#F6DFD2]">Study time</div>
              </div>
              <div>
                <div className="text-lg font-extrabold text-[#FFF8EF]">86%</div>
                <div className="text-[10px] text-[#F6DFD2]">Accuracy</div>
              </div>
              <div>
                <div className="text-lg font-extrabold text-[#FFF8EF]">07</div>
                <div className="text-[10px] text-[#F6DFD2]">Topics done</div>
              </div>
            </div>

            <div className="h-12 flex items-end gap-2 pt-1">
              {[38, 56, 44, 74, 62, 88, 68].map((h, i) => (
                <div
                  key={i}
                  className="flex-1 h-full rounded-md bg-[#FFF8EF]/15 flex items-end"
                >
                  <div
                    className="w-full rounded-md bg-[#F6DFD2]"
                    style={{ height: `${h}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* RIGHT / BOTTOM AUTH PANEL (Warm Ivory Card with Google-only Sign In) */}
      <section className="flex-1 lg:flex-none lg:w-full lg:max-w-[520px] bg-[#FFFDF9] border border-[#DFD1C3] border-t-[3px] border-t-[#C85C3E] lg:border-t lg:border-t-[#DFD1C3] rounded-[20px] lg:rounded-[22px] p-6 sm:p-9 shadow-[0_12px_28px_rgba(61,45,39,0.08)] flex flex-col justify-between">
        <div className="space-y-6 my-auto">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F6DFD2] text-[#8E422E]">
            <Lock className="h-3.5 w-3.5 text-[#C85C3E]" />
            <span className="text-[10px] font-extrabold tracking-wider">
              SECURE STUDENT ACCESS
            </span>
          </div>

          <div className="space-y-2">
            <h1 className="font-serif-display text-2xl sm:text-[28px] font-extrabold text-[#3D2D27]">
              Welcome Back 👋
            </h1>
            <p className="text-sm text-[#76645B] leading-relaxed">
              Sign in or register in one tap to continue your learning journey with Knowledge Park.
            </p>
          </div>

          {error && (
            <div className="rounded-xl bg-[#FDF2F0] border border-[#F0C8C2] px-4 py-3 text-xs font-semibold text-[#B84F3D] text-center">
              {error}
            </div>
          )}

          {/* Google-only Primary CTA */}
          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={handleGoogleContinue}
              disabled={loading}
              className="w-full h-14 px-5 rounded-[14px] bg-[#C85C3E] hover:bg-[#B44F33] active:scale-[0.99] text-white font-bold text-sm sm:text-base shadow-[0_6px_18px_rgba(200,92,62,0.28)] flex items-center justify-center gap-3 transition-all disabled:opacity-60 cursor-pointer"
            >
              <span className="h-8 w-8 rounded-lg bg-white flex items-center justify-center shrink-0 shadow-2xs">
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#C85C3E]" />
                ) : (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg>
                )}
              </span>
              <span>{loading ? "Connecting with Google..." : "Continue with Google"}</span>
              {!loading && <ArrowRight className="h-4 w-4 ml-0.5" />}
            </button>

            <p className="text-center text-xs text-[#8B786D]">
              New students will pick their Board &amp; Standard right after sign-in.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-center gap-3 pt-6 opacity-75">
          <span className="h-px w-6 bg-[#A49186]" />
          <span className="text-[11px] font-semibold text-[#76645B]">
            Better Learning &nbsp;•&nbsp; Brighter Future
          </span>
          <span className="h-px w-6 bg-[#A49186]" />
        </div>
      </section>
    </div>
  );
}
