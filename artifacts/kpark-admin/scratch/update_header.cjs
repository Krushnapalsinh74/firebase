const fs = require('fs');

let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

// 1. Add imports for Select
if (!code.includes('import { Select,')) {
  code = code.replace("import { Button } from '@/components/ui/button';", 
    "import { Button } from '@/components/ui/button';\nimport { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';\nimport { useToast } from '@/hooks/use-toast';");
}

// 2. Destructure setBoardAndStandard and toast
code = code.replace(
  "const { student, token, selectedBoardName, selectedStandardName, selectedBoardId, selectedStandardId } = useStudentStore();",
  "const { student, token, selectedBoardName, selectedStandardName, selectedBoardId, selectedStandardId, setBoardAndStandard } = useStudentStore();\n  const { toast } = useToast();"
);

// 3. Add bootstrap query inside component
const queryBlock = `
  const { data: bootstrap } = useQuery({
    queryKey: ['student', 'bootstrap'],
    queryFn: async () => {
      const res = await fetch('/api/student/bootstrap', {
        headers: { Authorization: \`Bearer \${token}\` }
      });
      if (!res.ok) throw new Error('Failed to load curriculum');
      return await res.json();
    },
    enabled: !!token,
    staleTime: 60_000,
  });

  const boards = bootstrap?.boards ?? [];
  const standards = (bootstrap?.standards ?? []).filter(
    (s) => !selectedBoardId || !s.boardId || s.boardId === selectedBoardId
  );
`;
code = code.replace(
  "const { data: statsData, isLoading } = useQuery({",
  queryBlock + "\n  const { data: statsData, isLoading } = useQuery({"
);

// 4. Replace Header Section
const oldHeaderRegex = /\{\/\* Header Section \*\/\}.*?\{\/\* Quick Access Pills/s;

const newHeader = `{/* Header Section */}
      <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-card p-4 rounded-2xl border shadow-sm">
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <BookOpen className="h-5 w-5 text-primary" />
          <div className="flex flex-col sm:flex-row items-center gap-2 w-full">
            <Select 
              value={selectedBoardId ? String(selectedBoardId) : ""} 
              onValueChange={(val) => {
                const bId = Number(val);
                const bName = boards.find(b => b.id === bId)?.name || '';
                setBoardAndStandard(bId, bName, null, null);
              }}
            >
              <SelectTrigger className="w-[200px] h-9 rounded-xl border-primary/20">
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
              <SelectTrigger className="w-[160px] h-9 rounded-xl border-primary/20">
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

        {streak > 0 && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 font-bold text-sm">
            <Flame className="h-4 w-4 fill-amber-500" />
            <span>{streak} Day Streak!</span>
          </div>
        )}
      </div>

      {/* Quick Access Pills`;

code = code.replace(oldHeaderRegex, newHeader);

fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
console.log("Dashboard Header Updated!");
