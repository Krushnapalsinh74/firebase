import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Folder, Loader2, RotateCcw, School } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type Id = string | number;

interface FolderRecord {
  id: Id;
  name: string;
  description?: string | null;
  isActive?: boolean;
  orderIndex?: number;
  boardId?: Id;
  standardId?: Id;
  subjectId?: Id;
  chapterId?: Id;
}

interface SchoolQuestion {
  id: Id;
  question?: string;
  options?: unknown;
  correctAnswer?: string;
  explanation?: string;
  topicId?: Id;
  isActive?: boolean;
}

interface SchoolContent {
  boards: FolderRecord[];
  standards: FolderRecord[];
  subjects: FolderRecord[];
  chapters: FolderRecord[];
  topics: FolderRecord[];
  questions: SchoolQuestion[];
}

type FolderLevel = "boards" | "standards" | "subjects" | "chapters" | "topics";
type Selection = Partial<Record<"boardId" | "standardId" | "subjectId" | "chapterId" | "topicId", string>>;

const idMatches = (left: Id | undefined, right: string | undefined) => String(left ?? "") === String(right ?? "");
const activeOnly = <T extends { isActive?: boolean }>(items: T[]) => items.filter((item) => item.isActive !== false);
const ordered = (items: FolderRecord[]) => [...items].sort((a, b) => {
  const orderDifference = (a.orderIndex ?? Number.MAX_SAFE_INTEGER) - (b.orderIndex ?? Number.MAX_SAFE_INTEGER);
  return orderDifference || a.name.localeCompare(b.name);
});

