import React, { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { LayoutDashboard, CreditCard, Layers, Sparkles, FileUp, LibraryBig, Flag, History, Cpu, FileText, BarChart3, LogOut, Menu, Pin, PinOff, Sun, Moon, Globe, IndianRupee, Users, Settings, MonitorPlay, UserCheck, CheckCircle2, ScrollText, Chrome, Bot } from 'lucide-react';
import { useAuthStore } from '@/hooks/use-auth';
import { useThemeStore } from '@/hooks/use-theme';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { useQuery } from '@tanstack/react-query';

interface NavItemDef {
  href: string;
  label: string;
  icon: any;
  permKey?: string;
  superAdminOnly?: boolean;
  isApprovalTab?: boolean;
  isFlaggedTab?: boolean;
}

const allNavItems: NavItemDef[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/approvals', label: 'Approvals', icon: CheckCircle2, isApprovalTab: true },
  { href: '/sub-admins', label: 'Sub-Admins', icon: UserCheck, superAdminOnly: true },
  { href: '/activity-logs', label: 'Activity Logs', icon: ScrollText, superAdminOnly: true },
  { href: '/hierarchy', label: 'Hierarchy', icon: Layers, permKey: 'hierarchy' },
  { href: '/generate', label: 'Generate', icon: Sparkles, permKey: 'generate' },
  { href: '/pdf-extractor', label: 'PDF AI Extractor', icon: FileUp, permKey: 'pdf-extractor' },
  { href: '/questions', label: 'Questions', icon: LibraryBig, permKey: 'questions' },
  { href: '/flagged-questions', label: 'Flagged Questions', icon: Flag, permKey: 'questions', isFlaggedTab: true },
  { href: '/jobs', label: 'Jobs', icon: History, permKey: 'generate' },
  { href: '/providers', label: 'Providers', icon: Cpu, superAdminOnly: true },
  { href: '/browser', label: 'AI Browser & Images', icon: MonitorPlay, permKey: 'generate' },
  { href: '/chrome-browser', label: 'Chrome Page', icon: Chrome, permKey: 'generate' },
  { href: '/papers', label: 'Papers', icon: FileText, permKey: 'papers' },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, permKey: 'analytics' },
  { href: '/translate', label: 'Translate', icon: Globe, permKey: 'translate' },
  { href: '/plans', label: 'Plans & Pricing', icon: IndianRupee, superAdminOnly: true },
  { href: '/payments', label: 'Payments', icon: CreditCard, superAdminOnly: true },
  { href: '/students', label: 'Students', icon: Users, superAdminOnly: true },
  { href: '/student-ai', label: 'Student AI', icon: Bot, superAdminOnly: true },
  { href: '/settings', label: 'Settings', icon: Settings, superAdminOnly: true },
];

