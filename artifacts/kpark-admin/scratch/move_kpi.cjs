const fs = require('fs');
let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

const kpiStartMarker = '      {/* KPI Cards */}';
const kpiEndMarker = '      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">';

const kpiStartIdx = code.indexOf(kpiStartMarker);
const kpiEndIdx = code.indexOf(kpiEndMarker);

if (kpiStartIdx !== -1 && kpiEndIdx !== -1) {
  const kpiBlock = code.substring(kpiStartIdx, kpiEndIdx);
  code = code.substring(0, kpiStartIdx) + code.substring(kpiEndIdx);
  
  const subjectsMarker = '      {/* Your Subjects Section */}';
  code = code.replace(subjectsMarker, kpiBlock + '\n' + subjectsMarker);
  
  fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
  console.log('Successfully moved KPI block');
} else {
  console.log('Could not find markers');
}
