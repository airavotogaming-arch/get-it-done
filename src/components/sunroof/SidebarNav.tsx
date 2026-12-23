import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Building2,
  Calculator,
  FileText,
  GitCompareArrows,
  Globe,
  MessageSquareText,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { BrandLogo } from "./BrandLogo";

export function SidebarNav({
  onDashboardClick,
  onQuickSetupClick,
  showLangToggle = true,
  hideMobile = false,
}: {
  onDashboardClick?: () => void;
  onQuickSetupClick?: () => void;
  tone?: "dark" | "light";
  showLangToggle?: boolean;
  hideMobile?: boolean;
}) {
  const { lang, setLang, t } = useSolar();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const handleQuickSetup = () => {
    if (onQuickSetupClick) {
      onQuickSetupClick();
    } else {
      void navigate({ to: "/", search: { setup: "1" } as Record<string, string> });
    }
  };

  const items = [
    {
      to: "/" as const,
      icon: MessageSquareText,
      label: t.panelTabChat,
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
    <>
      {/* Desktop: flush edge-to-edge dark obsidian vertical rail with electric lime active button */}
      <nav
        aria-label="Primary"
        className="fixed inset-y-0 left-0 z-40 hidden w-14 flex-col items-center justify-between border-r border-white/[0.07] bg-[#0c0d0c] py-3.5 text-neutral-400 lg:flex"
      >
        <div className="flex flex-col items-center gap-2">
          <Link
            to="/"
            onClick={onDashboardClick}
            title={t.appName}
            aria-label={t.appName}
            className="mb-3 grid size-9 place-items-center rounded-full border border-[#d4f56a]/45 bg-[#d4f56a]/15 shadow-[0_0_18px_rgba(212,245,106,0.16)] transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
          >
            <BrandLogo className="h-[18px] w-auto" />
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
                "grid size-9 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]",
                item.active
                  ? "bg-[#d4f56a] text-[#0a0b0a] shadow-[0_0_18px_rgba(212,245,106,0.22)]"
                  : "text-neutral-400 hover:bg-white/[0.07] hover:text-[#d4f56a]",
              )}
            >
              <item.icon className="size-[18px]" />
            </Link>
          ))}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleQuickSetup}
            title={t.quickSetupSidebar}
            aria-label={t.quickSetupSidebar}
            className="grid size-9 place-items-center rounded-full border border-white/[0.1] bg-[#141614] text-neutral-300 transition-colors hover:border-[#d4f56a]/50 hover:bg-[#d4f56a]/15 hover:text-[#d4f56a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
          >
            <SlidersHorizontal className="size-4" />
          </button>
          {showLangToggle && (
            <button
              type="button"
              onClick={() => setLang(lang === "en" ? "mr" : "en")}
              title={lang === "en" ? "मराठी" : "English"}
              aria-label={lang === "en" ? "Switch to Marathi" : "Switch to English"}
              className="grid size-9 place-items-center rounded-full border border-[#d4f56a]/30 bg-[#151814] text-[#d4f56a] transition-colors hover:border-[#d4f56a]/60 hover:bg-[#d4f56a]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
            >
              <Globe className="size-4" />
            </button>
          )}
        </div>
      </nav>

      {/* Mobile: flush dark obsidian bottom bar */}
      {!hideMobile && (
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-white/[0.08] bg-[#0c0d0c] px-2 text-neutral-400 lg:hidden"
        >
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={item.onClick}
              title={item.label}
              aria-label={item.label}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "grid size-9 place-items-center rounded-full transition-colors",
                item.active
                  ? "bg-[#d4f56a] text-[#0a0b0a]"
                  : "text-neutral-400 hover:bg-white/[0.07] hover:text-[#d4f56a]",
              )}
            >
              <item.icon className="size-[18px]" />
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}
