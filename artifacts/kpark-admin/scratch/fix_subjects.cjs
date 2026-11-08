const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/subjects.tsx';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  '  savedQuestions,\r\n  isSubjectUnlocked?: (id: any) => boolean;\r\n    isSubjectUnlocked,',
  '  savedQuestions,\r\n    isSubjectUnlocked,'
);
// In case LF
content = content.replace(
  '  savedQuestions,\n  isSubjectUnlocked?: (id: any) => boolean;\n    isSubjectUnlocked,',
  '  savedQuestions,\n    isSubjectUnlocked,'
);

fs.writeFileSync(file, content, 'utf8');
console.log('Fixed subjects.tsx!');

