import React, { useState } from 'react';
import { useListStudents, customFetch } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import { Users, Mail, Phone, Chrome, Trash2, Loader2, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function ProviderIcon({ provider }: { provider: string }) {
  if (provider === 'phone') return <Phone className="h-3 w-3" />;
  if (provider === 'google.com') return <Chrome className="h-3 w-3" />;
  return <Mail className="h-3 w-3" />;
}

export default function StudentsPage() {
  const { data: studentsData, isLoading, refetch } = useListStudents();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const students = (studentsData as any)?.data ?? [];

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDeleteAll = async () => {
    setIsDeleting(true);
    try {
      const res: any = await customFetch('/api/students/all', {
        method: 'DELETE',
      });
      toast({
        title: 'Users Removed',
        description: `Successfully removed ${res.deletedCount ?? 'all'} student account(s).`,
      });
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ['/api/students'] });
      refetch();
    } catch (err: any) {
      toast({
        title: 'Failed to delete users',
        description: err?.message || 'An error occurred while deleting users.',
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Students</h1>
          <p className="text-muted-foreground mt-1">
            All registered users from Firebase Authentication.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-sm text-muted-foreground bg-muted px-3 py-1.5 rounded-md">
            {isLoading ? '...' : `${students.length} users`}
          </div>
          {students.length > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setConfirmOpen(true)}
              className="gap-2 shadow-sm"
            >
              <Trash2 className="h-4 w-4" />
              Remove All Users
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name / Identifier</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Active Plan</TableHead>
              <TableHead>Questions Used</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last Sign In</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                  Loading students...
                </TableCell>
              </TableRow>
            ) : students.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                  No students found.
                </TableCell>
              </TableRow>
            ) : (
              students.map((student: any) => (
                <TableRow key={student.uid || student.id}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <Users className="h-4 w-4 text-primary" />
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="truncate max-w-[180px]">{student.name}</span>
                        {student.phone && (
                          <span className="text-xs text-muted-foreground">{student.phone}</span>
                        )}
                        {student.email && student.name !== student.email && (
                          <span className="text-xs text-muted-foreground truncate max-w-[180px]">{student.email}</span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <ProviderIcon provider={student.provider} />
                      <span className="capitalize">{student.provider === 'google.com' ? 'Google' : student.provider}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {student.planName ? (
                      <Badge variant="secondary">{student.planName}</Badge>
                    ) : (
                      <span className="text-muted-foreground text-sm">No Plan</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="font-medium">{student.questionsUsed ?? 0}</span>
                  </TableCell>
                  <TableCell>
                    <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                      student.isActive 
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' 
                        : 'bg-destructive/10 text-destructive'
                    }`}>
                      {student.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(student.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {student.lastSignIn 
                      ? new Date(student.lastSignIn).toLocaleDateString() 
                      : 'Never'}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Confirmation Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-3">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="text-center text-xl">Remove All Users?</DialogTitle>
            <DialogDescription className="text-center pt-2">
              This action will permanently delete <strong>all registered student accounts ({students.length})</strong> from Firebase Authentication and Firestore profiles. Admin and sub-admin accounts will remain safe.
              <br /><br />
              <span className="text-destructive font-semibold">This action cannot be undone.</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0 mt-4">
            <Button
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteAll}
              disabled={isDeleting}
              className="gap-2"
            >
              {isDeleting ? (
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
