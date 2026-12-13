import { lazy, Suspense } from "react";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";

// The dashboard uses a browser-only map, so it loads after the page opens.
const Dashboard = lazy(() => import("@/components/sunroof/Dashboard"));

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
