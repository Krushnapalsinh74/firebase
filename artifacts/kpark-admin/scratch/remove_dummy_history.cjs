const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentUtilityPages.tsx', 'utf-8');

// Replace dummy history data with empty state
const oldHistory = `      <div className="space-y-4">
        {[
          { title: 'Biology Basics Mock Test', score: '8/10', time: '2 hours ago', difficulty: 'Mixed' },
          { title: 'Physics Fundamentals', score: '5/10', time: 'Yesterday', difficulty: 'Hard' },
        ].map((item, i) => (
          <Card key={i} className="rounded-2xl border bg-card shadow-sm flex flex-col sm:flex-row items-center justify-between p-4 px-6 gap-4">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <Clock className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-bold text-foreground">{item.title}</h3>
                <p className="text-sm text-muted-foreground">{item.time} • Difficulty: {item.difficulty}</p>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-black text-primary">{item.score}</div>
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Score</span>
            </div>
          </Card>
        ))}
      </div>`;

const newHistory = `      <div className="text-center p-8 bg-muted/20 rounded-2xl border">
        <p className="text-muted-foreground">You haven't taken any quizzes yet.</p>
        <Button variant="outline" className="mt-4" onClick={() => window.location.href = '/test-config'}>Take a Quiz</Button>
      </div>`;

code = code.replace(oldHistory, newHistory);
fs.writeFileSync('src/student/pages/StudentUtilityPages.tsx', code);
console.log('Removed dummy data from StudentHistory.');
