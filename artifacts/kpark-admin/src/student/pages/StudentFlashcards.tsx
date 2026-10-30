import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { useAuthStore } from '@/hooks/use-auth';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { Progress } from '@/components/ui/progress';

export default function StudentFlashcards() {
  const [, setLocation] = useLocation();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);

  const token = useAuthStore(s => s.token);
  
  const { data: fetchedCards, isLoading } = useQuery({
    queryKey: ['student', 'flashcards'],
    queryFn: async () => {
      const res = await fetch('/api/questions?limit=10', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch flashcards');
      const data = await res.json();
      return data.data.map((q: any) => ({
        term: q.question,
        definition: q.explanation || 'No explanation available.'
      }));
    }
  });

  const flashcards = fetchedCards || [];

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center">Loading flashcards...</div>;
  }
  
  if (flashcards.length === 0) {
    return (
      <div className="container mx-auto p-4 md:p-8 flex flex-col items-center justify-center min-h-[50vh]">
        <h2 className="text-xl font-bold mb-4">No flashcards available right now.</h2>
        <Button onClick={() => window.history.back()}>Go Back</Button>
      </div>
    );
  }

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
          className="relative w-full h-[350px] cursor-pointer group"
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
