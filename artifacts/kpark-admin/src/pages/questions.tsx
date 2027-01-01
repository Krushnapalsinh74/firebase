import React, { useState } from 'react';
import {
  useListQuestions,
  useDeleteQuestion,
  getListQuestionsQueryKey,
  listQuestions,
  customFetch,
  useListBoards,
  useListStandards,
  useListSubjects,
  useListChapters,
  useListTopics,
} from '@workspace/api-client-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Search, Trash2, FileDown, X, CheckSquare, Square, ChevronDown, Globe, Star, ImageIcon, ExternalLink, Send, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { format, parseISO } from 'date-fns';
import { MathText } from '@/lib/math-text';
import { detectQuestionLang } from '@/lib/question-lang';
import { useAuthStore } from '@/hooks/use-auth';
import { AddQuestionDialog } from '@/components/add-question-dialog';

type Difficulty = 'easy' | 'medium' | 'hard' | 'advanced';

const DIFFICULTY_OPTIONS: { value: Difficulty; label: string; cls: string; color: string }[] = [
  { value: 'easy', label: 'Easy', cls: 'bg-green-500/10 text-green-700 border-green-500/30 hover:bg-green-500/20', color: 'text-green-700' },
  { value: 'medium', label: 'Medium', cls: 'bg-amber-500/10 text-amber-700 border-amber-500/30 hover:bg-amber-500/20', color: 'text-amber-700' },
  { value: 'hard', label: 'Hard', cls: 'bg-red-500/10 text-red-700 border-red-500/30 hover:bg-red-500/20', color: 'text-red-700' },
  { value: 'advanced', label: 'Advanced', cls: 'bg-purple-500/10 text-purple-700 border-purple-500/30 hover:bg-purple-500/20', color: 'text-purple-700' },
];

interface DiffCount { difficulty: string; count: number; }

function stripMath(text: string): string {
  if (!text) return '';
  return text
    // Unwrap display and inline math delimiters
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$(.*?)\$/g, '$1')
    // \text{...} → plain text
    .replace(/\\text\{([^}]*)\}/g, '$1')
    // \frac{a}{b} → a/b  (no extra parentheses for readability)
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '$1/$2')
    // Greek letters → unicode
    .replace(/\\alpha/g, 'α').replace(/\\beta/g, 'β').replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ').replace(/\\epsilon/g, 'ε').replace(/\\zeta/g, 'ζ')
    .replace(/\\eta/g, 'η').replace(/\\theta/g, 'θ').replace(/\\iota/g, 'ι')
    .replace(/\\kappa/g, 'κ').replace(/\\lambda/g, 'λ').replace(/\\mu/g, 'μ')
    .replace(/\\nu/g, 'ν').replace(/\\xi/g, 'ξ').replace(/\\pi/g, 'π')
    .replace(/\\rho/g, 'ρ').replace(/\\sigma/g, 'σ').replace(/\\tau/g, 'τ')
    .replace(/\\upsilon/g, 'υ').replace(/\\phi/g, 'φ').replace(/\\chi/g, 'χ')
    .replace(/\\psi/g, 'ψ').replace(/\\omega/g, 'ω')
    .replace(/\\Gamma/g, 'Γ').replace(/\\Delta/g, 'Δ').replace(/\\Theta/g, 'Θ')
    .replace(/\\Lambda/g, 'Λ').replace(/\\Xi/g, 'Ξ').replace(/\\Pi/g, 'Π')
    .replace(/\\Sigma/g, 'Σ').replace(/\\Phi/g, 'Φ').replace(/\\Psi/g, 'Ψ')
    .replace(/\\Omega/g, 'Ω')
    // Trig / math functions → plain names
    .replace(/\\sin/g, 'sin').replace(/\\cos/g, 'cos').replace(/\\tan/g, 'tan')
    .replace(/\\cot/g, 'cot').replace(/\\sec/g, 'sec').replace(/\\csc/g, 'csc')
    .replace(/\\log/g, 'log').replace(/\\ln/g, 'ln').replace(/\\exp/g, 'exp')
    .replace(/\\lim/g, 'lim').replace(/\\sum/g, 'Σ').replace(/\\prod/g, 'Π')
    .replace(/\\int/g, '∫').replace(/\\infty/g, '∞').replace(/\\pm/g, '±')
    .replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\cdot/g, '·')
    .replace(/\\neq/g, '≠').replace(/\\leq/g, '≤').replace(/\\geq/g, '≥')
    .replace(/\\approx/g, '≈').replace(/\\sqrt\{([^}]*)\}/g, '√($1)')
    // Superscript: x^{2} → x²  or  x^2 → x²  (common cases)
    .replace(/\^\{([^}]*)\}/g, '^$1')
    // Subscript: x_{n} → x_n
    .replace(/_\{([^}]*)\}/g, '_$1')
    // Strip remaining backslash commands and braces
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '')
    .trim();
}

