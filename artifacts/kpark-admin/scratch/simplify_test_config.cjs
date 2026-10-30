const fs = require('fs');

const simplifiedConfig = `import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowLeft, Play, Settings2 } from 'lucide-react';
import { Label } from '@/components/ui/label';

export default function StudentTestConfig() {
  const [, setLocation] = useLocation();
  const [numQuestions, setNumQuestions] = useState('10');
  const [timeLimit, setTimeLimit] = useState('15'); // minutes
  const [difficulty, setDifficulty] = useState('Mixed');

  const handleStart = () => {
    setLocation('/test-quiz');
  };

  return (
    <div className="container mx-auto p-4 md:p-8 max-w-2xl min-h-screen">
      <div className="flex items-center mb-8 gap-4">
        <Button variant="ghost" size="icon" onClick={() => window.history.back()} className="rounded-full">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Settings2 className="h-6 w-6" />
            Quiz Configuration
          </h1>
          <p className="text-muted-foreground text-sm">Provide details for your practice session</p>
        </div>
      </div>

      <Card className="rounded-xl border bg-card shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl">Practice Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="numQuestions">Number of Questions</Label>
            <Input 
              id="numQuestions"
              type="number" 
              value={numQuestions}
              onChange={(e) => setNumQuestions(e.target.value)}
              placeholder="e.g. 10"
              className="max-w-md"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="timeLimit">Time Limit (Minutes)</Label>
            <Input 
              id="timeLimit"
              type="number" 
              value={timeLimit}
              onChange={(e) => setTimeLimit(e.target.value)}
              placeholder="e.g. 15"
              className="max-w-md"
            />
          </div>
          
          <div className="space-y-2">
            <Label>Difficulty Level</Label>
            <div className="flex flex-wrap gap-2">
              {['Easy', 'Medium', 'Hard', 'Mixed'].map((level) => (
                <Button 
                  key={level}
                  variant={difficulty === level ? 'default' : 'outline'}
                  size="sm"
                  className={difficulty === level ? 'bg-primary' : ''}
                  onClick={() => setDifficulty(level)}
                >
                  {level}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
        <CardFooter className="bg-muted/30 border-t p-6 flex items-center justify-between">
           <div className="text-sm text-muted-foreground">
             <strong>{numQuestions || 0}</strong> Questions | <strong>{timeLimit || 0}</strong> Mins | <strong>{difficulty}</strong>
           </div>
           <Button 
             onClick={handleStart}
             className="px-8"
             disabled={!numQuestions || !timeLimit}
           >
             Start Quiz <Play className="ml-2 h-4 w-4 fill-current" />
           </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
`;

fs.writeFileSync('src/student/pages/StudentTestConfig.tsx', simplifiedConfig);
console.log('Simplified Test Config written.');
