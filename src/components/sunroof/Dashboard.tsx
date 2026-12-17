import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { APIProvider, useMapsLibrary } from "@vis.gl/react-google-maps";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Box,
  Building2,
  Check,
  ChevronUp,
  Clock,
  FileDown,
  Focus,
  Globe,
  HelpCircle,
  Layers,
  LayoutGrid,
  Leaf,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize,
  Minus,
  PiggyBank,
  Plus,
  RotateCw,
  Scan,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingUp,
  Wallet,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { fmt, fmtInrCompact } from "@/lib/i18n";
import { fetchSolarSizing, fetchSolarSources } from "@/lib/ai";
import { fetchOsmBuildingsInBounds, lookupOsmBuildingAtPoint, searchOsmBuildings } from "@/lib/osm";
import {
  THANE_BOUNDS,
  calc,
  defaultInputs,
  estimateBillScenario,
  fitPanelsOnRoof,
  isInsideThaneCity,
  PANEL_WATT_OPTIONS,
  type Building,
  type BuildingType,
} from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import MapView, { type MapController } from "./MapView";
import { AiRadarTransition } from "./LoadingHud";
import { OnboardingFlow, type OnboardingResult } from "./OnboardingFlow";
import { SidebarNav } from "./SidebarNav";
import { SolarAdvisor } from "./SolarAdvisor";
import { CountUp } from "./bits";
import { MonthlyBars, SavingsArea } from "./charts";
import {
  AiBillCalculator,
  BuildingDetailsCard,
  BuildingPhotoDialog,
  DsmTerrainPreview,
  InstallerQuoteForm,
  PanelLayoutPreview,
} from "./Part2Tools";

const ONBOARDING_STORAGE_KEY = "sunroof-thane-onboarded-v1";
const RADAR_SUCCESS_HOLD_MS = 1800;

