const fs = require('fs');
let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

// Add Lucide imports for the new floating bar if not present
if (!code.includes('import { BookOpen, BookText, GraduationCap, LayoutDashboard, Target, History, Settings, LogOut, Clock, Activity, Brain, ArrowRight, Book, Layers, Sparkles }')) {
  code = code.replace("import { BookOpen, BookText, GraduationCap, LayoutDashboard, Target, History, Settings, LogOut, Clock, Activity, Brain, ArrowRight, Book, Layers } from 'lucide-react';",
    "import { BookOpen, BookText, GraduationCap, LayoutDashboard, Target, History, Settings, LogOut, Clock, Activity, Brain, ArrowRight, Book, Layers, Sparkles, Pencil, BookCopy, FileText } from 'lucide-react';");
} else if (!code.includes('Pencil')) {
    code = code.replace("import { BookOpen, BookText, GraduationCap, LayoutDashboard, Target, History, Settings, LogOut, Clock, Activity, Brain, ArrowRight, Book, Layers, Sparkles } from 'lucide-react';",
    "import { BookOpen, BookText, GraduationCap, LayoutDashboard, Target, History, Settings, LogOut, Clock, Activity, Brain, ArrowRight, Book, Layers, Sparkles, Pencil, BookCopy, FileText } from 'lucide-react';");
}

// Remove the inline Start Practice Action Bar completely
const oldActionBarRegex = /\{\/\* Start Practice Action Bar \*\/\}\s*<div className="mt-4 p-4 bg-primary\/5 rounded-2xl border border-primary\/20 flex flex-col sm:flex-row items-center justify-between gap-4">[\s\S]*?<\/div>\s*<\/div>\s*\)\}\s*<\/div>\s*<\/AccordionContent>/;

const newActionBarReplacement = `
                          </div>
                        )}
                      </div>
                    </AccordionContent>`;

code = code.replace(oldActionBarRegex, newActionBarReplacement);

// Add the floating Action Hub at the bottom of the page
const pageEndRegex = /<\/div>\s*<\/div>\s*<\/div>\s*\);\s*\}\s*$/;
const floatingBar = `
      </div>

      {/* Floating Topic Dashboard Actions */}
      <div 
        className={\`fixed bottom-6 right-6 z-50 transition-all duration-500 ease-in-out \${selectedTopics.length > 0 ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-16 opacity-0 scale-95 pointer-events-none'}\`}
      >
        <Card className="rounded-3xl shadow-2xl border-2 border-primary/20 bg-background/95 backdrop-blur-md overflow-hidden flex flex-col min-w-[320px]">
          <div className="bg-primary px-6 py-3 flex items-center justify-between">
            <span className="font-bold text-primary-foreground flex items-center gap-2">
              <Sparkles className="h-4 w-4" /> Topic Dashboard
            </span>
            <Badge variant="secondary" className="bg-white/20 text-white hover:bg-white/30 border-none">
              {selectedTopics.length} Selected
            </Badge>
          </div>
          <CardContent className="p-4 grid grid-cols-1 gap-2">
            <Button 
              variant="default" 
              className="rounded-2xl h-12 shadow-sm font-semibold flex justify-start px-4 w-full"
              onClick={() => setLocation('/test-config')}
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
            >
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center mr-3">
                <BookCopy className="h-4 w-4 text-primary" />
              </div>
              Review Flashcards
              <ArrowRight className="ml-auto h-4 w-4 opacity-30" />
            </Button>
          </CardContent>
        </Card>
      </div>

    </div>
  );
}
`;

code = code.replace(pageEndRegex, floatingBar);

fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
console.log('Floating action bar added.');
