const fs = require('fs');

const testConfigCode = `import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { ArrowLeft, Play, Settings2, Clock, Target, BrainCircuit } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';

export default function StudentTestConfig() {
  const [, setLocation] = useLocation();
  const [numQuestions, setNumQuestions] = useState([10]);
  const [timeLimit, setTimeLimit] = useState([15]); // minutes
  const [difficulty, setDifficulty] = useState('Mixed');

  const handleStart = () => {
    setLocation('/test-quiz');
  };

  return (
    <div className="container mx-auto p-4 md:p-8 max-w-4xl min-h-screen">
      <div className="flex items-center mb-8 gap-4">
        <Button variant="ghost" size="icon" onClick={() => window.history.back()} className="rounded-full">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Settings2 className="h-8 w-8 text-primary" />
            Quiz Configuration
          </h1>
          <p className="text-muted-foreground mt-1">Customize your practice session</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        <div className="md:col-span-2 space-y-6">
          <Card className="rounded-2xl border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Target className="h-5 w-5 text-primary" />
                Number of Questions
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between mb-4">
                <span className="text-4xl font-bold text-primary">{numQuestions[0]}</span>
                <span className="text-muted-foreground">questions</span>
              </div>
              <Slider 
                value={numQuestions} 
                onValueChange={setNumQuestions} 
                max={50} 
                min={5} 
                step={5}
                className="my-4"
              />
            </CardContent>
          </Card>

          <Card className="rounded-2xl border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Clock className="h-5 w-5 text-amber-500" />
                Time Limit
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between mb-4">
                <span className="text-4xl font-bold text-amber-500">{timeLimit[0]}</span>
                <span className="text-muted-foreground">minutes</span>
              </div>
              <Slider 
                value={timeLimit} 
                onValueChange={setTimeLimit} 
                max={60} 
                min={5} 
                step={5}
                className="my-4"
              />
            </CardContent>
          </Card>
          
          <Card className="rounded-2xl border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <BrainCircuit className="h-5 w-5 text-purple-500" />
                Difficulty Level
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex gap-4">
                {['Easy', 'Medium', 'Hard', 'Mixed'].map((level) => (
                  <Button 
                    key={level}
                    variant={difficulty === level ? 'default' : 'outline'}
                    className={\`rounded-xl flex-1 \${difficulty === level ? 'bg-purple-600 hover:bg-purple-700 text-white' : ''}\`}
                    onClick={() => setDifficulty(level)}
                  >
                    {level}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="rounded-3xl border-2 border-primary/20 bg-gradient-to-b from-primary/5 to-transparent shadow-lg sticky top-24">
            <CardHeader className="pb-4">
              <CardTitle className="text-2xl">Ready to begin?</CardTitle>
              <CardDescription>Review your settings before starting the timer.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-3 bg-background/50 p-4 rounded-2xl backdrop-blur-sm border">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground text-sm">Questions</span>
                  <Badge variant="secondary" className="font-bold">{numQuestions[0]}</Badge>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground text-sm">Duration</span>
                  <Badge variant="secondary" className="font-bold text-amber-600 bg-amber-500/10">{timeLimit[0]} min</Badge>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground text-sm">Difficulty</span>
                  <Badge variant="secondary" className="font-bold text-purple-600 bg-purple-500/10">{difficulty}</Badge>
                </div>
              </div>
              
              <Button 
                size="lg" 
                className="w-full rounded-2xl text-lg h-14 shadow-xl shadow-primary/25 font-bold transition-transform hover:scale-[1.02]"
                onClick={handleStart}
              >
                Start Quiz Now <Play className="ml-2 h-5 w-5 fill-current" />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
`;

