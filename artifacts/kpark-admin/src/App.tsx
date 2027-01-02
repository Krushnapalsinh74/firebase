import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAppInit } from "@/hooks/use-app-init";
import { AuthGuard } from "@/components/auth-guard";
import { AppLayout } from "@/components/app-layout";
import NotFound from "@/pages/not-found";

import LoginPage from "@/pages/login";
import DashboardPage from "@/pages/dashboard";
import HierarchyPage from "@/pages/hierarchy";
import GeneratePage from "@/pages/generate";
import QuestionsPage from "@/pages/questions";
import FlaggedQuestionsPage from "@/pages/flagged-questions";
import JobsPage from "@/pages/jobs";
import ProvidersPage from "@/pages/providers";
import PapersPage from "@/pages/papers";
import AnalyticsPage from "@/pages/analytics";
import TranslatePage from "@/pages/translate";
import PlansPage from "@/pages/plans";
import PaymentsPage from "@/pages/payments";
import StudentsPage from "@/pages/students";
import SettingsPage from "@/pages/settings";
import StudentAiControlPage from "@/pages/student-ai";
import BrowserPage from "@/pages/browser";
import ChromeBrowserPage from "@/pages/chrome-browser";
import PdfExtractorPage from "@/pages/pdf-extractor";
import SubAdminsPage from "@/pages/sub-admins";
import ApprovalsPage from "@/pages/approvals";
import ActivityLogsPage from "@/pages/activity-logs";
import MevadaSchoolPage from "@/pages/mevada-school";
import MevadaSchoolAdminPage from "@/pages/mevada-school-admin";

const queryClient = new QueryClient();

function AdminProtectedRoutes() {
  return (
    <AuthGuard>
      <AppLayout>
        <Switch>
          <Route path="/dashboard" component={DashboardPage} />
          <Route path="/approvals" component={ApprovalsPage} />
          <Route path="/sub-admins" component={SubAdminsPage} />
          <Route path="/activity-logs" component={ActivityLogsPage} />
          <Route path="/hierarchy" component={HierarchyPage} />
          <Route path="/generate" component={GeneratePage} />
          <Route path="/pdf-extractor" component={PdfExtractorPage} />
          <Route path="/questions" component={QuestionsPage} />
          <Route path="/flagged-questions" component={FlaggedQuestionsPage} />
          <Route path="/jobs" component={JobsPage} />
          <Route path="/providers" component={ProvidersPage} />
          <Route path="/browser" component={BrowserPage} />
          <Route path="/chrome-browser" component={ChromeBrowserPage} />
          <Route path="/papers" component={PapersPage} />
          <Route path="/analytics" component={AnalyticsPage} />
          <Route path="/translate" component={TranslatePage} />
          <Route path="/plans" component={PlansPage} />
          <Route path="/payments" component={PaymentsPage} />
          <Route path="/students" component={StudentsPage} />
          <Route path="/student-ai" component={StudentAiControlPage} />
          <Route path="/settings" component={SettingsPage} />
          <Route path="/" component={() => <Redirect to="/dashboard" replace />} />
          <Route component={NotFound} />
        </Switch>
      </AppLayout>
    </AuthGuard>
  );
}

function AppRoutes() {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/mevadaschool") return <MevadaSchoolPage />;
  if (pathname === "/mevadaschooladmin" || pathname === "/mevadaschool/admin") {
    return <MevadaSchoolAdminPage />;
  }

  return (
    <WouterRouter base="/kparkadmin">
      <Switch>
        <Route path="/login" component={LoginPage} />
        <Route path="/" component={() => <Redirect to="/dashboard" replace />} />
        <Route path="/:rest*" component={AdminProtectedRoutes} />
      </Switch>
    </WouterRouter>
  );
}

export default function App() {
  useAppInit();

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppRoutes />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
