import { Link, useRouterState } from "@tanstack/react-router";
import {
  Building2,
  Calculator,
  FileText,
  GitCompareArrows,
  LayoutDashboard,
  Settings,
  Sun,
} from "lucide-react";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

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
      className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-border bg-sidebar px-2 lg:inset-x-auto lg:inset-y-0 lg:left-0 lg:h-auto lg:w-16 lg:flex-col lg:justify-start lg:gap-2 lg:border-r lg:border-t-0 lg:px-0 lg:py-4"
    >
      <Link
        to="/"
        title={t.appName}
        aria-label={t.appName}
        className="hidden size-10 place-items-center rounded-xl bg-primary text-primary-foreground transition-transform hover:scale-105 lg:mb-6 lg:grid"
      >
        <Sun className="size-5" />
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
            "grid size-10 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            item.active && "bg-accent text-primary",
          )}
        >
          <item.icon className="size-5" />
        </Link>
      ))}
      <div className="hidden size-9 place-items-center rounded-full bg-accent text-xs font-bold lg:mt-auto lg:grid">
        ST
      </div>
    </nav>
  );
}