const PAGE_SIZE = 50;

export default function QuestionsPage() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('');
  const [questionType, setQuestionType] = useState('');
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkMarksOpen, setBulkMarksOpen] = useState(false);
  const [bulkMarksInput, setBulkMarksInput] = useState('');
  const [bulkMarksUpdating, setBulkMarksUpdating] = useState(false);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const [submittingApproval, setSubmittingApproval] = useState(false);

  // ── Advanced Cascading Filter State ──
  const [boardId, setBoardId] = useState<number | undefined>();
  const [standardId, setStandardId] = useState<number | undefined>();
  const [subjectId, setSubjectId] = useState<number | undefined>();
  const [chapterId, setChapterId] = useState<number | undefined>();
  const [topicId, setTopicId] = useState<number | undefined>();

  const { data: boards } = useListBoards({ limit: 500 });
  const { data: standards } = useListStandards({ boardId, limit: 500 });
  const { data: subjects } = useListSubjects({ standardId, limit: 500 });
  const { data: chapters } = useListChapters({ subjectId, limit: 500 });
  const { data: topics } = useListTopics({ chapterId, limit: 500 });

  const onBoardChange = (v: string) => {
    setBoardId(v === '__all__' ? undefined : Number(v));
    setStandardId(undefined); setSubjectId(undefined); setChapterId(undefined); setTopicId(undefined);
    setPage(1);
    clearSelection();
  };
  const onStandardChange = (v: string) => {
    setStandardId(v === '__all__' ? undefined : Number(v));
    setSubjectId(undefined); setChapterId(undefined); setTopicId(undefined);
    setPage(1);
    clearSelection();
  };
  const onSubjectChange = (v: string) => {
    setSubjectId(v === '__all__' ? undefined : Number(v));
    setChapterId(undefined); setTopicId(undefined);
    setPage(1);
    clearSelection();
  };
  const onChapterChange = (v: string) => {
    setChapterId(v === '__all__' ? undefined : Number(v));
    setTopicId(undefined);
    setPage(1);
    clearSelection();
  };
  const onTopicChange = (v: string) => {
    setTopicId(v === '__all__' ? undefined : Number(v));
    setPage(1);
    clearSelection();
  };

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 500);
    return () => clearTimeout(timer);
  }, [search]);

  const queryParams = {
    search: debouncedSearch || undefined,
    difficulty: (difficulty as Difficulty) || undefined,
    questionType: questionType || undefined,
    boardId,
    standardId,
    subjectId,
    chapterId,
    topicId,
    page,
    limit: PAGE_SIZE,
  };

  const { data, isLoading } = useListQuestions(queryParams);
  const deleteQuestion = useDeleteQuestion();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [deletingAll, setDeletingAll] = useState(false);

  // ── Difficulty summary counts (global, no filter) ──
  const { data: diffCounts } = useQuery<DiffCount[]>({
    queryKey: ['analytics', 'questions-by-difficulty'],
    queryFn: () => customFetch<DiffCount[]>('/api/analytics/questions-by-difficulty'),
    staleTime: 30_000,
  });

  const countFor = (d: Difficulty) =>
    diffCounts?.find(c => c.difficulty === d)?.count ?? 0;

  // ── Selection helpers ──
  const visibleIds = data?.data?.map(q => q.id) ?? [];
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));

  const toggleSelect = (id: number) =>
    setSelectedIds(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(prev => { const s = new Set(prev); visibleIds.forEach(id => s.delete(id)); return s; });
    } else {
      setSelectedIds(prev => { const s = new Set(prev); visibleIds.forEach(id => s.add(id)); return s; });
    }
  };

  const clearSelection = () => setSelectedIds(new Set());

  // ── Handlers ──
  const handleDelete = (id: number) => {
    if (confirm('Delete this question?')) {
      deleteQuestion.mutate({ id }, {
        onSuccess: () => {
          toast({ title: 'Question deleted' });
          queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
          queryClient.invalidateQueries({ queryKey: ['analytics'] });
        },
      });
    }
  };

  const handleBulkSubmitApproval = async (selectedQuestionsOverride?: Question[]) => {
    const targetIds = selectedQuestionsOverride ? selectedQuestionsOverride.map(q => q.id) : Array.from(selectedIds);
    if (targetIds.length === 0) return;

    setSubmittingApproval(true);
    try {
      const selectedQuestions = selectedQuestionsOverride || (data?.data ? (data.data as unknown as Question[]).filter(q => targetIds.includes(q.id)) : []);
      
      const res = await fetch('/api/approvals/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          actionType: 'CREATE_QUESTIONS',
          entityType: 'questions',
          payload: {
            questions: selectedQuestions,
            questionIds: targetIds,
          },
          summary: `${user?.email || 'Sub-Admin'} submitted ${targetIds.length} question${targetIds.length !== 1 ? 's' : ''} for approval`,
        }),
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Failed to submit approval request');

      toast({
        title: 'Submitted for Approval! 🎉',
        description: `${targetIds.length} question${targetIds.length !== 1 ? 's' : ''} sent to Super Admin for approval. Track in the Approvals tab.`,
      });
      clearSelection();
    } catch (err: any) {
      toast({
        title: 'Submission Failed',
        description: err.message || 'Could not submit request',
        variant: 'destructive',
      });
    } finally {
      setSubmittingApproval(false);
    }
  };

  const handleBulkSetMarks = async () => {
    if (selectedIds.size === 0) return;
    const marksVal = bulkMarksInput === '' ? null : parseInt(bulkMarksInput);
    if (bulkMarksInput !== '' && (isNaN(marksVal as number) || (marksVal as number) < 0)) {
      toast({ title: 'Enter a valid marks value (0 or above)', variant: 'destructive' });
      return;
    }
    setBulkMarksUpdating(true);
    try {
      const res = await fetch('/api/questions/bulk-marks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ids: Array.from(selectedIds), marks: marksVal }),
      });
      if (!res.ok) throw new Error('Failed');
      const { updated } = await res.json();
      toast({ title: `Marks updated for ${updated} question${updated !== 1 ? 's' : ''}` });
      queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
      setBulkMarksOpen(false);
      setBulkMarksInput('');
    } catch {
      toast({ title: 'Failed to update marks', variant: 'destructive' });
    } finally {
      setBulkMarksUpdating(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!confirm(`Delete ${selectedIds.size} selected question${selectedIds.size !== 1 ? 's' : ''}? This cannot be undone.`)) return;
    setBulkDeleting(true);
    let success = 0;
    let fail = 0;
    for (const id of selectedIds) {
      try {
        await fetch(`/api/questions/${id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        success++;
      } catch {
        fail++;
      }
    }
    clearSelection();
    toast({ title: `Deleted ${success} question${success !== 1 ? 's' : ''}${fail > 0 ? ` (${fail} failed)` : ''}` });
    queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
    queryClient.invalidateQueries({ queryKey: ['analytics'] });
    setBulkDeleting(false);
  };

  const handleDeleteAll = async () => {
    const total = data?.total ?? 0;
    if (!confirm(`Delete all ${total} question${total !== 1 ? 's' : ''}? This cannot be undone.`)) return;
    setDeletingAll(true);
    try {
      const res = await fetch('/api/questions', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed');
      toast({ title: 'All questions deleted' });
      clearSelection();
      queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
    } catch {
      toast({ title: 'Error deleting questions', variant: 'destructive' });
    } finally {
      setDeletingAll(false);
    }
  };

  const handleExportPdf = async () => {
    setExporting(true);
    try {
      const allData = await listQuestions({ ...queryParams, page: 1, limit: 9999 });
      const questions = allData?.data ?? [];

      if (questions.length === 0) {
        toast({ title: 'No questions to export', variant: 'destructive' });
        return;
      }

      const { default: jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 18;
      const contentW = pageW - margin * 2;
      let y = margin;

      const checkPage = (needed: number) => {
        if (y + needed > pageH - margin) { doc.addPage(); y = margin; }
      };
      const writeWrapped = (text: string, size: number, style: 'normal' | 'bold' = 'normal', color: [number, number, number] = [30, 30, 30], indent = 0) => {
        doc.setFontSize(size); doc.setFont('helvetica', style); doc.setTextColor(...color);
        const lines = doc.splitTextToSize(stripMath(text), contentW - indent);
        for (const line of lines) { checkPage(size * 0.5); doc.text(line, margin + indent, y); y += size * 0.45; }
        y += 1;
      };
      const drawDivider = () => {
        doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.3);
        doc.line(margin, y, pageW - margin, y); y += 4;
      };

      doc.setFillColor(37, 99, 235);
      doc.rect(0, 0, pageW, 28, 'F');
      doc.setFontSize(18); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
      doc.text('Knowledge Park Question Bank', margin, 13);
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text(`Exported ${format(new Date(), 'dd MMM yyyy, HH:mm')}  •  ${questions.length} question${questions.length !== 1 ? 's' : ''}${debouncedSearch ? `  •  Filter: "${debouncedSearch}"` : ''}`, margin, 22);
      y = 36;

      const diffLabel: Record<string, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', advanced: 'Advanced' };
      const diffColor: Record<string, [number, number, number]> = { easy: [22, 163, 74], medium: [202, 138, 4], hard: [234, 88, 12], advanced: [220, 38, 38] };

      questions.forEach((q, idx) => {
        checkPage(30);
        doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(30, 30, 30);
        doc.text(`Q${idx + 1}`, margin, y);
        const diffStr = diffLabel[q.difficulty] ?? q.difficulty.toUpperCase();
        const color = diffColor[q.difficulty] ?? [100, 100, 100];
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(...color);
        doc.text(diffStr, margin + 9, y);
        doc.setTextColor(100, 100, 100); doc.setFont('helvetica', 'normal');
        doc.text(`• ${q.questionType ?? ''}`, margin + 9 + doc.getTextWidth(diffStr) + 2, y);
        const meta = `${q.subjectName ?? ''} › ${q.chapterName ?? ''}`;
        doc.setFontSize(7.5); doc.setTextColor(140, 140, 140);
        doc.text(meta, pageW - margin - doc.getTextWidth(meta), y);
        y += 6;
        writeWrapped(q.question, 10, 'normal', [20, 20, 20]);
        y += 1;
        if (q.options) {
          const rawOpts: any = q.options;
          let opts: string[] = [];
          if (typeof rawOpts === 'string') {
            opts = rawOpts.split('\n').filter(Boolean);
          } else if (Array.isArray(rawOpts)) {
            opts = rawOpts.map((o: any) => typeof o === 'object' && o !== null ? `${o.id ? o.id + '. ' : ''}${o.text || o.value || ''}` : String(o)).filter(Boolean);
          }
          if (opts.length > 0) {
            doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
            doc.text('Options:', margin, y); y += 4.5;
            opts.forEach(opt => writeWrapped(opt, 9, 'normal', [50, 50, 50], 4));
          }
        }
        checkPage(12);
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(22, 101, 52);
        doc.text('Answer:', margin, y); y += 4.5;
        writeWrapped(q.correctAnswer ?? '', 9, 'normal', [22, 101, 52], 4);
        if (q.explanation) {
          checkPage(12);
          doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
          doc.text('Explanation:', margin, y); y += 4.5;
          writeWrapped(q.explanation, 8.5, 'normal', [90, 90, 90], 4);
        }
        checkPage(8);
        doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(160, 160, 160);
        const footerParts = [`Score: ${q.qualityScore ?? '—'}/10`, q.modelUsed ? `Model: ${q.modelUsed}` : null, q.generatedAt ? format(parseISO(q.generatedAt), 'dd MMM yyyy') : null].filter(Boolean).join('  •  ');
        doc.text(footerParts, margin, y); y += 5;
        if (idx < questions.length - 1) { checkPage(6); drawDivider(); }
      });

      const totalPages = (doc.internal as any).getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p); doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(160, 160, 160);
        doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 8, { align: 'right' });
        doc.text('Knowledge Park', margin, pageH - 8);
      }

      const filename = `kp-questions-${format(new Date(), 'yyyyMMdd-HHmm')}${debouncedSearch ? `-${debouncedSearch.replace(/\s+/g, '_')}` : ''}.pdf`;
      doc.save(filename);
      toast({ title: `Exported ${questions.length} questions`, description: filename });
    } catch (err) {
      console.error(err);
      toast({ title: 'Export failed', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  const activeFilters = [difficulty, questionType, boardId, standardId, subjectId, chapterId, topicId].filter(Boolean).length;
  const clearFilters = () => {
    setDifficulty('');
    setQuestionType('');
    setSearch('');
    setBoardId(undefined);
    setStandardId(undefined);
    setSubjectId(undefined);
    setChapterId(undefined);
    setTopicId(undefined);
    setPage(1);
    clearSelection();
  };

  return (
    <div className="space-y-6 pb-10">
      {/* ── Header ── */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Question Library</h1>
          <p className="text-muted-foreground">Browse, edit, and curate generated questions.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <AddQuestionDialog />
          {selectedIds.size > 0 ? (
            <>
              <span className="text-sm font-medium text-muted-foreground">{selectedIds.size} selected</span>
              <Button
                size="sm"
                onClick={() => handleBulkSubmitApproval()}
                disabled={submittingApproval}
                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-sm"
              >
                <ShieldCheck className="h-4 w-4" />
                {submittingApproval ? 'Submitting…' : `Submit for Approval (${selectedIds.size})`}
              </Button>
              <Button variant="outline" size="sm" onClick={clearSelection}>
                <X className="h-4 w-4 mr-1" /> Deselect
              </Button>
              {/* ── Set Marks popover ── */}
              <div className="relative">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setBulkMarksOpen(o => !o); setBulkMarksInput(''); }}
                >
                  <Star className="h-4 w-4 mr-2" /> Set Marks
                </Button>
                {bulkMarksOpen && (
                  <div className="absolute right-0 top-full mt-2 z-50 bg-popover border border-border rounded-lg shadow-lg p-4 w-64">
                    <p className="text-sm font-medium mb-2">Marks for {selectedIds.size} question{selectedIds.size !== 1 ? 's' : ''}</p>
                    <div className="flex items-center gap-2 mb-3">
                      <Input
                        type="number"
                        min={0}
                        placeholder="e.g. 2"
                        value={bulkMarksInput}
                        onChange={e => setBulkMarksInput(e.target.value)}
                        className="h-8 text-sm"
                        autoFocus
                        onKeyDown={e => e.key === 'Enter' && handleBulkSetMarks()}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground mb-3">Leave blank to clear marks.</p>
                    <div className="flex gap-2">
                      <Button size="sm" className="flex-1" onClick={handleBulkSetMarks} disabled={bulkMarksUpdating}>
                        {bulkMarksUpdating ? 'Saving…' : 'Apply'}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setBulkMarksOpen(false)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </div>
              <Button variant="destructive" size="sm" onClick={handleBulkDelete} disabled={bulkDeleting}>
                <Trash2 className="h-4 w-4 mr-2" />
                {bulkDeleting ? 'Deleting…' : `Delete ${selectedIds.size}`}
              </Button>
            </>
          ) : data?.total != null && data.total > 0 && (
            <>
              <Button variant="outline" size="sm" onClick={handleExportPdf} disabled={exporting} className="shrink-0">
                <FileDown className="h-4 w-4 mr-2" />
                {exporting ? 'Exporting…' : 'Export PDF'}
              </Button>
              <Button variant="destructive" size="sm" onClick={handleDeleteAll} disabled={deletingAll} className="shrink-0">
                <Trash2 className="h-4 w-4 mr-2" />
                {deletingAll ? 'Deleting…' : `Delete All (${data.total})`}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ── Difficulty summary mini-cards ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {DIFFICULTY_OPTIONS.map((opt) => {
          const cnt = countFor(opt.value);
          const isActive = difficulty === opt.value;
          return (
            <button
              key={opt.value}
              onClick={() => { setDifficulty(d => d === opt.value ? '' : opt.value); setPage(1); clearSelection(); }}
              className={`rounded-xl border px-4 py-3 text-left transition-all hover:shadow-md ${isActive ? opt.cls + ' ring-2 ring-offset-1 ring-current shadow-sm' : 'bg-card border-border hover:border-current ' + opt.cls
                }`}
            >
              <p className={`text-2xl font-bold tabular-nums ${opt.color}`}>{cnt.toLocaleString()}</p>
              <p className="text-xs font-medium text-muted-foreground mt-0.5">{opt.label}</p>
            </button>
          );
        })}
      </div>

      {/* ── Advanced Cascading Database Filters ── */}
      <Card className="p-4 space-y-4 shadow-sm border border-border bg-card">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Database Filters</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          {/* Board Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-muted-foreground mb-1 block">Board</label>
            <Select value={boardId?.toString() ?? '__all__'} onValueChange={onBoardChange}>
              <SelectTrigger className="h-8 text-xs w-full">
                <SelectValue placeholder="All boards" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All boards</SelectItem>
                {boards?.data?.map(b => (
                  <SelectItem key={b.id} value={b.id.toString()}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Standard Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-muted-foreground mb-1 block">Standard</label>
            <Select value={standardId?.toString() ?? '__all__'} onValueChange={onStandardChange} disabled={!boardId}>
              <SelectTrigger className="h-8 text-xs w-full">
                <SelectValue placeholder="All standards" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All standards</SelectItem>
                {standards?.data?.map(s => (
                  <SelectItem key={s.id} value={s.id.toString()}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Subject Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-muted-foreground mb-1 block">Subject</label>
            <Select value={subjectId?.toString() ?? '__all__'} onValueChange={onSubjectChange} disabled={!standardId}>
              <SelectTrigger className="h-8 text-xs w-full">
                <SelectValue placeholder="All subjects" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All subjects</SelectItem>
                {subjects?.data?.map(s => (
                  <SelectItem key={s.id} value={s.id.toString()}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Chapter Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-muted-foreground mb-1 block">Chapter</label>
            <Select value={chapterId?.toString() ?? '__all__'} onValueChange={onChapterChange} disabled={!subjectId}>
              <SelectTrigger className="h-8 text-xs w-full">
                <SelectValue placeholder="All chapters" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All chapters</SelectItem>
                {chapters?.data?.map(c => (
                  <SelectItem key={c.id} value={c.id.toString()}>
                    {c.name} {c.syllabus ? `(${c.syllabus})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Topic Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-muted-foreground mb-1 block">Topic</label>
            <Select value={topicId?.toString() ?? '__all__'} onValueChange={onTopicChange} disabled={!chapterId}>
              <SelectTrigger className="h-8 text-xs w-full">
                <SelectValue placeholder="All topics" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All topics</SelectItem>
                {topics?.data?.map(t => (
                  <SelectItem key={t.id} value={t.id.toString()}>{t.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* ── Filter bar ── */}
      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search questions..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {DIFFICULTY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => { setDifficulty(d => d === opt.value ? '' : opt.value); setPage(1); clearSelection(); }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-full border transition-all ${difficulty === opt.value
                ? opt.cls + ' ring-2 ring-offset-1 ring-current'
                : 'border-border text-muted-foreground hover:border-current ' + opt.cls
                }`}
            >
              {opt.label}
            </button>
          ))}

          <Select value={questionType || '__all__'} onValueChange={(v) => { setQuestionType(v === '__all__' ? '' : v); setPage(1); clearSelection(); }}>
            <SelectTrigger className="h-8 text-xs w-[160px]">
              <SelectValue placeholder="Question type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All types</SelectItem>
              <SelectItem value="mcq">MCQ</SelectItem>
              <SelectItem value="true-false">True / False</SelectItem>
              <SelectItem value="fill-blank">Fill in the Blank</SelectItem>
              <SelectItem value="one-word">One Word</SelectItem>
              <SelectItem value="very-short">Very Short Answer</SelectItem>
              <SelectItem value="short-answer">Short Answer</SelectItem>
              <SelectItem value="long-answer">Long Answer</SelectItem>
              <SelectItem value="assertion-reason">Assertion Reason</SelectItem>
              <SelectItem value="match-following">Match the Following</SelectItem>
              <SelectItem value="hots">HOTS</SelectItem>
              <SelectItem value="case-study">Case Study</SelectItem>
              <SelectItem value="numerical">Numerical</SelectItem>
            </SelectContent>
          </Select>

          {(activeFilters > 0 || search) && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-8 px-2 text-muted-foreground">
              <X className="h-3.5 w-3.5 mr-1" /> Clear
            </Button>
          )}
        </div>
      </div>

      {/* ── Active filter summary + select-all row ── */}
      {data && (
        <div className="flex items-center justify-between -mt-2">
          <p className="text-sm text-muted-foreground">
            {data.total} question{data.total !== 1 ? 's' : ''}
            {difficulty ? ` · ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}` : ''}
            {questionType ? ` · ${questionType}` : ''}
            {debouncedSearch ? ` · matching "${debouncedSearch}"` : ''}
          </p>
          {data.data && data.data.length > 0 && (
            <button
              onClick={toggleSelectAll}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {allVisibleSelected
                ? <CheckSquare className="h-4 w-4 text-primary" />
                : <Square className="h-4 w-4" />}
              {allVisibleSelected ? 'Deselect page' : 'Select page'}
            </button>
          )}
        </div>
      )}

      {/* ── Question list ── */}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-32 w-full" />)}
        </div>
      ) : data?.data && data.data.length > 0 ? (
        <QuestionList
          questions={data.data}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onDelete={handleDelete}
          onRequestApproval={(q) => handleBulkSubmitApproval([q])}
        />
      ) : (
        <Card className="flex flex-col items-center justify-center p-12 text-center border-dashed">
          <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-4">
            <Search className="h-6 w-6 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold">No questions found</h3>
          <p className="text-muted-foreground max-w-sm mt-2 mb-6">
            No questions yet. Generate some from the Generate tab.
          </p>
          <Button variant="outline" onClick={() => setSearch('')}>Clear search</Button>
        </Card>
      )}

      {/* ── Pagination ── */}
      {data && data.total > PAGE_SIZE && (
        <div className="flex items-center justify-between pt-4 border-t">
          <p className="text-sm text-muted-foreground">
            Showing {((page - 1) * PAGE_SIZE) + 1}–{Math.min(page * PAGE_SIZE, data.total)} of {data.total}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>Previous</Button>
            <span className="text-sm text-muted-foreground px-2">Page {page} of {Math.ceil(data.total / PAGE_SIZE)}</span>
            <Button variant="outline" size="sm" onClick={() => setPage(p => p + 1)} disabled={page * PAGE_SIZE >= data.total}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// QuestionList — custom expand/collapse avoids Accordion nested-button issues
// ─────────────────────────────────────────────────────────────────────────────

interface Question {
  id: number;
  question: string;
  difficulty: string;
  questionType: string;
  options?: string | null;
  correctAnswer?: string | null;
  explanation?: string | null;
  qualityScore?: number | null;
  modelUsed?: string | null;
  generatedAt?: string | null;
  subjectName?: string | null;
  chapterName?: string | null;
  translations?: Record<string, { question: string, options: string, correctAnswer: string, explanation: string }>;
}

interface QuestionListProps {
  questions: Question[];
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
  onDelete: (id: number) => void;
  onRequestApproval?: (q: Question) => void;
}

function getDifficultyColor(diff: string) {
  switch (diff) {
    case 'easy': return 'bg-green-500/10 text-green-700 border-green-500/20';
    case 'medium': return 'bg-amber-500/10 text-amber-700 border-amber-500/20';
    case 'hard': return 'bg-red-500/10 text-red-700 border-red-500/20';
    case 'advanced': return 'bg-purple-500/10 text-purple-700 border-purple-500/20';
    default: return '';
  }
}

function QuestionList({ questions, selectedIds, onToggleSelect, onDelete, onRequestApproval }: QuestionListProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [translatingId, setTranslatingId] = useState<number | null>(null);
  const [translations, setTranslations] = useState<Record<string, { question: string, options: any, correctAnswer: string, explanation: string }>>({});
  const [targetLang, setTargetLang] = useState<string>('hi');
  const [deletingTranslationId, setDeletingTranslationId] = useState<number | null>(null);
  const token = useAuthStore((s) => s.token);
  const queryClient = useQueryClient();

  const handleTranslate = async (q: Question) => {
    const langForRequest = targetLang;
    setTranslatingId(q.id);
    try {
      const res = await fetch('/api/translate-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ questionId: q.id, targetLanguage: langForRequest }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as any).details || (err as any).error || 'Translation failed');
      }
      
      // Invalidate queries so the question is re-fetched with the new q.translations
      queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
      
      // Also update local state for instant feedback
      const data = await res.json();
      setTranslations(prev => ({
        ...prev,
        [`${q.id}:${langForRequest}`]: data.translations[langForRequest]
      }));
    } catch (err: any) {
      console.error(err);
      alert(`Translation failed: ${err.message}`);
    } finally {
      setTranslatingId(null);
    }
  };

  const getDisplayedText = (q: Question, field: 'question' | 'options' | 'correctAnswer' | 'explanation'): string => {
    let val: any;
    const localTrans = translations[`${q.id}:${targetLang}`];
    if (localTrans?.[field] != null && localTrans[field] !== '') val = localTrans[field];
    else if (q.translations?.[targetLang]?.[field] != null && q.translations[targetLang][field] !== '') val = q.translations[targetLang][field];
    else val = q[field];

    if (val == null) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (field === 'options' && ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}')))) {
        try {
          val = JSON.parse(trimmed);
        } catch {
          return val;
        }
      } else {
        return val;
      }
    }
    if (Array.isArray(val)) {
      return val
        .map((item: any) => {
          if (item == null) return '';
          if (typeof item === 'object') {
            const prefix = item.id ? `${item.id}. ` : '';
            const text = item.text || item.value || '';
            return `${prefix}${text}`.trim();
          }
          return String(item).trim();
        })
        .filter(Boolean)
        .join('\n');
    }
    if (typeof val === 'object') {
      return Object.entries(val)
        .map(([k, v]) => `${k}. ${v}`)
        .join('\n');
    }
    return String(val);
  };

  const handleDeleteTranslation = async (q: Question) => {
    if (!confirm(`Are you sure you want to delete the ${targetLang} translation?`)) return;
    setDeletingTranslationId(q.id);
    try {
      const res = await fetch(`/api/questions/${q.id}/translations/${targetLang}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        throw new Error('Failed to delete translation');
      }
      queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
      setTranslations(prev => {
        const next = { ...prev };
        delete next[`${q.id}:${targetLang}`];
        return next;
      });
    } catch (err: any) {
      alert(`Delete failed: ${err.message}`);
    } finally {
      setDeletingTranslationId(null);
    }
  };

  return (
    <div className="space-y-3">
      {questions.map((q) => {
        const isSelected = selectedIds.has(q.id);
        const isOpen = openId === q.id;
        const origLang = detectQuestionLang(q as any);
        const trCodes = q.translations
          ? Object.keys(q.translations).filter((k) => q.translations?.[k]?.question)
          : [];
        return (
          <div
            key={q.id}
            className={`flex items-start gap-2 border rounded-lg bg-card shadow-sm transition-colors ${isSelected ? 'border-primary/50 bg-primary/5' : 'border-border'}`}
          >
            {/* ── Checkbox — Radix Checkbox IS a button, so don't wrap in another button ── */}
            <Checkbox
              checked={isSelected}
              onCheckedChange={() => onToggleSelect(q.id)}
              className="mt-[1.15rem] ml-3 shrink-0"
              aria-label={isSelected ? 'Deselect' : 'Select'}
            />

            {/* ── Card body ── */}
            <div className="flex-1 min-w-0">
              {/* Header row — clicking this toggles expand */}
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : q.id)}
                className="w-full text-left px-3 py-4 flex items-start gap-3 hover:bg-muted/30 transition-colors rounded-r-lg"
              >
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className={getDifficultyColor(q.difficulty)}>
                      {q.difficulty.toUpperCase()}
                    </Badge>
                    <Badge variant="outline">{q.questionType}</Badge>
                    <Badge variant="outline" className={origLang.badgeCls} title={`Original question language: ${origLang.label}`}>
                      <Globe className="h-3 w-3 mr-1" />
                      {origLang.label}{origLang.native !== origLang.label ? ` (${origLang.native})` : ''}
                    </Badge>
                    {trCodes.map((code) => (
                      <Badge key={code} variant="secondary" className="text-[10px] uppercase bg-emerald-500/10 text-emerald-700 border border-emerald-500/20">
                        + {code}
                      </Badge>
                    ))}
                    {q.marks != null && (
                      <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 gap-1">
                        <Star className="h-3 w-3" />{q.marks} mark{q.marks !== 1 ? 's' : ''}
                      </Badge>
                    )}
                    {q.imageUrl && (
                      <Badge variant="outline" className="bg-primary/10 text-primary border-primary/30 gap-1">
                        <ImageIcon className="h-3 w-3" /> Diagram
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground ml-auto whitespace-nowrap">
                      {q.subjectName} • {q.chapterName}
                    </span>
                  </div>
                  <span className="font-medium text-base line-clamp-2 block">
                    <MathText>{getDisplayedText(q, 'question')}</MathText>
                  </span>
                </div>
                <ChevronDown className={`h-4 w-4 mt-1 shrink-0 text-muted-foreground transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
              </button>

              {/* Expanded content */}
              {isOpen && (
                <div className="px-4 pb-4 pt-2 border-t space-y-4">
                  {/* Diagram / Figure image */}
                  {q.imageUrl && (
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                        <ImageIcon className="h-3.5 w-3.5 text-primary" /> Diagram / Figure
                      </h4>
                      <div className="inline-block rounded-xl border border-border/80 bg-background p-2 shadow-xs hover:shadow-md transition-shadow">
                        <img
                          src={q.imageUrl}
                          alt="Question Diagram"
                          className="max-h-72 max-w-full rounded-lg object-contain bg-white cursor-pointer hover:opacity-95 transition-opacity"
                          onClick={() => window.open(q.imageUrl, '_blank')}
                          title="Click to view diagram in full size"
                        />
                      </div>
                    </div>
                  )}

                  {q.options && (
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                        {targetLang === 'gu' ? 'વિકલ્પો' : 'Options'}
                      </h4>
                      <div className="bg-muted/50 rounded-md divide-y divide-border overflow-hidden">
                        {getDisplayedText(q, 'options').split('\n').filter(Boolean).map((opt, idx) => (
                          <div key={idx} className="px-3 py-2 text-sm"><MathText>{opt}</MathText></div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                      {targetLang === 'gu' ? 'સાચો જવાબ' : 'Correct Answer'}
                    </h4>
                    <div className="bg-primary/5 text-primary border border-primary/10 p-3 rounded-md text-sm font-medium">
                      <MathText>{getDisplayedText(q, 'correctAnswer')}</MathText>
                    </div>
                  </div>
                  {q.explanation && (
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                        {targetLang === 'gu' ? 'સમજૂતી' : 'Explanation'}
                      </h4>
                      <div className="text-sm text-muted-foreground leading-relaxed bg-muted/30 p-3 rounded-md">
                        <MathText block>{getDisplayedText(q, 'explanation')}</MathText>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between pt-2 gap-4">
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span>Score: {q.qualityScore ?? '—'}/10</span>
                      {q.modelUsed && <span>Model: {q.modelUsed}</span>}
                      {q.generatedAt && <span>{format(parseISO(q.generatedAt), 'MMM d, yyyy')}</span>}
                      {q.translations && Object.keys(q.translations).length > 0 && (
                        <span className="flex items-center gap-1 font-medium text-primary">
                          <Globe className="h-3 w-3" /> {Object.keys(q.translations).length} Languages
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Select value={targetLang} onValueChange={setTargetLang}>
                        <SelectTrigger className="h-8 text-xs w-[120px]">
                          <SelectValue placeholder="Language" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="en">English</SelectItem>
                          <SelectItem value="hi">Hindi</SelectItem>
                          <SelectItem value="gu">Gujarati</SelectItem>
                          <SelectItem value="mr">Marathi</SelectItem>
                          <SelectItem value="ta">Tamil</SelectItem>
                          <SelectItem value="te">Telugu</SelectItem>
                          <SelectItem value="bn">Bengali</SelectItem>
                          <SelectItem value="fr">French</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={translatingId === q.id}
                        onClick={() => handleTranslate(q)}
                      >
                        <Globe className="h-4 w-4 mr-2" />
                        {translatingId === q.id ? 'Translating...' : 'Translate'}
                      </Button>
                      {(q.translations?.[targetLang] || translations[`${q.id}:${targetLang}`]) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive ml-2"
                          disabled={deletingTranslationId === q.id}
                          onClick={() => handleDeleteTranslation(q)}
                        >
                          <Trash2 className="h-4 w-4 mr-2" />
                          {deletingTranslationId === q.id ? 'Deleting...' : 'Delete Translation'}
                        </Button>
                      )}
                      {onRequestApproval && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-emerald-700 border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 gap-1.5"
                          onClick={() => onRequestApproval(q)}
                        >
                          <ShieldCheck className="h-4 w-4 text-emerald-600" /> Request Approval
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive ml-2"
                        onClick={() => onDelete(q.id)}
                      >
                        <Trash2 className="h-4 w-4 mr-2" /> Delete
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
