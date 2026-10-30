const fs = require('fs');

const explanationCode = `import React from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, CheckCircle2, XCircle, Lightbulb } from 'lucide-react';

export default function StudentExplanation() {
  const [, setLocation] = useLocation();

  // Dummy data for explanation
  const question = {
    q: 'What is the powerhouse of the cell?',
    options: ['Nucleus', 'Mitochondria', 'Ribosome', 'Endoplasmic Reticulum'],
    correctAnswer: 1,
    userAnswer: 0,
    explanation: 'Mitochondria are membrane-bound cell organelles that generate most of the chemical energy needed to power the cell\\'s biochemical reactions. This energy is stored in the molecule adenosine triphosphate (ATP).'
  };

  return (
    <div className="container mx-auto p-4 md:p-8 max-w-3xl min-h-screen">
      <div className="flex items-center mb-8 gap-4">
        <Button variant="ghost" size="icon" onClick={() => window.history.back()} className="rounded-full">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Answer Explanations</h1>
          <p className="text-muted-foreground text-sm">Review your mistakes and learn the concepts</p>
        </div>
      </div>

      <Card className="rounded-xl border bg-card shadow-sm mb-6">
        <CardHeader className="bg-primary/5 pb-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-xs font-bold px-2 py-1 bg-destructive/10 text-destructive rounded-md">Incorrect</span>
            <span className="text-xs text-muted-foreground font-medium">Topic: Biology Basics</span>
          </div>
          <CardTitle className="text-xl leading-relaxed">{question.q}</CardTitle>
        </CardHeader>
        <CardContent className="p-6">
          <div className="space-y-3 mb-8">
            {question.options.map((opt, idx) => {
              let isCorrect = idx === question.correctAnswer;
              let isUserSelected = idx === question.userAnswer;
              
              let style = "border-muted text-muted-foreground";
              let icon = null;
              
              if (isCorrect) {
                style = "border-green-500 bg-green-500/10 text-green-700 font-medium";
                icon = <CheckCircle2 className="h-5 w-5 text-green-600 ml-auto" />;
              } else if (isUserSelected) {
                style = "border-destructive bg-destructive/10 text-destructive font-medium";
                icon = <XCircle className="h-5 w-5 text-destructive ml-auto" />;
              }

              return (
                <div key={idx} className={\`p-4 rounded-xl border-2 flex items-center gap-3 \${style}\`}>
                  <div className="h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 border-current opacity-70">
                    <span className="text-xs">{String.fromCharCode(65 + idx)}</span>
                  </div>
                  <span>{opt}</span>
                  {icon}
                </div>
              );
            })}
          </div>

          <div className="bg-amber-500/10 border border-amber-500/20 p-5 rounded-2xl">
            <h3 className="font-bold flex items-center gap-2 text-amber-700 mb-2">
              <Lightbulb className="h-5 w-5" /> Explanation
            </h3>
            <p className="text-amber-900/80 leading-relaxed text-sm">
              {question.explanation}
            </p>
          </div>
        </CardContent>
      </Card>
      
      <div className="flex justify-between items-center">
        <Button variant="outline" onClick={() => window.history.back()}>Back</Button>
        <Button onClick={() => setLocation('/dashboard')}>Go to Dashboard</Button>
      </div>
    </div>
  );
}
`;

