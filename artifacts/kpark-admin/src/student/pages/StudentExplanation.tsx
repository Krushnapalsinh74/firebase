import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, CheckCircle2, XCircle, Lightbulb, Save, BookmarkCheck } from 'lucide-react';
import { useStudentStore, QuizQuestion } from '@/hooks/use-student-store';

export default function StudentExplanation() {
  const [, setLocation] = useLocation();
  const { latestQuizResult, saveQuestion, savedQuestions } = useStudentStore();
  
  if (!latestQuizResult || latestQuizResult.length === 0) {
    return (
      <div className="container mx-auto p-4 md:p-8 flex flex-col items-center justify-center min-h-[50vh]">
        <h2 className="text-xl font-bold mb-4">No recent quiz results found.</h2>
        <Button onClick={() => setLocation('/dashboard')}>Go to Dashboard</Button>
      </div>
    );
  }

  const score = latestQuizResult.filter(q => q.userAnswer === q.correctAnswer).length;

  return (
    <div className="container mx-auto p-4 md:p-8 max-w-3xl min-h-screen">
      <div className="flex items-center mb-8 gap-4">
        <Button variant="ghost" size="icon" onClick={() => window.history.back()} className="rounded-full">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-foreground">Test Results & Explanations</h1>
          <p className="text-muted-foreground text-sm">You scored {score} out of {latestQuizResult.length}</p>
        </div>
      </div>

      <div className="space-y-8">
        {latestQuizResult.map((question: QuizQuestion, index: number) => {
          const isSaved = savedQuestions.some(sq => sq.id === question.id);
          const isUserCorrect = question.userAnswer === question.correctAnswer;

          return (
            <Card key={question.id || index} className="rounded-xl border bg-card shadow-sm">
              <CardHeader className="bg-primary/5 pb-6 flex flex-row items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`text-xs font-bold px-2 py-1 rounded-md ${isUserCorrect ? 'bg-green-500/10 text-green-700' : 'bg-destructive/10 text-destructive'}`}>
                      {isUserCorrect ? 'Correct' : 'Incorrect'}
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">Topic: {question.topic || 'General'}</span>
                  </div>
                  <CardTitle className="text-xl leading-relaxed mt-2">{index + 1}. {question.q}</CardTitle>
                </div>
                <Button 
                  variant="outline" 
                  size="sm" 
                  className={`rounded-full ${isSaved ? 'text-primary border-primary bg-primary/10' : ''}`}
                  onClick={() => saveQuestion(question)}
                  disabled={isSaved}
                >
                  {isSaved ? <BookmarkCheck className="h-4 w-4 mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                  {isSaved ? 'Saved' : 'Save'}
                </Button>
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
                      <div key={idx} className={`p-4 rounded-xl border-2 flex items-center gap-3 ${style}`}>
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
                    {question.explanation || 'No explanation provided.'}
                  </p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      
      <div className="flex justify-end items-center mt-8 pt-4 border-t">
        <Button onClick={() => setLocation('/dashboard')} size="lg" className="rounded-xl">Go to Dashboard</Button>
      </div>
    </div>
  );
}
