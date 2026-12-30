import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Folder, Loader2, LogOut, Plus, School, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/hooks/use-auth";

type Id = string | number;
type FolderLevel = "boards" | "standards" | "subjects" | "chapters" | "topics";
type Selection = Partial<Record<"boardId" | "standardId" | "subjectId" | "chapterId" | "topicId", string>>;

interface FolderRecord {
  id: Id;
  name: string;
  code?: string;
  description?: string | null;
  isActive?: boolean;
  orderIndex?: number;
  boardId?: Id;
  standardId?: Id;
  subjectId?: Id;
  chapterId?: Id;
}

interface SchoolContent {
  boards: FolderRecord[];
  standards: FolderRecord[];
  subjects: FolderRecord[];
  chapters: FolderRecord[];
  topics: FolderRecord[];
  questions: Array<{ id: Id; topicId?: Id; isActive?: boolean }>;
}

interface AdminUser {
  name?: string;
  email?: string;
  role?: string;
  permissions?: string[];
}

const idMatches = (left: Id | undefined, right: string | undefined) => String(left ?? "") === String(right ?? "");
const activeOnly = <T extends { isActive?: boolean }>(items: T[]) => items.filter((item) => item.isActive !== false);
const makeCode = (name: string) => name.trim().replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toUpperCase().slice(0, 24);
const parseId = (id: string) => {
  const numericId = Number(id);
  return Number.isNaN(numericId) ? id : numericId;
};

