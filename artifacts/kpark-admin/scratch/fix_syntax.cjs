const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentExplanation.tsx', 'utf-8');

// Replace \` with `
code = code.replace(/\\`/g, '`');
// Replace \$ with $
code = code.replace(/\\\$/g, '$');

fs.writeFileSync('src/student/pages/StudentExplanation.tsx', code);
console.log('Fixed syntax errors in StudentExplanation.tsx');
