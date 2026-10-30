const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentTestQuiz.tsx', 'utf-8');

// 1. Add imports for useQuery and useAuthStore if missing
if (!code.includes('useQuery')) {
  code = code.replace("import { useStudentStore } from '@/hooks/use-student-store';", "import { useStudentStore } from '@/hooks/use-student-store';\nimport { useAuthStore } from '@/hooks/use-auth';\nimport { useQuery } from '@tanstack/react-query';");
}

// 2. Add query inside component and replace dummyQuestions
const oldComponentStart = /export default function StudentTestQuiz\(\) \{[\s\S]*?const dummyQuestions = \[[\s\S]*?\];/;

const newComponentStart = `export default function StudentTestQuiz() {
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
        headers: { Authorization: \`Bearer \${token}\` }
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

  const quizQuestions = fetchedQuestions || [];`;

code = code.replace(oldComponentStart, newComponentStart);

// 3. Replace dummyQuestions with quizQuestions
code = code.replace(/dummyQuestions/g, 'quizQuestions');

// 4. Handle Loading and Error states
const loadingState = `
  if (isLoading) return <div className="min-h-screen flex items-center justify-center">Loading questions...</div>;
  if (isError || quizQuestions.length === 0) return <div className="min-h-screen flex flex-col items-center justify-center"><p>Failed to load questions or no questions available.</p><Button onClick={() => setLocation('/dashboard')} className="mt-4">Go Back</Button></div>;

  const question = quizQuestions[currentQ];`;

code = code.replace('const question = quizQuestions[currentQ];', loadingState);

fs.writeFileSync('src/student/pages/StudentTestQuiz.tsx', code);
console.log('StudentTestQuiz.tsx updated to fetch real questions.');
