const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/subjects.tsx';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  '  savedQuestions,\r\n  isSubjectUnlocked,\r\n}: {',
  '  savedQuestions,\r\n}: {'
);
content = content.replace(
  '  savedQuestions,\n  isSubjectUnlocked,\n}: {',
  '  savedQuestions,\n}: {'
);

fs.writeFileSync(file, content, 'utf8');
console.log('Fixed argument name clash!');

