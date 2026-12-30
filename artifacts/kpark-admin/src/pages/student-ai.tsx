import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { customFetch } from '@workspace/api-client-react';
import {
  Bot,
  Cpu,
  BarChart3,
  ShieldCheck,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  KeyRound,
  Camera,
  FileQuestion,
  RefreshCw,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';

type AccessMode = 'free_for_all' | 'paid_only' | 'selected_plans';
type ProviderMode = 'auto' | 'provider_id' | 'custom';

interface AdminProviderRow {
  id: string;
  name: string;
  providerType: string;
  defaultModel: string;
  availableModels: string[];
  isActive: boolean;
  isDefault: boolean;
  hasKey: boolean;
}

const CUSTOM_MODEL_SUGGESTIONS: Record<string, string[]> = {
  groq: [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'llama-3.3-70b-versatile',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'qwen/qwen3.8-27b',
  ],
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
  ],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
  anthropic: ['claude-3-5-haiku-latest', 'claude-sonnet-4-5'],
  openrouter: ['openai/gpt-4o-mini', 'google/gemini-2.0-flash-001'],
};

export default function StudentAiControlPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [aiEnabled, setAiEnabled] = useState(true);
  const [accessMode, setAccessMode] = useState<AccessMode>('free_for_all');
  const [allowVision, setAllowVision] = useState(true);
  const [allowQuizGeneration, setAllowQuizGeneration] = useState(true);
  const [freeDailyLimit, setFreeDailyLimit] = useState('10');
  const [paidDailyLimit, setPaidDailyLimit] = useState('0');
  const [maxTokens, setMaxTokens] = useState('3000');

  const [providerMode, setProviderMode] = useState<ProviderMode>('auto');
  const [providerId, setProviderId] = useState<string>('');
  const [modelOverride, setModelOverride] = useState('');
  const [customProviderType, setCustomProviderType] = useState('groq');
  const [customModel, setCustomModel] = useState('openai/gpt-oss-120b');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);

  const { data: settingsResp, isLoading: loadingSettings } = useQuery({
    queryKey: ['admin-student-ai-settings'],
    queryFn: async () => {
      return customFetch('/api/admin/student-ai/settings', { method: 'GET' }) as Promise<{
        settings: any;
        providers: AdminProviderRow[];
      }>;
    },
  });

  const {
    data: usageResp,
    isLoading: loadingUsage,
    refetch: refetchUsage,
  } = useQuery({
    queryKey: ['admin-student-ai-usage'],
    queryFn: async () => {
      return customFetch('/api/admin/student-ai/usage', { method: 'GET' }) as Promise<{
        dateKey: string;
        summary: {
          requestsToday: number;
          activeUsersToday: number;
          totalRequests: number;
          totalTokens: number;
          totalStudentsTracked: number;
        };
        students: any[];
        recentLogs: any[];
      }>;
    },
  });

  useEffect(() => {
    const s = settingsResp?.settings;
    if (!s) return;
    setAiEnabled(s.aiEnabled !== false);
    setAccessMode((s.accessMode as AccessMode) || 'free_for_all');
    setAllowVision(s.allowVision !== false);
    setAllowQuizGeneration(s.allowQuizGeneration !== false);
    setFreeDailyLimit(String(s.freeDailyLimit ?? 10));
    setPaidDailyLimit(String(s.paidDailyLimit ?? 0));
    setMaxTokens(String(s.maxTokens ?? 3000));
    setProviderMode((s.providerMode as ProviderMode) || 'auto');
    setProviderId(s.providerId ? String(s.providerId) : '');
    setModelOverride(s.modelOverride || '');
    setCustomProviderType(s.customProviderType || 'groq');
    setCustomModel(s.customModel || 'openai/gpt-oss-120b');
    setCustomBaseUrl(s.customBaseUrl || '');
    setCustomApiKey(s.customApiKey || '');
  }, [settingsResp]);

  const providers = settingsResp?.providers || [];
  const selectedAdminProvider = providers.find((p) => String(p.id) === String(providerId));

  const saveSettings = async (runTestAfter = false) => {
    setIsSaving(true);
    if (runTestAfter) setTestResult(null);
    try {
      await customFetch('/api/admin/student-ai/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiEnabled,
          accessMode,
          allowVision,
          allowQuizGeneration,
          freeDailyLimit: Math.max(0, Number(freeDailyLimit) || 0),
          paidDailyLimit: Math.max(0, Number(paidDailyLimit) || 0),
          maxTokens: Math.min(8192, Math.max(500, Number(maxTokens) || 3000)),
          providerMode,
          providerId: providerMode === 'provider_id' ? providerId || null : null,
          modelOverride: providerMode === 'provider_id' ? modelOverride.trim() : '',
          customProviderType,
          customModel: customModel.trim(),
          customBaseUrl: customBaseUrl.trim(),
          customApiKey: customApiKey.trim(),
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['admin-student-ai-settings'] });
      toast({ title: 'Student AI configuration saved' });

      if (runTestAfter) {
        setIsTesting(true);
        const res: any = await customFetch('/api/admin/student-ai/test', { method: 'POST' });
        setTestResult(res);
        if (res?.ok) {
          toast({ title: `Connected (${res.providerType} · ${res.model}) in ${res.latencyMs}ms` });
        } else {
          toast({ title: res?.error || 'Connection test failed', variant: 'destructive' });
        }
      }
    } catch (err: any) {
      toast({
        title: err?.message || 'Failed to save settings',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
      setIsTesting(false);
    }
  };

  const handleResetDailyQuota = async (uid: string) => {
    setResettingUserId(uid);
    try {
      await customFetch(`/api/admin/student-ai/usage/${encodeURIComponent(uid)}/reset`, {
        method: 'POST',
      });
      toast({ title: 'Daily AI limit reset for student' });
      await refetchUsage();
    } catch (err: any) {
      toast({ title: err?.message || 'Failed to reset limit', variant: 'destructive' });
    } finally {
      setResettingUserId(null);
    }
  };

  if (loadingSettings) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Bot className="h-6 w-6 text-primary" />
            Student AI Control Center
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Control AI Tutor availability, Free vs. Premium gating, daily limits, API keys/models, and live student usage.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant={aiEnabled ? 'default' : 'destructive'} className="px-3 py-1">
            {aiEnabled ? 'AI Active' : 'AI Disabled'}
          </Badge>
          <Badge variant="outline" className="px-3 py-1">
            {accessMode === 'paid_only'
              ? 'Premium Plans Only'
              : accessMode === 'selected_plans'
                ? 'Selected Plans Only'
                : 'Free + Paid Access'}
          </Badge>
          <Button onClick={() => saveSettings(false)} disabled={isSaving}>
            {isSaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ShieldCheck className="h-4 w-4 mr-2" />}
            Save Changes
          </Button>
        </div>
      </div>

      <Tabs defaultValue="access" className="w-full">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="access" className="gap-2">
            <Sparkles className="h-4 w-4" /> Access & Limits
          </TabsTrigger>
          <TabsTrigger value="api" className="gap-2">
            <Cpu className="h-4 w-4" /> API & Model
          </TabsTrigger>
          <TabsTrigger value="usage" className="gap-2" onClick={() => refetchUsage()}>
            <BarChart3 className="h-4 w-4" /> Usage & Logs
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: ACCESS & QUOTA */}
        <TabsContent value="access" className="space-y-6 pt-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Feature Access & Plan Gating</CardTitle>
                <CardDescription>
                  Choose whether Student AI Tutor is free, strictly Premium/Paid, or controlled per subscription plan.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex items-center justify-between p-3.5 rounded-lg border bg-muted/30">
                  <div>
                    <Label className="text-base font-semibold">Enable Student AI Tutor</Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Master switch for AI Tutor chat across the student web & mobile apps.
                    </p>
                  </div>
                  <Switch checked={aiEnabled} onCheckedChange={setAiEnabled} />
                </div>

                <div className="space-y-2">
                  <Label>Who Can Use AI Tutor?</Label>
                  <Select value={accessMode} onValueChange={(v) => setAccessMode(v as AccessMode)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="free_for_all">
                        Free + Paid Students (Separate Daily Limits)
                      </SelectItem>
                      <SelectItem value="paid_only">
                        Premium / Paid Plan Only (Starter ₹0 Excluded)
                      </SelectItem>
                      <SelectItem value="selected_plans">
                        Only Plans With "AI Tutor Included" Enabled
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {accessMode === 'paid_only'
                      ? 'Only students with an active paid plan can chat with the AI Tutor.'
                      : accessMode === 'selected_plans'
                        ? 'Configure per-plan AI access in Plans & Pricing (Edit Plan -> AI Tutor Included).'
                        : 'Free & Starter students get the Free Daily Limit; paid plan users get the Paid Daily Limit.'}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <div className="flex items-center gap-2.5">
                    <Camera className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <Label>Allow Snap & Solve (Image Upload)</Label>
                      <p className="text-xs text-muted-foreground">Allow students to upload question photos in AI Tutor.</p>
                    </div>
                  </div>
                  <Switch checked={allowVision} onCheckedChange={setAllowVision} />
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <div className="flex items-center gap-2.5">
                    <FileQuestion className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <Label>Allow AI Test Generation Fallback</Label>
                      <p className="text-xs text-muted-foreground">Allow AI generation when Question Bank lacks enough MCQs.</p>
                    </div>
                  </div>
                  <Switch checked={allowQuizGeneration} onCheckedChange={setAllowQuizGeneration} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Daily Limits & Response Budget</CardTitle>
                <CardDescription>
                  Set daily AI Tutor message limits per student (resets midnight IST). Use 0 for unlimited paid usage.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="freeDailyLimit">Free / Starter Student Daily Message Limit</Label>
                  <Input
                    id="freeDailyLimit"
                    type="number"
                    min="0"
                    value={freeDailyLimit}
                    onChange={(e) => setFreeDailyLimit(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Applied when Access Mode is "Free + Paid". Set 0 for unlimited free messages.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="paidDailyLimit">Paid / Premium Student Daily Message Limit (0 = Unlimited)</Label>
                  <Input
                    id="paidDailyLimit"
                    type="number"
                    min="0"
                    value={paidDailyLimit}
                    onChange={(e) => setPaidDailyLimit(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Enter 0 for unlimited messages, or e.g. 50 / 100 per day to protect API spend.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="maxTokens">Max Tokens Per AI Reply (500 – 8192)</Label>
                  <Input
                    id="maxTokens"
                    type="number"
                    min="500"
                    max="8192"
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(e.target.value)}
                  />
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: API & MODEL ROUTING */}
        <TabsContent value="api" className="space-y-6 pt-4">
          <Card>
            <CardHeader>
              <CardTitle>Student AI API & Model Configuration</CardTitle>
              <CardDescription>
                Control which API key and model powers the student AI Tutor. Keys stay encrypted on the server and are never exposed to the browser.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label>Provider Routing Mode</Label>
                <Select value={providerMode} onValueChange={(v) => setProviderMode(v as ProviderMode)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">
                      Auto (Use Default Active Admin Provider + Auto Fallback)
                    </SelectItem>
                    <SelectItem value="provider_id">
                      Choose Specific Admin Provider & Model
                    </SelectItem>
                    <SelectItem value="custom">
                      Dedicated Student AI API Key & Model
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {providerMode === 'provider_id' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-lg border bg-muted/20">
                  <div className="space-y-2">
                    <Label>Select Admin Provider</Label>
                    <Select value={providerId} onValueChange={(v) => {
                      setProviderId(v);
                      const p = providers.find((item) => String(item.id) === String(v));
                      if (p?.defaultModel) setModelOverride(p.defaultModel);
                    }}>
                      <SelectTrigger>
                        <SelectValue placeholder="Choose provider..." />
                      </SelectTrigger>
                      <SelectContent>
                        {providers.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            {p.name} ({p.providerType} · {p.defaultModel})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Model Override (Optional)</Label>
                    <Input
                      placeholder={selectedAdminProvider?.defaultModel || 'e.g. openai/gpt-oss-120b'}
                      value={modelOverride}
                      onChange={(e) => setModelOverride(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {providerMode === 'custom' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-lg border bg-muted/20">
                  <div className="space-y-2">
                    <Label>Provider Type</Label>
                    <Select
                      value={customProviderType}
                      onValueChange={(v) => {
                        setCustomProviderType(v);
                        const sug = CUSTOM_MODEL_SUGGESTIONS[v]?.[0];
                        if (sug) setCustomModel(sug);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="groq">Groq Cloud</SelectItem>
                        <SelectItem value="gemini">Google Gemini</SelectItem>
                        <SelectItem value="openai">OpenAI</SelectItem>
                        <SelectItem value="anthropic">Anthropic Claude</SelectItem>
                        <SelectItem value="openrouter">OpenRouter</SelectItem>
                        <SelectItem value="together">Together AI</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Model Name</Label>
                    <Input
                      placeholder="e.g. openai/gpt-oss-120b or gemini-3.5-flash-lite"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(CUSTOM_MODEL_SUGGESTIONS[customProviderType] || []).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setCustomModel(m)}
                          className="text-[11px] px-2 py-0.5 rounded border bg-background hover:bg-muted transition"
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <Label className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5" />
                      Dedicated Student AI API Key
                    </Label>
                    <Input
                      type="password"
                      placeholder="Paste new API key (leave masked value unchanged to keep existing key)"
                      value={customApiKey}
                      onChange={(e) => setCustomApiKey(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <Label>Custom Base URL (Optional)</Label>
                    <Input
                      placeholder="Leave blank to use default official endpoint"
                      value={customBaseUrl}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button onClick={() => saveSettings(true)} disabled={isSaving || isTesting}>
                  {isTesting || isSaving ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 mr-2" />
                  )}
                  Save & Test Live Connection
                </Button>

                {testResult && (
                  <div
                    className={`flex items-center gap-2 text-xs px-3 py-2 rounded-md border ${
                      testResult.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-destructive/10 border-destructive/30 text-destructive'
                    }`}
                  >
                    {testResult.ok ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>
                          Connected via <strong>{testResult.providerType}</strong> ({testResult.model}) in {testResult.latencyMs}ms: "{testResult.reply}"
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>{testResult.error}</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: USAGE & LOGS */}
        <TabsContent value="usage" className="space-y-6 pt-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              IST Date: <strong>{usageResp?.dateKey || 'Today'}</strong>
            </p>
            <Button variant="outline" size="sm" onClick={() => refetchUsage()} disabled={loadingUsage}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loadingUsage ? 'animate-spin' : ''}`} />
              Refresh Usage
            </Button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>AI Requests Today</CardDescription>
                <CardTitle className="text-2xl">{usageResp?.summary?.requestsToday ?? 0}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Active AI Users Today</CardDescription>
                <CardTitle className="text-2xl">{usageResp?.summary?.activeUsersToday ?? 0}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>All-Time AI Requests</CardDescription>
                <CardTitle className="text-2xl">{usageResp?.summary?.totalRequests ?? 0}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Total Tokens Consumed</CardDescription>
                <CardTitle className="text-2xl">
                  {(usageResp?.summary?.totalTokens ?? 0).toLocaleString()}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Student AI Usage Breakdown</CardTitle>
              <CardDescription>
                Per-student today count, lifetime requests, token usage, and quick daily quota reset.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Today</TableHead>
                    <TableHead>Total Reqs</TableHead>
                    <TableHead>Total Tokens</TableHead>
                    <TableHead>Last Model</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!usageResp?.students?.length ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                        No student AI usage recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    usageResp.students.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>
                          <div className="font-medium">{s.userName || 'Student'}</div>
                          <div className="text-xs text-muted-foreground">{s.userEmail || s.userId}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={s.dailyUsed > 0 ? 'default' : 'secondary'}>{s.dailyUsed}</Badge>
                        </TableCell>
                        <TableCell>{s.totalUsed}</TableCell>
                        <TableCell>{Number(s.totalTokens || 0).toLocaleString()}</TableCell>
                        <TableCell className="text-xs">
                          {s.lastProviderType ? `${s.lastProviderType} · ${s.lastModel}` : '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={resettingUserId === s.id || s.dailyUsed === 0}
                            onClick={() => handleResetDailyQuota(s.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5 mr-1" />
                            Reset Today
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent AI Activity Log</CardTitle>
              <CardDescription>Latest 60 student AI Tutor, Snap & Solve, and Quiz Generation calls.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Provider / Model</TableHead>
                    <TableHead className="text-right">Tokens</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!usageResp?.recentLogs?.length ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-6 text-muted-foreground">
                        No AI logs yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    usageResp.recentLogs.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="text-xs text-muted-foreground">
                          {l.usedAt ? new Date(l.usedAt).toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="text-xs">
                          {l.userName || l.userEmail || l.userId || 'Student'}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[11px] uppercase">
                            {l.action}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">
                          {l.providerType} · {l.model}
                        </TableCell>
                        <TableCell className="text-right text-xs">
                          {Number(l.totalTokens || 0).toLocaleString()}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
