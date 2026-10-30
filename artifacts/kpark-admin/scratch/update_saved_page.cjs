const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentUtilityPages.tsx', 'utf-8');

// Add import for useStudentStore
if (!code.includes('useStudentStore')) {
  // It is already imported at the top, let's verify.
  // Actually, wait, useAuthStore is imported, but not useStudentStore.
  code = code.replace("import { useAuthStore } from '@/hooks/use-auth';", "import { useAuthStore } from '@/hooks/use-auth';\nimport { useStudentStore, QuizQuestion } from '@/hooks/use-student-store';");
}

const savedPageOld = /\/\/ --- SAVED PAGE ---\nexport function StudentSaved\(\) \{[\s\S]*?\/\/ --- HISTORY PAGE ---/;

const savedPageNew = `// --- SAVED PAGE ---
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

// --- HISTORY PAGE ---`;

code = code.replace(savedPageOld, savedPageNew);

fs.writeFileSync('src/student/pages/StudentUtilityPages.tsx', code);
console.log('StudentUtilityPages.tsx updated with real saved questions.');
