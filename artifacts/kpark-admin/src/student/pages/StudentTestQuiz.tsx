import React, { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { useStudentStore } from '@/hooks/use-student-store';
import { useAuthStore } from '@/hooks/use-auth';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ArrowLeft, Clock, CheckCircle2, ChevronRight, ChevronLeft } from 'lucide-react';

export default function StudentTestQuiz() {
  const [, setLocation] = useLocation();
  const token = useAuthStore(s => s.token);
  const setLatestQuizResult = useStudentStore(s => s.setLatestQuizResult);
  
  const [currentQ, setCurrentQ] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<number, number>>({});
  const [timeLeft, setTimeLeft] = useState(15 * 60);

  const { data: fetchedQuestions, isLoading, isError } = useQuery({
    queryKey: ['student', 'test-questions'],
    queryFn: async () => {
      const res = await fetch('/api/questions?limit=10', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch questions');
      const data = await res.json();
      return data.data.map((q: any) => ({
        id: q.id,
        q: q.question,
        options: q.options || ['A', 'B', 'C', 'D'],
        correctAnswer: typeof q.correctAnswer === 'number' ? q.correctAnswer : 0,
        explanation: q.explanation || 'No explanation available for this question.',
        topic: q.topicName || q.subjectName || 'General'
      }));
    }
  });

  const quizQuestions = fetchedQuestions || [];

  
  if (isLoading) return <div className="min-h-screen flex items-center justify-center">Loading questions...</div>;
  if (isError || quizQuestions.length === 0) return <div className="min-h-screen flex flex-col items-center justify-center"><p>Failed to load questions or no questions available.</p><Button onClick={() => setLocation('/dashboard')} className="mt-4">Go Back</Button></div>;

  const question = quizQuestions[currentQ];
  
  useEffect(() => {
    setSelectedAnswer(userAnswers[currentQ] !== undefined ? userAnswers[currentQ] : null);
  }, [currentQ, userAnswers]);
  const progress = ((currentQ + 1) / quizQuestions.length) * 100;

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
              <span>Question {currentQ + 1} of {quizQuestions.length}</span>
            </div>
          </div>
        </div>
        
        <div className={`flex items-center gap-2 px-4 py-1.5 rounded-full font-bold text-sm border shadow-inner ${timeLeft < 60 ? 'bg-destructive/10 text-destructive border-destructive/20 animate-pulse' : 'bg-amber-500/10 text-amber-600 border-amber-500/20'}`}>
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
                  onClick={() => {
                  setSelectedAnswer(idx);
                  setUserAnswers(prev => ({ ...prev, [currentQ]: idx }));
                }}
                  className={`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center gap-4 group ${selectedAnswer === idx ? 'border-primary bg-primary/5 ring-4 ring-primary/10' : 'border-muted hover:border-primary/40 hover:bg-muted/30'}`}
                >
                  <div className={`h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${selectedAnswer === idx ? 'border-primary bg-primary' : 'border-muted-foreground/30 group-hover:border-primary/50'}`}>
                    {selectedAnswer === idx && <CheckCircle2 className="h-4 w-4 text-white" />}
                  </div>
                  <span className={`text-base md:text-lg font-medium ${selectedAnswer === idx ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'}`}>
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
            
            {currentQ < quizQuestions.length - 1 ? (
              <Button 
                className="rounded-2xl h-12 px-8 shadow-md"
                disabled={selectedAnswer === null}
                onClick={() => {
                  setUserAnswers(prev => ({ ...prev, [currentQ]: selectedAnswer as number }));
                  setCurrentQ(prev => prev + 1);
                }}
              >
                Next <ChevronRight className="ml-2 h-5 w-5" />
              </Button>
            ) : (
              <Button 
                className="rounded-2xl h-12 px-8 shadow-md bg-green-600 hover:bg-green-700"
                disabled={selectedAnswer === null}
                onClick={() => {
                  const finalAnswers = { ...userAnswers, [currentQ]: selectedAnswer as number };
                  const results = quizQuestions.map((q, idx) => ({
                    ...q,
                    userAnswer: finalAnswers[idx]
                  }));
                  setLatestQuizResult(results);
                  setLocation('/explanation');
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
