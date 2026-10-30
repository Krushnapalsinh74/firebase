const fs = require('fs');
let code = fs.readFileSync('src/components/app-layout.tsx', 'utf-8');

// 1. Fix NavLinks
const oldNav = /function NavLinks\(\{ isExpanded = true \}: \{ isExpanded\?: boolean \}\) \{.*?return \(\s*<div className="flex flex-col gap-1 w-full">.*?<\/div>\s*\);\s*\}/s;

const newNav = `function NavLinks({ isExpanded = true }: { isExpanded?: boolean }) {
  const [location, setLocation] = useLocation();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const isSuperAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const userPerms = (user as any)?.permissions || [];

  const { data: approvalsData } = useQuery({
    queryKey: ['approvals-count'],
    queryFn: async () => {
      const res = await fetch('/api/approvals?status=pending&limit=1', {
        headers: { Authorization: \`Bearer \${token}\` },
      });
      if (!res.ok) return { pendingCount: 0 };
      return res.json() as Promise<{ pendingCount: number }>;
    },
    refetchInterval: 15000,
  });

  const pendingCount = approvalsData?.pendingCount || 0;

  const visibleNavItems = user?.role === 'student' 
    ? studentNavItems 
    : allNavItems.filter((item) => {
        if (isSuperAdmin) return true;
        if (item.superAdminOnly) return false;
        if (item.href === '/dashboard' || item.href === '/approvals') return true;
        if (item.permKey) return userPerms.includes(item.permKey);
        return false;
      });

  return (
    <div className="flex flex-col gap-1 w-full">
      {visibleNavItems.map(({ href, label, icon: Icon, isApprovalTab }) => {
        const isActive = location.startsWith(href);
        return (
          <Button
            key={href}
            variant={isActive ? 'secondary' : 'ghost'}
            className={\`w-full relative justify-start px-0 overflow-hidden transition-colors \${isActive ? 'bg-secondary font-medium' : 'font-normal'}\`}
            onClick={() => setLocation(href)}
            title={!isExpanded ? label : undefined}
          >
            <div className="flex items-center w-full">
              <div className="flex w-[72px] shrink-0 items-center justify-center">
                <Icon className={\`h-5 w-5 \${isActive ? 'text-primary' : 'text-muted-foreground'}\`} />
              </div>
              <div className={\`flex items-center transition-all duration-300 ease-in-out overflow-hidden \${isExpanded ? 'w-[140px] opacity-100' : 'w-0 opacity-0'}\`}>
                <span className="truncate">{label}</span>
                {isApprovalTab && pendingCount > 0 && isSuperAdmin && (
                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px] rounded-full ml-auto shrink-0">
                    {pendingCount}
                  </Badge>
                )}
              </div>
            </div>
            {isApprovalTab && pendingCount > 0 && isSuperAdmin && !isExpanded && (
              <span className="absolute top-1 right-5 h-2.5 w-2.5 rounded-full bg-destructive border-2 border-background"></span>
            )}
          </Button>
        );
      })}
    </div>
  );
}`;
code = code.replace(oldNav, newNav);


// 2. Fix Desktop Sidebar Header & Footer
const oldSidebar = /\{\/\* Desktop Sidebar \*\/\}.*?\{\/\* Main Content \*\/\}/s;

const newSidebar = `{/* Desktop Sidebar */}
      <aside 
        className={\`hidden md:flex flex-col border-r bg-card min-h-screen sticky top-0 h-screen transition-all duration-300 ease-in-out z-20 \${isExpanded ? 'w-64' : 'w-[72px]'}\`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div className="flex h-16 items-center border-b px-0 w-full overflow-hidden shrink-0">
          <div className="flex w-[72px] shrink-0 items-center justify-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <span className="font-bold">K</span>
            </div>
          </div>
          <div className={\`flex items-center justify-between transition-all duration-300 ease-in-out overflow-hidden \${isExpanded ? 'w-[160px] opacity-100' : 'w-0 opacity-0'}\`}>
            <div className="flex flex-col truncate w-32">
              <span className="font-bold tracking-tight text-base leading-tight truncate">Knowledge Park</span>
              <span className="text-[10px] text-muted-foreground flex items-center gap-1 truncate">
                {user?.role === 'student' ? 'Student Portal' : isSubAdmin ? 'Sub-Admin Mode' : 'Super Admin'}
              </span>
            </div>
            <Button variant="ghost" size="icon" onClick={() => setIsPinned(!isPinned)} className="shrink-0 text-muted-foreground hover:text-foreground">
              {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </Button>
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto overflow-x-hidden py-4 space-y-2 px-0 hide-scrollbar">
          <NavLinks isExpanded={isExpanded} />
        </div>
        
        <div className="mt-auto border-t p-0 flex flex-col justify-center h-[120px] relative overflow-hidden shrink-0">
          <div className={\`absolute inset-0 p-4 flex flex-col gap-3 transition-all duration-300 ease-in-out \${isExpanded ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 translate-y-4 pointer-events-none'}\`}>
            <div className="flex items-center justify-between">
              <div className="flex flex-col overflow-hidden w-full">
                <span className="text-sm font-medium truncate">{user?.name || 'Admin'}</span>
                <span className="text-xs text-muted-foreground truncate">{user?.email || 'admin@knowledgepark.edu'}</span>
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <Button variant="outline" size="icon" onClick={toggle} title="Toggle theme">
                {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </Button>
              <Button variant="outline" size="sm" onClick={handleLogout} className="text-muted-foreground shrink-0 overflow-hidden flex items-center">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Log out</span>
              </Button>
            </div>
          </div>
          
          <div className={\`absolute inset-0 flex flex-col items-center justify-center gap-4 transition-all duration-300 ease-in-out \${!isExpanded ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-4 pointer-events-none'}\`}>
            <Button variant="ghost" size="icon" onClick={toggle} title="Toggle theme">
              {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="icon" onClick={handleLogout} className="text-muted-foreground" title="Log out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content */}`;

code = code.replace(oldSidebar, newSidebar);

fs.writeFileSync('src/components/app-layout.tsx', code);
console.log('Sidebar animations fixed!');