export default function MevadaSchoolAdminPage() {
  const token = useAuthStore((state) => state.token);
  const setToken = useAuthStore((state) => state.setToken);
  const setUser = useAuthStore((state) => state.setUser);
  const logout = useAuthStore((state) => state.logout);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(Boolean(token));
  const [verificationRetry, setVerificationRetry] = useState(0);
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [content, setContent] = useState<SchoolContent | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState("");
  const [selection, setSelection] = useState<Selection>({});
  const [folderName, setFolderName] = useState("");
  const [folderCode, setFolderCode] = useState("");
  const [folderLevel, setFolderLevel] = useState("1");
  const [folderDescription, setFolderDescription] = useState("");
  const [saveError, setSaveError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const refreshContent = useCallback(async () => {
    setContentLoading(true);
    setContentError("");
    try {
      const response = await fetch("/api/mevada-school/data");
      const result = await response.json().catch(() => ({ error: "Could not load school folders." }));
      if (!response.ok) throw new Error(result.error || `Could not load folders (HTTP ${response.status}).`);

      setContent({
        boards: Array.isArray(result.boards) ? result.boards : [],
        standards: Array.isArray(result.standards) ? result.standards : [],
        subjects: Array.isArray(result.subjects) ? result.subjects : [],
        chapters: Array.isArray(result.chapters) ? result.chapters : [],
        topics: Array.isArray(result.topics) ? result.topics : [],
        questions: Array.isArray(result.questions) ? result.questions : [],
      });
    } catch (error) {
      setContentError(error instanceof Error ? error.message : "Could not load school folders.");
      throw error;
    } finally {
      setContentLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setAdminUser(null);
      setAuthLoading(false);
      setContent(null);
      return;
    }

    const controller = new AbortController();
    setAuthLoading(true);
    setAuthError("");
    void fetch("/api/auth/me", {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Admin verification failed (HTTP ${response.status}).`);
        return result as AdminUser;
      })
      .then(async (user) => {
        setAdminUser(user);
        await refreshContent().catch((error) => {
          if (!controller.signal.aborted) {
            setContentError(error instanceof Error ? error.message : "Could not load school folders.");
          }
        });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setAuthError(error instanceof Error ? error.message : "Could not verify the administrator account.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuthLoading(false);
      });

    return () => controller.abort();
  }, [token, refreshContent, verificationRetry]);

  const currentLevel: FolderLevel | null = !selection.boardId
    ? "boards"
    : !selection.standardId
      ? "standards"
      : !selection.subjectId
        ? "subjects"
        : !selection.chapterId
          ? "chapters"
          : !selection.topicId
            ? "topics"
            : null;

  const currentFolders = useMemo(() => {
    if (!content || !currentLevel) return [];
    switch (currentLevel) {
      case "boards":
        return activeOnly(content.boards);
      case "standards":
        return activeOnly(content.standards.filter((item) => idMatches(item.boardId, selection.boardId)));
      case "subjects":
        return activeOnly(content.subjects.filter((item) => idMatches(item.standardId, selection.standardId)));
      case "chapters":
        return activeOnly(content.chapters.filter((item) => idMatches(item.subjectId, selection.subjectId)));
      case "topics":
        return activeOnly(content.topics.filter((item) => idMatches(item.chapterId, selection.chapterId)));
    }
  }, [content, currentLevel, selection.boardId, selection.standardId, selection.subjectId, selection.chapterId]);

  const selectedFolder = (key: keyof Selection) => {
    if (!content || !selection[key]) return undefined;
    const records: Record<keyof Selection, FolderRecord[]> = {
      boardId: content.boards,
      standardId: content.standards,
      subjectId: content.subjects,
      chapterId: content.chapters,
      topicId: content.topics,
    };
    return records[key].find((item) => idMatches(item.id, selection[key]));
  };

  const breadcrumbs = [
    { key: "boardId" as const, label: selectedFolder("boardId")?.name },
    { key: "standardId" as const, label: selectedFolder("standardId")?.name },
    { key: "subjectId" as const, label: selectedFolder("subjectId")?.name },
    { key: "chapterId" as const, label: selectedFolder("chapterId")?.name },
    { key: "topicId" as const, label: selectedFolder("topicId")?.name },
  ].filter((item): item is { key: keyof Selection; label: string } => Boolean(item.label));

  const selectedTopicQuestionCount = useMemo(
    () => activeOnly(content?.questions || []).filter((question) => idMatches(question.topicId, selection.topicId)).length,
    [content, selection.topicId]
  );

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginLoading(true);
    setLoginError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: loginForm.email.trim().toLowerCase(),
          password: loginForm.password,
        }),
      });
      const result = await response.json().catch(() => ({ error: "Sign-in failed." }));
      if (!response.ok) throw new Error(result.error || `Sign-in failed (HTTP ${response.status}).`);
      if (result.user?.role === "student") throw new Error("Student accounts cannot manage school folders.");
      if (typeof result.token !== "string" || !result.token) throw new Error("The server did not return an admin session.");

      setUser(result.user);
      setToken(result.token);
      setLoginForm((previous) => ({ ...previous, password: "" }));
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Could not sign in.");
    } finally {
      setLoginLoading(false);
    }
  };

  const selectFolder = (folder: FolderRecord) => {
    const id = String(folder.id);
    if (currentLevel === "boards") setSelection({ boardId: id });
    else if (currentLevel === "standards") setSelection((previous) => ({ ...previous, standardId: id, subjectId: undefined, chapterId: undefined, topicId: undefined }));
    else if (currentLevel === "subjects") setSelection((previous) => ({ ...previous, subjectId: id, chapterId: undefined, topicId: undefined }));
    else if (currentLevel === "chapters") setSelection((previous) => ({ ...previous, chapterId: id, topicId: undefined }));
    else if (currentLevel === "topics") setSelection((previous) => ({ ...previous, topicId: id }));
  };

  const goToBreadcrumb = (index: number) => {
    const keys: Array<keyof Selection> = ["boardId", "standardId", "subjectId", "chapterId", "topicId"];
    const next: Selection = {};
    for (let position = 0; position <= index; position += 1) {
      const key = keys[position];
      if (key && selection[key]) next[key] = selection[key];
    }
    setSelection(next);
  };

  const handleCreateFolder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !currentLevel) return;
    if (!folderName.trim()) {
      setSaveError("Enter a folder name.");
      return;
    }

    const code = folderCode.trim() || makeCode(folderName);
    const nextOrder = currentFolders.length + 1;
    const folderData: Record<FolderLevel, Record<string, unknown>> = {
      boards: { name: folderName.trim(), code, description: folderDescription.trim() || undefined },
      standards: { name: folderName.trim(), level: Number(folderLevel), boardId: parseId(selection.boardId!) },
      subjects: { name: folderName.trim(), code, standardId: parseId(selection.standardId!) },
      chapters: { name: folderName.trim(), orderIndex: nextOrder, subjectId: parseId(selection.subjectId!) },
      topics: {
        name: folderName.trim(),
        orderIndex: nextOrder,
        description: folderDescription.trim() || undefined,
        chapterId: parseId(selection.chapterId!),
      },
    };

    setIsSaving(true);
    setSaveError("");
    try {
      const response = await fetch("/api/mevada-school/folders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ folderType: currentLevel, ...folderData[currentLevel] }),
      });
      const result = await response.json().catch(() => ({ error: "Could not save this folder." }));
      if (!response.ok) throw new Error(result.error || `Could not save folder (HTTP ${response.status}).`);

      setFolderName("");
      setFolderCode("");
      setFolderDescription("");
      await refreshContent();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save this folder.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!token) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-10">
        <div className="mx-auto max-w-5xl">
          <SchoolHeader />
          <Card className="mx-auto mt-8 max-w-md">
            <CardHeader>
              <CardTitle>Mevada School admin sign in</CardTitle>
              <CardDescription>Use your administrator account to manage the school’s public learning folders.</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={handleLogin}>
                <div className="space-y-2">
                  <Label htmlFor="mevada-admin-email">Admin email</Label>
                  <Input
                    id="mevada-admin-email"
                    type="email"
                    autoComplete="username"
                    required
                    value={loginForm.email}
                    onChange={(event) => setLoginForm((previous) => ({ ...previous, email: event.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mevada-admin-password">Password</Label>
                  <Input
                    id="mevada-admin-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={loginForm.password}
                    onChange={(event) => setLoginForm((previous) => ({ ...previous, password: event.target.value }))}
                  />
                </div>
                {loginError && (
                  <Alert variant="destructive">
                    <AlertTitle>Sign-in failed</AlertTitle>
                    <AlertDescription>{loginError}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" className="w-full" disabled={loginLoading}>
                  {loginLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {loginLoading ? "Signing in..." : "Sign in to Mevada School admin"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  if (authLoading) {
    return <LoadingPage label="Verifying administrator..." />;
  }

  if (authError) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-10">
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" /> Could not verify admin session</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{authError}</p>
            <div className="flex gap-2">
              <Button onClick={() => setVerificationRetry((value) => value + 1)}>Retry</Button>
              <Button variant="outline" onClick={logout}>Sign out</Button>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  const userRole = String(adminUser?.role || "").toLowerCase();
  const mayManage = ["admin", "superadmin"].includes(userRole) || adminUser?.permissions?.includes("hierarchy");
  if (!mayManage) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-10">
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" /> Access denied</CardTitle>
            <CardDescription>This account does not have permission to manage school folders.</CardDescription>
          </CardHeader>
          <CardContent><Button variant="outline" onClick={logout}>Sign out</Button></CardContent>
        </Card>
      </main>
    );
  }

  const folderLabels: Record<FolderLevel, string> = {
    boards: "Board",
    standards: "Grade / standard",
    subjects: "Subject",
    chapters: "Chapter",
    topics: "Topic",
  };
  const folderPlural: Record<FolderLevel, string> = {
    boards: "Boards",
    standards: "Grades / standards",
    subjects: "Subjects",
    chapters: "Chapters",
    topics: "Topics",
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <SchoolHeader />
          <div className="flex items-center gap-2">
            <Button variant="outline" asChild>
              <a href="/mevadaschool"><BookOpen className="mr-2 h-4 w-4" /> Public page</a>
            </Button>
            <Button variant="ghost" onClick={logout} aria-label="Sign out">
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </Button>
          </div>
        </header>

        <div>
          <h1 className="text-2xl font-bold">School folder manager</h1>
          <p className="text-sm text-muted-foreground">
            Signed in as {adminUser?.name || adminUser?.email}. Mevada School folders are stored separately from the main admin hierarchy.
          </p>
        </div>

        {contentError && (
          <Alert variant="destructive">
            <AlertTitle>Could not load folders</AlertTitle>
            <AlertDescription>{contentError}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button variant="ghost" size="sm" onClick={() => setSelection({})}>
            <Folder className="mr-1.5 h-4 w-4" /> All boards
          </Button>
          {breadcrumbs.map((item, index) => (
            <span key={item.key} className="flex items-center gap-1">
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
              <Button variant="ghost" size="sm" onClick={() => goToBreadcrumb(index)}>{item.label}</Button>
            </span>
          ))}
        </div>

        {contentLoading ? (
          <LoadingPage label="Loading school folders..." />
        ) : currentLevel ? (
          <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
            <Card>
              <CardHeader>
                <CardTitle>{folderPlural[currentLevel]}</CardTitle>
                <CardDescription>Select a folder to manage its children.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {currentFolders.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    No folders here yet. Add the first one using the form.
                  </p>
                ) : currentFolders.map((folder) => (
                  <button
                    key={`${currentLevel}-${folder.id}`}
                    type="button"
                    onClick={() => selectFolder(folder)}
                    className="flex w-full items-center gap-3 rounded-lg border bg-card p-3 text-left hover:border-primary/50 hover:bg-primary/5"
                  >
                    <Folder className="h-5 w-5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 truncate font-medium">{folder.name}</span>
                    <Badge variant="secondary">{countChildren(content, currentLevel, folder.id)}</Badge>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </button>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5" /> Add {folderLabels[currentLevel]}</CardTitle>
                <CardDescription>
                  {currentLevel === "boards" ? "This will create a top-level school folder." : `This will add a ${folderLabels[currentLevel].toLowerCase()} under ${breadcrumbs[breadcrumbs.length - 1]?.label || "the selected parent"}.`}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="space-y-4" onSubmit={handleCreateFolder}>
                  <div className="space-y-2">
                    <Label htmlFor="school-folder-name">{folderLabels[currentLevel]} name</Label>
                    <Input
                      id="school-folder-name"
                      required
                      maxLength={120}
                      value={folderName}
                      onChange={(event) => setFolderName(event.target.value)}
                    />
                  </div>
                  {(currentLevel === "boards" || currentLevel === "subjects") && (
                    <div className="space-y-2">
                      <Label htmlFor="school-folder-code">Code (optional)</Label>
                      <Input
                        id="school-folder-code"
                        maxLength={24}
                        placeholder={makeCode(folderName) || "Auto-generated from the name"}
                        value={folderCode}
                        onChange={(event) => setFolderCode(event.target.value)}
                      />
                    </div>
                  )}
                  {currentLevel === "standards" && (
                    <div className="space-y-2">
                      <Label htmlFor="school-folder-level">Grade / level number</Label>
                      <Input
                        id="school-folder-level"
                        type="number"
                        min="0"
                        required
                        value={folderLevel}
                        onChange={(event) => setFolderLevel(event.target.value)}
                      />
                    </div>
                  )}
                  {(currentLevel === "boards" || currentLevel === "topics") && (
                    <div className="space-y-2">
                      <Label htmlFor="school-folder-description">Description (optional)</Label>
                      <Textarea
                        id="school-folder-description"
                        maxLength={500}
                        value={folderDescription}
                        onChange={(event) => setFolderDescription(event.target.value)}
                      />
                    </div>
                  )}
                  {saveError && (
                    <Alert variant="destructive">
                      <AlertTitle>Could not add folder</AlertTitle>
                      <AlertDescription>{saveError}</AlertDescription>
                    </Alert>
                  )}
                  <Button type="submit" className="w-full" disabled={isSaving}>
                    {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                    {isSaving ? "Saving folder..." : `Add ${folderLabels[currentLevel]}`}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>{selectedFolder("topicId")?.name || "Topic content"}</CardTitle>
              <CardDescription>Learning items in this topic on the public page.</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center gap-3">
              <BookOpen className="h-5 w-5 text-primary" />
              <span>{selectedTopicQuestionCount} learning items</span>
              <Button variant="outline" size="sm" onClick={() => goToBreadcrumb(3)} className="ml-auto">
                <ArrowLeft className="mr-2 h-4 w-4" /> Back to topics
              </Button>
            </CardContent>
          </Card>
        )}

        {contentError && <Button variant="outline" onClick={() => void refreshContent()}>Retry loading folders</Button>}
      </div>
    </main>
  );
}

function SchoolHeader() {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <School className="h-6 w-6" />
      </div>
      <div>
        <p className="font-bold">Mevada School</p>
        <p className="text-xs text-muted-foreground">Separate content administration</p>
      </div>
    </div>
  );
}

function LoadingPage({ label }: { label: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center gap-3 bg-slate-50">
      <Loader2 className="h-7 w-7 animate-spin text-primary" />
      <span className="text-sm text-muted-foreground">{label}</span>
    </main>
  );
}

function countChildren(content: SchoolContent | null, level: FolderLevel, id: Id) {
  if (!content) return 0;
  if (level === "boards") return content.standards.filter((item) => idMatches(item.boardId, String(id))).length;
  if (level === "standards") return content.subjects.filter((item) => idMatches(item.standardId, String(id))).length;
  if (level === "subjects") return content.chapters.filter((item) => idMatches(item.subjectId, String(id))).length;
  if (level === "chapters") return content.topics.filter((item) => idMatches(item.chapterId, String(id))).length;
  return content.questions.filter((item) => idMatches(item.topicId, String(id))).length;
}
