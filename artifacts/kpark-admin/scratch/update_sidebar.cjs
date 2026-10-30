const fs = require('fs');
let code = fs.readFileSync('src/components/app-layout.tsx', 'utf-8');

// Ensure Bookmark icon is imported (History, Cpu, Settings are likely already imported)
if (!code.includes('Bookmark')) {
  code = code.replace(/import \{([^}]+)\} from 'lucide-react';/, function(match, p1) {
    const imports = p1.split(',').map(i => i.trim());
    const needed = ['Bookmark'];
    needed.forEach(n => {
      if (!imports.includes(n)) imports.push(n);
    });
    return \`import { \${imports.join(', ')} } from 'lucide-react';\`;
  });
}

const oldNav = \`const studentNavItems: NavItemDef[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/board-selection', label: 'Curriculum Selection', icon: BookOpen },
];\`;

const newNav = \`const studentNavItems: NavItemDef[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/board-selection', label: 'Curriculum Selection', icon: BookOpen },
  { href: '/history', label: 'Recent History', icon: History },
  { href: '/saved', label: 'Saved Items', icon: Bookmark },
  { href: '/chat', label: 'AI Tutor', icon: Cpu },
  { href: '/settings', label: 'Profile & Settings', icon: Settings },
];\`;

code = code.replace(oldNav, newNav);
fs.writeFileSync('src/components/app-layout.tsx', code);
console.log('app-layout.tsx updated with new sidebar links.');