const TYPES: BuildingType[] = ["residential", "commercial", "society"];
const GOOGLE_MAPS_API_KEY = import.meta.env["VITE_GOOGLE_MAPS_API_KEY"] ?? "";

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
    inputs,
    inputsFor,
    patchInputs,
    totalMwh,
    researchMap,
    sourcesMap,
    saveSourcesReport,
    sizingMap,
    saveSizing,
    downloadPdf,
  } = useSolar();

  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [arrayTab, setArrayTab] = useState<"monthly" | "savings" | "layout" | "math">("monthly");
  const [step3Tab, setStep3Tab] = useState<"ai" | "calc" | "quote">("ai");
  const [mapType, setMapType] = useState<"satellite" | "roadmap">("satellite");
  const [is3d, setIs3d] = useState(true);
  const [heading, setHeading] = useState(25);
  const [showFlux, setShowFlux] = useState(false);
  const [showFocus, setShowFocus] = useState(false);
  const [showMask, setShowMask] = useState(true);
  const [showPanels, setShowPanels] = useState(false);
  const [fluxMonth, setFluxMonth] = useState(2); // March peak default
  const [showHints, setShowHints] = useState(true);
  const [sizingLoadingId, setSizingLoadingId] = useState<string | null>(null);
  const [sizingError, setSizingError] = useState<string | null>(null);
  const [sourcesLoadingId, setSourcesLoadingId] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [osmResults, setOsmResults] = useState<Building[]>([]);
  const [googleResults, setGoogleResults] = useState<
    Array<{ id: string; name: string; address: string; lat: number; lng: number }>
  >([]);
  const [searchingOsm, setSearchingOsm] = useState(false);
  const [loadingArea, setLoadingArea] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"map" | "card">("map");
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return !window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    } catch {
      return false;
    }
  });
  const [radarTransition, setRadarTransition] = useState<{
    building: Building;
    monthlyBillInr: number;
  } | null>(null);
  const [radarFading, setRadarFading] = useState(false);
  const [radarDone, setRadarDone] = useState(false);
  const radarRunSeq = useRef(0);
  const radarTimersRef = useRef<number[]>([]);
  const placesLib = useMapsLibrary("places");
  const clientPlacesBlockedRef = useRef(false);
  const map = useRef<MapController | null>(null);
  const searchSeq = useRef(0);

  const visible = useMemo(() => buildings.filter((b) => types.has(b.type)), [buildings, types]);
  const selected = buildings.find((b) => b.id === selectedId) ?? null;
  const inp = selected ? inputsFor(selected) : null;
  const research = selected ? researchMap[selected.id] : undefined;
  const sourcesReport = selected ? sourcesMap[selected.id] : undefined;
  const sizing = selected ? sizingMap[selected.id] : undefined;
  const calibration = research?.calibration;
  const res = useMemo(
    () => (selected && inp ? calc(selected, inp, cfg, calibration ?? undefined) : null),
    [selected, inp, cfg, calibration],
  );
  const panelFit = useMemo(
    () => (selected && res && inp ? fitPanelsOnRoof(selected, res.panels, inp.roofPct) : null),
    [selected, res, inp],
  );
  const maxRoofFit = useMemo(
    () => (selected ? fitPanelsOnRoof(selected, 1800, 65) : null),
    [selected],
  );

  const runGroqSizing = useCallback(
    async (b: Building, forceApply = false, signal?: AbortSignal) => {
      const currentRes = calc(b, inputsFor(b), cfg);
      const geomCeiling = Math.max(currentRes.maxPanels, fitPanelsOnRoof(b, 1800, 65).maxFitCount);
      setSizingLoadingId(b.id);
      setSizingError(null);
      try {
        const result = await fetchSolarSizing(
          {
            buildingId: b.id,
            buildingName: b.name,
            locality: lang === "mr" ? b.localityMr : b.locality,
            lat: b.lat,
            lng: b.lng,
            buildingType: b.type,
            levels: Math.max(1, b.levels ?? 3),
            footprintM2: b.footprint,
            polygonVertices: b.polygon?.length ?? 4,
            roofAxisDeg: maxRoofFit?.roofAxisDeg ?? 0,
            physicalMaxPanels: geomCeiling,
            panelWatt: currentRes.panelWatt,
            tariffInrPerKwh: currentRes.tariff,
            baselineMonthlyBillInr: b.bill,
            lang,
          },
          signal,
        );
        saveSizing(b.id, result);
        if (forceApply || inputs[b.id]?.panels == null) {
          patchInputs(b.id, {
            roofPct: result.usableRoofPct,
            panels: result.recommendedPanels,
            bill: result.estimatedMonthlyBillInr,
          });
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setSizingError(t.aiError);
        }
      } finally {
        setSizingLoadingId((cur) => (cur === b.id ? null : cur));
      }
    },
    [cfg, inputs, inputsFor, lang, maxRoofFit?.roofAxisDeg, patchInputs, saveSizing, t.aiError],
  );

  const autoSizedRef = useRef<Set<string>>(new Set());
  const fetchedFocusRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!selected) return;
    if (sizingMap[selected.id] || autoSizedRef.current.has(selected.id)) return;
    const target = selected;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      autoSizedRef.current.add(target.id);
      void runGroqSizing(target, false, controller.signal);
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selected, sizingMap, runGroqSizing]);

  // Quietly fetch neighboring OSM building roof structures inside the focus square
  useEffect(() => {
    if (!selected) return;
    const areaKey = `${selected.lat.toFixed(3)},${selected.lng.toFixed(3)}`;
    if (fetchedFocusRef.current.has(areaKey)) return;
    fetchedFocusRef.current.add(areaKey);
    let cancelled = false;
    const box = {
      south: Math.max(19.14, selected.lat - 0.0014),
      west: Math.max(72.92, selected.lng - 0.0014),
      north: Math.min(19.31, selected.lat + 0.0014),
      east: Math.min(73.04, selected.lng + 0.0014),
    };
    void fetchOsmBuildingsInBounds({ data: box })
      .then((found) => {
        if (!cancelled && found.length > 0) addBuildings(found);
      })
      .catch(() => {
        // Silent background enhancement; manual "Load roofs here" still handles errors
      });
    return () => {
      cancelled = true;
    };
  }, [selected, addBuildings]);

  const fluxIntensity = useMemo(() => {
    const shares =
      calibration && calibration.monthlyShare.length === 12
        ? calibration.monthlyShare
        : cfg.monthlyShare;
    const maxShare = Math.max(...shares, 0.01);
    const minShare = Math.min(...shares, 0);
    const current = shares[fluxMonth] ?? shares[0] ?? 0.08;
    return Math.max(0.15, Math.min(1, (current - minShare) / Math.max(0.01, maxShare - minShare)));
  }, [calibration, cfg.monthlyShare, fluxMonth]);

  const handleMapReady = useCallback((controller: MapController) => {
    map.current = controller;
  }, []);

  const focusBuilding = useCallback(
    (b: Building) => {
      addBuildings([b]);
      setTypes((s) => new Set(s).add(b.type));
      setSelectedId(b.id);
      setMapNotice(null);
      map.current?.flyTo(b.lat, b.lng, 19);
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

  const searchGoogleThanePlaces = useCallback(
    async (
      q: string,
    ): Promise<Array<{ id: string; name: string; address: string; lat: number; lng: number }>> => {
      const textQuery = /\bthane\b/i.test(q) ? q : `${q}, Thane`;

      if (!clientPlacesBlockedRef.current && placesLib?.Place?.searchByText) {
        try {
          const { places } = await placesLib.Place.searchByText({
            textQuery,
            fields: ["id", "displayName", "formattedAddress", "location"],
            locationRestriction: {
              south: THANE_BOUNDS.south,
              west: THANE_BOUNDS.west,
              north: THANE_BOUNDS.north,
              east: THANE_BOUNDS.east,
            },
            maxResultCount: 10,
            region: "IN",
            language: "en",
          });
          const out: Array<{
            id: string;
            name: string;
            address: string;
            lat: number;
            lng: number;
          }> = [];
          for (const p of places ?? []) {
            const loc = p.location;
            const lat = typeof loc?.lat === "function" ? loc.lat() : undefined;
            const lng = typeof loc?.lng === "function" ? loc.lng() : undefined;
            const name = p.displayName?.trim();
            const address = p.formattedAddress?.trim() ?? "Thane, Maharashtra";
            if (!p.id || !name || lat === undefined || lng === undefined) continue;
            if (!isInsideThaneCity(lat, lng, address)) continue;
            out.push({ id: p.id, name, address, lat, lng });
          }
          if (out.length > 0) return out.slice(0, 6);
        } catch {
          // Latch client Places JS skip for this session and fall through to free server search
          clientPlacesBlockedRef.current = true;
        }
      }

      try {
        const res = await fetch("/api/place-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        const data = (await res.json()) as {
          status?: "ready" | "permission_denied" | "error";
          places?: Array<{ id: string; name: string; address: string; lat: number; lng: number }>;
        };
        return (data.places ?? [])
          .filter((p) => isInsideThaneCity(p.lat, p.lng, p.address))
          .slice(0, 6);
      } catch {
        return [];
      }
    },
    [placesLib],
  );

  const selectGooglePlace = useCallback(
    async (place: { id: string; name: string; address: string; lat: number; lng: number }) => {
      setQuery("");
      setSearchOpen(false);
      setLoadingArea(true);
      setMapNotice(null);
      try {
        const snapped = await lookupOsmBuildingAtPoint({
          data: {
            lat: place.lat,
            lng: place.lng,
            preferredName: place.name,
            preferredAddress: place.address,
          },
        });
        if (snapped) {
          focusBuilding({
            ...snapped,
            name: snapped.name.startsWith("Thane Roof #") ? place.name : snapped.name,
            address: place.address || snapped.address,
          });
        } else {
          map.current?.flyTo(place.lat, place.lng, 19.2);
          setMapNotice(t.googleMovedMapNotice.replace("{name}", place.name));
        }
      } catch {
        map.current?.flyTo(place.lat, place.lng, 19.2);
        setMapNotice(t.googleMovedMapNotice.replace("{name}", place.name));
      } finally {
        setLoadingArea(false);
      }
    },
    [focusBuilding, t.googleMovedMapNotice],
  );

  useEffect(() => {
    const q = query.trim();
    if (!searchOpen || q.length < 3) return;
    const seq = ++searchSeq.current;
    const timer = setTimeout(() => {
      setSearchingOsm(true);
      void Promise.all([
        searchGoogleThanePlaces(q),
        searchOsmBuildings({ data: { query: q } }).catch(() => [] as Building[]),
      ])
        .then(([gPlaces, osmFound]) => {
          if (searchSeq.current !== seq) return;
          setGoogleResults(gPlaces);
          setOsmResults(osmFound);
          if (osmFound.length > 0) addBuildings(osmFound);
        })
        .finally(() => {
          if (searchSeq.current === seq) setSearchingOsm(false);
        });
    }, 380);
    return () => clearTimeout(timer);
  }, [query, searchOpen, addBuildings, searchGoogleThanePlaces]);

  const handleOsmSearch = async () => {
    const q = query.trim();
    if (q.length < 2) return;
    setSearchOpen(true);
    if (searchingOsm) return;
    const seq = ++searchSeq.current;
    setSearchingOsm(true);
    try {
      const [gPlaces, osmFound] = await Promise.all([
        searchGoogleThanePlaces(q),
        searchOsmBuildings({ data: { query: q } }).catch(() => [] as Building[]),
      ]);
      if (searchSeq.current !== seq) return;
      setGoogleResults(gPlaces);
      setOsmResults(osmFound);
      if (osmFound.length > 0) addBuildings(osmFound);
      if (gPlaces.length > 0) {
        await selectGooglePlace(gPlaces[0]!);
      } else if (osmFound.length > 0) {
        focusBuilding(osmFound[0]!);
        setQuery("");
        setSearchOpen(false);
      }
    } catch {
      setMapNotice("Search is temporarily unavailable. Try again shortly.");
    } finally {
      if (searchSeq.current === seq) setSearchingOsm(false);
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

  const fetchedSourcesRef = useRef<Set<string>>(new Set());
  const runSolarSources = useCallback(
    async (b: Building) => {
      setSourcesLoadingId(b.id);
      const targetInp = inputsFor(b);
      try {
        const report = await fetchSolarSources({
          buildingId: b.id,
          buildingName: b.name,
          lat: b.lat,
          lng: b.lng,
          buildingType: b.type,
          tiltDeg: targetInp.roofTilt ?? 20,
          orientation: targetInp.orientation ?? "south",
          hasOsmPolygon: Boolean(b.polygon && b.polygon.length >= 3),
          osmId: b.osmId,
          footprintM2: b.footprint,
          levels: b.levels,
        });
        saveSourcesReport(b.id, report);
      } catch {
        // Non-blocking enrichment; deterministic baseline stays ready
      } finally {
        setSourcesLoadingId((cur) => (cur === b.id ? null : cur));
      }
    },
    [inputsFor, saveSourcesReport],
  );

  useEffect(() => {
    if (step !== 1 || !selected) return;
    if (sourcesMap[selected.id] || fetchedSourcesRef.current.has(selected.id)) return;
    fetchedSourcesRef.current.add(selected.id);
    void runSolarSources(selected);
  }, [step, selected, sourcesMap, runSolarSources]);

  const analyze = () => {
    const target = selected ?? visible.find((b) => !analyzed.has(b.id)) ?? visible[0];
    if (!target) return;
    if (!selected) select(target.id);
    markAnalyzed(target.id);
    void runSolarSources(target);
  };

  const clearRadarTimers = useCallback(() => {
    for (const id of radarTimersRef.current) {
      window.clearTimeout(id);
    }
    radarTimersRef.current = [];
  }, []);

  useEffect(() => clearRadarTimers, [clearRadarTimers]);

  const finishRadarTransition = useCallback(
    (seq?: number) => {
      if (seq !== undefined && radarRunSeq.current !== seq) return;
      clearRadarTimers();
      setRadarFading(true);
      const fadeId = window.setTimeout(() => {
        if (seq !== undefined && radarRunSeq.current !== seq) return;
        setRadarTransition(null);
        setRadarFading(false);
        setRadarDone(false);
      }, 480);
      radarTimersRef.current.push(fadeId);
    },
    [clearRadarTimers],
  );

  // Show the success tick for a moment before the 3D roof is revealed.
  const completeRadarTransition = useCallback(
    (seq: number) => {
      if (radarRunSeq.current !== seq) return;
      clearRadarTimers();
      setRadarDone(true);
      const holdId = window.setTimeout(() => finishRadarTransition(seq), RADAR_SUCCESS_HOLD_MS);
      radarTimersRef.current.push(holdId);
    },
    [clearRadarTimers, finishRadarTransition],
  );

  const handleOnboardingComplete = useCallback(
    ({ propertyType, building, monthlyBillInr }: OnboardingResult) => {
      try {
        window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
      } catch {
        // Ignore storage restrictions
      }
      addBuildings([building]);
      setTypes((prev) => new Set(prev).add(building.type).add(propertyType));
      setSelectedId(building.id);
      setMapNotice(null);
      map.current?.flyTo(building.lat, building.lng, 19);

      const baseInp = defaultInputs(building, cfg);
      const scenario = estimateBillScenario(
        building,
        monthlyBillInr,
        { ...baseInp, subsidy: propertyType !== "commercial" },
        cfg,
      );
      autoSizedRef.current.add(building.id);
      fetchedSourcesRef.current.add(building.id);
      patchInputs(
        building.id,
        {
          bill: monthlyBillInr,
          panels: scenario.recommendedPanels,
          subsidy: propertyType !== "commercial",
        },
        building,
      );
      markAnalyzed(building.id);
      setShowPanels(true);
      setStep(0);
      setMobileView("card");
      setShowOnboarding(false);

      clearRadarTimers();
      const seq = ++radarRunSeq.current;
      setRadarFading(false);
      setRadarDone(false);
      setRadarTransition({ building, monthlyBillInr });

      const currentRes = calc(
        building,
        { ...baseInp, bill: monthlyBillInr, panels: scenario.recommendedPanels },
        cfg,
      );
      const roofFitGeom = fitPanelsOnRoof(building, 1800, 65);
      const geomCeiling = Math.max(currentRes.maxPanels, roofFitGeom.maxFitCount);

      const sizingPromise = fetchSolarSizing({
        buildingId: building.id,
        buildingName: building.name,
        locality: lang === "mr" ? building.localityMr : building.locality,
        lat: building.lat,
        lng: building.lng,
        buildingType: building.type,
        levels: Math.max(1, building.levels ?? 3),
        footprintM2: building.footprint,
        polygonVertices: building.polygon?.length ?? 4,
        roofAxisDeg: roofFitGeom.roofAxisDeg,
        physicalMaxPanels: geomCeiling,
        panelWatt: currentRes.panelWatt,
        tariffInrPerKwh: currentRes.tariff,
        baselineMonthlyBillInr: monthlyBillInr,
        lang,
      })
        .then((result) => {
          saveSizing(building.id, result);
        })
        .catch(() => {
          // Deterministic onboarding estimate remains intact if offline/unconfigured
        });

      const sourcesPromise = runSolarSources(building);
      const minShowcasePromise = new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, 2400);
        radarTimersRef.current.push(id);
      });
      const maxCapTimer = window.setTimeout(() => {
        completeRadarTransition(seq);
      }, 60_000);
      radarTimersRef.current.push(maxCapTimer);

      void Promise.all([
        minShowcasePromise,
        Promise.allSettled([sizingPromise, sourcesPromise]),
      ]).then(() => {
        completeRadarTransition(seq);
      });
    },
    [
      addBuildings,
      cfg,
      clearRadarTimers,
      completeRadarTransition,
      lang,
      markAnalyzed,
      patchInputs,
      runSolarSources,
      saveSizing,
      setSelectedId,
      setTypes,
    ],
  );

  const handleOnboardingSkip = useCallback(() => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
    } catch {
      // Ignore storage restrictions
    }
    setShowOnboarding(false);
  }, []);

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

  const steps = [t.stepInsights, t.stepLayers, t.stepArray, t.stepAiQuotes] as const;
  const monthLabels = t.months;
  const sunshineHours = calibration?.sunshineHoursPerYear ?? cfg.peakSunHours * 365;
  const breakLabel = res ? `${t.breakEven}: ${t.year} ${res.breakEvenYear}` : "";

  return (
    <div className="min-h-screen bg-background text-foreground">
      {showOnboarding && (
        <OnboardingFlow
          onComplete={handleOnboardingComplete}
          onSkip={handleOnboardingSkip}
          searchPlaces={searchGoogleThanePlaces}
        />
      )}
      {radarTransition && (
        <AiRadarTransition
          building={radarTransition.building}
          monthlyBillInr={radarTransition.monthlyBillInr}
          lang={lang}
          t={t}
          fading={radarFading}
          done={radarDone}
          onSkip={() => finishRadarTransition()}
        />
      )}
      <SidebarNav onDashboardClick={() => setStep(0)} />

      {/* Full-bleed 3D Real Map Canvas */}
      <div className="fixed inset-0 z-0">
        <MapView
          buildings={visible}
          analyzed={analyzed}
          selectedId={selectedId}
          selectedPanelCount={res?.panels}
          mapType={mapType}
          is3d={is3d}
          heading={heading}
          showFlux={showFlux}
          showFocus={showFocus}
          showMask={showMask}
          showPanels={showPanels}
          fluxIntensity={fluxIntensity}
          hasApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
          missingKeyLabel={t.mapMissingKey}
          loadErrorLabel={t.mapLoadError}
          refererErrorLabel={t.mapRefererError}
          panelPolygons={panelFit?.panels}
          onSelect={select}
          onMapClick={(lat, lng) => void handleMapClick(lat, lng)}
          onReady={handleMapReady}
        />

        {/* Left Vertical Layer Dock (matching reference Flux / Focus / Mask / 3D / Panels rail) */}
        <div
          className={cn(
            "glass pointer-events-auto absolute left-2.5 top-[104px] z-20 flex-col items-center gap-1 rounded-2xl p-1 lg:left-20 lg:top-1/2 lg:flex lg:-translate-y-1/2 lg:gap-1.5 lg:p-1.5",
            mobileView === "card" ? "hidden" : "flex",
          )}
        >
          <LayerDockButton
            active={showFlux}
            icon={Sun}
            label={t.layerFlux}
            onClick={() => setShowFlux((v) => !v)}
          />
          <LayerDockButton
            active={showFocus}
            icon={Focus}
            label={t.layerFocus}
            onClick={() => setShowFocus((v) => !v)}
          />
          <LayerDockButton
            active={showMask}
            icon={Scan}
            label={t.layerMask}
            onClick={() => setShowMask((v) => !v)}
          />
          <LayerDockButton
            active={is3d}
            icon={Box}
            label={t.layer3d}
            onClick={() => setIs3d((v) => !v)}
          />
          <LayerDockButton
            active={false}
            icon={RotateCw}
            label={t.layerRotate}
            onClick={() => {
              setIs3d(true);
              setHeading((h) => (h + 45) % 360);
            }}
          />
          <LayerDockButton
            active={mapType === "satellite"}
            icon={Layers}
            label={t.layerSatellite}
            onClick={() => setMapType((m) => (m === "satellite" ? "roadmap" : "satellite"))}
          />
          <LayerDockButton
            active={showPanels}
            icon={LayoutGrid}
            label={t.layerPanels}
            onClick={() => setShowPanels((v) => !v)}
          />
        </div>
      </div>

      {/* Floating Guided Workspace */}
      <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between gap-2 p-2.5 pb-[76px] lg:inset-y-0 lg:left-16 lg:right-0 lg:gap-3 lg:p-4 lg:pb-4">
        {/* Top Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2 lg:flex-nowrap">
          <div className="order-1 relative min-w-0 flex-1 basis-[calc(100%-96px)] lg:order-none lg:ml-[68px] lg:max-w-[270px] lg:basis-auto xl:max-w-xs">
            <div className="glass pointer-events-auto flex h-10 items-center gap-2 rounded-full px-3.5">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={query}
                placeholder={t.search}
                aria-label={t.search}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOsmResults([]);
                  setGoogleResults([]);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleOsmSearch();
                  }
                }}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground sm:text-sm"
              />
              {searchingOsm && <Loader2 className="size-4 shrink-0 animate-spin text-primary" />}
            </div>
            {searchOpen && (
              <div className="glass sr-scrollbar pointer-events-auto absolute inset-x-0 top-11 z-30 max-h-80 overflow-y-auto rounded-2xl p-1.5">
                {query.trim().length >= 2 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleOsmSearch()}
                    className="mb-1 flex w-full items-center gap-2 rounded-xl bg-primary/15 px-3 py-2 text-left text-xs font-semibold text-primary hover:bg-primary/25"
                  >
                    <Search className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {searchingOsm ? t.searchingThane : `${t.osmSearchBtn}: "${query.trim()}"`}
                    </span>
                  </button>
                )}

                {googleResults.length > 0 && (
                  <div className="mb-1">
                    <div className="px-3 py-1 text-[10px] font-bold tracking-wider text-primary uppercase">
                      {t.googleSearchSection}
                    </div>
                    {googleResults.map((g) => (
                      <button
                        key={`gmp-${g.id}`}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void selectGooglePlace(g)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        <MapPin className="size-4 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold text-foreground">
                            {g.name}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {g.address}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {osmResults.length > 0 && (
                  <div className="mb-1">
                    <div className="px-3 py-1 text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                      {t.osmSearchSection}
                    </div>
                    {osmResults.map((b) => (
                      <button
                        key={`osm-${b.id}`}
                        type="button"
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
                  </div>
                )}

                {matches.length === 0 && osmResults.length === 0 && googleResults.length === 0 && (
                  <div className="p-3 text-xs text-muted-foreground">
                    <p className="text-sm">{searchingOsm ? t.searchingThane : t.noResults}</p>
                  </div>
                )}

                {matches.map((b) => (
                  <button
                    key={b.id}
                    type="button"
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

          <div className="order-3 glass pointer-events-auto flex h-9 max-w-full shrink-0 items-center gap-0.5 overflow-x-auto no-scrollbar rounded-full p-1 sm:h-10 sm:gap-1 lg:order-none">
            {TYPES.map((ty) => (
              <button
                key={ty}
                onClick={() => toggleType(ty)}
                aria-pressed={types.has(ty)}
                className={cn(
                  "h-7 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold text-muted-foreground transition-colors sm:h-8 sm:px-2.5 sm:text-xs xl:px-3",
                  types.has(ty) && "bg-accent text-primary",
                )}
              >
                {t[ty]}
              </button>
            ))}
          </div>

          <div className="order-4 glass pointer-events-auto flex h-9 shrink-0 items-center gap-0.5 rounded-full p-1 sm:h-10 sm:gap-1 lg:order-none">
            {(["en", "mr"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                aria-pressed={lang === l}
                className={cn(
                  "h-7 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold text-muted-foreground transition-colors sm:h-8 sm:px-2.5 sm:text-xs",
                  lang === l && "bg-primary text-primary-foreground",
                )}
              >
                {l === "en" ? "English" : "मराठी"}
              </button>
            ))}
          </div>

          <div className="order-2 pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2 lg:order-none lg:ml-auto">
            <div className="glass hidden h-10 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-xs sm:flex">
              <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" />
              <span className="text-muted-foreground">{t.total}:</span>
              <span className="font-bold text-primary tabular-nums">
                <CountUp value={(totalMwh * 1000) / 100000} digits={1} /> {t.lakhUnits}
              </span>
            </div>
            <Button
              variant="glass"
              size="pill"
              onClick={() => void handleLoadArea()}
              disabled={loadingArea}
              title={loadingArea ? t.osmLoadingArea : t.osmLoadArea}
              className="h-10 px-3"
            >
              {loadingArea ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <ScanSearch className="size-4 text-primary" />
              )}
              <span className="hidden xl:inline">
                {loadingArea ? t.osmLoadingArea : t.osmLoadArea}
              </span>
            </Button>
            <Button
              variant="glass"
              size="pill"
              onClick={() => setShowOnboarding(true)}
              title={t.onboardingSetupTrigger}
              aria-label={t.onboardingSetupTrigger}
              className="h-10 px-3"
            >
              <SlidersHorizontal className="size-4 text-primary" />
              <span className="hidden 2xl:inline">{t.onboardingSetupTrigger}</span>
            </Button>
            <Button
              variant="glass"
              size="pill"
              onClick={() => void downloadPdf()}
              title={t.pdf}
              aria-label={t.pdf}
              className="h-10 px-3"
            >
              <FileDown className="size-4" />
              <span className="hidden 2xl:inline">{t.pdf}</span>
            </Button>
          </div>
        </div>

        {mapNotice && (
          <div className="pointer-events-auto self-center rounded-full border border-border bg-card/90 px-4 py-1.5 text-xs text-warning backdrop-blur">
            {mapNotice}
          </div>
        )}

        {/* Middle Area: Right Floating Step Card with clean custom scrollbar (bottom sheet on mobile when expanded) */}
        <div className="flex min-h-0 flex-1 items-end justify-end lg:items-start">
          {res && selected && inp ? (
            <aside
              key={step}
              className={cn(
                "glass sr-scrollbar pointer-events-auto max-h-[55dvh] w-full flex-col overflow-y-auto rounded-2xl p-3.5 lg:flex lg:max-h-full lg:w-[380px] lg:p-4",
                mobileView === "card" ? "flex" : "hidden",
              )}
            >
              {/* Mobile sheet header with 1-tap Full Map return */}
              <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border/70 pb-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => setMobileView("map")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary/15 px-3 text-xs font-bold text-primary transition-colors hover:bg-primary/25"
                >
                  <MapIcon className="size-3.5" />
                  {t.mobileFullMap}
                </button>
                <span className="truncate text-[11px] font-bold tracking-wider text-muted-foreground">
                  {steps[step]} · {step + 1}/4
                </span>
              </div>
              {/* STEP 0: BUILDING INSIGHTS */}
              {step === 0 && (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-border pb-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Building2 className="size-4 shrink-0 text-primary" />
                        <h2 className="truncate text-base font-bold">{selected.name}</h2>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {lang === "mr" ? selected.localityMr : selected.locality} ·{" "}
                        {t[selected.type]}
                        {selected.osmId ? ` · OSM #${selected.osmId}` : ""}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <BuildingPhotoDialog
                          building={selected}
                          result={res}
                          title={t.photos}
                          details={t.photoDetails}
                          close={t.footer}
                          previous={t.previous}
                          next={t.next}
                          loadingLabel={t.photoLoading}
                          streetViewUnavailableLabel={t.photoStreetViewUnavailable}
                          placePhotosLabel={t.photoViewPlace}
                          streetViewLabel={t.photoViewStreet}
                          satelliteLabel={t.photoViewSatellite}
                          fallbackButtonLabel={t.photoOpenStreetViewFallback}
                          placesPermissionDeniedLabel={t.photoPlacesPermissionDenied}
                          placesEmptyLabel={t.photoPlacesEmpty}
                          openGoogleMapsLabel={t.photoOpenGoogleMaps}
                          byAuthorLabel={t.photoByAuthor}
                          buttonClassName="h-7 px-2.5 text-xs"
                        />
                        <Link
                          to="/buildings/$id"
                          params={{ id: selected.id }}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-accent/60 px-2.5 text-xs font-medium text-primary hover:bg-accent"
                        >
                          {t.viewDetails}
                          <ArrowUpRight className="size-3" />
                        </Link>
                      </div>
                    </div>
                    <Button
                      variant={analyzed.has(selected.id) ? "secondary" : "hero"}
                      size="sm"
                      onClick={analyze}
                      className="h-8 shrink-0 px-2.5 text-xs"
                    >
                      {analyzed.has(selected.id) ? (
                        <Check className="size-3.5 text-primary" />
                      ) : (
                        <Sun className="size-3.5" />
                      )}
                      {analyzed.has(selected.id) ? t.analyzed : t.analyze}
                    </Button>
                  </div>

                  {/* Item 2: Immediate Bottom-Line Money Summary on First Card */}
                  <div className="rounded-xl border border-primary/30 bg-primary/10 p-2.5">
                    <div className="mb-1.5 text-[10px] font-bold tracking-wide text-primary uppercase">
                      {t.bottomLineTitle}
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {t.estNetCost}
                        </span>
                        <b className="tabular-nums text-foreground">
                          {fmtInrCompact(res.netCost, lang)}
                        </b>
                      </div>
                      <div className="min-w-0">
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {t.monthlyBillDrop}
                        </span>
                        <b className="tabular-nums text-primary">
                          {fmtInrCompact(Math.max(0, inp.bill - res.annualSavings / 12), lang)}/mo
                        </b>
                      </div>
                      <div className="min-w-0">
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {t.freePowerAfter}
                        </span>
                        <b className="tabular-nums text-foreground">
                          {fmt(res.payback, 1)} {t.years}
                        </b>
                      </div>
                    </div>
                  </div>

                  {/* Item 3: Clarify Housing Society Common-Area Meter */}
                  {selected.type === "society" && (
                    <p className="rounded-xl border border-border bg-accent/60 px-2.5 py-2 text-[11px] leading-snug text-foreground/90">
                      {t.societyMeterBanner}
                    </p>
                  )}

                  <div className="space-y-1.5 border-b border-border pb-2.5 text-xs">
                    <InsightRow
                      icon={Sun}
                      label={t.insightSunshine}
                      value={fmt(sunshineHours)}
                      accent
                    />
                    <InsightRow
                      icon={Maximize}
                      label={t.insightRoofArea}
                      value={`${fmt(res.usableArea)} / ${fmt(res.totalRoofArea)} m²`}
                    />
                    <InsightRow
                      icon={LayoutGrid}
                      label={t.insightMaxPanels}
                      value={`${fmt(res.maxPanels)} (${fmt((res.maxPanels * res.panelWatt) / 1000, 1)} kW)`}
                    />
                    <InsightRow icon={Leaf} label={t.insightCo2} value={fmt(res.co2)} />
                  </div>

                  <div className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-primary">
                        {sizingLoadingId === selected.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="size-3.5" />
                        )}
                        {t.aiSizingTitle}
                      </span>
                      <button
                        type="button"
                        disabled={sizingLoadingId === selected.id}
                        onClick={() => void runGroqSizing(selected, true)}
                        className="rounded-md bg-primary/20 px-2 py-0.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/30 disabled:opacity-50"
                      >
                        {t.aiSizingRun}
                      </button>
                    </div>
                    {sizingLoadingId === selected.id ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">{t.aiSizingLoading}</p>
                    ) : sizing ? (
                      <div className="mt-1 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-bold text-foreground tabular-nums">
                            {t.aiSizingApplied}: {sizing.recommendedPanels} × {res.panelWatt}W (
                            {sizing.recommendedKw.toFixed(1)} kW)
                          </span>
                          {res.panels !== res.maxPanels && res.maxPanels > 0 && (
                            <button
                              type="button"
                              onClick={() => patchInputs(selected.id, { panels: res.maxPanels })}
                              className="text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                            >
                              {t.aiSizingMaxRoof} ({res.maxPanels})
                            </button>
                          )}
                        </div>
                        <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                          {sizing.reasoning}
                        </p>
                      </div>
                    ) : sizingError ? (
                      <p className="mt-1 text-[11px] text-warning">{sizingError}</p>
                    ) : null}
                  </div>

                  <label className="flex items-center justify-between gap-3 text-sm font-medium">
                    <span>{t.showPanelsOnRoof}</span>
                    <Switch checked={showPanels} onCheckedChange={setShowPanels} />
                  </label>

                  <div className="grid grid-cols-2 gap-2.5">
                    <GaugeCard
                      title={t.panelCountGauge}
                      pct={res.maxPanels > 0 ? (res.panels / res.maxPanels) * 100 : 0}
                      value={`${res.panels}/${res.maxPanels}`}
                      icon={LayoutGrid}
                      tone="lime"
                    />
                    <GaugeCard
                      title={t.energyOutputGauge}
                      pct={Math.min(100, res.billCover * 100)}
                      value={`${fmt(res.yearlyKwh)} ${t.unitsUnit}`}
                      icon={Zap}
                      tone="emerald"
                    />
                  </div>

                  <Control
                    label={t.panelCount}
                    value={`${res.panels} (${res.systemKw.toFixed(1)} kW)`}
                  >
                    <Slider
                      min={1}
                      max={Math.max(1, res.maxPanels)}
                      step={1}
                      value={[Math.min(Math.max(1, res.panels), Math.max(1, res.maxPanels))]}
                      onValueChange={([v]) => patchInputs(selected.id, { panels: v ?? null })}
                    />
                  </Control>
                </div>
              )}

              {/* STEP 1: DATA LAYERS */}
              {step === 1 && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div className="flex items-center gap-2">
                      <Layers className="size-4 text-primary" />
                      <h2 className="text-sm font-bold tracking-wide text-primary">
                        {t.stepLayers}
                      </h2>
                    </div>
                    <span className="max-w-[175px] truncate rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {selected.name}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    <label className="flex items-center justify-between gap-3 text-sm font-medium">
                      <span>{t.maskRoofToggle}</span>
                      <Switch checked={showMask} onCheckedChange={setShowMask} />
                    </label>
                    <label className="flex items-center justify-between gap-3 text-sm font-medium">
                      <span>{t.layerFlux}</span>
                      <Switch checked={showFlux} onCheckedChange={setShowFlux} />
                    </label>
                    <label className="flex items-center justify-between gap-3 text-sm font-medium">
                      <span>{t.layer3d}</span>
                      <Switch checked={is3d} onCheckedChange={setIs3d} />
                    </label>
                  </div>

                  <div className="rounded-xl border border-border bg-background/45 p-3">
                    <Control
                      label={t.solarFluxLabel}
                      value={`${monthLabels[fluxMonth] ?? ""} · ${fmt(res.monthly[fluxMonth] ?? 0)} ${t.unitsUnit}`}
                    >
                      <Slider
                        min={0}
                        max={11}
                        step={1}
                        value={[fluxMonth]}
                        onValueChange={([v]) => setFluxMonth(v ?? 2)}
                      />
                    </Control>
                    <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground">
                      <span>{monthLabels[0]}</span>
                      <span>{monthLabels[4]}</span>
                      <span>{monthLabels[6]}</span>
                      <span>{monthLabels[11]}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Control
                      label={t.orientation}
                      value={
                        t[
                          inp.orientation === "east-west"
                            ? "eastWest"
                            : (inp.orientation ?? "south")
                        ]
                      }
                    >
                      <select
                        value={inp.orientation ?? "south"}
                        onChange={(e) =>
                          patchInputs(selected.id, {
                            orientation: e.target.value as "south" | "east-west" | "north",
                          })
                        }
                        className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs"
                      >
                        <option value="south">{t.south}</option>
                        <option value="east-west">{t.eastWest}</option>
                        <option value="north">{t.north}</option>
                      </select>
                    </Control>

                    <Control label={t.tilt} value={`${inp.roofTilt ?? 20}°`}>
                      <div className="pt-2">
                        <Slider
                          min={0}
                          max={45}
                          step={1}
                          value={[inp.roofTilt ?? 20]}
                          onValueChange={([v]) => patchInputs(selected.id, { roofTilt: v ?? 20 })}
                        />
                      </div>
                    </Control>
                  </div>

                  <div className="rounded-xl border border-border bg-background/45 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">{t.gridFitLabel}</span>
                      <span className="font-bold text-primary tabular-nums">
                        {panelFit?.fittedCount ?? res.panels} ({panelFit?.rows ?? 0}×
                        {panelFit?.cols ?? 0})
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {t.roofAxisLabel}: {panelFit?.roofAxisDeg ?? 0}° · {t.panelSpecLabel}
                    </p>
                  </div>

                  <BuildingDetailsCard
                    building={selected}
                    result={res}
                    className="border-border/70 bg-background/40 p-3"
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

                  <div className="rounded-xl border border-border bg-background/45 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                        {sourcesLoadingId === selected.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Globe className="size-3.5" />
                        )}
                        {t.dataSourcesTitle}
                      </span>
                      <button
                        type="button"
                        disabled={sourcesLoadingId === selected.id}
                        onClick={() => void runSolarSources(selected)}
                        className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-foreground hover:text-primary disabled:opacity-50"
                      >
                        {sourcesLoadingId === selected.id ? "…" : t.analyze}
                      </button>
                    </div>
                    {sourcesLoadingId === selected.id && !sourcesReport ? (
                      <p className="mt-1.5 text-[11px] text-muted-foreground">
                        {t.analyzingSources}
                      </p>
                    ) : sourcesReport ? (
                      <div className="mt-2 space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                          <div className="rounded-lg border border-border/70 bg-background/50 px-2 py-1">
                            <span className="block text-[10px] text-muted-foreground">
                              {t.terrainElevationLabel}
                            </span>
                            <b className="tabular-nums text-foreground">
                              {sourcesReport.terrainElevationM !== null
                                ? `${sourcesReport.terrainElevationM} m ASL`
                                : "—"}
                            </b>
                          </div>
                          <div className="rounded-lg border border-border/70 bg-background/50 px-2 py-1">
                            <span className="block text-[10px] text-muted-foreground">
                              {t.horizonShadowLabel}
                            </span>
                            <b className="tabular-nums text-foreground">
                              {(sourcesReport.horizonShadePct ?? 0).toFixed(1)}% /{" "}
                              {(sourcesReport.neighborShadePct ?? 0).toFixed(1)}%
                            </b>
                          </div>
                        </div>
                        {sourcesReport.dsmGrid && (
                          <DsmTerrainPreview
                            grid={sourcesReport.dsmGrid}
                            label={t.dsmReliefLabel}
                            surfaceM={sourcesReport.dsmSurfaceM}
                            groundM={sourcesReport.dsmGroundM}
                            reliefM={sourcesReport.dsmReliefM}
                          />
                        )}
                        <details className="rounded-lg border border-border/60 bg-background/40 px-2 py-1.5">
                          <summary className="cursor-pointer select-none text-[10px] font-semibold text-muted-foreground hover:text-foreground">
                            {t.technicalProofToggle}
                          </summary>
                          <div className="mt-1.5 space-y-1">
                            {sourcesReport.providers.slice(0, 4).map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2 text-[10px]"
                              >
                                <span className="truncate text-muted-foreground">{p.name}</span>
                                <span
                                  className={cn(
                                    "shrink-0 rounded px-1.5 py-0.5 font-semibold",
                                    p.status === "measured"
                                      ? "bg-primary/15 text-primary"
                                      : p.status === "modelled"
                                        ? "bg-amber-500/15 text-amber-300"
                                        : "bg-muted text-muted-foreground",
                                  )}
                                >
                                  {p.status === "measured"
                                    ? t.sourceMeasured
                                    : p.status === "modelled"
                                      ? t.sourceModelled
                                      : t.sourceUnavailable}
                                </span>
                              </div>
                            ))}
                          </div>
                        </details>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              {/* STEP 2: CREATE SOLAR ARRAY */}
              {step === 2 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div className="flex items-center gap-2">
                      <LayoutGrid className="size-4 text-primary" />
                      <h2 className="text-sm font-bold tracking-wide text-primary">
                        {t.stepArray}
                      </h2>
                    </div>
                    <span className="max-w-[165px] truncate rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                      {selected.name} · {res.systemKw.toFixed(1)} kW
                    </span>
                  </div>

                  <Control label={t.bill} value={`₹${fmt(inp.bill)}`}>
                    <Slider
                      min={500}
                      max={Math.max(selected.bill * 2, 10000)}
                      step={selected.bill > 20000 ? 1000 : 100}
                      value={[inp.bill]}
                      onValueChange={([v]) => patchInputs(selected.id, { bill: v ?? inp.bill })}
                    />
                  </Control>

                  <div className="grid grid-cols-2 gap-3">
                    <Control label={t.roofPct} value={`${inp.roofPct}%`}>
                      <div className="pt-2">
                        <Slider
                          min={10}
                          max={90}
                          step={5}
                          value={[inp.roofPct]}
                          onValueChange={([v]) =>
                            patchInputs(selected.id, { roofPct: v ?? inp.roofPct, panels: null })
                          }
                        />
                      </div>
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
                        className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs"
                      >
                        {PANEL_WATT_OPTIONS.map((watt) => (
                          <option key={watt} value={watt}>
                            {watt} W
                          </option>
                        ))}
                      </select>
                    </Control>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <label className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-2.5 py-1.5">
                      <span className="truncate">{t.subsidy}</span>
                      <Switch
                        checked={inp.subsidy}
                        onCheckedChange={(v) => patchInputs(selected.id, { subsidy: v })}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-2.5 py-1.5">
                      <span className="truncate">{t.netMetering}</span>
                      <Switch
                        checked={inp.netMetering ?? cfg.netMeteringDefault}
                        onCheckedChange={(v) => patchInputs(selected.id, { netMetering: v })}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Stat
                      icon={Wallet}
                      label={t.annualSavings}
                      value={fmtInrCompact(res.annualSavings, lang)}
                    />
                    <Stat
                      icon={Clock}
                      label={t.payback}
                      value={`${fmt(res.payback, 1)} ${t.years}`}
                    />
                    <Stat
                      icon={PiggyBank}
                      label={t.netCost}
                      value={fmtInrCompact(res.netCost, lang)}
                    />
                    <Stat
                      icon={TrendingUp}
                      label={t.net25}
                      value={fmtInrCompact(res.cumulative[25] ?? 0, lang)}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl bg-accent px-3 py-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      <BarChart3
                        className={cn(
                          "size-4",
                          res.billCover > 1 ? "text-warning" : "text-primary",
                        )}
                      />
                      <span className="font-bold tabular-nums">
                        <CountUp value={res.billCover * 100} />%
                      </span>
                      <span className="text-muted-foreground">{t.billCover}</span>
                    </div>
                    {res.subsidy > 0 && (
                      <span className="text-[11px] font-semibold text-primary tabular-nums">
                        −{fmtInrCompact(res.subsidy, lang)}
                      </span>
                    )}
                  </div>

                  {res.oversized && (
                    <p className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                      {t.oversizedWarning}
                    </p>
                  )}

                  {/* Compact Tabbed Chart / Panel Grid / Formula Box (Zero Scroll) */}
                  <div className="space-y-2">
                    <div className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-background/50 p-1 text-[11px] font-semibold">
                      {(
                        [
                          ["monthly", t.tabMonthly],
                          ["savings", t.tabSavings],
                          ["layout", t.tabLayout],
                          ["math", t.tabMath],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setArrayTab(id)}
                          className={cn(
                            "rounded-lg px-2 py-1 transition-colors",
                            arrayTab === id
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {arrayTab === "monthly" && (
                      <div className="rounded-xl border border-border bg-background/45 p-2.5">
                        <div className="h-28">
                          <MonthlyBars values={res.monthly} labels={monthLabels} />
                        </div>
                      </div>
                    )}
                    {arrayTab === "savings" && (
                      <div className="rounded-xl border border-border bg-background/45 p-2.5">
                        <div className="h-28">
                          <SavingsArea
                            values={res.cumulative}
                            breakEven={res.breakEvenYear}
                            label={breakLabel}
                          />
                        </div>
                      </div>
                    )}
                    {arrayTab === "layout" && (
                      <PanelLayoutPreview
                        count={res.panels}
                        label={t.panelLayout}
                        className="border-border/70 bg-background/40 p-3"
                      />
                    )}
                    {arrayTab === "math" && (
                      <div className="rounded-xl border border-border bg-background/45 p-3 text-xs">
                        <div className="mb-1.5 font-semibold text-primary">{t.howCalculated}</div>
                        <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
                          <li>
                            {t.assumptionArea}: {res.totalRoofArea.toFixed(1)} m² ×{" "}
                            {res.usablePercent}%
                          </li>
                          <li>
                            {t.assumptionPanel}: {res.panelWatt} W, ~{res.effectivePitchM2} m²/panel
                          </li>
                          <li>
                            {t.assumptionSun}: {fmt(res.effectiveIrradiance)} ×{" "}
                            {res.effectivePr.toFixed(2)} PR × {res.orientationFactor} orient
                          </li>
                          <li>
                            {t.assumptionTariff}: ₹{res.tariff}/kWh
                          </li>
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 3: AI ADVISOR, EMI & INSTALLER QUOTES */}
              {step === 3 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="size-4 text-primary" />
                      <h2 className="text-sm font-bold tracking-wide text-primary">
                        {t.stepAiQuotes}
                      </h2>
                    </div>
                    <span className="max-w-[160px] truncate rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                      {selected.name}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-background/50 p-1 text-xs font-semibold">
                    {(
                      [
                        ["ai", t.tabAi],
                        ["calc", t.tabBillCalc],
                        ["quote", t.tabQuotes],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setStep3Tab(id)}
                        className={cn(
                          "rounded-lg px-2 py-1.5 transition-colors",
                          step3Tab === id
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {step3Tab === "ai" && (
                    <SolarAdvisor
                      building={selected}
                      inputs={inp}
                      result={res}
                      panelFit={panelFit}
                      variant="card"
                      compact
                      className="border-border/70 bg-background/45 p-3.5"
                    />
                  )}

                  {step3Tab === "calc" && (
                    <AiBillCalculator
                      building={selected}
                      inputs={inp}
                      cfg={cfg}
                      calibration={calibration ?? undefined}
                      lang={lang}
                      onApplyBill={(amt) => patchInputs(selected.id, { bill: amt, panels: null })}
                      labels={{
                        title: t.billCalcTitle,
                        subtitle: t.billCalcSubtitle,
                        currentBillLabel: t.currentBillLabel,
                        billAfterSolar: t.billAfterSolar,
                        monthlySavings: t.monthlySavings,
                        annualSavings: t.annualSavingsCalc,
                        recommendedSolar: t.recommendedSolarLabel,
                        netAfterSubsidy: t.netAfterSubsidy,
                        paybackAnd25Yr: t.paybackAnd25Yr,
                        askAiBtn: t.billCalcBtn,
                        loadingLabel: t.billCalcLoading,
                        applyLabel: t.billCalcApply,
                        appliedLabel: t.billCalcApplied,
                        aiVerdictTitle: t.billCalcAiVerdict,
                        roofCapNote: t.billCalcRoofCapNote,
                        unitsTemplate: t.billCalcUnitsPerMonth,
                        yearsUnit: t.years,
                        panelsUnit: t.panels,
                        aiErrorLabel: t.aiError,
                      }}
                      className="border-border/70 bg-background/40"
                    />
                  )}

                  {step3Tab === "quote" && (
                    <InstallerQuoteForm
                      building={selected}
                      title={t.installerQuotes}
                      nameLabel={t.yourName}
                      phoneLabel={t.phone}
                      emailLabel={t.email}
                      messageLabel={t.message}
                      submitLabel={t.submit}
                      successLabel={t.quoteSuccess}
                      className="border-border/70 bg-background/40"
                    />
                  )}
                </div>
              )}
            </aside>
          ) : (
            <div
              className={cn(
                "glass pointer-events-auto rounded-2xl p-4 text-sm text-muted-foreground lg:block",
                mobileView === "card" ? "block" : "hidden",
              )}
            >
              {t.pick}
            </div>
          )}
        </div>

        {/* Mobile Full-Map Controls + Compact Peek Card (< lg when map is active) */}
        {mobileView === "map" && (
          <div className="flex shrink-0 flex-col gap-2 lg:hidden">
            <div className="pointer-events-auto flex items-center justify-end gap-1.5 self-end">
              <button
                type="button"
                onClick={() => map.current?.zoomIn()}
                title={t.zoomIn}
                aria-label={t.zoomIn}
                className="glass grid size-9 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Plus className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => map.current?.zoomOut()}
                title={t.zoomOut}
                aria-label={t.zoomOut}
                className="glass grid size-9 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                onClick={fullscreen}
                title={t.fullscreen}
                aria-label={t.fullscreen}
                className="glass grid size-9 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Maximize className="size-4" />
              </button>
            </div>

            {res && selected ? (
              <div className="glass pointer-events-auto flex w-full items-center justify-between gap-2.5 rounded-2xl border-primary/35 px-3 py-2.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => setMobileView("card")}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <Building2 className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate text-sm font-bold text-foreground">
                      {selected.name}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>
                      {res.panels} {t.panels}
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-foreground">
                      {fmtInrCompact(res.netCost, lang)}
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-primary">
                      −{fmtInrCompact(Math.round(res.annualSavings / 12), lang)}/mo
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileView("card")}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-xs font-bold text-primary-foreground shadow-sm"
                >
                  {t.mobileShowCard}
                  <ChevronUp className="size-3.5" />
                </button>
              </div>
            ) : (
              <div className="glass pointer-events-auto rounded-2xl px-3.5 py-2.5 text-xs text-muted-foreground">
                {t.pick}
              </div>
            )}
          </div>
        )}

        {/* Bottom Dock: Guided Hint Popover + Next/Back Step Pill + Map Zoom/Hints Controls */}
        <div
          className={cn(
            "shrink-0 flex-col items-center gap-2 lg:relative lg:flex",
            mobileView === "card" ? "flex" : "hidden",
          )}
        >
          {showHints && (
            <div className="glass pointer-events-auto hidden max-w-md rounded-2xl border-primary/35 px-4 py-3 text-xs shadow-xl lg:block">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-primary">
                  <Sparkles className="size-3.5" />
                  {t.hintTitles[step]}
                </span>
                <button
                  type="button"
                  onClick={() => setShowHints(false)}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  ×
                </button>
              </div>
              <p className="mt-1 leading-relaxed text-muted-foreground">{t.hintBodies[step]}</p>
            </div>
          )}

          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            {/* Bottom-Left Solar Heat Scale Legend */}
            <div className="hidden lg:flex lg:w-44 lg:items-center">
              {showFlux && (
                <div className="glass pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1.5 text-[10px] font-semibold">
                  <span className="text-muted-foreground">{t.heatLow}</span>
                  <span
                    aria-hidden="true"
                    className="h-2 w-16 rounded-full border border-border bg-gradient-to-r from-background to-sun"
                  />
                  <span className="text-sun">{t.heatHigh}</span>
                </div>
              )}
            </div>

            {/* Center Back / Next Guided Pill */}
            <div className="glass pointer-events-auto mx-auto flex h-12 items-center gap-2 rounded-full border-primary/40 px-2 shadow-xl">
              <button
                type="button"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1) as 0 | 1 | 2 | 3)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-3 text-xs font-semibold text-foreground transition-colors hover:bg-primary/20 hover:text-primary disabled:opacity-40"
              >
                <ArrowLeft className="size-3.5" />
                {t.stepBack}
              </button>

              <div className="flex flex-col items-center px-2 sm:px-4">
                <span className="whitespace-nowrap text-[11px] font-extrabold tracking-wider text-primary">
                  {steps[step]}
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  {steps.map((label, idx) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={label}
                      onClick={() => setStep(idx as 0 | 1 | 2 | 3)}
                      className={cn(
                        "h-1.5 rounded-full transition-all",
                        idx === step
                          ? "w-5 bg-primary"
                          : "w-1.5 bg-muted-foreground/40 hover:bg-muted-foreground",
                      )}
                    />
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={step === 3}
                onClick={() => setStep((s) => Math.min(3, s + 1) as 0 | 1 | 2 | 3)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {t.stepNext}
                <ArrowRight className="size-3.5" />
              </button>
            </div>

            {/* Bottom-Right Compact Controls + Show Hints Switch (desktop; mobile uses map view buttons) */}
            <div className="pointer-events-auto hidden items-center gap-1.5 lg:flex">
              <label className="glass flex h-10 cursor-pointer items-center gap-2 rounded-full px-3 text-xs font-medium">
                <HelpCircle className="size-3.5 text-primary" />
                <span className="whitespace-nowrap">{t.showHints}</span>
                <Switch checked={showHints} onCheckedChange={setShowHints} />
              </label>
              <button
                type="button"
                onClick={() => map.current?.zoomIn()}
                title={t.zoomIn}
                aria-label={t.zoomIn}
                className="glass grid size-10 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Plus className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => map.current?.zoomOut()}
                title={t.zoomOut}
                aria-label={t.zoomOut}
                className="glass grid size-10 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                onClick={fullscreen}
                title={t.fullscreen}
                aria-label={t.fullscreen}
                className="glass grid size-10 place-items-center rounded-xl transition-colors hover:text-primary"
              >
                <Maximize className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function LayerDockButton({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: typeof Sun;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={label}
      className={cn(
        "flex w-9 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9px] font-semibold transition-colors lg:w-12 lg:gap-1 lg:py-2 lg:text-[10px]",
        active
          ? "bg-primary/20 text-primary ring-1 ring-primary/40"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="size-3.5 lg:size-4" />
      <span className="leading-none">{label}</span>
    </button>
  );
}

function InsightRow({
  icon: Icon,
  label,
  value,
  accent,
}: {
  icon: typeof Sun;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon
          className={cn("size-3.5 shrink-0", accent ? "text-primary" : "text-muted-foreground")}
        />
        <span className="truncate">{label}</span>
      </span>
      <span className="font-bold tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function GaugeCard({
  title,
  pct,
  value,
  icon: Icon,
  tone,
}: {
  title: string;
  pct: number;
  value: string;
  icon: typeof Sun;
  tone: "lime" | "emerald";
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center rounded-xl border border-border bg-background/45 p-3 text-center">
      <span className="text-[11px] font-medium text-muted-foreground">{title}</span>
      <div className="relative my-2 grid size-16 place-items-center">
        <svg width={64} height={64} className="-rotate-90">
          <circle cx={32} cy={32} r={r} fill="none" strokeWidth={4} className="stroke-border" />
          <circle
            cx={32}
            cy={32}
            r={r}
            fill="none"
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - clamped / 100)}
            className={cn(
              "transition-[stroke-dashoffset] duration-700 ease-out",
              tone === "lime" ? "stroke-primary" : "stroke-foreground",
            )}
          />
        </svg>
        <Icon
          className={cn("absolute size-4", tone === "lime" ? "text-primary" : "text-foreground")}
        />
      </div>
      <span className="text-xs font-extrabold tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Sun; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-background/45 p-2.5">
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Icon className="size-3" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-sm font-bold tabular-nums text-foreground">{value}</div>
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
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-bold tabular-nums text-primary">{value}</span>
      </div>
      {children}
    </div>
  );
}
