const fs = require('fs');

// Update App.tsx
let appCode = fs.readFileSync('src/App.tsx', 'utf-8');
if (!appCode.includes('StudentExplanation')) {
  appCode = appCode.replace(
    'import StudentTestQuiz from "@/student/pages/StudentTestQuiz";',
    'import StudentTestQuiz from "@/student/pages/StudentTestQuiz";\nimport StudentExplanation from "@/student/pages/StudentExplanation";\nimport StudentFlashcards from "@/student/pages/StudentFlashcards";'
  );
  appCode = appCode.replace(
    '<Route path="/test-quiz" component={StudentTestQuiz} />',
    '<Route path="/test-quiz" component={StudentTestQuiz} />\n            <Route path="/explanation" component={StudentExplanation} />\n            <Route path="/flashcards" component={StudentFlashcards} />'
  );
  fs.writeFileSync('src/App.tsx', appCode);
}

// Update Dashboard onClick handlers
let dashboardCode = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');
dashboardCode = dashboardCode.replace(
  /onClick=\{\(\) => setLocation\('\/test-config'\)\}[\s\S]*?Read Explanations[\s\S]*?Review Flashcards/g,
  `onClick={() => setLocation('/test-config')}
            >
              <div className="h-8 w-8 rounded-full bg-white/20 flex items-center justify-center mr-3">
                <Pencil className="h-4 w-4 text-white" />
              </div>
              Take a Quiz
              <ArrowRight className="ml-auto h-4 w-4 opacity-50" />
            </Button>
            
            <Button 
              variant="outline" 
              className="rounded-2xl h-12 border border-muted hover:border-primary/30 hover:bg-primary/5 font-semibold flex justify-start px-4 w-full text-foreground"
              onClick={() => setLocation('/explanation')}
            >
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center mr-3">
                <FileText className="h-4 w-4 text-primary" />
              </div>
              Read Explanations
              <ArrowRight className="ml-auto h-4 w-4 opacity-30" />
            </Button>
            
            <Button 
              variant="outline" 
              className="rounded-2xl h-12 border border-muted hover:border-primary/30 hover:bg-primary/5 font-semibold flex justify-start px-4 w-full text-foreground"
              onClick={() => setLocation('/flashcards')}
            >
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center mr-3">
                <BookCopy className="h-4 w-4 text-primary" />
              </div>
              Review Flashcards`
);
fs.writeFileSync('src/student/pages/StudentDashboard.tsx', dashboardCode);
