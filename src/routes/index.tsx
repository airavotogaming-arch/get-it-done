import { lazy, Suspense } from "react";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";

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

function Index() {
  const loading = <div className="min-h-screen bg-background" />;
  return (
    <ClientOnly fallback={loading}>
      <Suspense fallback={loading}>
        <Dashboard />
      </Suspense>
    </ClientOnly>
  );
}
