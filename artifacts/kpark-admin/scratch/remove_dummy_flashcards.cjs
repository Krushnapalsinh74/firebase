const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentFlashcards.tsx', 'utf-8');

if (!code.includes('useQuery')) {
  code = code.replace("import { useLocation } from 'wouter';", "import { useLocation } from 'wouter';\nimport { useAuthStore } from '@/hooks/use-auth';\nimport { useQuery } from '@tanstack/react-query';");
}

const oldFlashcards = /const flashcards = \[\s*\{ term: 'Photosynthesis', definition: '[\s\S]*?' \},\s*\{ term: 'Mitosis', definition: '[\s\S]*?' \},\s*\{ term: 'Osmosis', definition: '[\s\S]*?' \},\s*\];/;

const newFlashcards = `const token = useAuthStore(s => s.token);
  
  const { data: fetchedCards, isLoading } = useQuery({
    queryKey: ['student', 'flashcards'],
    queryFn: async () => {
      const res = await fetch('/api/questions?limit=10', {
        headers: { Authorization: \`Bearer \${token}\` }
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
  }`;

code = code.replace(oldFlashcards, newFlashcards);

fs.writeFileSync('src/student/pages/StudentFlashcards.tsx', code);
console.log('Removed dummy data from StudentFlashcards.');
