import React from "react";
import { useLocation } from "wouter";
import { Bookmark, Clock, Home, Settings } from "lucide-react";

export function BottomNav() {
  const [location, setLocation] = useLocation();

  const items = [
    {
      href: "/",
      label: "Home",
      icon: Home,
      match: (loc: string) =>
        loc === "/" ||
        loc.startsWith("/topics") ||
        loc.startsWith("/live-test-config") ||
        loc.startsWith("/pdf-paper"),
    },
    {
      href: "/history",
      label: "History",
      icon: Clock,
      match: (loc: string) => loc.startsWith("/history") || loc.startsWith("/result"),
    },
    {
      href: "/saved",
      label: "Saved",
      icon: Bookmark,
      match: (loc: string) => loc.startsWith("/saved"),
    },
    {
      href: "/settings",
      label: "Settings",
      icon: Settings,
      match: (loc: string) => loc.startsWith("/settings"),
    },
  ];

  return (
    <nav className="fixed bottom-3 inset-x-0 z-40 px-3 pointer-events-none">
      <div className="max-w-[520px] w-full mx-auto pointer-events-auto bg-[#FFFDF9] border border-[#DFD1C3] rounded-[22px] p-1.5 shadow-[0_8px_24px_rgba(61,45,39,0.10)] flex items-center gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          const active = item.match(location);
          return (
            <button
              key={item.href}
              type="button"
              onClick={() => setLocation(item.href)}
              className={`flex-1 h-12 rounded-[16px] flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                active
                  ? "bg-[#C85C3E] text-[#FFF8EF] shadow-xs"
                  : "text-[#8B786D] hover:text-[#3D2D27] hover:bg-[#F8F0E7]/70"
              }`}
            >
              <Icon className={`h-[19px] w-[19px] ${active ? "stroke-[2.4]" : "stroke-[1.9]"}`} />
              <span className="text-[10px] font-bold">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
