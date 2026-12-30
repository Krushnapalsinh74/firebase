import React, { useState, useMemo } from 'react';
import {
  useGetDashboardStats,
  useGetRecentActivity,
  useGetQuestionsByDifficulty,
  useGetModelUsage,
  useGetMonthlyReport,
  useGetQuestionsBySubject,
  getGetDashboardStatsQueryKey,
  getListQuestionsQueryKey,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  Activity,
  BookOpen,
  Layers,
  Target,
  LibraryBig,
  Sparkles,
  AlertCircle,
  Search,
  Copy,
  Trash2,
  GitMerge,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  EyeOff,
  Image as ImageIcon,
  FileText,
} from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { format, parseISO } from 'date-fns';
import { useAuthStore } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { MathText } from '@/lib/math-text';

const LANG_LABEL_MAP: Record<string, { label: string; flag: string }> = {
  en: { label: 'EN', flag: '🇬🇧' },
  gu: { label: 'Gujarati', flag: '🇮🇳' },
  hi: { label: 'Hindi', flag: '🇮🇳' },
  mr: { label: 'Marathi', flag: '🇮🇳' },
  bn: { label: 'Bengali', flag: '🇮🇳' },
  ta: { label: 'Tamil', flag: '🇮🇳' },
  te: { label: 'Telugu', flag: '🇮🇳' },
  kn: { label: 'Kannada', flag: '🇮🇳' },
  ml: { label: 'Malayalam', flag: '🇮🇳' },
};

interface DuplicateItem {
  id: number | string;
  question: string;
  questionType?: string;
  difficulty?: string;
  marks?: number | null;
  correctAnswer?: string | null;
  explanation?: string | null;
  imageUrl?: string | null;
  subjectName?: string | null;
  chapterName?: string | null;
  topicName?: string | null;
  primaryLang: string;
  languages: string[];
  translationPreviews?: Record<string, string>;
  hasExplanation?: boolean;
  hasDiagram?: boolean;
  isRecommendedKeep?: boolean;
  isLanguageSubset?: boolean;
  generatedAt?: string | null;
}

interface DuplicateGroup {
  groupId: string;
  matchType: 'exact' | 'similar';
  similarity: number;
  hasMixedLanguageCopies: boolean;
  recommendedKeepId: number | string;
  items: DuplicateItem[];
}

interface DuplicateScanResult {
  totalScanned: number;
  groupCount: number;
  extraDuplicatesCount: number;
  mixedLanguageGroupsCount: number;
  groups: DuplicateGroup[];
}