const flashcardCode = `import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { Progress } from '@/components/ui/progress';

export default function StudentFlashcards() {
  const [, setLocation] = useLocation();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);

  const flashcards = [
    { term: 'Photosynthesis', definition: 'The process by which green plants and some other organisms use sunlight to synthesize foods from carbon dioxide and water.' },
    { term: 'Mitosis', definition: 'A type of cell division that results in two daughter cells each having the same number and kind of chromosomes as the parent nucleus.' },
    { term: 'Osmosis', definition: 'A process by which molecules of a solvent tend to pass through a semipermeable membrane from a less concentrated solution into a more concentrated one.' },
  ];

  const handleNext = () => {
    if (currentIndex < flashcards.length - 1) {
      setCurrentIndex(prev => prev + 1);
      setIsFlipped(false);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex(prev => prev - 1);
      setIsFlipped(false);
    }
  };

  const progress = ((currentIndex + 1) / flashcards.length) * 100;

  return (
    <div className="container mx-auto p-4 md:p-8 max-w-2xl min-h-screen flex flex-col">
      <div className="flex items-center mb-8 gap-4 shrink-0">
        <Button variant="ghost" size="icon" onClick={() => window.history.back()} className="rounded-full">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Flashcards Review</h1>
          <p className="text-muted-foreground text-sm">Topic: Biology Basics</p>
        </div>
      </div>

      <div className="mb-6 shrink-0">
        <div className="flex justify-between text-xs text-muted-foreground mb-2 font-medium">
          <span>Card {currentIndex + 1} of {flashcards.length}</span>
          <span>{Math.round(progress)}% Completed</span>
        </div>
        <Progress value={progress} className="h-2 rounded-full" />
      </div>

      <div className="flex-1 flex flex-col justify-center min-h-[400px]">
        <div 
          className="relative w-full h-[350px] cursor-pointer"
          style={{ perspective: '1000px' }}
          onClick={() => setIsFlipped(!isFlipped)}
        >
          {/* Card Container with 3D Flip */}
          <div 
            className="w-full h-full transition-transform duration-500 ease-in-out relative preserve-3d"
            style={{ 
              transformStyle: 'preserve-3d',
              transform: isFlipped ? 'rotateX(180deg)' : 'rotateX(0deg)'
            }}
          >
            {/* Front of card (Term) */}
            <Card className="absolute w-full h-full rounded-3xl border-2 shadow-lg flex items-center justify-center p-8 bg-card backface-hidden" style={{ backfaceVisibility: 'hidden' }}>
              <div className="text-center">
                <span className="text-sm font-semibold text-primary mb-4 block uppercase tracking-wider">Term</span>
                <h2 className="text-3xl md:text-4xl font-bold text-foreground">{flashcards[currentIndex].term}</h2>
              </div>
              <div className="absolute bottom-6 text-muted-foreground text-xs flex items-center gap-1 opacity-60">
                <RotateCcw className="h-3 w-3" /> Tap to flip
              </div>
            </Card>

            {/* Back of card (Definition) */}
            <Card 
              className="absolute w-full h-full rounded-3xl border-2 shadow-lg flex items-center justify-center p-8 bg-primary/5 border-primary/20 backface-hidden" 
              style={{ 
                backfaceVisibility: 'hidden',
                transform: 'rotateX(180deg)'
              }}
            >
              <div className="text-center">
                <span className="text-sm font-semibold text-primary mb-4 block uppercase tracking-wider">Definition</span>
                <p className="text-lg md:text-xl font-medium text-foreground leading-relaxed">
                  {flashcards[currentIndex].definition}
                </p>
              </div>
            </Card>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between mt-8 shrink-0">
        <Button 
          variant="outline" 
          size="lg"
          onClick={handlePrev} 
          disabled={currentIndex === 0}
          className="rounded-xl px-6"
        >
          <ChevronLeft className="mr-2 h-5 w-5" /> Previous
        </Button>
        <Button 
          variant="default"
          size="lg" 
          onClick={handleNext} 
          disabled={currentIndex === flashcards.length - 1}
          className="rounded-xl px-8"
        >
          Next <ChevronRight className="ml-2 h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}
`;

fs.writeFileSync('src/student/pages/StudentExplanation.tsx', explanationCode);
fs.writeFileSync('src/student/pages/StudentFlashcards.tsx', flashcardCode);
console.log('Created StudentExplanation and StudentFlashcards.');

let appCode = fs.readFileSync('src/App.tsx', 'utf-8');

if (!appCode.includes('StudentExplanation')) {
  appCode = appCode.replace("import StudentTestQuiz from \"@/student/pages/StudentTestQuiz\";", 
    "import StudentTestQuiz from \"@/student/pages/StudentTestQuiz\";\nimport StudentExplanation from \"@/student/pages/StudentExplanation\";\nimport StudentFlashcards from \"@/student/pages/StudentFlashcards\";");
  
  appCode = appCode.replace("<Route path=\"/test-quiz\" component={StudentTestQuiz} />", 
    "<Route path=\"/test-quiz\" component={StudentTestQuiz} />\n            <Route path=\"/explanation\" component={StudentExplanation} />\n            <Route path=\"/flashcards\" component={StudentFlashcards} />");
  
  fs.writeFileSync('src/App.tsx', appCode);
  console.log('Updated App.tsx with Explanation and Flashcards pages.');
}

let dashboardCode = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');
dashboardCode = dashboardCode.replace(
  /onClick=\{\(\) => setLocation\('\/test-config'\)\}[\s\S]*?Read Explanations[\s\S]*?Review Flashcards/g,
  \`onClick={() => setLocation('/test-config')}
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
              Review Flashcards\`
);
fs.writeFileSync('src/student/pages/StudentDashboard.tsx', dashboardCode);
console.log('Updated Dashboard onClick handlers for explanations and flashcards.');
