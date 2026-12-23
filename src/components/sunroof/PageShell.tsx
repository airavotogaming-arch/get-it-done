import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { BrandLogo } from "./BrandLogo";
import { SidebarNav } from "./SidebarNav";

interface PageShellProps {
  title: string;
  subtitle?: string;
  breadcrumb?: { label: string; to: string };
  action?: ReactNode;
  children: ReactNode;
}

export function PageShell({ title, subtitle, breadcrumb, action, children }: PageShellProps) {
  const { lang, setLang, t } = useSolar();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SidebarNav />

      <header className="border-b border-border bg-card/50 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:pl-24 lg:pr-8">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Link
              to="/"
              className="inline-flex items-center gap-2 whitespace-nowrap font-bold tracking-tight text-foreground transition-colors hover:text-primary"
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-full border border-[#d4f56a]/40 bg-[#d4f56a]/15">
                <BrandLogo className="h-3.5 w-auto" />
              </span>
              <span>{t.appName}</span>
            </Link>
            {breadcrumb && (
              <>
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
                <Link
                  to={breadcrumb.to}
                  className="whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
                >
                  {breadcrumb.label}
                </Link>
              </>
            )}
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <span className="truncate font-medium text-muted-foreground">{title}</span>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="flex h-9 items-center gap-1 rounded-lg border border-border bg-card p-1">
              {(["en", "mr"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  aria-pressed={lang === l}
                  className={cn(
                    "h-7 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors",
                    lang === l
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {l === "en" ? "English" : "मराठी"}
                </button>
              ))}
            </div>
            {action}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 pb-24 sm:px-6 lg:pb-12 lg:pl-24 lg:pr-8">
        <div className="mb-8 flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold tracking-tight text-balance sm:text-3xl">
            {title}
          </h1>
          {subtitle && <p className="max-w-3xl text-sm text-muted-foreground">{subtitle}</p>}
        </div>

        {children}

        <footer className="mt-12 border-t border-border pt-6 text-xs text-muted-foreground">
          {t.footer}
        </footer>
      </main>
    </div>
  );
}
