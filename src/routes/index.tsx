import { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { BrandLogo } from "@/components/sunroof/BrandLogo";
import { useSolar } from "@/lib/solar-context";

const CHUNK_RELOAD_KEY = "sunroof_chunk_reload_at";

function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("Failed to fetch dynamically imported module") ||
    msg.includes("Importing a module script failed") ||
    msg.includes("Loading chunk")
  );
}

// The dashboard uses a browser-only map, so it loads after the page opens.
// Retry briefly on transient dev-server restarts and trigger at most one reload if Vite dep hashes changed.
const Dashboard = lazy(async () => {
  try {
    const mod = await import("@/components/sunroof/Dashboard");
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      } catch {
        // Ignore storage access errors
      }
    }
    return mod;
  } catch (firstError) {
    if (!isDynamicImportError(firstError)) throw firstError;
    await new Promise((r) => setTimeout(r, 500));
    try {
      return await import("@/components/sunroof/Dashboard");
    } catch (secondError) {
      if (typeof window !== "undefined" && isDynamicImportError(secondError)) {
        try {
          const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? "0");
          if (!Number.isFinite(last) || Date.now() - last > 15_000) {
            window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
            window.location.reload();
            return new Promise<typeof import("@/components/sunroof/Dashboard")>(() => {});
          }
        } catch {
          // Fall through to error boundary
        }
      }
      throw secondError;
    }
  }
});

const title = "SunRoof Thane — Rooftop Solar Potential Estimator";
const description =
  "Pick a roof in Thane, Maharashtra and see its solar potential, yearly savings, payback period and CO₂ avoided. English and Marathi.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function MapLoadingShell({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="grid min-h-screen place-items-center bg-[#0a0b0a] p-6 text-center text-neutral-100"
    >
      <div className="flex max-w-sm flex-col items-center gap-4 rounded-2xl border border-[#d4f56a]/25 bg-[#121412] px-8 py-7 shadow-2xl">
        <div className="grid size-12 place-items-center rounded-full border border-[#d4f56a]/40 bg-[#d4f56a]/15">
          <BrandLogo className="h-6 w-auto" />
        </div>
        <div className="flex items-center gap-2.5 text-sm font-semibold text-neutral-100">
          <Loader2 className="size-4 animate-spin text-[#d4f56a]" />
          <span>{label}</span>
        </div>
      </div>
    </div>
  );
}

function LocalizedMapLoadingShell() {
  const { t } = useSolar();
  return <MapLoadingShell label={t.loadingMap} />;
}

function Index() {
  const ssrFallback = <MapLoadingShell label="Loading Thane solar map…" />;
  return (
    <ClientOnly fallback={ssrFallback}>
      <Suspense fallback={<LocalizedMapLoadingShell />}>
        <Dashboard />
      </Suspense>
    </ClientOnly>
  );
}
