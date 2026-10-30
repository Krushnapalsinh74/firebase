const fs = require('fs');

// UPDATE StudentTestQuiz.tsx
let quizCode = fs.readFileSync('src/student/pages/StudentTestQuiz.tsx', 'utf-8');

// Add import for useStudentStore
if (!quizCode.includes('useStudentStore')) {
  quizCode = quizCode.replace("import { useLocation } from 'wouter';", "import { useLocation } from 'wouter';\nimport { useStudentStore } from '@/hooks/use-student-store';");
}

// Modify state to store all answers
const stateRegex = /const \[selectedAnswer, setSelectedAnswer\] = useState<number \| null>\(null\);/;
const newState = `const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<number, number>>({});
  const setLatestQuizResult = useStudentStore(s => s.setLatestQuizResult);`;
quizCode = quizCode.replace(stateRegex, newState);

// Update dummyQuestions to have ids, correctAnswers, and explanations (removing demo data but adding realistic ones to pass to store)
const dummyQuestionsRegex = /const dummyQuestions = \[\s*\{ q: 'What is the powerhouse of the cell\?', options: \['Nucleus', 'Mitochondria', 'Ribosome', 'Endoplasmic Reticulum'\] \},\s*\{ q: 'Which element has the chemical symbol "O"\?', options: \['Gold', 'Oxygen', 'Osmium', 'Oganesson'\] \},\s*\{ q: 'Solve for x: 2x \+ 4 = 10', options: \['2', '3', '4', '5'\] \},\s*\];/;
const newQuestions = `const dummyQuestions = [
    { id: 'q1', q: 'What is the powerhouse of the cell?', options: ['Nucleus', 'Mitochondria', 'Ribosome', 'Endoplasmic Reticulum'], correctAnswer: 1, explanation: 'Mitochondria are membrane-bound cell organelles that generate most of the chemical energy needed to power the cell\\'s biochemical reactions.', topic: 'Biology' },
    { id: 'q2', q: 'Which element has the chemical symbol "O"?', options: ['Gold', 'Oxygen', 'Osmium', 'Oganesson'], correctAnswer: 1, explanation: 'Oxygen is the chemical element with the symbol O and atomic number 8.', topic: 'Chemistry' },
    { id: 'q3', q: 'Solve for x: 2x + 4 = 10', options: ['2', '3', '4', '5'], correctAnswer: 1, explanation: 'Subtract 4 from both sides to get 2x = 6. Divide by 2 to get x = 3.', topic: 'Mathematics' },
  ];`;
quizCode = quizCode.replace(dummyQuestionsRegex, newQuestions);

// Update selectedAnswer on question change
const selectedAnswerEffectRegex = /const question = dummyQuestions\[currentQ\];/;
const newSelectedAnswerEffect = `const question = dummyQuestions[currentQ];
  
  useEffect(() => {
    setSelectedAnswer(userAnswers[currentQ] !== undefined ? userAnswers[currentQ] : null);
  }, [currentQ, userAnswers]);`;
quizCode = quizCode.replace(selectedAnswerEffectRegex, newSelectedAnswerEffect);

// Update Next button onClick
const nextOnClickRegex = /onClick=\{\(\) => \{\s*setCurrentQ\(prev => prev \+ 1\);\s*setSelectedAnswer\(null\);\s*\}\}/g;
const newNextOnClick = `onClick={() => {
                  setUserAnswers(prev => ({ ...prev, [currentQ]: selectedAnswer as number }));
                  setCurrentQ(prev => prev + 1);
                }}`;
quizCode = quizCode.replace(nextOnClickRegex, newNextOnClick);

// Update Submit button onClick
const submitOnClickRegex = /onClick=\{\(\) => \{\s*alert\('Test Submitted!'\);\s*setLocation\('\/dashboard'\);\s*\}\}/;
const newSubmitOnClick = `onClick={() => {
                  const finalAnswers = { ...userAnswers, [currentQ]: selectedAnswer as number };
                  const results = dummyQuestions.map((q, idx) => ({
                    ...q,
                    userAnswer: finalAnswers[idx]
                  }));
                  setLatestQuizResult(results);
                  setLocation('/explanation');
                }}`;
quizCode = quizCode.replace(submitOnClickRegex, newSubmitOnClick);

// Fix option click
const optionClickRegex = /onClick=\{\(\) => setSelectedAnswer\(idx\)\}/g;
const newOptionClick = `onClick={() => {
                  setSelectedAnswer(idx);
                  setUserAnswers(prev => ({ ...prev, [currentQ]: idx }));
                }}`;
quizCode = quizCode.replace(optionClickRegex, newOptionClick);

fs.writeFileSync('src/student/pages/StudentTestQuiz.tsx', quizCode);
console.log('StudentTestQuiz.tsx updated.');
