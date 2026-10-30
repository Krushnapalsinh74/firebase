const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

const oldHeaderRegex = /\{\/\* Header Section \*\/\}.*?\{\/\* Quick Access Pills/s;

const newHeader = `{/* Header Section */}
      <div className="flex flex-col xl:flex-row justify-between items-center gap-4 bg-gradient-to-r from-primary/10 via-card to-card p-4 sm:p-5 rounded-2xl border shadow-sm relative overflow-hidden">
        {/* Background decorative elements */}
        <div className="absolute top-0 right-0 -mt-10 -mr-10 w-40 h-40 bg-primary/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-1/4 w-32 h-32 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="flex flex-col sm:flex-row items-center gap-3 w-full xl:w-auto relative z-10">
          <div className="hidden sm:flex h-10 w-10 rounded-xl bg-primary/10 items-center justify-center border border-primary/20 shrink-0">
            <BookOpen className="h-5 w-5 text-primary" />
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-2 w-full">
            <Select 
              value={selectedBoardId ? String(selectedBoardId) : ""} 
              onValueChange={(val) => {
                const bId = Number(val);
                const bName = boards.find(b => b.id === bId)?.name || '';
                setBoardAndStandard(bId, bName, null, null);
              }}
            >
              <SelectTrigger className="w-full sm:w-[220px] h-10 rounded-xl border-primary/20 bg-background/50 backdrop-blur-sm shadow-sm font-medium">
                <SelectValue placeholder="Select Board" />
              </SelectTrigger>
              <SelectContent>
                {boards.map(b => (
                  <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select 
              value={selectedStandardId ? String(selectedStandardId) : ""} 
              onValueChange={(val) => {
                const sId = Number(val);
                const sName = standards.find(s => s.id === sId)?.name || '';
                setBoardAndStandard(selectedBoardId, selectedBoardName, sId, sName);
                toast({ title: 'Curriculum Updated', description: 'Your dashboard has been updated.' });
              }}
              disabled={!selectedBoardId}
            >
              <SelectTrigger className="w-full sm:w-[180px] h-10 rounded-xl border-primary/20 bg-background/50 backdrop-blur-sm shadow-sm font-medium">
                <SelectValue placeholder="Select Class" />
              </SelectTrigger>
              <SelectContent>
                {standards.map(s => (
                  <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center gap-2 relative z-10 w-full xl:w-auto overflow-x-auto pb-1 xl:pb-0 hide-scrollbar shrink-0">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-background/80 backdrop-blur border shadow-sm text-sm font-medium shrink-0">
            <img width="20" height="20" src="https://img.icons8.com/color/48/books.png" alt="books"/>
            <span>{subjectsList.length} Subjects</span>
          </div>
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-background/80 backdrop-blur border shadow-sm text-sm font-medium shrink-0">
            <img width="20" height="20" src="https://img.icons8.com/color/48/open-book.png" alt="chapters"/>
            <span>{subjectData.reduce((acc, s) => acc + s.count, 0)} Chapters</span>
          </div>
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/10 to-orange-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-500 font-bold text-sm shadow-sm shrink-0">
            <Flame className="h-4 w-4 fill-amber-500 text-amber-500" />
            <span>{streak} Day Streak</span>
          </div>
        </div>
      </div>

      {/* Quick Access Pills`;

code = code.replace(oldHeaderRegex, newHeader);

fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
console.log("Dashboard Header styling updated!");
