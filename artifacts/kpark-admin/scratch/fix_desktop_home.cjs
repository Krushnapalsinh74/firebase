const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/subjects.tsx';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  '  savedQuestions,\r\n}: {',
  '  savedQuestions,\r\n  isSubjectUnlocked,\r\n}: {\r\n  isSubjectUnlocked?: (id: any) => boolean;'
);
content = content.replace(
  '  savedQuestions,\n}: {',
  '  savedQuestions,\n  isSubjectUnlocked,\n}: {\n  isSubjectUnlocked?: (id: any) => boolean;'
);

fs.writeFileSync(file, content, 'utf8');
console.log('DesktopHome props updated!');

