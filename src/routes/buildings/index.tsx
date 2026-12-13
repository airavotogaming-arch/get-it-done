import { useMemo, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Check, Globe, Loader2, MapPin, Search, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageShell } from "@/components/sunroof/PageShell";
import { fmt } from "@/lib/i18n";
import { searchOsmBuildings } from "@/lib/osm";
import { calc, type BuildingType } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

type SortKey = "yield" | "suitability" | "payback" | "savings";

export const Route = createFileRoute("/buildings/")({
  head: () => ({
    meta: [
      { title: "Thane Rooftop Directory — SunRoof Thane" },
      {
        name: "description",
        content: "Browse, search OpenStreetMap, filter, and sort real rooftop profiles in Thane.",
      },
    ],
  }),
  component: BuildingsDirectoryPage,
});

function BuildingsDirectoryPage() {
  const {
    t,
    lang,
    cfg,
    buildings,
    addBuildings,
    analyzed,
    toggleAnalyzed,
    inputsFor,
    setSelectedId,
  } = useSolar();
  const navigate = useNavigate();

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<BuildingType | "all">("all");
  const [analyzedOnly, setAnalyzedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("yield");
  const [searchingOsm, setSearchingOsm] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = buildings
      .filter((b) => {
        if (typeFilter !== "all" && b.type !== typeFilter) return false;
        if (analyzedOnly && !analyzed.has(b.id)) return false;
        if (!q) return true;
        return `${b.name} ${b.locality} ${b.localityMr} ${b.address}`.toLowerCase().includes(q);
      })
      .map((b) => ({ b, res: calc(b, inputsFor(b), cfg) }));

    list.sort((a, z) => {
      if (sortBy === "suitability") return z.b.suitability - a.b.suitability;
      if (sortBy === "payback") return a.res.payback - z.res.payback;
      if (sortBy === "savings") return z.res.annualSavings - a.res.annualSavings;
      return z.res.yearlyKwh - a.res.yearlyKwh;
    });

    return list;
  }, [buildings, query, typeFilter, analyzedOnly, sortBy, analyzed, inputsFor, cfg]);

  const totalKw = useMemo(() => rows.reduce((s, r) => s + r.res.systemKw, 0), [rows]);

  const handleOsmSearch = async () => {
    const q = query.trim();
    if (q.length < 2 || searchingOsm) return;
    setSearchingOsm(true);
    try {
      const found = await searchOsmBuildings({ data: { query: q } });
      if (found.length > 0) {
        addBuildings(found);
      }
    } finally {
      setSearchingOsm(false);
    }
  };

  const openOnMap = (id: string) => {
    setSelectedId(id);
    void navigate({ to: "/" });
  };

  const resetFilters = () => {
    setQuery("");
    setTypeFilter("all");
    setAnalyzedOnly(false);
  };

  return (
    <PageShell
      title={t.buildingsTitle}
      subtitle={t.buildingsSubtitle}
      action={
        <Button asChild variant="outline" size="sm" className="whitespace-nowrap">
          <Link to="/">
            <MapPin className="size-4" />
            {t.openMap}
          </Link>
        </Button>
      }
    >
      {/* Filter & search toolbar */}
      <div className="mb-6 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 items-center gap-2 lg:max-w-md">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleOsmSearch();
                }
              }}
              placeholder={t.search}
              aria-label={t.search}
              className="pl-9"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={query.trim().length < 2 || searchingOsm}
            onClick={() => void handleOsmSearch()}
            className="h-10 whitespace-nowrap"
          >
            {searchingOsm ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Globe className="size-4" />
            )}
            <span className="hidden sm:inline">{t.osmSearchBtn}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
            {(["all", "residential", "commercial", "society"] as const).map((ty) => (
              <button
                key={ty}
                type="button"
                onClick={() => setTypeFilter(ty)}
                aria-pressed={typeFilter === ty}
                className={cn(
                  "h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors",
                  typeFilter === ty
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {ty === "all" ? t.allTypes : t[ty]}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAnalyzedOnly((v) => !v)}
            aria-pressed={analyzedOnly}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border px-3 text-xs font-semibold transition-colors",
              analyzedOnly
                ? "border-primary/40 bg-primary/15 text-primary"
                : "bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <Check className="size-3.5" />
            {t.analyzedOnly}
          </button>

          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="whitespace-nowrap">{t.sortBy}:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="h-10 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="yield">{t.sortYield}</option>
              <option value="suitability">{t.sortSuitability}</option>
              <option value="payback">{t.sortPayback}</option>
              <option value="savings">{t.sortSavings}</option>
            </select>
          </label>
        </div>
      </div>

      {/* Summary line */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <strong className="tabular-nums text-foreground">{rows.length}</strong> /{" "}
          <span className="tabular-nums">{buildings.length}</span> {t.buildingsNav.toLowerCase()} ·{" "}
          {t.osmSourceTag}
        </span>
        <span className="tabular-nums">
          {t.totalCapacity}: <strong className="text-foreground">{fmt(totalKw, 1)} kW</strong>
        </span>
      </div>

      {/* Grid */}
      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-card p-12 text-center">
          <p className="text-sm text-muted-foreground">{t.noResults}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {query.trim().length >= 2 && (
              <Button size="sm" onClick={() => void handleOsmSearch()} disabled={searchingOsm}>
                <Globe className="size-4" />
                {searchingOsm ? t.osmSearching : t.osmSearchBtn}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={resetFilters}>
              {t.reset}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map(({ b, res }) => {
            const isAnalyzed = analyzed.has(b.id);
            return (
              <article
                key={b.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 transition-colors hover:border-foreground/20"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <Link
                        to="/buildings/$id"
                        params={{ id: b.id }}
                        className="text-base font-bold text-foreground transition-colors hover:text-primary"
                      >
                        {b.name}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{lang === "mr" ? b.localityMr : b.locality}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t[b.type]}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isAnalyzed ? "text-primary" : "text-muted-foreground"}>
                          {isAnalyzed ? t.analyzed : t.notAnalyzed}
                        </span>
                        {b.osmId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">OSM #{b.osmId}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="text-lg font-extrabold tabular-nums text-primary">
                        {b.suitability}%
                      </div>
                      <div className="text-[11px] text-muted-foreground">{t.suitability}</div>
                    </div>
                  </div>

                  <p className="mt-2 truncate text-xs text-muted-foreground">{b.address}</p>

                  <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 sm:grid-cols-4">
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t.systemSize}</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums">
                        {fmt(res.systemKw, 1)} kW
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t.perYear}</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums">
                        {fmt(res.yearlyKwh)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t.annualSavings}</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums">
                        ₹{fmt(res.annualSavings)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t.payback}</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums">
                        {fmt(res.payback, 1)} {t.years}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                  <button
                    type="button"
                    onClick={() => toggleAnalyzed(b.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 text-xs font-medium transition-colors",
                      isAnalyzed
                        ? "text-primary hover:text-primary/80"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {isAnalyzed ? <Check className="size-3.5" /> : <Sun className="size-3.5" />}
                    {isAnalyzed ? t.analyzed : t.markAnalyzed}
                  </button>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openOnMap(b.id)}
                      className="whitespace-nowrap"
                    >
                      <MapPin className="size-3.5" />
                      {t.openMap}
                    </Button>
                    <Button asChild size="sm" className="whitespace-nowrap">
                      <Link to="/buildings/$id" params={{ id: b.id }}>
                        {t.viewDetails}
                        <ArrowUpRight className="size-3.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </PageShell>
  );
}
