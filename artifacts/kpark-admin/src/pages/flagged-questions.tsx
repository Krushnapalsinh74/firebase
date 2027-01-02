import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { customFetch } from '@workspace/api-client-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { MathText } from '@/lib/math-text';
import { useToast } from '@/hooks/use-toast';
import {
  Flag,
  Search,
  Users,
  CheckCircle2,
  Pencil,
  Trash2,
  RotateCcw,
  MessageSquareWarning,
  Loader2,
  ImageIcon,
  RefreshCw,
} from 'lucide-react';
import { format, parseISO } from 'date-fns';

interface FlagReportItem {
  id: string;
  userId: number | string | null;
  userEmail: string;
  userName: string;
  reason: string;
  comment: string;
  source: string;
  createdAt: string;
}

interface FlaggedQuestionItem {
  targetKey: string;
  questionId: number | null;
  hasBankQuestion: boolean;
  questionCode: string | null;
  status: 'open' | 'resolved';
  question: string;
  options: any;
  correctAnswer: string | null;
  explanation: string | null;
  difficulty: string;
  marks: number | null;
  questionType: string;
  imageUrl: string | null;
  boardName: string | null;
  standardName: string | null;
  subjectName: string | null;
  chapterName: string | null;
  topicName: string | null;
  usersReportedCount: number;
  reportsCount: number;
  reports: FlagReportItem[];
  lastReportedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

interface FlaggedQuestionsResponse {
  items: FlaggedQuestionItem[];
  openCount: number;
  resolvedCount: number;
  total: number;
}

function normalizeOptionsList(raw: any): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (item == null) return '';
      if (typeof item === 'object') {
        const text = item.text ?? item.value ?? item.label ?? '';
        return String(text);
      }
      return String(item);
    });
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return normalizeOptionsList(parsed);
      } catch {}
    }
    return trimmed ? trimmed.split('\n').filter(Boolean) : [];
  }
  return [];
}

function formatReportDate(iso?: string | null): string {
  if (!iso) return 'Just now';
  try {
    return format(parseISO(iso), 'MMM d, yyyy · h:mm a');
  } catch {
    return String(iso);
  }
}

