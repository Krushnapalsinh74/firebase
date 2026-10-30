const fs = require('fs');

let appCode = fs.readFileSync('src/App.tsx', 'utf-8');

if (!appCode.includes('StudentSaved')) {
  appCode = appCode.replace(
    'import StudentFlashcards from "@/student/pages/StudentFlashcards";',
    'import StudentFlashcards from "@/student/pages/StudentFlashcards";\nimport { StudentSaved, StudentHistory, StudentChat, StudentSettings } from "@/student/pages/StudentUtilityPages";'
  );
  
  appCode = appCode.replace(
    '<Route path="/flashcards" component={StudentFlashcards} />',
    '<Route path="/flashcards" component={StudentFlashcards} />\n            <Route path="/saved" component={StudentSaved} />\n            <Route path="/history" component={StudentHistory} />\n            <Route path="/chat" component={StudentChat} />\n            <Route path="/settings" component={StudentSettings} />'
  );
  
  fs.writeFileSync('src/App.tsx', appCode);
  console.log('App.tsx updated with utility pages.');
}
