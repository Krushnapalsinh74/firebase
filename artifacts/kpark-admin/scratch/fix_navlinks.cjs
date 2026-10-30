const fs = require('fs');
let code = fs.readFileSync('src/components/app-layout.tsx', 'utf-8');

const regex = /return \(\s*<div className="flex flex-col gap-1 w-full">.*?<\/div>\s*\);/s;
const newNav = `return (
    <div className="flex flex-col gap-1 w-full">
      {visibleNavItems.map(({ href, label, icon: Icon, isApprovalTab }) => {
        const isActive = location.startsWith(href);
        return (
          <Button
            key={href}
            variant={isActive ? 'secondary' : 'ghost'}
            className={\`w-full relative \${isExpanded ? 'justify-start px-4' : 'justify-center px-0'} \${isActive ? 'bg-secondary font-medium' : 'font-normal'}\`}
            onClick={() => setLocation(href)}
            title={!isExpanded ? label : undefined}
          >
            <div className={\`flex items-center \${isExpanded ? 'w-full' : 'w-auto justify-center'}\`}>
              <Icon className={\`h-5 w-5 shrink-0 \${isActive ? 'text-primary' : 'text-muted-foreground'} \${isExpanded ? 'mr-3' : ''}\`} />
              {isExpanded && <span className="truncate">{label}</span>}
            </div>
            {isApprovalTab && pendingCount > 0 && isSuperAdmin && isExpanded && (
              <Badge variant="destructive" className="h-4 px-1.5 text-[10px] rounded-full ml-auto shrink-0">
                {pendingCount}
              </Badge>
            )}
            {isApprovalTab && pendingCount > 0 && isSuperAdmin && !isExpanded && (
              <span className="absolute top-1 right-1 h-2.5 w-2.5 rounded-full bg-destructive border-2 border-background"></span>
            )}
          </Button>
        );
      })}
    </div>
  );`;

code = code.replace(regex, newNav);
fs.writeFileSync('src/components/app-layout.tsx', code);
console.log('Fixed NavLinks');