function NavLinks({ isExpanded = true }: { isExpanded?: boolean }) {
  const [location, setLocation] = useLocation();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const isSuperAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const userPerms = (user as any)?.permissions || [];

  const { data: approvalsData } = useQuery({
    queryKey: ['approvals-count'],
    queryFn: async () => {
      const res = await fetch('/api/approvals?status=pending&limit=1', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { pendingCount: 0 };
      return res.json() as Promise<{ pendingCount: number }>;
    },
    refetchInterval: 15000,
  });

  const pendingCount = approvalsData?.pendingCount || 0;

  const { data: flaggedData } = useQuery({
    queryKey: ['flagged-questions-count'],
    queryFn: async () => {
      if (!isSuperAdmin && !userPerms.includes('questions')) return { openCount: 0 };
      const res = await fetch('/api/admin/flagged-questions/count', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { openCount: 0 };
      return res.json() as Promise<{ openCount: number }>;
    },
    refetchInterval: 20000,
  });

  const openFlagCount = flaggedData?.openCount || 0;

  const visibleNavItems = allNavItems.filter((item) => {
    if (isSuperAdmin) return true;
    if (item.superAdminOnly) return false;
    if (item.href === '/dashboard' || item.href === '/approvals') return true;
    if (item.permKey) return userPerms.includes(item.permKey);
    return false;
  });

  return (
    <div className="flex flex-col gap-1 w-full">
      {visibleNavItems.map(({ href, label, icon: Icon, isApprovalTab, isFlaggedTab }) => {
        const isActive = location.startsWith(href);
        const badgeCount = isApprovalTab && isSuperAdmin ? pendingCount : isFlaggedTab ? openFlagCount : 0;
        return (
          <Button
            key={href}
            variant={isActive ? 'secondary' : 'ghost'}
            className={`w-full relative justify-start px-0 overflow-hidden transition-colors ${isActive ? 'bg-secondary font-medium' : 'font-normal'}`}
            onClick={() => setLocation(href)}
            title={!isExpanded ? label : undefined}
          >
            <div className="flex items-center w-full">
              <div className="flex w-[72px] shrink-0 items-center justify-center">
                <Icon className={`h-5 w-5 ${isActive ? 'text-primary' : 'text-muted-foreground'}`} />
              </div>
              <div className={`flex items-center transition-all duration-300 ease-in-out overflow-hidden ${isExpanded ? 'w-[140px] opacity-100' : 'w-0 opacity-0'}`}>
                <span className="truncate">{label}</span>
                {badgeCount > 0 && (
                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px] rounded-full ml-auto shrink-0">
                    {badgeCount}
                  </Badge>
                )}
              </div>
            </div>
            {badgeCount > 0 && !isExpanded && (
              <span className="absolute top-1 right-5 h-2.5 w-2.5 rounded-full bg-destructive border-2 border-background"></span>
            )}
          </Button>
        );
      })}
    </div>
  );
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [isPinned, setIsPinned] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const isExpanded = isPinned || isHovered;

  const [, setLocation] = useLocation();
  const { logout, user } = useAuthStore();
  const { theme, toggle } = useThemeStore();
  const isSubAdmin = user?.role === 'subadmin';

  const handleLogout = () => {
    logout();
    setLocation('/login');
  };

  return (
    <div className="min-h-screen w-full bg-background flex flex-col md:flex-row">
      {/* Mobile Header */}
      <header className="md:hidden sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background px-4">
        <div className="flex items-center gap-2">
          <img src="/logo.png" alt="Knowledge Park" className="h-8 w-auto object-contain" />
          {isSubAdmin && (
            <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/30">
              Sub-Admin
            </Badge>
          )}
        </div>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-[240px] flex flex-col">
            <SheetTitle className="sr-only">Navigation Menu</SheetTitle>
            <SheetDescription className="sr-only">Admin panel navigation links and account actions.</SheetDescription>
            <div className="flex h-14 items-center px-2">
              <img src="/logo.png" alt="Knowledge Park" className="h-8 w-auto object-contain" />
            </div>
            <Separator className="mb-4" />
            <div className="flex-1 overflow-auto">
              <NavLinks isExpanded={true} />
            </div>
            <div className="mt-auto p-4 border-t flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium">{user?.name || 'Admin'}</span>
                <span className="text-xs text-muted-foreground">{user?.email}</span>
              </div>
              <Button variant="ghost" size="icon" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </header>

      {/* Desktop Sidebar */}
      <aside 
        className={`hidden md:flex flex-col border-r bg-card min-h-screen sticky top-0 h-screen transition-all duration-300 ease-in-out z-20 ${isExpanded ? 'w-64' : 'w-[72px]'}`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div className="flex h-16 items-center border-b px-0 w-full overflow-hidden shrink-0">
          <div className="flex w-[72px] shrink-0 items-center justify-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <span className="font-bold">K</span>
            </div>
          </div>
          <div className={`flex items-center justify-between transition-all duration-300 ease-in-out overflow-hidden ${isExpanded ? 'w-[160px] opacity-100' : 'w-0 opacity-0'}`}>
            <div className="flex flex-col truncate w-32">
              <span className="font-bold tracking-tight text-base leading-tight truncate">Knowledge Park</span>
              <span className="text-[10px] text-muted-foreground flex items-center gap-1 truncate">
                {isSubAdmin ? 'Sub-Admin Mode' : 'Super Admin'}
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
          <div className={`absolute inset-0 p-4 flex flex-col gap-3 transition-all duration-300 ease-in-out ${isExpanded ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 translate-y-4 pointer-events-none'}`}>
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
          
          <div className={`absolute inset-0 flex flex-col items-center justify-center gap-4 transition-all duration-300 ease-in-out ${!isExpanded ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-4 pointer-events-none'}`}>
            <Button variant="ghost" size="icon" onClick={toggle} title="Toggle theme">
              {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="icon" onClick={handleLogout} className="text-muted-foreground" title="Log out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 h-[calc(100vh-3.5rem)] md:h-screen overflow-auto">
        <div className="flex-1 p-4 md:p-8 w-full max-w-7xl mx-auto">
          {children}
        </div>
      </main>
    </div>
  );
}