export default function FlaggedQuestionsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [statusTab, setStatusTab] = useState<'open' | 'resolved'>('open');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Edit Question Dialog State
  const [editingItem, setEditingItem] = useState<FlaggedQuestionItem | null>(null);
  const [editQuestion, setEditQuestion] = useState('');
  const [editOptions, setEditOptions] = useState<string[]>(['', '', '', '']);
  const [editCorrectAnswer, setEditCorrectAnswer] = useState('');
  const [editExplanation, setEditExplanation] = useState('');
  const [editDifficulty, setEditDifficulty] = useState('medium');
  const [editMarks, setEditMarks] = useState('1');
  const [savingEdit, setSavingEdit] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['flaggedQuestions', statusTab],
    queryFn: async () => {
      const res = await customFetch(`/api/admin/flagged-questions?status=${statusTab}`, {
        method: 'GET',
      });
      return res as FlaggedQuestionsResponse;
    },
  });

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = [
        item.question,
        item.subjectName,
        item.chapterName,
        item.topicName,
        item.questionCode,
        item.questionId != null ? String(item.questionId) : '',
        ...item.reports.map((r) => `${r.reason} ${r.comment} ${r.userName} ${r.userEmail}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data?.items, search]);

  const totalOpenReports = useMemo(() => {
    return (data?.items ?? []).reduce((sum, item) => sum + (item.reportsCount || item.reports.length || 0), 0);
  }, [data?.items]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['flaggedQuestions'] });
    queryClient.invalidateQueries({ queryKey: ['flagged-questions-count'] });
  };

  const openEditDialog = (item: FlaggedQuestionItem) => {
    const opts = normalizeOptionsList(item.options);
    while (opts.length < 4 && item.questionType === 'mcq') opts.push('');
    setEditingItem(item);
    setEditQuestion(item.question || '');
    setEditOptions(opts.length ? opts : ['', '', '', '']);
    setEditCorrectAnswer(item.correctAnswer || '');
    setEditExplanation(item.explanation || '');
    setEditDifficulty(item.difficulty || 'medium');
    setEditMarks(item.marks != null ? String(item.marks) : '1');
  };

  const handleSaveFix = async (andResolve: boolean) => {
    if (!editingItem || !editingItem.questionId || !editingItem.hasBankQuestion) {
      toast({
        title: 'Cannot edit snapshot',
        description: 'This report is not linked to a question in the question bank.',
        variant: 'destructive',
      });
      return;
    }
    if (!editQuestion.trim()) {
      toast({ title: 'Question statement cannot be empty', variant: 'destructive' });
      return;
    }

    setSavingEdit(true);
    try {
      const cleanedOpts = editOptions.map((o) => o.trim()).filter(Boolean);
      await customFetch(`/api/questions/${editingItem.questionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: editQuestion.trim(),
          options: cleanedOpts.length > 0 ? cleanedOpts : null,
          correctAnswer: editCorrectAnswer.trim(),
          explanation: editExplanation.trim() || null,
          difficulty: editDifficulty,
          marks: editMarks.trim() === '' ? null : Number(editMarks),
        }),
      });

      if (andResolve) {
        await customFetch(`/api/admin/flagged-questions/${encodeURIComponent(editingItem.targetKey)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resolve' }),
        });
      }

      toast({
        title: andResolve ? 'Question Fixed & Flag Resolved' : 'Question Updated',
        description: andResolve
          ? 'The question was updated in the bank and cleared from the open flagged list.'
          : 'The question was updated in the question bank.',
      });
      setEditingItem(null);
      invalidateAll();
    } catch (err: any) {
      toast({
        title: 'Failed to save question',
        description: err?.data?.error || err?.message || 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUpdateFlagStatus = async (item: FlaggedQuestionItem, action: 'resolve' | 'reopen') => {
    setBusyKey(item.targetKey);
    try {
      await customFetch(`/api/admin/flagged-questions/${encodeURIComponent(item.targetKey)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      toast({
        title: action === 'resolve' ? 'Flag Marked Resolved' : 'Flag Reopened',
      });
      invalidateAll();
    } catch (err: any) {
      toast({
        title: 'Failed to update status',
        description: err?.data?.error || err?.message || 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteFlagged = async (item: FlaggedQuestionItem, deleteQuestion: boolean) => {
    const confirmMsg = deleteQuestion
      ? 'Permanently delete this question from the question bank AND remove all its user reports?'
      : 'Remove this flag record permanently?';
    if (!window.confirm(confirmMsg)) return;

    setBusyKey(item.targetKey);
    try {
      await customFetch(
        `/api/admin/flagged-questions/${encodeURIComponent(item.targetKey)}${deleteQuestion ? '?deleteQuestion=true' : ''}`,
        { method: 'DELETE' }
      );
      toast({
        title: deleteQuestion ? 'Question & Flag Deleted' : 'Flag Record Removed',
      });
      invalidateAll();
    } catch (err: any) {
      toast({
        title: 'Delete failed',
        description: err?.data?.error || err?.message || 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2.5">
            <Flag className="h-7 w-7 text-destructive" />
            Flagged Questions
          </h1>
          <p className="text-muted-foreground mt-1">
            Review only questions reported by students and teachers, see how many users flagged each item, and read what is wrong.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} className="gap-2 self-start sm:self-auto">
          <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Filter & Status Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Button
            variant={statusTab === 'open' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setStatusTab('open')}
            className="gap-2"
          >
            <Flag className="h-3.5 w-3.5" />
            Flagged Only
            <Badge variant={statusTab === 'open' ? 'secondary' : 'destructive'} className="ml-1 px-1.5 py-0 text-xs">
              {data?.openCount ?? 0}
            </Badge>
          </Button>
          <Button
            variant={statusTab === 'resolved' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setStatusTab('resolved')}
            className="gap-2"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Resolved
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-xs">
              {data?.resolvedCount ?? 0}
            </Badge>
          </Button>
          {statusTab === 'open' && (data?.items?.length ?? 0) > 0 && (
            <span className="text-xs text-muted-foreground ml-2 hidden sm:inline">
              {totalOpenReports} total user report{totalOpenReports === 1 ? '' : 's'} shown
            </span>
          )}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            placeholder="Search flagged question, issue, or user..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* List */}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <Card key={n} className="p-5 space-y-3">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
            </Card>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <Card className="p-12 text-center border-dashed flex flex-col items-center justify-center">
          <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3">
            {statusTab === 'open' ? (
              <CheckCircle2 className="h-6 w-6 text-emerald-600" />
            ) : (
              <Flag className="h-6 w-6 text-muted-foreground" />
            )}
          </div>
          <h3 className="text-lg font-semibold">
            {search.trim()
              ? 'No matching flagged questions'
              : statusTab === 'open'
              ? 'No Flagged Questions Right Now'
              : 'No Resolved Flags Yet'}
          </h3>
          <p className="text-sm text-muted-foreground max-w-md mt-1">
            {search.trim()
              ? 'Try clearing your search filter to see all flagged items.'
              : statusTab === 'open'
              ? 'Only questions flagged by users appear in this tab. Everything is clean right now.'
              : 'Flags that you mark as resolved will show up here for reference.'}
          </p>
        </Card>
      ) : (
        <div className="space-y-5">
          {filteredItems.map((item) => {
            const opts = normalizeOptionsList(item.options);
            const isBusy = busyKey === item.targetKey;
            return (
              <Card key={item.targetKey} className="p-5 border-l-4 border-l-destructive space-y-4">
                {/* Top Metadata + Actions */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="destructive" className="gap-1.5 text-xs font-semibold px-2.5 py-0.5">
                      <Users className="h-3.5 w-3.5" />
                      {item.usersReportedCount} {item.usersReportedCount === 1 ? 'user reported' : 'users reported'}
                      {item.reportsCount > item.usersReportedCount ? ` (${item.reportsCount} reports)` : ''}
                    </Badge>
                    {item.questionCode && (
                      <Badge variant="outline" className="font-mono text-xs">
                        {item.questionCode}
                      </Badge>
                    )}
                    {!item.hasBankQuestion && (
                      <Badge variant="secondary" className="text-xs">
                        Snapshot / Unlinked
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {[item.boardName, item.standardName, item.subjectName, item.chapterName, item.topicName]
                        .filter(Boolean)
                        .join(' • ') || 'General'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {item.hasBankQuestion && item.questionId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openEditDialog(item)}
                        disabled={isBusy}
                        className="gap-1.5"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit &amp; Fix
                      </Button>
                    )}
                    {item.status === 'open' ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleUpdateFlagStatus(item, 'resolve')}
                        disabled={isBusy}
                        className="gap-1.5 text-emerald-700 border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Resolved
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleUpdateFlagStatus(item, 'reopen')}
                        disabled={isBusy}
                        className="gap-1.5"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reopen Flag
                      </Button>
                    )}
                    {item.hasBankQuestion && item.questionId ? (
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => handleDeleteFlagged(item, true)}
                        disabled={isBusy}
                        className="gap-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Question
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeleteFlagged(item, false)}
                        disabled={isBusy}
                        className="gap-1.5 text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Dismiss
                      </Button>
                    )}
                  </div>
                </div>

                {/* Question Content */}
                <div className="space-y-3">
                  <div className="text-base font-medium leading-relaxed">
                    <MathText block>{item.question}</MathText>
                  </div>

                  {item.imageUrl && (
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1">
                        <ImageIcon className="h-3.5 w-3.5" /> Diagram
                      </span>
                      <img
                        src={item.imageUrl}
                        alt="Question diagram"
                        className="max-h-56 rounded-lg border bg-white p-1.5 object-contain"
                      />
                    </div>
                  )}

                  {opts.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {opts.map((opt, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        const normAns = String(item.correctAnswer || '').trim().toLowerCase();
                        const isCorrect =
                          normAns === letter.toLowerCase() ||
                          normAns === `(${letter.toLowerCase()})` ||
                          normAns === opt.trim().toLowerCase();
                        return (
                          <div
                            key={idx}
                            className={`text-sm px-3 py-2 rounded-md border flex items-start gap-2 ${
                              isCorrect
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-900 dark:text-emerald-200 font-medium'
                                : 'bg-muted/40 border-border'
                            }`}
                          >
                            <span className="font-semibold shrink-0">{letter}.</span>
                            <span className="min-w-0">
                              <MathText>{opt}</MathText>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {item.correctAnswer && (
                    <div className="text-xs text-muted-foreground">
                      <span className="font-semibold uppercase tracking-wide text-foreground">Correct Answer: </span>
                      <MathText>{item.correctAnswer}</MathText>
                    </div>
                  )}

                  {item.explanation && (
                    <div className="text-xs bg-muted/40 rounded-md p-3 border text-muted-foreground">
                      <span className="font-semibold uppercase tracking-wide text-foreground block mb-1">Explanation</span>
                      <MathText block>{item.explanation}</MathText>
                    </div>
                  )}
                </div>

                {/* User Reports & Feedback Text */}
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <MessageSquareWarning className="h-4 w-4" />
                      What Users Reported Wrong ({item.reports.length})
                    </h4>
                    {item.lastReportedAt && (
                      <span className="text-[11px] text-muted-foreground">
                        Latest: {formatReportDate(item.lastReportedAt)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {item.reports.map((rep) => (
                      <div key={rep.id} className="rounded-md bg-background border p-2.5 text-sm space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="outline" className="text-[11px] bg-destructive/10 text-destructive border-destructive/20">
                              {rep.reason || 'Issue'}
                            </Badge>
                            <span className="text-xs font-semibold text-foreground">
                              {rep.userName || 'Student'}
                            </span>
                            {rep.userEmail && (
                              <span className="text-xs text-muted-foreground">({rep.userEmail})</span>
                            )}
                            {rep.source && (
                              <Badge variant="secondary" className="text-[10px]">
                                via {rep.source}
                              </Badge>
                            )}
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {formatReportDate(rep.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm text-foreground leading-snug pt-0.5">
                          {rep.comment}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Edit & Fix Question Dialog */}
      <Dialog open={Boolean(editingItem)} onOpenChange={(open) => { if (!open) setEditingItem(null); }}>
        <DialogContent className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit &amp; Fix Flagged Question</DialogTitle>
            <DialogDescription>
              Correct the question text, options, answer, or explanation directly in the database.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="editQuestionText">Question Statement</Label>
              <Textarea
                id="editQuestionText"
                rows={3}
                value={editQuestion}
                onChange={(e) => setEditQuestion(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label>Options</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {editOptions.map((opt, idx) => {
                  const letter = String.fromCharCode(65 + idx);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-xs font-bold w-5 text-center">{letter}.</span>
                      <Input
                        value={opt}
                        onChange={(e) => {
                          const next = [...editOptions];
                          next[idx] = e.target.value;
                          setEditOptions(next);
                        }}
                        placeholder={`Option ${letter}`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="editCorrectAnswer">Correct Answer</Label>
                <Input
                  id="editCorrectAnswer"
                  value={editCorrectAnswer}
                  onChange={(e) => setEditCorrectAnswer(e.target.value)}
                  placeholder="e.g. A or full answer text"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Difficulty</Label>
                <Select value={editDifficulty} onValueChange={setEditDifficulty}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="easy">Easy</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="hard">Hard</SelectItem>
                    <SelectItem value="advanced">Advanced</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="editMarks">Marks</Label>
                <Input
                  id="editMarks"
                  type="number"
                  value={editMarks}
                  onChange={(e) => setEditMarks(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="editExplanation">Explanation / Solution</Label>
              <Textarea
                id="editExplanation"
                rows={3}
                value={editExplanation}
                onChange={(e) => setEditExplanation(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter className="gap-2 flex-wrap">
            <Button variant="outline" onClick={() => setEditingItem(null)} disabled={savingEdit}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => handleSaveFix(false)} disabled={savingEdit}>
              {savingEdit && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Save Fix Only
            </Button>
            <Button onClick={() => handleSaveFix(true)} disabled={savingEdit} className="gap-1.5">
              {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Save Fix &amp; Resolve Flag
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
