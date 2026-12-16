import { Link, useRouterState } from "@tanstack/react-router";
import {
  Building2,
  Calculator,
  FileText,
  GitCompareArrows,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { BrandLogo } from "./BrandLogo";

export function SidebarNav({ onDashboardClick }: { onDashboardClick?: () => void }) {
  const { t } = useSolar();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const items = [
    {
      to: "/" as const,
      icon: LayoutDashboard,
      label: t.dashboard,
      active: pathname === "/",
      onClick: onDashboardClick,
    },
    {
      to: "/buildings" as const,
      icon: Building2,
      label: t.buildingsNav,
      active: pathname.startsWith("/buildings"),
    },
    {
      to: "/compare" as const,
      icon: GitCompareArrows,
      label: t.compare,
      active: pathname === "/compare",
    },
    {
      to: "/reports" as const,
      icon: FileText,
      label: t.reports,
      active: pathname === "/reports",
    },
    {
      to: "/subsidies" as const,
      icon: Calculator,
      label: t.subsidiesNav,
      active: pathname === "/subsidies",
    },
    {
      to: "/settings" as const,
      icon: Settings,
      label: t.settings,
      active: pathname === "/settings",
    },
  ];

  return (
    <nav
      aria-label="Primary"
      className="glass fixed inset-x-3 bottom-3 z-30 flex h-14 items-center justify-around rounded-full px-2 shadow-2xl lg:inset-x-auto lg:bottom-auto lg:left-3 lg:top-1/2 lg:h-auto lg:w-14 lg:-translate-y-1/2 lg:flex-col lg:justify-start lg:gap-1.5 lg:px-0 lg:py-2"
    >
      <Link
        to="/"
        title={t.appName}
        aria-label={t.appName}
        className="hidden size-10 place-items-center rounded-full border border-primary/35 bg-[#0c0e0d] transition-transform hover:scale-105 lg:mb-2 lg:grid"
      >
        <BrandLogo className="h-5 w-auto" />
      </Link>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          onClick={item.onClick}
          title={item.label}
          aria-label={item.label}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "grid size-10 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            item.active && "bg-accent text-primary",
          )}
        >
          <item.icon className="size-5" />
        </Link>
      ))}
    </nav>
  );
}
