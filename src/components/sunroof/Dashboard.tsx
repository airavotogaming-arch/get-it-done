import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { APIProvider } from "@vis.gl/react-google-maps";
import {
  ArrowUpRight,
  BarChart3,
  Building2,
  Check,
  Clock,
  Eye,
  EyeOff,
  FileDown,
  Globe,
  Layers,
  Leaf,
  Loader2,
  MapPin,
  Maximize,
  Minus,
  PiggyBank,
  Plus,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Sun,
  TreePine,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useGooglePlacesSearch, type GooglePlaceMatch } from "@/hooks/use-google-places";
import { cn } from "@/lib/utils";
import { fmt } from "@/lib/i18n";
import { fetchOsmBuildingsInBounds, lookupOsmBuildingAtPoint, searchOsmBuildings } from "@/lib/osm";
import { calc, PANEL_WATT_OPTIONS, type Building, type BuildingType } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import MapView, { type MapController } from "./MapView";
import { SidebarNav } from "./SidebarNav";
import { CountUp, Glass, Ring } from "./bits";
import { MonthlyBars, SavingsArea } from "./charts";
import {
  BuildingDetailsCard,
  BuildingPhotoDialog,
  EmiCalculator,
  InstallerQuoteForm,
  PanelLayoutPreview,
} from "./Part2Tools";

const TYPES: BuildingType[] = ["residential", "commercial", "society"];
const GOOGLE_MAPS_API_KEY = import.meta.env["VITE_GOOGLE_MAPS_API_KEY"] ?? "";
const FALLBACK_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='450'%3E%3Crect width='100%25' height='100%25' fill='%23151b1d'/%3E%3Ctext x='50%25' y='50%25' fill='%23bef264' text-anchor='middle' font-size='28'%3EImage unavailable%3C/text%3E%3C/svg%3E";

export default function Dashboard() {
  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={["marker", "places"]}
      region="IN"
      language="en"
    >
      <DashboardContent />
    </APIProvider>
  );
}

