import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { 
  Loader2, Eye, EyeOff, CheckCircle2, AlertCircle, RefreshCw, 
  KeyRound, UserCheck, ShieldCheck, Trash2, AlertTriangle 
} from 'lucide-react';
import { customFetch } from '@workspace/api-client-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface PaymentSettingsData {
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  webhookSecret?: string;
  testAccountEmail?: string;
  testAccountPassword?: string;
}

export default function SettingsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [testAccountEmail, setTestAccountEmail] = useState('');
  const [testAccountPassword, setTestAccountPassword] = useState('');

  const [showKeySecret, setShowKeySecret] = useState(false);
  const [showTestPassword, setShowTestPassword] = useState(false);
  const [testConnectionStatus, setTestConnectionStatus] = useState<{
    status: 'idle' | 'testing' | 'success' | 'error';
    message: string;
  }>({ status: 'idle', message: '' });

  // Danger Zone dialogs
  const [resetDataOpen, setResetDataOpen] = useState(false);
  const [resetUsersOpen, setResetUsersOpen] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);
  const [isResettingUsers, setIsResettingUsers] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['paymentSettings'],
    queryFn: async () => {
      const res = await customFetch('/api/settings/payment', { method: 'GET' });
      return res as PaymentSettingsData;
    },
  });

  useEffect(() => {
    if (data) {
      setKeyId(data.razorpayKeyId || '');
      setKeySecret(data.razorpayKeySecret || '');
      setWebhookSecret(data.webhookSecret || '');
      setTestAccountEmail(data.testAccountEmail || '');
      setTestAccountPassword(data.testAccountPassword || '');
    }
  }, [data]);

  const updateMutation = useMutation({
    mutationFn: async (payload: PaymentSettingsData) => {
      const res = await customFetch('/api/settings/payment', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return res as PaymentSettingsData;
    },
    onSuccess: (updatedData) => {
      toast({ title: 'Settings saved successfully' });
      queryClient.setQueryData(['paymentSettings'], updatedData);
      setKeyId(updatedData.razorpayKeyId || '');
      setKeySecret(updatedData.razorpayKeySecret || '');
      setWebhookSecret(updatedData.webhookSecret || '');
      setTestAccountEmail(updatedData.testAccountEmail || '');
      setTestAccountPassword(updatedData.testAccountPassword || '');
    },
    onError: (err: any) => {
      toast({
        title: 'Failed to save settings',
        description: err?.message || 'Please try again.',
        variant: 'destructive',
      });
    },
  });

  const handleTestConnection = async (autoSaveOnSuccess = false) => {
    const cleanKeyId = keyId.trim();
    const cleanSecret = keySecret.trim();
    setTestConnectionStatus({ status: 'testing', message: 'Testing connection to Razorpay...' });
    try {
      const res: any = await customFetch('/api/payments/test-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          razorpayKeyId: cleanKeyId,
          razorpayKeySecret: cleanSecret,
        }),
      });

      if (res && typeof res === 'object' && res.success) {
        if (autoSaveOnSuccess) {
          await updateMutation.mutateAsync({
            razorpayKeyId: cleanKeyId,
            razorpayKeySecret: cleanSecret,
            webhookSecret: webhookSecret.trim(),
            testAccountEmail: testAccountEmail.trim(),
            testAccountPassword: testAccountPassword,
          });
          setTestConnectionStatus({
            status: 'success',
            message: `Verified & saved to server (${cleanKeyId.startsWith('rzp_live_') ? 'LIVE MODE' : 'TEST MODE'}).`,
          });
        } else {
          setTestConnectionStatus({
            status: 'success',
            message: (res.message || 'Razorpay keys are valid!') + ' Click "Verify & Save Razorpay Keys" or "Save Without Testing" to save.',
          });
          toast({ title: 'Razorpay Verified', description: res.message });
        }
      } else {
        const errMsg = (res && typeof res === 'object' && res.message) || 'Verification failed. Please check keys.';
        setTestConnectionStatus({
          status: 'error',
          message: errMsg,
        });
        toast({ title: 'Connection Failed', description: errMsg, variant: 'destructive' });
      }
    } catch (err: any) {
      const msg = err?.data?.message || err?.message || 'Failed to connect to Razorpay. Check credentials.';
      setTestConnectionStatus({ status: 'error', message: msg });
      toast({ title: 'Connection Error', description: msg, variant: 'destructive' });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateMutation.mutate({
      razorpayKeyId: keyId.trim(),
      razorpayKeySecret: keySecret.trim(),
      webhookSecret: webhookSecret.trim(),
      testAccountEmail: testAccountEmail.trim(),
      testAccountPassword: testAccountPassword,
    });
  };

  const handleResetAllData = async () => {
    if (confirmInput.trim() !== 'DELETE ALL DATA') {
      toast({
        title: 'Confirmation phrase mismatch',
        description: 'Please type "DELETE ALL DATA" exactly to confirm.',
        variant: 'destructive',
      });
      return;
    }
    setIsResettingData(true);
    try {
      await customFetch('/api/settings/reset-all-data', { method: 'POST' });
      toast({
        title: 'Factory Reset Complete',
        description: 'All questions, papers, syllabus hierarchy, and logs have been wiped.',
      });
      setResetDataOpen(false);
      setConfirmInput('');
      queryClient.invalidateQueries();
    } catch (err: any) {
      toast({
        title: 'Failed to reset data',
        description: err?.message || 'An error occurred while resetting data.',
        variant: 'destructive',
      });
    } finally {
      setIsResettingData(false);
    }
  };

  const handleResetAllUsers = async () => {
    setIsResettingUsers(true);
    try {
      const res: any = await customFetch('/api/students/all', { method: 'DELETE' });
      toast({
        title: 'All Users Removed',
        description: `Successfully wiped ${res.deletedCount ?? 'all'} student accounts.`,
      });
      setResetUsersOpen(false);
      queryClient.invalidateQueries({ queryKey: ['/api/students'] });
    } catch (err: any) {
      toast({
        title: 'Failed to remove users',
        description: err?.message || 'An error occurred while deleting users.',
        variant: 'destructive',
      });
    } finally {
      setIsResettingUsers(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full pt-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl pb-16">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings & Integrations</h1>
        <p className="text-muted-foreground mt-1">
          Configure payment gateway, test credentials, and application credentials.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Razorpay Gateway Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle>Razorpay Payment Gateway</CardTitle>
                  <CardDescription>
                    Configure your Razorpay API keys to process student and subscription payments.
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {keyId.trim().startsWith('rzp_live_') ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800">
                    LIVE MODE
                  </span>
                ) : keyId.trim().startsWith('rzp_test_') ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800">
                    TEST MODE
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-medium border bg-muted text-muted-foreground">
                    Not Configured
                  </span>
                )}
                {(keyId.trim() !== (data?.razorpayKeyId || '').trim() ||
                  (keySecret.trim() !== '' && !keySecret.trim().startsWith('********'))) && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-medium border bg-amber-100 text-amber-800 border-amber-300">
                    Unsaved Changes
                  </span>
                )}
              </div>
            </div>
            {data?.razorpayKeyId && (
              <p className="text-xs text-muted-foreground mt-1">
                Active server key: <code className="font-mono">{data.razorpayKeyId}</code>{' '}
                ({data.razorpayKeyId.startsWith('rzp_live_') ? 'Live Mode' : 'Test Mode'})
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="razorpayKeyId">Key ID</Label>
              <Input
                id="razorpayKeyId"
                placeholder="rzp_live_... or rzp_test_..."
                value={keyId}
                onChange={(e) => setKeyId(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="razorpayKeySecret">Key Secret</Label>
              <div className="relative">
                <Input
                  id="razorpayKeySecret"
                  type={showKeySecret ? 'text' : 'password'}
                  placeholder="Enter secret to update"
                  value={keySecret}
                  onChange={(e) => setKeySecret(e.target.value)}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowKeySecret(!showKeySecret)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showKeySecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                Leave as is if you do not want to change the existing secret.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="webhookSecret">Webhook Secret (Optional)</Label>
              <Input
                id="webhookSecret"
                type="password"
                placeholder="Enter webhook secret from Razorpay Dashboard"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
              />
            </div>

            {/* Test Connection feedback */}
            {testConnectionStatus.status !== 'idle' && (
              <div
                className={`p-3.5 rounded-lg border text-sm flex items-start gap-2.5 ${
                  testConnectionStatus.status === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800'
                    : testConnectionStatus.status === 'error'
                    ? 'bg-destructive/10 text-destructive border-destructive/20'
                    : 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/30 dark:text-blue-300'
                }`}
              >
                {testConnectionStatus.status === 'success' && <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />}
                {testConnectionStatus.status === 'error' && <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />}
                {testConnectionStatus.status === 'testing' && <Loader2 className="h-4 w-4 mt-0.5 animate-spin shrink-0" />}
                <span>{testConnectionStatus.message}</span>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleTestConnection(false)}
                disabled={!keyId.trim() || testConnectionStatus.status === 'testing'}
                className="gap-2"
              >
                {testConnectionStatus.status === 'testing' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Test Connection
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleTestConnection(true)}
                disabled={!keyId.trim() || testConnectionStatus.status === 'testing' || updateMutation.isPending}
                className="gap-2"
              >
                {updateMutation.isPending || testConnectionStatus.status === 'testing' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Verify &amp; Save Razorpay Keys
              </Button>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={updateMutation.isPending}
                className="gap-2"
              >
                Save Without Testing
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Test Account Credentials Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400">
                <UserCheck className="h-5 w-5" />
              </div>
              <div>
                <CardTitle>Test Account Credentials</CardTitle>
                <CardDescription>
                  Set up dedicated test credentials for automated testing and quick demonstration access.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="testAccountEmail">Add test account username/email</Label>
              <Input
                id="testAccountEmail"
                placeholder="test@admin.com"
                value={testAccountEmail}
                onChange={(e) => setTestAccountEmail(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="testAccountPassword">Add test account password</Label>
              <div className="relative">
                <Input
                  id="testAccountPassword"
                  type={showTestPassword ? 'text' : 'password'}
                  placeholder="test123"
                  value={testAccountPassword}
                  onChange={(e) => setTestAccountPassword(e.target.value)}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowTestPassword(!showTestPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showTestPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex justify-end gap-3 border-t pt-4">
            <Button type="submit" disabled={updateMutation.isPending} className="gap-2">
              {updateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Save Settings
            </Button>
          </CardFooter>
        </Card>
      </form>

      {/* Danger Zone Card */}
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <div className="p-2 rounded-lg bg-destructive/10">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-destructive">Danger Zone</CardTitle>
              <CardDescription className="text-destructive/80">
                Irreversible maintenance actions for purging database data and student accounts.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-destructive/20 bg-background/60">
            <div>
              <h4 className="font-semibold text-sm">Remove All Users</h4>
              <p className="text-xs text-muted-foreground mt-0.5">
                Permanently wipes all student accounts from Firebase Authentication and Firestore profiles.
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setResetUsersOpen(true)}
              className="gap-2 shrink-0"
            >
              <Trash2 className="h-4 w-4" />
              Remove All Users
            </Button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-destructive/20 bg-background/60">
            <div>
              <h4 className="font-semibold text-sm">Remove All Data (Factory Reset)</h4>
              <p className="text-xs text-muted-foreground mt-0.5">
                Permanently wipes all questions, papers, syllabus hierarchy (boards, standards, subjects, chapters, topics), generation jobs, and activity logs.
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmInput('');
                setResetDataOpen(true);
              }}
              className="gap-2 shrink-0 bg-destructive hover:bg-destructive/90"
            >
              <AlertTriangle className="h-4 w-4" />
              Remove All Data
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Confirm Remove All Data Dialog */}
      <Dialog open={resetDataOpen} onOpenChange={setResetDataOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-3">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="text-center text-xl text-destructive">Wipe All Educational Data?</DialogTitle>
            <DialogDescription className="text-center pt-2">
              This will permanently delete <strong>all questions, papers, syllabus hierarchy, and generation jobs</strong> from the Firestore database.
              <br /><br />
              Admin accounts will remain intact. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label className="text-xs text-muted-foreground">
              To verify, type <span className="font-mono font-bold text-foreground">DELETE ALL DATA</span> below:
            </Label>
            <Input
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              placeholder="DELETE ALL DATA"
              className="font-mono text-sm"
              autoFocus
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0 mt-4">
            <Button
              variant="outline"
              onClick={() => setResetDataOpen(false)}
              disabled={isResettingData}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleResetAllData}
              disabled={isResettingData || confirmInput.trim() !== 'DELETE ALL DATA'}
              className="gap-2"
            >
              {isResettingData ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Wiping Data...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Wipe Everything
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Remove All Users Dialog */}
      <Dialog open={resetUsersOpen} onOpenChange={setResetUsersOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-3">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="text-center text-xl text-destructive">Remove All Student Users?</DialogTitle>
            <DialogDescription className="text-center pt-2">
              This will permanently delete <strong>all student accounts</strong> from Firebase Authentication and Firestore profiles.
              <br /><br />
              <span className="text-destructive font-semibold">This action cannot be undone.</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0 mt-4">
            <Button
              variant="outline"
              onClick={() => setResetUsersOpen(false)}
              disabled={isResettingUsers}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleResetAllUsers}
              disabled={isResettingUsers}
              className="gap-2"
            >
              {isResettingUsers ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Removing...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Yes, Remove All Users
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
