import React, { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Router as WouterRouter, Switch, useLocation } from "wouter";
import { setApiTokenGetter, studentApi } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { BottomNav } from "@/components/BottomNav";
import { LoginPage } from "@/pages/LoginPage";
import { OnboardingPage } from "@/pages/OnboardingPage";
import { HomePage } from "@/pages/HomePage";
import { TopicsPage } from "@/pages/TopicsPage";
import { LiveTestConfigPage } from "@/pages/LiveTestConfigPage";
import { LiveTestPage } from "@/pages/LiveTestPage";
import { ResultPage } from "@/pages/ResultPage";
import { HistoryPage } from "@/pages/HistoryPage";
import { SavedPage } from "@/pages/SavedPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { QuestionsPdfPage } from "@/pages/QuestionsPdfPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

setApiTokenGetter(() => useAppStore.getState().token);

function AuthenticatedShell() {
  const [location] = useLocation();
  const { token, user, setAuth, setHistory, setSavedQuestions } = useAppStore();

  // Sync latest profile, history & saved questions silently on mount when logged in
  useEffect(() => {
    if (!token) return;
    let active = true;
    (async () => {
      try {
        const [me, hist, saved] = await Promise.all([
          studentApi.getMe().catch(() => null),
          studentApi.getTestHistory().catch(() => null),
          studentApi.getSavedQuestions().catch(() => null),
        ]);
        if (!active) return;
        if (me) setAuth(token, me);
        if (hist?.data) setHistory(hist.data);
        if (saved?.data) setSavedQuestions(saved.data);
      } catch {
        // ignore network hiccup
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  if (!token || !user) {
    return <LoginPage />;
  }

  if (!user.boardId || !user.standardId) {
    return <OnboardingPage />;
  }

  const hideBottomNav = location.startsWith("/live-test") && !location.startsWith("/live-test-config");

  return (
    <>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/topics" component={TopicsPage} />
        <Route path="/live-test-config" component={LiveTestConfigPage} />
        <Route path="/pdf-paper" component={QuestionsPdfPage} />
        <Route path="/live-test" component={LiveTestPage} />
        <Route path="/result" component={ResultPage} />
        <Route path="/history" component={HistoryPage} />
        <Route path="/saved" component={SavedPage} />
        <Route path="/settings" component={SettingsPage} />
        <Route>{() => <Redirect to="/" replace />}</Route>
      </Switch>
      {!hideBottomNav && <BottomNav />}
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base="/student">
        <AuthenticatedShell />
      </WouterRouter>
    </QueryClientProvider>
  );
}