function DashboardContent() {
  const {
    lang,
    setLang,
    t,
    cfg,
    buildings,
    addBuildings,
    types,
    setTypes,
    toggleType,
    selectedId,
    setSelectedId,
    analyzed,
    markAnalyzed,
    inputsFor,
    patchInputs,
    totalMwh,
    downloadPdf,
  } = useSolar();

  const [view, setView] = useState<"dashboard" | "map">("dashboard");
  const [mapType, setMapType] = useState<"hybrid" | "roadmap">("roadmap");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [osmResults, setOsmResults] = useState<Building[]>([]);
  const [searchingOsm, setSearchingOsm] = useState(false);
  const [loadingArea, setLoadingArea] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const map = useRef<MapController | null>(null);

  const googlePlaces = useGooglePlacesSearch(query, Boolean(GOOGLE_MAPS_API_KEY) && searchOpen);

  const visible = useMemo(() => buildings.filter((b) => types.has(b.type)), [buildings, types]);
  const selected = buildings.find((b) => b.id === selectedId) ?? null;
  const inp = selected ? inputsFor(selected) : null;
  const res = useMemo(
    () => (selected && inp ? calc(selected, inp, cfg) : null),
    [selected, inp, cfg],
  );

  const vsAvg = res ? Math.round((res.yearlyKwh / cfg.averageThaneAnnualKwh - 1) * 100) : 0;

  const handleMapReady = useCallback((controller: MapController) => {
    map.current = controller;
  }, []);

  const focusBuilding = useCallback(
    (b: Building) => {
      addBuildings([b]);
      setTypes((s) => new Set(s).add(b.type));
      setSelectedId(b.id);
      setView("dashboard");
      setMapNotice(null);
      map.current?.flyTo(b.lat, b.lng, 18);
    },
    [addBuildings, setSelectedId, setTypes],
  );

  const select = useCallback(
    (id: string) => {
      const b = buildings.find((x) => x.id === id);
      if (!b) return;
      focusBuilding(b);
    },
    [buildings, focusBuilding],
  );

  const handleOsmSearch = async () => {
    const q = query.trim();
    if (q.length < 2 || searchingOsm) return;
    setSearchingOsm(true);
    try {
      const found = await searchOsmBuildings({ data: { query: q } });
      setOsmResults(found);
      if (found.length > 0) {
        addBuildings(found);
      }
    } catch {
      setMapNotice("OpenStreetMap search is temporarily unavailable. Try again shortly.");
    } finally {
      setSearchingOsm(false);
    }
  };

  const handleLoadArea = async () => {
    const m = map.current;
    if (!m || loadingArea) return;
    setLoadingArea(true);
    setMapNotice(null);
    try {
      const bounds = m.getBounds();
      if (!bounds) return;
      const found = await fetchOsmBuildingsInBounds({ data: bounds });
      if (found.length > 0) {
        addBuildings(found);
        setTypes(new Set(TYPES));
      } else {
        setMapNotice(t.osmNoBuildingAtPoint);
      }
    } catch {
      setMapNotice("Building data could not be loaded. Check your connection and try again.");
    } finally {
      setLoadingArea(false);
    }
  };

  const handleMapClick = useCallback(
    async (lat: number, lng: number) => {
      setLoadingArea(true);
      setMapNotice(null);
      try {
        const found = await lookupOsmBuildingAtPoint({ data: { lat, lng } });
        if (found) {
          focusBuilding(found);
        } else {
          setMapNotice(t.osmNoBuildingAtPoint);
        }
      } catch {
        setMapNotice("Building lookup failed. Please try another point.");
      } finally {
        setLoadingArea(false);
      }
    },
    [focusBuilding, t.osmNoBuildingAtPoint],
  );

  const handleGooglePlaceSelect = async (match: GooglePlaceMatch) => {
    setQuery("");
    setSearchOpen(false);
    setLoadingArea(true);
    setMapNotice(null);
    try {
      const place = await googlePlaces.selectPlace(match.suggestion);
      if (!place) return;
      map.current?.flyTo(place.lat, place.lng, 18);
      const found = await lookupOsmBuildingAtPoint({ data: { lat: place.lat, lng: place.lng } });
      if (found) {
        focusBuilding(found);
      } else {
        setMapNotice(t.osmNoBuildingAtPoint);
      }
    } finally {
      setLoadingArea(false);
    }
  };

  const analyze = () => {
    const target = selected ?? visible.find((b) => !analyzed.has(b.id)) ?? visible[0];
    if (!target) return;
    if (!selected) select(target.id);
    markAnalyzed(target.id);
  };

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return buildings;
    return buildings.filter((b) =>
      `${b.name} ${b.locality} ${b.localityMr} ${b.address}`.toLowerCase().includes(q),
    );
  }, [buildings, query]);

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  const monthLabels = t.months;
  const breakLabel = res ? `${t.breakEven}: ${t.year} ${res.breakEvenYear}` : "";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SidebarNav onDashboardClick={() => setView("dashboard")} />

      {/* Map */}
      <div className="relative isolate z-0 h-[48vh] lg:fixed lg:inset-y-0 lg:left-16 lg:right-0 lg:h-auto">
        <MapView
          buildings={visible}
          analyzed={analyzed}
          selectedId={selectedId}
          mapType={mapType}
          hasApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
          missingKeyLabel={t.mapMissingKey}
          loadErrorLabel={t.mapLoadError}
          refererErrorLabel={t.mapRefererError}
          onSelect={select}
          onMapClick={(lat, lng) => void handleMapClick(lat, lng)}
          onReady={handleMapReady}
        />
        <div className="absolute bottom-6 right-3 z-[1100] flex flex-col items-end gap-2 lg:bottom-4 lg:right-4">
          <button
            type="button"
            onClick={() => void handleLoadArea()}
            disabled={loadingArea}
            title={t.osmLoadArea}
            aria-label={t.osmLoadArea}
            className="glass flex h-11 items-center gap-2 rounded-xl px-3 text-xs font-semibold transition-colors hover:text-primary disabled:opacity-60"
          >
            {loadingArea ? (
              <Loader2 className="size-4 animate-spin text-primary" />
            ) : (
              <ScanSearch className="size-4 text-primary" />
            )}
            <span className="hidden sm:inline">
              {loadingArea ? t.osmLoadingArea : t.osmLoadArea}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMapType((m) => (m === "hybrid" ? "roadmap" : "hybrid"))}
            title={mapType === "hybrid" ? t.mapRoad : t.mapSatellite}
            aria-label={mapType === "hybrid" ? t.mapRoad : t.mapSatellite}
            className="glass flex h-11 items-center gap-2 rounded-xl px-3 text-xs font-semibold transition-colors hover:text-primary"
          >
            <Layers className="size-4 text-primary" />
            <span className="hidden sm:inline">
              {mapType === "hybrid" ? t.mapRoad : t.mapSatellite}
            </span>
          </button>

          {[
            {
              icon: view === "map" ? Eye : EyeOff,
              label: view === "map" ? t.dashboard : t.map,
              run: () => setView((v) => (v === "dashboard" ? "map" : "dashboard")),
            },
            { icon: Maximize, label: t.fullscreen, run: fullscreen },
            { icon: Plus, label: t.zoomIn, run: () => map.current?.zoomIn() },
            { icon: Minus, label: t.zoomOut, run: () => map.current?.zoomOut() },
          ].map((c) => (
            <button
              key={c.label}
              onClick={c.run}
              title={c.label}
              aria-label={c.label}
              className="glass grid size-11 place-items-center rounded-xl transition-colors hover:text-primary"
            >
              <c.icon className="size-4" />
            </button>
          ))}
        </div>
      </div>

      {/* Floating UI */}
      <div className="relative z-10 flex flex-col gap-3 p-3 pb-20 lg:pointer-events-none lg:fixed lg:inset-y-0 lg:left-16 lg:right-0 lg:p-4">
        {/* Top bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 lg:max-w-sm">
            <div className="glass pointer-events-auto flex h-11 items-center gap-2 rounded-full px-4">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={query}
                placeholder={t.search}
                aria-label={t.search}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOsmResults([]);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleOsmSearch();
                  }
                }}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
              {searchingOsm && <Loader2 className="size-4 shrink-0 animate-spin text-primary" />}
            </div>
            {searchOpen && (
              <div className="glass pointer-events-auto absolute inset-x-0 top-12 z-20 max-h-80 overflow-y-auto rounded-2xl p-1.5">
                {query.trim().length >= 2 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleOsmSearch()}
                    className="mb-1 flex w-full items-center gap-2 rounded-xl bg-primary/15 px-3 py-2 text-left text-xs font-semibold text-primary hover:bg-primary/25"
                  >
                    <Globe className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {searchingOsm ? t.osmSearching : `${t.osmSearchBtn}: "${query.trim()}"`}
                    </span>
                  </button>
                )}

                {googlePlaces.matches.length > 0 && (
                  <div className="mb-1 border-b border-border/60 pb-1">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t.googlePlacesSection}
                    </div>
                    {googlePlaces.matches.map((m) => (
                      <button
                        key={m.placeId}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleGooglePlaceSelect(m)}
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        <MapPin className="size-4 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {osmResults.length > 0 &&
                  osmResults.map((b) => (
                    <button
                      key={`osm-${b.id}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        focusBuilding(b);
                        setQuery("");
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                    >
                      <Globe className="size-4 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1 truncate">{b.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {fmt(b.footprint)} m²
                      </span>
                    </button>
                  ))}

                {matches.length === 0 &&
                  osmResults.length === 0 &&
                  googlePlaces.matches.length === 0 && (
                    <p className="p-3 text-sm text-muted-foreground">{t.noResults}</p>
                  )}
                {matches.map((b) => (
                  <button
                    key={b.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      focusBuilding(b);
                      setQuery("");
                      setSearchOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                  >
                    <Building2 className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {lang === "mr" ? b.localityMr : b.locality}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <Button variant="hero" size="pill" onClick={analyze} className="pointer-events-auto">
            {selected && analyzed.has(selected.id) ? <Check /> : <Sun />}
            {selected && analyzed.has(selected.id) ? t.analyzed : t.analyze}
          </Button>

          <div className="glass pointer-events-auto flex h-11 items-center gap-1 rounded-full p-1">
            {TYPES.map((ty) => (
              <button
                key={ty}
                onClick={() => toggleType(ty)}
                aria-pressed={types.has(ty)}
                className={cn(
                  "h-9 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors",
                  types.has(ty) && "bg-accent text-primary",
                )}
              >
                {t[ty]}
              </button>
            ))}
          </div>

          <div className="glass pointer-events-auto flex h-11 items-center gap-1 rounded-full p-1">
            {(["en", "mr"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                aria-pressed={lang === l}
                className={cn(
                  "h-9 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors",
                  lang === l && "bg-primary text-primary-foreground",
                )}
              >
                {l === "en" ? "English" : "मराठी"}
              </button>
            ))}
          </div>

          <div className="pointer-events-auto flex w-full items-center gap-2 lg:ml-auto lg:w-auto">
            <div className="glass flex h-11 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm">
              <span className="size-2 animate-pulse rounded-full bg-primary" />
              <span className="text-muted-foreground">{t.total}:</span>
              <span className="font-bold text-primary">
                <CountUp value={totalMwh} digits={1} />
              </span>
              <span className="text-muted-foreground">{t.potential}</span>
            </div>
            <Button
              variant="glass"
              size="pill"
              onClick={() => void downloadPdf()}
              title={t.pdf}
              aria-label={t.pdf}
            >
              <FileDown />
              <span className="hidden 2xl:inline">{t.pdf}</span>
            </Button>
          </div>
        </div>

        {mapNotice && (
          <div className="pointer-events-auto self-center rounded-full border border-border bg-card/90 px-4 py-1.5 text-xs text-warning backdrop-blur">
            {mapNotice}
          </div>
        )}

        {/* Columns */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div
            className={cn(
              "no-scrollbar flex flex-col gap-3 lg:max-h-full lg:w-[350px] lg:overflow-y-auto",
              view === "map" && "lg:hidden",
            )}
          >
            {res && selected ? (
              <>
                <Glass>
                  <CardTitle icon={Sun} title={t.solarPotential} />
                  <div className="mt-3 flex items-end gap-2">
                    <span className="text-4xl font-extrabold tracking-tight">
                      <CountUp value={res.yearlyKwh} />
                    </span>
                    <span className="pb-1 text-sm text-muted-foreground">{t.perYear}</span>
                  </div>
                  <span
                    className={cn(
                      "mt-2 inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
                      vsAvg >= 0 ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning",
                    )}
                  >
                    {vsAvg >= 0 ? "+" : ""}
                    {vsAvg}% {t.vsAvg}
                  </span>
                  <div className="mt-3 h-28">
                    <MonthlyBars values={res.monthly} labels={monthLabels} />
                  </div>
                  {res.oversized && (
                    <p className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
                      {t.oversizedWarning}
                    </p>
                  )}
                </Glass>

                <Glass>
                  <CardTitle icon={PiggyBank} title={t.savings} />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Stat
                      icon={Wallet}
                      label={t.annualSavings}
                      value={
                        <>
                          ₹<CountUp value={res.annualSavings} />
                        </>
                      }
                    />
                    <Stat
                      icon={Clock}
                      label={t.payback}
                      value={
                        <>
                          <CountUp value={res.payback} digits={1} /> <small>{t.years}</small>
                        </>
                      }
                    />
                    <Stat
                      icon={Leaf}
                      label={t.co2}
                      value={
                        <>
                          <CountUp value={res.co2} /> <small>{t.kgYear}</small>
                        </>
                      }
                    />
                    <Stat
                      icon={TreePine}
                      label={t.trees}
                      value={
                        <>
                          <CountUp value={res.trees} /> <small>{t.treesUnit}</small>
                        </>
                      }
                    />
                  </div>
                </Glass>

                <Glass>
                  <CardTitle icon={TrendingUp} title={t.savings25} />
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-xs text-muted-foreground">{t.net25}</span>
                    <span className="text-lg font-bold text-primary">
                      ₹<CountUp value={res.cumulative[25] ?? 0} />
                    </span>
                  </div>
                  <div className="h-36">
                    <SavingsArea
                      values={res.cumulative}
                      breakEven={res.breakEvenYear}
                      label={breakLabel}
                    />
                  </div>
                </Glass>
              </>
            ) : (
              <Glass>
                <p className="text-sm text-muted-foreground">{t.pick}</p>
              </Glass>
            )}
          </div>

          {res && selected && inp && (
            <div
              className={cn(
                "no-scrollbar order-first flex flex-col gap-3 lg:order-none lg:mr-16 lg:max-h-full lg:w-[340px] lg:overflow-y-auto",
                view === "map" && "lg:hidden",
              )}
            >
              <Glass
                key={selected.id}
                className="animate-in fade-in slide-in-from-bottom-2 duration-500"
              >
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Building2 className="size-4 shrink-0 text-primary" />
                      <h2 className="truncate text-base font-bold">{selected.name}</h2>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {selected.address}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="inline-flex rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {t[selected.type]}
                      </span>
                      {selected.osmId && (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          OSM #{selected.osmId}
                        </span>
                      )}
                      <Link
                        to="/buildings/$id"
                        params={{ id: selected.id }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        {t.viewDetails}
                        <ArrowUpRight className="size-3" />
                      </Link>
                    </div>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Ring pct={selected.suitability} />
                    <span className="text-center text-[10px] text-muted-foreground">
                      {t.suitability}
                    </span>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Mini
                    label={t.usableArea}
                    value={
                      <>
                        <CountUp value={res.usableArea} /> m²
                      </>
                    }
                  />
                  <Mini
                    label={t.systemSize}
                    value={
                      <>
                        <CountUp value={res.systemKw} digits={1} /> kW
                      </>
                    }
                  />
                  <Mini label={t.panels} value={<CountUp value={res.panels} />} />
                </div>
              </Glass>

              <div className="flex flex-wrap gap-2">
                <BuildingPhotoDialog
                  building={selected}
                  result={res}
                  title={t.photos}
                  details={t.photoDetails}
                  close={t.footer}
                  previous={t.previous}
                  next={t.next}
                  fallback={FALLBACK_IMAGE}
                  photo={`https://maps.googleapis.com/maps/api/streetview?size=900x500&location=${selected.lat},${selected.lng}&key=${GOOGLE_MAPS_API_KEY}`}
                  roof={`https://maps.googleapis.com/maps/api/staticmap?center=${selected.lat},${selected.lng}&zoom=20&size=900x500&maptype=satellite&key=${GOOGLE_MAPS_API_KEY}`}
                />
              </div>
              <BuildingDetailsCard
                building={selected}
                result={res}
                labels={{
                  details: t.details,
                  floors: t.floors,
                  height: t.height,
                  roof: t.roofType,
                  confidence: t.confidence,
                  shading: t.shading,
                  dataQuality: t.dataQuality,
                  osm: "OSM ID",
                }}
              />
              <PanelLayoutPreview count={res.panels} label={t.panelLayout} />

              <Glass>
                <CardTitle icon={SlidersHorizontal} title={t.controls} />
                <div className="mt-4 flex flex-col gap-5">
                  <Control label={t.bill} value={`₹${fmt(inp.bill)}`}>
                    <Slider
                      min={500}
                      max={Math.max(selected.bill * 2, 10000)}
                      step={selected.bill > 20000 ? 1000 : 100}
                      value={[inp.bill]}
                      onValueChange={([v]) => patchInputs(selected.id, { bill: v ?? inp.bill })}
                    />
                  </Control>
                  <Control label={t.panelCount} value={String(res.panels)}>
                    <Slider
                      min={1}
                      max={Math.max(1, res.maxPanels)}
                      step={1}
                      value={[Math.min(Math.max(1, res.panels), Math.max(1, res.maxPanels))]}
                      onValueChange={([v]) => patchInputs(selected.id, { panels: v ?? null })}
                    />
                  </Control>
                  <Control label={t.panelWattage} value={`${res.panelWatt} W`}>
                    <select
                      value={res.panelWatt}
                      onChange={(e) =>
                        patchInputs(selected.id, {
                          panelWatt: Number(e.target.value),
                          panels: null,
                        })
                      }
                      className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                    >
                      {PANEL_WATT_OPTIONS.map((watt) => (
                        <option key={watt} value={watt}>
                          {watt} W
                        </option>
                      ))}
                    </select>
                  </Control>
                  <Control label={t.roofPct} value={`${inp.roofPct}%`}>
                    <Slider
                      min={10}
                      max={90}
                      step={5}
                      value={[inp.roofPct]}
                      onValueChange={([v]) =>
                        patchInputs(selected.id, { roofPct: v ?? inp.roofPct, panels: null })
                      }
                    />
                  </Control>
                  <Control
                    label={t.orientation}
                    value={
                      t[inp.orientation === "east-west" ? "eastWest" : (inp.orientation ?? "south")]
                    }
                  >
                    <select
                      value={inp.orientation ?? "south"}
                      onChange={(e) =>
                        patchInputs(selected.id, {
                          orientation: e.target.value as "south" | "east-west" | "north",
                        })
                      }
                      className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                    >
                      <option value="south">{t.south}</option>
                      <option value="east-west">{t.eastWest}</option>
                      <option value="north">{t.north}</option>
                    </select>
                  </Control>
                  <Control label={t.tilt} value={`${inp.roofTilt ?? 20}°`}>
                    <Slider
                      min={0}
                      max={45}
                      step={1}
                      value={[inp.roofTilt ?? 20]}
                      onValueChange={([v]) => patchInputs(selected.id, { roofTilt: v ?? 20 })}
                    />
                  </Control>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      {t.subsidy}
                      <span className="ml-2 text-xs text-muted-foreground">
                        −₹{fmt(res.subsidy)}
                      </span>
                    </span>
                    <Switch
                      checked={inp.subsidy}
                      onCheckedChange={(v) => patchInputs(selected.id, { subsidy: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>{t.netMetering}</span>
                    <Switch
                      checked={inp.netMetering ?? cfg.netMeteringDefault}
                      onCheckedChange={(v) => patchInputs(selected.id, { netMetering: v })}
                    />
                  </label>
                  <div className="flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-xs">
                    <BarChart3
                      className={cn("size-4", res.billCover > 1 ? "text-warning" : "text-primary")}
                    />
                    <span className="font-bold">
                      <CountUp value={res.billCover * 100} />%
                    </span>
                    <span className="text-muted-foreground">{t.billCover}</span>
                  </div>
                </div>
              </Glass>
              <details className="glass rounded-2xl p-4 text-xs">
                <summary className="cursor-pointer font-semibold text-primary">
                  {t.howCalculated}
                </summary>
                <ul className="mt-3 list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>
                    {t.assumptionArea}: {res.totalRoofArea.toFixed(1)} m² × {res.usablePercent}%
                  </li>
                  <li>
                    {t.assumptionPanel}: {res.panelWatt} W, {cfg.panelAreaM2} m² including spacing
                  </li>
                  <li>
                    {t.assumptionSun}: {cfg.peakSunHours} hours/day × {cfg.performanceRatio}{" "}
                    performance ratio × {res.orientationFactor} orientation × {res.tiltFactor} tilt
                  </li>
                  <li>
                    {t.assumptionTariff}: ₹{res.tariff}/kWh; {t.assumptionDegradation}:{" "}
                    {cfg.degradationPerYear * 100}%/year
                  </li>
                  <li>
                    {t.assumptionEmissions}: {cfg.gridFactor} kg CO₂/kWh; {t.assumptionTrees}:{" "}
                    {cfg.co2PerTreeKg} kg/tree/year
                  </li>
                </ul>
              </details>
              <EmiCalculator
                principal={res.netCost}
                savings={res.annualSavings / 12}
                title={t.emiTitle}
                rateLabel={t.interestRate}
                monthsLabel={t.loanMonths}
                emiLabel={t.monthlyEmi}
                compareLabel={t.monthlySavings}
              />
              <InstallerQuoteForm
                building={selected}
                title={t.installerQuotes}
                nameLabel={t.yourName}
                phoneLabel={t.phone}
                emailLabel={t.email}
                messageLabel={t.message}
                submitLabel={t.submit}
                successLabel={t.quoteSuccess}
              />
            </div>
          )}
        </div>

        <p className="text-center text-[11px] text-muted-foreground lg:self-center lg:rounded-full lg:bg-background/70 lg:px-3 lg:py-1 lg:backdrop-blur">
          {t.osmClickHint} · {t.footer} · {t.sourceNote}
        </p>
      </div>
    </div>
  );
}

function CardTitle({ icon: Icon, title }: { icon: typeof Sun; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="grid size-7 place-items-center rounded-lg bg-accent text-primary">
        <Icon className="size-4" />
      </span>
      <h3 className="text-sm font-semibold">{title}</h3>
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Sun;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card/60 p-3">
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </div>
      <div className="mt-2 text-xl font-bold tracking-tight [&_small]:text-xs [&_small]:font-medium [&_small]:text-muted-foreground">
        {value}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-accent px-2.5 py-2">
      <div className="text-[10px] leading-tight text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-bold">{value}</div>
    </div>
  );
}

function Control({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-bold tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}
