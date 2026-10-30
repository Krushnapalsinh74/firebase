import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Bookmark, Clock, Cpu, Settings, ArrowRight, Save, MessageSquare, History as HistoryIcon, LogOut, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLocation } from 'wouter';
import { useAuthStore } from '@/hooks/use-auth';
import { useStudentStore, QuizQuestion } from '@/hooks/use-student-store';

// --- SAVED PAGE ---
export function StudentSaved() {
  const [, setLocation] = useLocation();
  const { savedQuestions, removeSavedQuestion, setLatestQuizResult } = useStudentStore();
  
  return (
    <div className="container mx-auto p-4 md:p-8 max-w-4xl min-h-screen">
      <h1 className="text-3xl font-bold tracking-tight mb-2 flex items-center gap-2">
        <Bookmark className="h-8 w-8 text-primary" /> Saved Items
      </h1>
      <p className="text-muted-foreground mb-8">Review your bookmarked questions and explanations.</p>
      
      {savedQuestions.length === 0 ? (
        <div className="text-center p-8 bg-muted/20 rounded-2xl border">
          <p className="text-muted-foreground">You haven't saved any questions yet.</p>
          <Button variant="outline" className="mt-4" onClick={() => setLocation('/dashboard')}>Explore Practice Tests</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {savedQuestions.map((q: QuizQuestion, i: number) => (
            <Card key={q.id || i} className="rounded-2xl border bg-card shadow-sm hover:shadow-md transition-all cursor-pointer">
              <CardHeader className="pb-3" onClick={() => {
                // To view explanation for a single question, we can temporarily set it as the latest result
                // or just navigate to a dedicated view. For now, we set it as the result and go to explanation.
                setLatestQuizResult([q]);
                setLocation('/explanation');
              }}>
                <div className="flex justify-between items-start">
                  <Badge className="bg-primary/10 text-primary hover:bg-primary/20">{q.topic || 'General'}</Badge>
                  <Button variant="ghost" size="icon" className="h-6 w-6 -mr-2 -mt-2 text-destructive hover:bg-destructive/10" onClick={(e) => {
                    e.stopPropagation();
                    removeSavedQuestion(q.id);
                  }}>
                    <Save className="h-4 w-4 fill-destructive" />
                  </Button>
                </div>
                <CardTitle className="text-lg mt-2">{q.q}</CardTitle>
              </CardHeader>
              <CardContent>
                <Button variant="ghost" className="w-full justify-between text-muted-foreground" onClick={() => {
                  setLatestQuizResult([q]);
                  setLocation('/explanation');
                }}>
                  View Explanation <ArrowRight className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// --- HISTORY PAGE ---
export function StudentHistory() {
  return (
    <div className="container mx-auto p-4 md:p-8 max-w-4xl min-h-screen">
      <h1 className="text-3xl font-bold tracking-tight mb-2 flex items-center gap-2">
        <HistoryIcon className="h-8 w-8 text-primary" /> Recent History
      </h1>
      <p className="text-muted-foreground mb-8">Your past quizzes and practice sessions.</p>
      
      <div className="text-center p-8 bg-muted/20 rounded-2xl border">
        <p className="text-muted-foreground">You haven't taken any quizzes yet.</p>
        <Button variant="outline" className="mt-4" onClick={() => window.location.href = '/test-config'}>Take a Quiz</Button>
      </div>
    </div>
  );
}

// --- CHAT PAGE ---
export function StudentChat() {
  return (
    <div className="container mx-auto p-4 md:p-8 max-w-3xl min-h-screen flex flex-col h-[calc(100vh-100px)]">
      <div className="flex items-center mb-6 gap-3">
        <div className="h-10 w-10 bg-primary rounded-xl flex items-center justify-center shadow-md">
          <Cpu className="h-6 w-6 text-primary-foreground" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI Tutor</h1>
          <p className="text-sm text-muted-foreground">Ask any academic question</p>
        </div>
      </div>
      
      <Card className="flex-1 rounded-3xl border shadow-inner bg-muted/20 overflow-hidden flex flex-col">
        <div className="flex-1 p-6 flex flex-col justify-end">
           <div className="bg-primary text-primary-foreground rounded-2xl rounded-tl-sm p-4 max-w-[80%] self-start shadow-sm mb-4">
             Hi there! I'm your AI Tutor. What would you like to learn today?
           </div>
        </div>
        <div className="p-4 bg-background border-t">
          <div className="flex gap-2">
            <input type="text" placeholder="Type your question..." className="flex-1 rounded-full border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50" />
            <Button size="icon" className="rounded-full shrink-0">
              <ArrowRight className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

// --- SETTINGS PAGE ---
export function StudentSettings() {
  const { user, logout } = useAuthStore();
  
  return (
    <div className="container mx-auto p-4 md:p-8 max-w-2xl min-h-screen">
      <h1 className="text-3xl font-bold tracking-tight mb-2 flex items-center gap-2">
        <Settings className="h-8 w-8 text-primary" /> Profile & Settings
      </h1>
      <p className="text-muted-foreground mb-8">Manage your account preferences.</p>
      
      <div className="space-y-6">
        <Card className="rounded-2xl border shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <User className="h-5 w-5" /> Profile Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-sm font-medium text-muted-foreground">Name</label>
              <div className="text-lg font-semibold">{user?.name || 'Student Name'}</div>
            </div>
            <div>
              <label className="text-sm font-medium text-muted-foreground">Email</label>
              <div className="text-lg">{user?.email || 'student@example.com'}</div>
            </div>
            <div>
              <label className="text-sm font-medium text-muted-foreground">Subscription</label>
              <div className="text-lg font-medium text-green-600 flex items-center gap-2">
                Active <Badge className="bg-green-500 hover:bg-green-600">Pro</Badge>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Button variant="destructive" size="lg" className="w-full rounded-xl" onClick={logout}>
          <LogOut className="mr-2 h-5 w-5" /> Log Out
        </Button>
      </div>
    </div>
  );
}

// Badge mock just for these pages to keep it contained without extra imports
function Badge({ children, className }: { children: React.ReactNode, className?: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 ${className}`}>{children}</span>;
}