export default function MevadaSchoolPage() {
  const [form, setForm] = useState({ name: "", mobile: "", email: "" });
  const [content, setContent] = useState<SchoolContent | null>(null);
  const [selection, setSelection] = useState<Selection>({});
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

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
        return ordered(activeOnly(content.boards));
      case "standards":
        return ordered(activeOnly(content.standards.filter((item) => idMatches(item.boardId, selection.boardId))));
      case "subjects":
        return ordered(activeOnly(content.subjects.filter((item) => idMatches(item.standardId, selection.standardId))));
      case "chapters":
        return ordered(activeOnly(content.chapters.filter((item) => idMatches(item.subjectId, selection.subjectId))));
      case "topics":
        return ordered(activeOnly(content.topics.filter((item) => idMatches(item.chapterId, selection.chapterId))));
    }
  }, [content, currentLevel, selection.boardId, selection.standardId, selection.subjectId, selection.chapterId]);

  const visibleFolders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? currentFolders.filter((item) => `${item.name} ${item.description || ""}`.toLowerCase().includes(query))
      : currentFolders;
  }, [currentFolders, search]);

  const currentQuestions = useMemo(() => {
    if (!content || !selection.topicId) return [];
    return activeOnly(content.questions.filter((question) => idMatches(question.topicId, selection.topicId)));
  }, [content, selection.topicId]);

  const selectedFolder = (key: keyof Selection) => {
    const id = selection[key];
    if (!id || !content) return undefined;
    const records: Record<keyof Selection, FolderRecord[]> = {
      boardId: content.boards,
      standardId: content.standards,
      subjectId: content.subjects,
      chapterId: content.chapters,
      topicId: content.topics,
    };
    return records[key].find((item) => idMatches(item.id, id));
  };

  const breadcrumbs = [
    { key: "boardId" as const, label: selectedFolder("boardId")?.name },
    { key: "standardId" as const, label: selectedFolder("standardId")?.name },
    { key: "subjectId" as const, label: selectedFolder("subjectId")?.name },
    { key: "chapterId" as const, label: selectedFolder("chapterId")?.name },
    { key: "topicId" as const, label: selectedFolder("topicId")?.name },
  ].filter((item): item is { key: keyof Selection; label: string } => Boolean(item.label));

  const submitForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    const mobileDigits = form.mobile.replace(/\D/g, "");
    if (mobileDigits.length < 7 || mobileDigits.length > 15) {
      setError("Enter a valid mobile number (7–15 digits).");
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch("/api/mevada-school/data");
      if (!response.ok) {
        const result = await response.json().catch(() => ({ error: "Could not load school content." }));
        throw new Error(result.error || `Could not load school content (HTTP ${response.status}).`);
      }

      const result = await response.json();
      setContent({
        boards: Array.isArray(result.boards) ? result.boards : [],
        standards: Array.isArray(result.standards) ? result.standards : [],
        subjects: Array.isArray(result.subjects) ? result.subjects : [],
        chapters: Array.isArray(result.chapters) ? result.chapters : [],
        topics: Array.isArray(result.topics) ? result.topics : [],
        questions: Array.isArray(result.questions) ? result.questions : [],
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load school content.");
    } finally {
      setIsLoading(false);
    }
  };

  const selectFolder = (folder: FolderRecord) => {
    const id = String(folder.id);
    setSearch("");
    setSelection((previous) => {
      if (currentLevel === "boards") return { boardId: id };
      if (currentLevel === "standards") return { ...previous, standardId: id, subjectId: undefined, chapterId: undefined, topicId: undefined };
      if (currentLevel === "subjects") return { ...previous, subjectId: id, chapterId: undefined, topicId: undefined };
      if (currentLevel === "chapters") return { ...previous, chapterId: id, topicId: undefined };
      if (currentLevel === "topics") return { ...previous, topicId: id };
      return previous;
    });
  };

  const goToBreadcrumb = (index: number) => {
    const keys: Array<keyof Selection> = ["boardId", "standardId", "subjectId", "chapterId", "topicId"];
    const next: Selection = {};
    for (let position = 0; position <= index; position += 1) {
      const key = keys[position];
      if (key && selection[key]) next[key] = selection[key];
    }
    setSelection(next);
    setSearch("");
  };

  const reset = () => {
    setContent(null);
    setSelection({});
    setSearch("");
    setError("");
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <School className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Mevada School</h1>
            <p className="text-sm text-muted-foreground">Browse your educational resources</p>
          </div>
        </header>

        {!content ? (
          <Card className="mx-auto max-w-xl">
            <CardHeader>
              <CardTitle>Get started</CardTitle>
              <CardDescription>Enter your details to open the school’s learning folders.</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={submitForm}>
                <div className="space-y-2">
                  <Label htmlFor="mevada-name">Name</Label>
                  <Input
                    id="mevada-name"
                    autoComplete="name"
                    required
                    maxLength={100}
                    value={form.name}
                    onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mevada-mobile">Mobile number</Label>
                  <Input
                    id="mevada-mobile"
                    type="tel"
                    autoComplete="tel"
                    inputMode="tel"
                    required
                    maxLength={24}
                    placeholder="+91 98765 43210"
                    value={form.mobile}
                    onChange={(event) => setForm((previous) => ({ ...previous, mobile: event.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mevada-email">Email address</Label>
                  <Input
                    id="mevada-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={form.email}
                    onChange={(event) => setForm((previous) => ({ ...previous, email: event.target.value }))}
                  />
                </div>
                {error && (
                  <Alert variant="destructive">
                    <AlertTitle>Unable to open the learning folders</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" className="w-full" disabled={isLoading}>
                  {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <BookOpen className="mr-2 h-4 w-4" />}
                  {isLoading ? "Loading resources..." : "Open learning folders"}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Your contact details are used only for this session and are not saved.
                </p>
              </form>
            </CardContent>
          </Card>
        ) : (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm text-muted-foreground">Welcome, {form.name.trim()}</p>
                <h2 className="text-2xl font-bold">Learning folders</h2>
              </div>
              <Button variant="outline" onClick={reset}>
                <RotateCcw className="mr-2 h-4 w-4" /> Start over
              </Button>
            </div>

            <Card>
              <CardHeader className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => goToBreadcrumb(-1)}
                  >
                    <Folder className="mr-1.5 h-4 w-4" /> All boards
                  </Button>
                  {breadcrumbs.map((item, index) => (
                    <span key={item.key} className="flex items-center gap-1">
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => goToBreadcrumb(index)}>
                        {item.label}
                      </Button>
                    </span>
                  ))}
                </div>
                <CardDescription>
                  Browse the boards, grades, subjects, chapters, and topics added by the school.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {currentLevel && currentFolders.length > 0 && (
                  <Input
                    aria-label="Search folders"
                    placeholder="Search folders..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                )}
                {selection.topicId && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToBreadcrumb(3)}
                  >
                    <ArrowLeft className="mr-2 h-4 w-4" /> Back to topics
                  </Button>
                )}

                {currentLevel && visibleFolders.length > 0 ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {visibleFolders.map((folder) => (
                      <button
                        key={`${currentLevel}-${folder.id}`}
                        type="button"
                        onClick={() => selectFolder(folder)}
                        className="flex min-h-24 items-center gap-3 rounded-xl border bg-card p-4 text-left transition hover:border-primary/50 hover:bg-primary/5"
                      >
                        <Folder className="h-6 w-6 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{folder.name}</span>
                          {folder.description && <span className="mt-1 block line-clamp-2 text-sm text-muted-foreground">{folder.description}</span>}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                ) : null}

                {currentLevel && visibleFolders.length === 0 && (
                  <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                    {currentFolders.length === 0 ? "No folders have been added here yet." : "No folders match your search."}
                  </p>
                )}

                {selection.topicId && currentQuestions.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-semibold">Learning content</h3>
                      <Badge variant="secondary">{currentQuestions.length} items</Badge>
                    </div>
                    {currentQuestions.map((question, index) => (
                      <QuestionCard key={question.id} question={question} index={index} />
                    ))}
                  </div>
                )}
                {selection.topicId && currentQuestions.length === 0 && (
                  <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                    This topic does not have learning content yet.
                  </p>
                )}
              </CardContent>
            </Card>

            {error && (
              <Alert variant="destructive">
                <AlertTitle>Content warning</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

function QuestionCard({ question, index }: { question: SchoolQuestion; index: number }) {
  const options = Array.isArray(question.options)
    ? question.options.map((option, optionIndex) => {
        if (typeof option === "string") return option;
        if (option && typeof option === "object" && "text" in option) return String(option.text ?? "");
        return `Option ${optionIndex + 1}`;
      })
    : typeof question.options === "string"
      ? question.options.split("\n").filter(Boolean)
      : [];

  return (
    <article className="rounded-xl border bg-card p-4">
      <h4 className="font-semibold">{index + 1}. {question.question || "Learning item"}</h4>
      {options.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
          {options.map((option, optionIndex) => <li key={optionIndex}>{String.fromCharCode(65 + optionIndex)}. {option}</li>)}
        </ul>
      )}
      {(question.correctAnswer || question.explanation) && (
        <details className="mt-4 border-t pt-3 text-sm">
          <summary className="cursor-pointer font-medium text-primary">Show answer and explanation</summary>
          {question.correctAnswer && <p className="mt-2"><strong>Answer:</strong> {question.correctAnswer}</p>}
          {question.explanation && <p className="mt-2 text-muted-foreground">{question.explanation}</p>}
        </details>
      )}
    </article>
  );
}