export default function DashboardPage() {
  const { data: stats, isLoading: statsLoading, isError: statsError } = useGetDashboardStats();
  const { data: recentActivity, isLoading: activityLoading } = useGetRecentActivity({ limit: 5 });
  const { data: difficultyData, isLoading: difficultyLoading } = useGetQuestionsByDifficulty();
  const { data: monthlyData, isLoading: monthlyLoading } = useGetMonthlyReport();
  const { data: subjectData, isLoading: subjectLoading } = useGetQuestionsBySubject();
  const { data: modelData, isLoading: modelLoading } = useGetModelUsage();

  const { token } = useAuthStore();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [isScanningDups, setIsScanningDups] = useState(false);
  const [scanResult, setScanResult] = useState<DuplicateScanResult | null>(null);
  const [dupFilter, setDupFilter] = useState<'all' | 'mixed_lang' | 'exact' | 'similar'>('all');
  const [keepSelection, setKeepSelection] = useState<Record<string, string | number>>({});
  const [dismissedGroups, setDismissedGroups] = useState<Set<string>>(new Set());
  const [resolvingGroupId, setResolvingGroupId] = useState<string | null>(null);
  const [isBulkResolving, setIsBulkResolving] = useState(false);

  const runNonAiDuplicateScan = async () => {
    setDupModalOpen(true);
    setIsScanningDups(true);
    setDismissedGroups(new Set());
    try {
      const res = await fetch('/api/questions/scan-duplicates', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to scan questions');
      setScanResult(data as DuplicateScanResult);
      const defaults: Record<string, string | number> = {};
      for (const g of data.groups || []) {
        defaults[g.groupId] = g.recommendedKeepId;
      }
      setKeepSelection(defaults);
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Scan Failed',
        description: err.message || 'Could not scan questions for duplicates.',
      });
    } finally {
      setIsScanningDups(false);
    }
  };

  const refreshAfterDupChange = () => {
    void queryClient.invalidateQueries({ queryKey: getGetDashboardStatsQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListQuestionsQueryKey() });
  };

  const resolveSingleGroup = async (
    group: DuplicateGroup,
    action: 'merge_and_delete' | 'keep_one_delete_others'
  ) => {
    const chosenKeepId = keepSelection[group.groupId] ?? group.recommendedKeepId;
    const deleteIds = group.items.map((i) => i.id).filter((id) => String(id) !== String(chosenKeepId));
    if (deleteIds.length === 0) return;

    setResolvingGroupId(group.groupId);
    try {
      const res = await fetch('/api/questions/resolve-duplicates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action, keepId: chosenKeepId, deleteIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Resolution failed');

      setScanResult((prev) => {
        if (!prev) return prev;
        const remaining = prev.groups.filter((g) => g.groupId !== group.groupId);
        return {
          ...prev,
          totalScanned: Math.max(0, prev.totalScanned - deleteIds.length),
          groupCount: remaining.length,
          extraDuplicatesCount: remaining.reduce((sum, g) => sum + Math.max(0, g.items.length - 1), 0),
          mixedLanguageGroupsCount: remaining.filter((g) => g.hasMixedLanguageCopies).length,
          groups: remaining,
        };
      });
      refreshAfterDupChange();
      toast({
        title: action === 'merge_and_delete' ? 'Merged & Cleaned Duplicate Group' : 'Kept Selected Copy',
        description: `Kept #${chosenKeepId} and deleted ${data.deletedCount ?? deleteIds.length} duplicate copy(s).`,
      });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Action Failed', description: err.message || 'Could not resolve group.' });
    } finally {
      setResolvingGroupId(null);
    }
  };

  const deleteSingleCopyFromGroup = async (group: DuplicateGroup, targetId: number | string) => {
    if (!confirm(`Delete Question #${targetId}? This cannot be undone.`)) return;
    setResolvingGroupId(group.groupId);
    try {
      const res = await fetch('/api/questions/resolve-duplicates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'delete_selected', deleteIds: [targetId] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Delete failed');

      setScanResult((prev) => {
        if (!prev) return prev;
        const updatedGroups = prev.groups
          .map((g) => {
            if (g.groupId !== group.groupId) return g;
            const nextItems = g.items.filter((i) => String(i.id) !== String(targetId));
            return { ...g, items: nextItems };
          })
          .filter((g) => g.items.length >= 2);
        return {
          ...prev,
          totalScanned: Math.max(0, prev.totalScanned - 1),
          groupCount: updatedGroups.length,
          extraDuplicatesCount: updatedGroups.reduce((sum, g) => sum + Math.max(0, g.items.length - 1), 0),
          mixedLanguageGroupsCount: updatedGroups.filter((g) => g.hasMixedLanguageCopies).length,
          groups: updatedGroups,
        };
      });
      refreshAfterDupChange();
      toast({ title: `Deleted #${targetId}`, description: 'Removed duplicate copy.' });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Delete Failed', description: err.message || 'Could not delete question.' });
    } finally {
      setResolvingGroupId(null);
    }
  };

  const visibleGroups = useMemo(() => {
    if (!scanResult?.groups) return [];
    return scanResult.groups.filter((g) => {
      if (dismissedGroups.has(g.groupId)) return false;
      if (dupFilter === 'mixed_lang') return g.hasMixedLanguageCopies;
      if (dupFilter === 'exact') return g.matchType === 'exact';
      if (dupFilter === 'similar') return g.matchType === 'similar';
      return true;
    });
  }, [scanResult, dismissedGroups, dupFilter]);

  const handleBulkResolve = async (mode: 'merge_all_visible' | 'delete_language_subsets') => {
    const targets =
      mode === 'delete_language_subsets'
        ? visibleGroups.filter((g) => g.hasMixedLanguageCopies && g.items.some((i) => i.isLanguageSubset))
        : visibleGroups;

    if (targets.length === 0) {
      toast({ title: 'Nothing to Clean', description: 'No matching duplicate groups in this view.' });
      return;
    }

    const resolutions = targets
      .map((g) => {
        const keepId = keepSelection[g.groupId] ?? g.recommendedKeepId;
        const deleteIds =
          mode === 'delete_language_subsets'
            ? g.items.filter((i) => i.isLanguageSubset && String(i.id) !== String(keepId)).map((i) => i.id)
            : g.items.filter((i) => String(i.id) !== String(keepId)).map((i) => i.id);
        return { action: 'merge_and_delete' as const, keepId, deleteIds };
      })
      .filter((r) => r.deleteIds.length > 0);

    const totalToDelete = resolutions.reduce((s, r) => s + r.deleteIds.length, 0);
    if (totalToDelete === 0) return;

    const confirmMsg =
      mode === 'delete_language_subsets'
        ? `Keep the multi-language copy in ${resolutions.length} group(s), merge any missing details, and delete ${totalToDelete} single-language/subset duplicate(s)?`
        : `Merge translations & details into the selected Keep copy across ${resolutions.length} group(s) and delete ${totalToDelete} duplicate question(s)?`;
    if (!confirm(confirmMsg)) return;

    setIsBulkResolving(true);
    try {
      const CHUNK_SIZE = 15;
      let totalMerged = 0;
      let totalDeleted = 0;
      for (let i = 0; i < resolutions.length; i += CHUNK_SIZE) {
        const chunk = resolutions.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/questions/resolve-duplicates', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ action: 'bulk_resolve', resolutions: chunk }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Bulk clean failed (HTTP ${res.status})`);
        totalMerged += Number(data.mergedCount ?? chunk.length);
        totalDeleted += Number(data.deletedCount ?? 0);
      }

      toast({
        title: 'Duplicates Cleaned! 🎉',
        description: `Merged ${totalMerged} group(s) and deleted ${totalDeleted || totalToDelete} duplicate question(s).`,
      });
      refreshAfterDupChange();
      await runNonAiDuplicateScan();
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Bulk Clean Failed', description: err.message || 'Error resolving duplicates.' });
    } finally {
      setIsBulkResolving(false);
    }
  };

  const COLORS = ['hsl(var(--chart-1))', 'hsl(var(--chart-2))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))', 'hsl(var(--chart-5))'];
  const DIFFICULTY_COLORS = {
    easy: 'hsl(var(--chart-3))', // green
    medium: 'hsl(var(--chart-4))', // yellow/amber
    hard: 'hsl(var(--chart-5))', // red
  };

  if (statsError) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>Failed to load dashboard data. Please try again later.</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
          <p className="text-muted-foreground">Your daily snapshot of generation activity.</p>
        </div>
        <Button
          variant="outline"
          onClick={() => void runNonAiDuplicateScan()}
          disabled={isScanningDups}
          className="gap-2 border-primary/40 hover:bg-primary/5"
        >
          {isScanningDups ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4 text-primary" />}
          <span>Scan Duplicate Questions</span>
          <Badge variant="secondary" className="text-[10px] font-normal px-1.5 py-0">Non-AI</Badge>
        </Button>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard 
          title="Total Questions" 
          value={stats?.totalQuestions} 
          icon={<LibraryBig className="h-4 w-4 text-muted-foreground" />} 
          loading={statsLoading} 
        />
        <StatCard 
          title="Questions Today" 
          value={stats?.questionsToday} 
          icon={<Sparkles className="h-4 w-4 text-primary" />} 
          loading={statsLoading} 
          highlight
        />
        <StatCard 
          title="Active Subjects" 
          value={stats?.totalSubjects} 
          icon={<BookOpen className="h-4 w-4 text-muted-foreground" />} 
          loading={statsLoading} 
        />
        <StatCard 
          title="Generated Papers" 
          value={stats?.totalPapers} 
          icon={<Layers className="h-4 w-4 text-muted-foreground" />} 
          loading={statsLoading} 
        />
      </div>

      {/* AI Usage Grid */}
      <h2 className="text-xl font-semibold tracking-tight mt-8 mb-4">AI Usage & Cost</h2>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard 
          title="Input Tokens" 
          value={(stats as any)?.totalInputTokens?.toLocaleString() ?? 0} 
          icon={<Activity className="h-4 w-4 text-muted-foreground" />} 
          loading={statsLoading} 
        />
        <StatCard 
          title="Output Tokens" 
          value={(stats as any)?.totalOutputTokens?.toLocaleString() ?? 0} 
          icon={<Target className="h-4 w-4 text-muted-foreground" />} 
          loading={statsLoading} 
        />
        <StatCard 
          title="Total Cost (INR)" 
          value={`₹${((stats as any)?.totalCostInr ?? 0).toFixed(2)}`} 
          icon={<Sparkles className="h-4 w-4 text-green-500" />} 
          loading={statsLoading} 
          highlight
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-8">
        {/* Main Chart */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Generation Trend</CardTitle>
            <CardDescription>Questions generated over the last 6 months</CardDescription>
          </CardHeader>
          <CardContent>
            {monthlyLoading ? (
              <Skeleton className="h-[300px] w-full" />
            ) : (
              <div className="h-[300px] w-full">
                {monthlyData && monthlyData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={monthlyData} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                      <XAxis dataKey="label" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(value) => `${value}`} />
                      <Tooltip 
                        contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: 'var(--radius)' }}
                        itemStyle={{ color: 'hsl(var(--foreground))' }}
                      />
                      <Line type="monotone" dataKey="count" name="Questions" stroke="hsl(var(--primary))" strokeWidth={3} dot={{ r: 4, fill: 'hsl(var(--background))', strokeWidth: 2 }} activeDot={{ r: 6 }} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-muted-foreground">No data available</div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Difficulty Donut */}
        <Card>
          <CardHeader>
            <CardTitle>Difficulty Split</CardTitle>
            <CardDescription>Distribution of question complexity</CardDescription>
          </CardHeader>
          <CardContent>
            {difficultyLoading ? (
              <Skeleton className="h-[300px] w-full" />
            ) : (
              <div className="h-[300px] w-full">
                {difficultyData && difficultyData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={difficultyData}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={100}
                        paddingAngle={2}
                        dataKey="count"
                        nameKey="difficulty"
                      >
                        {difficultyData.map((entry, index) => (
                          <Cell 
                            key={`cell-${index}`} 
                            fill={DIFFICULTY_COLORS[entry.difficulty as keyof typeof DIFFICULTY_COLORS] || COLORS[index % COLORS.length]} 
                          />
                        ))}
                      </Pie>
                      <Tooltip 
                        contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: 'var(--radius)' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-muted-foreground">No data available</div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Activity */}
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Recent Activity</CardTitle>
            <CardDescription>Latest generation jobs and events</CardDescription>
          </CardHeader>
          <CardContent className="flex-1">
            {activityLoading ? (
              <div className="space-y-4">
                {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-12 w-full" />)}
              </div>
            ) : (
              <div className="space-y-6">
                {recentActivity && recentActivity.length > 0 ? (
                  recentActivity.map((activity) => (
                    <div key={activity.id} className="flex items-start gap-4">
                      <div className="mt-0.5 bg-muted p-2 rounded-full">
                        <Activity className="h-4 w-4 text-foreground" />
                      </div>
                      <div className="flex-1 space-y-1">
                        <p className="text-sm font-medium leading-none">{activity.description}</p>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span>{format(parseISO(activity.createdAt), 'MMM d, h:mm a')}</span>
                          {activity.model && (
                            <>
                              <span>•</span>
                              <span>{activity.model}</span>
                            </>
                          )}
                          {activity.questionsGenerated && (
                            <>
                              <span>•</span>
                              <span className="text-primary font-medium">{activity.questionsGenerated} Qs</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-6 text-muted-foreground">No recent activity</div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Model Usage / Providers */}
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Model Performance</CardTitle>
            <CardDescription>Usage and average quality scores by model</CardDescription>
          </CardHeader>
          <CardContent className="flex-1">
            {modelLoading ? (
              <div className="space-y-4">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full" />)}
              </div>
            ) : (
              <div className="space-y-4">
                {modelData && modelData.length > 0 ? (
                  modelData.map((model) => (
                    <div key={model.model} className="flex items-center justify-between border-b pb-4 last:border-0 last:pb-0">
                      <div>
                        <p className="text-sm font-medium">{model.model}</p>
                        <p className="text-xs text-muted-foreground">{model.provider || 'AI Provider'}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium">{model.count.toLocaleString()} Qs</p>
                        <div className="flex items-center gap-1 justify-end">
                          <Target className="h-3 w-3 text-primary" />
                          <span className="text-xs text-muted-foreground">{model.avgQualityScore.toFixed(1)}/10 avg</span>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-6 text-muted-foreground">No model data available</div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Non-AI Duplicate Question Scanner Dialog */}
      <Dialog open={dupModalOpen} onOpenChange={setDupModalOpen}>
        <DialogContent className="max-w-6xl w-[95vw] max-h-[90vh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-5 pb-4 border-b shrink-0">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Search className="h-5 w-5 text-primary" />
              Non-AI Duplicate Question Scanner
              <Badge variant="secondary" className="text-[11px] font-normal">0 AI Tokens Used</Badge>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Detects exact &amp; near-duplicate questions across your entire Question Bank — including copies where one is English-only and another has English + Gujarati/other languages.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {isScanningDups && !scanResult ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm">Scanning all questions in database (no AI used)...</p>
              </div>
            ) : scanResult ? (
              <>
                {/* Scan Summary Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-lg border bg-muted/30">
                    <div className="text-[11px] text-muted-foreground">Total Questions Scanned</div>
                    <div className="text-xl font-bold">{scanResult.totalScanned.toLocaleString()}</div>
                  </div>
                  <div className="p-3 rounded-lg border bg-muted/30">
                    <div className="text-[11px] text-muted-foreground">Duplicate Groups</div>
                    <div className="text-xl font-bold text-amber-600 dark:text-amber-400">{scanResult.groupCount}</div>
                  </div>
                  <div className="p-3 rounded-lg border bg-muted/30">
                    <div className="text-[11px] text-muted-foreground">Extra Duplicate Copies</div>
                    <div className="text-xl font-bold text-rose-600 dark:text-rose-400">{scanResult.extraDuplicatesCount}</div>
                  </div>
                  <div className="p-3 rounded-lg border bg-blue-500/5 border-blue-500/20">
                    <div className="text-[11px] text-blue-700 dark:text-blue-300">Single-Lang vs Multi-Lang</div>
                    <div className="text-xl font-bold text-blue-700 dark:text-blue-300">{scanResult.mixedLanguageGroupsCount}</div>
                  </div>
                </div>

                {/* Filter & Bulk Action Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([
                      { id: 'all', label: `All (${scanResult.groups.length - dismissedGroups.size})` },
                      {
                        id: 'mixed_lang',
                        label: `EN-Only + Multi-Lang (${scanResult.groups.filter((g) => !dismissedGroups.has(g.groupId) && g.hasMixedLanguageCopies).length})`,
                      },
                      {
                        id: 'exact',
                        label: `Exact (${scanResult.groups.filter((g) => !dismissedGroups.has(g.groupId) && g.matchType === 'exact').length})`,
                      },
                      {
                        id: 'similar',
                        label: `Similar (${scanResult.groups.filter((g) => !dismissedGroups.has(g.groupId) && g.matchType === 'similar').length})`,
                      },
                    ] as const).map((tab) => (
                      <Button
                        key={tab.id}
                        size="sm"
                        variant={dupFilter === tab.id ? 'default' : 'outline'}
                        className="h-7 text-xs px-2.5"
                        onClick={() => setDupFilter(tab.id)}
                      >
                        {tab.label}
                      </Button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs gap-1"
                      disabled={isScanningDups || isBulkResolving}
                      onClick={() => void runNonAiDuplicateScan()}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isScanningDups ? 'animate-spin' : ''}`} />
                      Re-scan
                    </Button>
                    {visibleGroups.some((g) => g.hasMixedLanguageCopies && g.items.some((i) => i.isLanguageSubset)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1.5 border-blue-500/40 text-blue-700 dark:text-blue-300 hover:bg-blue-500/10"
                        disabled={isBulkResolving}
                        onClick={() => void handleBulkResolve('delete_language_subsets')}
                      >
                        {isBulkResolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                        Clean All EN-Only Copies (Keep Multi-Lang)
                      </Button>
                    )}
                    {visibleGroups.length > 0 && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-8 text-xs gap-1.5"
                        disabled={isBulkResolving}
                        onClick={() => void handleBulkResolve('merge_all_visible')}
                      >
                        {isBulkResolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitMerge className="h-3.5 w-3.5" />}
                        Merge All &amp; Delete Extras ({visibleGroups.length})
                      </Button>
                    )}
                  </div>
                </div>

                {/* Duplicate Groups List */}
                {visibleGroups.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
                    <p className="font-medium text-sm">No duplicate questions found in this view!</p>
                    <p className="text-xs text-muted-foreground">Your scanned questions are clean.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {visibleGroups.map((group, gIdx) => {
                      const chosenKeepId = keepSelection[group.groupId] ?? group.recommendedKeepId;
                      const isResolving = resolvingGroupId === group.groupId;

                      return (
                        <Card key={group.groupId} className="border-border overflow-hidden">
                          <div className="px-4 py-2.5 bg-muted/40 border-b flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-mono font-bold text-muted-foreground">Group #{gIdx + 1}</span>
                              <Badge
                                variant={group.matchType === 'exact' ? 'destructive' : 'secondary'}
                                className="text-[10px]"
                              >
                                {group.matchType === 'exact' ? '100% Exact Match' : `${group.similarity}% Similar`}
                              </Badge>
                              {group.hasMixedLanguageCopies && (
                                <Badge className="text-[10px] bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30 hover:bg-blue-500/20">
                                  <Globe className="h-3 w-3 mr-1" /> Single-Lang vs Multi-Lang Copy
                                </Badge>
                              )}
                              <span className="text-[11px] text-muted-foreground">
                                {group.items.length} copies • Keeping <strong className="text-foreground">#{chosenKeepId}</strong>
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="sm"
                                className="h-7 px-2.5 text-xs gap-1"
                                disabled={isResolving || isBulkResolving}
                                onClick={() => void resolveSingleGroup(group, 'merge_and_delete')}
                                title="Merge all translations, explanations & diagrams from duplicates into the kept copy, then delete extras"
                              >
                                {isResolving ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitMerge className="h-3 w-3" />}
                                Merge &amp; Keep #{chosenKeepId}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-xs gap-1 border-destructive/40 text-destructive hover:bg-destructive/10"
                                disabled={isResolving || isBulkResolving}
                                onClick={() => void resolveSingleGroup(group, 'keep_one_delete_others')}
                                title="Keep selected copy as-is and delete the other copies"
                              >
                                <Trash2 className="h-3 w-3" />
                                Keep #{chosenKeepId}, Delete Others
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground"
                                disabled={isResolving}
                                onClick={() => setDismissedGroups((prev) => new Set(prev).add(group.groupId))}
                                title="Not a duplicate — hide from list"
                              >
                                <EyeOff className="h-3 w-3 mr-1" /> Ignore
                              </Button>
                            </div>
                          </div>

                          <div className="divide-y">
                            {group.items.map((item) => {
                              const isKept = String(chosenKeepId) === String(item.id);
                              return (
                                <div
                                  key={item.id}
                                  onClick={() =>
                                    setKeepSelection((prev) => ({ ...prev, [group.groupId]: item.id }))
                                  }
                                  className={`p-3.5 cursor-pointer transition-colors ${
                                    isKept
                                      ? 'bg-emerald-500/[0.04] hover:bg-emerald-500/[0.07]'
                                      : 'hover:bg-muted/30'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                      <input
                                        type="radio"
                                        name={`keep_${group.groupId}`}
                                        checked={isKept}
                                        onChange={() =>
                                          setKeepSelection((prev) => ({ ...prev, [group.groupId]: item.id }))
                                        }
                                        className="mt-1 accent-emerald-600 shrink-0"
                                      />
                                      <div className="space-y-1.5 flex-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <Badge variant="outline" className="text-[10px] font-mono">
                                            ID #{item.id}
                                          </Badge>
                                          {isKept ? (
                                            <Badge className="text-[10px] bg-emerald-600 text-white">
                                              Keep This Copy
                                            </Badge>
                                          ) : (
                                            <Badge variant="outline" className="text-[10px] text-rose-600 border-rose-500/30">
                                              Will Delete
                                            </Badge>
                                          )}
                                          {item.isRecommendedKeep && (
                                            <Badge variant="secondary" className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                              ★ Recommended (Richest)
                                            </Badge>
                                          )}
                                          {item.isLanguageSubset && (
                                            <Badge variant="secondary" className="text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                              Fewer Languages ({item.languages.map((l) => l.toUpperCase()).join(', ')} Only)
                                            </Badge>
                                          )}

                                          {/* Language badges */}
                                          {item.languages.map((lang) => {
                                            const meta = LANG_LABEL_MAP[lang] || { label: lang.toUpperCase(), flag: '🌐' };
                                            return (
                                              <Badge key={lang} variant="outline" className="text-[10px] gap-1">
                                                <span>{meta.flag}</span>
                                                <span>{meta.label}</span>
                                              </Badge>
                                            );
                                          })}

                                          {item.hasExplanation && (
                                            <Badge variant="outline" className="text-[10px] text-muted-foreground gap-1">
                                              <FileText className="h-2.5 w-2.5" /> Solution
                                            </Badge>
                                          )}
                                          {item.hasDiagram && (
                                            <Badge variant="outline" className="text-[10px] text-muted-foreground gap-1">
                                              <ImageIcon className="h-2.5 w-2.5" /> Diagram
                                            </Badge>
                                          )}
                                          {item.difficulty && (
                                            <Badge variant="outline" className="text-[10px] capitalize">
                                              {item.difficulty}
                                            </Badge>
                                          )}
                                          {item.marks != null && (
                                            <Badge variant="outline" className="text-[10px]">
                                              {item.marks} Marks
                                            </Badge>
                                          )}
                                        </div>

                                        {(item.subjectName || item.chapterName || item.topicName) && (
                                          <div className="text-[11px] text-muted-foreground">
                                            {[item.subjectName, item.chapterName, item.topicName].filter(Boolean).join(' › ')}
                                          </div>
                                        )}

                                        <div className="text-xs sm:text-sm text-foreground leading-relaxed">
                                          <MathText text={item.question} />
                                        </div>

                                        {item.translationPreviews && Object.keys(item.translationPreviews).length > 0 && (
                                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 pt-1">
                                            {Object.entries(item.translationPreviews).map(([lang, txt]) => {
                                              const meta = LANG_LABEL_MAP[lang] || { label: lang.toUpperCase(), flag: '🌐' };
                                              return (
                                                <div
                                                  key={lang}
                                                  className="text-[11px] bg-muted/40 border rounded px-2 py-1 text-muted-foreground truncate"
                                                  title={txt}
                                                >
                                                  <strong className="text-foreground">{meta.flag} {meta.label}:</strong> {txt}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                                      disabled={isResolving || isBulkResolving}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void deleteSingleCopyFromGroup(group, item.id);
                                      }}
                                      title={`Delete only #${item.id}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </div>

          <DialogFooter className="px-6 py-3 border-t shrink-0">
            <Button variant="outline" size="sm" onClick={() => setDupModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatCard({ title, value, icon, loading, highlight = false }: { title: string, value?: string | number, icon: React.ReactNode, loading: boolean, highlight?: boolean }) {
  return (
    <Card className={highlight ? "border-primary/50 shadow-sm" : ""}>
      <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
        <CardTitle className={`text-sm font-medium ${highlight ? "text-primary" : "text-muted-foreground"}`}>{title}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-8 w-20" />
        ) : (
          <div className="text-2xl font-bold">{value !== undefined ? value.toLocaleString() : '0'}</div>
        )}
      </CardContent>
    </Card>
  );
}