const testQuizCode = `import React, { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ArrowLeft, Clock, CheckCircle2, ChevronRight, ChevronLeft } from 'lucide-react';

export default function StudentTestQuiz() {
  const [, setLocation] = useLocation();
  const [currentQ, setCurrentQ] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState(15 * 60); // 15 mins in seconds

  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return \`\${m}:\${s.toString().padStart(2, '0')}\`;
  };

  const dummyQuestions = [
    { q: 'What is the powerhouse of the cell?', options: ['Nucleus', 'Mitochondria', 'Ribosome', 'Endoplasmic Reticulum'] },
    { q: 'Which element has the chemical symbol "O"?', options: ['Gold', 'Oxygen', 'Osmium', 'Oganesson'] },
    { q: 'Solve for x: 2x + 4 = 10', options: ['2', '3', '4', '5'] },
  ];

  const question = dummyQuestions[currentQ];
  const progress = ((currentQ + 1) / dummyQuestions.length) * 100;

  return (
    <div className="min-h-screen bg-muted/10">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 bg-background border-b px-4 h-16 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => setLocation('/dashboard')} className="rounded-full hover:bg-destructive/10 hover:text-destructive">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h2 className="font-bold text-sm sm:text-base leading-tight">Biology Practice</h2>
            <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
              <span>Question {currentQ + 1} of {dummyQuestions.length}</span>
            </div>
          </div>
        </div>
        
        <div className={\`flex items-center gap-2 px-4 py-1.5 rounded-full font-bold text-sm border shadow-inner \${timeLeft < 60 ? 'bg-destructive/10 text-destructive border-destructive/20 animate-pulse' : 'bg-amber-500/10 text-amber-600 border-amber-500/20'}\`}>
          <Clock className="h-4 w-4" />
          {formatTime(timeLeft)}
        </div>
      </header>

      {/* Progress Bar */}
      <Progress value={progress} className="h-1 rounded-none bg-muted/50" />

      <main className="container mx-auto p-4 md:p-8 max-w-3xl mt-4">
        <Card className="rounded-3xl border bg-card shadow-sm overflow-hidden">
          <CardHeader className="bg-primary/5 pb-8 pt-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold w-fit mb-4">
              Q{currentQ + 1}
            </div>
            <h3 className="text-xl md:text-2xl font-semibold leading-relaxed">
              {question.q}
            </h3>
          </CardHeader>
          <CardContent className="p-4 md:p-8">
            <div className="space-y-3">
              {question.options.map((opt, idx) => (
                <div 
                  key={idx}
                  onClick={() => setSelectedAnswer(idx)}
                  className={\`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center gap-4 group \${selectedAnswer === idx ? 'border-primary bg-primary/5 ring-4 ring-primary/10' : 'border-muted hover:border-primary/40 hover:bg-muted/30'}\`}
                >
                  <div className={\`h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors \${selectedAnswer === idx ? 'border-primary bg-primary' : 'border-muted-foreground/30 group-hover:border-primary/50'}\`}>
                    {selectedAnswer === idx && <CheckCircle2 className="h-4 w-4 text-white" />}
                  </div>
                  <span className={\`text-base md:text-lg font-medium \${selectedAnswer === idx ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'}\`}>
                    {opt}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
          <CardFooter className="bg-muted/20 border-t p-4 md:p-6 flex items-center justify-between gap-4">
            <Button 
              variant="outline" 
              className="rounded-2xl h-12 px-6"
              disabled={currentQ === 0}
              onClick={() => {
                setCurrentQ(prev => prev - 1);
                setSelectedAnswer(null);
              }}
            >
              <ChevronLeft className="mr-2 h-5 w-5" /> Previous
            </Button>
            
            {currentQ < dummyQuestions.length - 1 ? (
              <Button 
                className="rounded-2xl h-12 px-8 shadow-md"
                disabled={selectedAnswer === null}
                onClick={() => {
                  setCurrentQ(prev => prev + 1);
                  setSelectedAnswer(null);
                }}
              >
                Next <ChevronRight className="ml-2 h-5 w-5" />
              </Button>
            ) : (
              <Button 
                className="rounded-2xl h-12 px-8 shadow-md bg-green-600 hover:bg-green-700"
                disabled={selectedAnswer === null}
                onClick={() => {
                  alert('Test Submitted!');
                  setLocation('/dashboard');
                }}
              >
                Submit Test <CheckCircle2 className="ml-2 h-5 w-5" />
              </Button>
            )}
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
`;

fs.writeFileSync('src/student/pages/StudentTestConfig.tsx', testConfigCode);
fs.writeFileSync('src/student/pages/StudentTestQuiz.tsx', testQuizCode);
console.log('Test Config and Test Quiz pages created.');

// Update App.tsx
let appCode = fs.readFileSync('src/App.tsx', 'utf-8');

if (!appCode.includes('StudentTestConfig')) {
  appCode = appCode.replace("import StudentBoardSelection from \"@/student/pages/StudentBoardSelection\";", 
    "import StudentBoardSelection from \"@/student/pages/StudentBoardSelection\";\nimport StudentTestConfig from \"@/student/pages/StudentTestConfig\";\nimport StudentTestQuiz from \"@/student/pages/StudentTestQuiz\";");
  
  appCode = appCode.replace("<Route path=\"/dashboard\" component={StudentDashboard} />", 
    "<Route path=\"/dashboard\" component={StudentDashboard} />\n            <Route path=\"/test-config\" component={StudentTestConfig} />\n            <Route path=\"/test-quiz\" component={StudentTestQuiz} />");
  
  fs.writeFileSync('src/App.tsx', appCode);
  console.log('App.tsx updated.');
}
