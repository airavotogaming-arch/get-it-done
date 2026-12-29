import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { APIProvider, useMapsLibrary } from "@vis.gl/react-google-maps";
import {
  ArrowUpRight,
  BarChart3,
  Box,
  Building2,
  Check,
  FileDown,
  Globe,
  Layers,
  LayoutGrid,
  Loader2,
  Map as MapIcon,
  MapPin,
  MessageSquareText,
  Minus,
  PenTool,
  Pencil,
  Plus,
  RotateCw,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import { Icon3d, type Icon3dName } from "./Icon3d";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { fmt, fmtInrCompact } from "@/lib/i18n";
import { fetchSolarSizing, fetchSolarSources, segmentRoofWithSam2 } from "@/lib/ai";
import { fetchOsmBuildingsInBounds, lookupOsmBuildingAtPoint, searchOsmBuildings } from "@/lib/osm";
import {
  INDIA_BOUNDS,
  calc,
  createPinnedThaneBuilding,
  defaultInputs,
  estimateBillScenario,
  fitPanelsOnRoof,
  isInsideIndia,
  PANEL_WATT_OPTIONS,
  polygonAreaM2,
  type Building,
  type BuildingType,
} from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import MapView, { type MapController } from "./MapView";
import { AiRadarTransition } from "./LoadingHud";
import { OnboardingFlow, type OnboardingResult } from "./OnboardingFlow";
import { SidebarNav } from "./SidebarNav";
import { SolarAdvisor } from "./SolarAdvisor";
import { RoiCalculatorCard } from "./RoiCalculatorCard";
import { MapRoofPopupCard } from "./MapRoofPopupCard";
import { VoiceMicButton, speechErrorMessage } from "./VoiceMicButton";
import { useSpeechRecognition } from "@/lib/use-speech-recognition";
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
    updateBuildingFootprint,
    updateBuildingPolygon,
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

  const [panelTab, setPanelTab] = useState<"chat" | "info" | "panels" | "layers">("chat");
  const [pendingAdvisorPrompt, setPendingAdvisorPrompt] = useState<string | null>(null);
  const [arrayTab, setArrayTab] = useState<"monthly" | "savings" | "layout" | "math">("monthly");
  const [mapType, setMapType] = useState<"satellite" | "roadmap">("satellite");
  const [is3d, setIs3d] = useState(true);
  const [heading, setHeading] = useState(25);
  const [showFlux, setShowFlux] = useState(false);
  const [showMask, setShowMask] = useState(true);
  const [showPanels, setShowPanels] = useState(false);
  const [fluxMonth, setFluxMonth] = useState(2); // March peak default
  const [sizingLoadingId, setSizingLoadingId] = useState<string | null>(null);
  const [sizingError, setSizingError] = useState<string | null>(null);
  const [sourcesLoadingId, setSourcesLoadingId] = useState<string | null>(null);
  const [sourcesErrorId, setSourcesErrorId] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchSpeech = useSpeechRecognition({
    lang,
    maxLength: 140,
    onTranscript: (text) => {
      setQuery(text);
      setOsmResults([]);
      setGoogleResults([]);
      setSearchOpen(true);
    },
  });
  const [osmResults, setOsmResults] = useState<Building[]>([]);
  const [googleResults, setGoogleResults] = useState<
    Array<{ id: string; name: string; address: string; lat: number; lng: number }>
  >([]);
  const [searchingOsm, setSearchingOsm] = useState(false);
  const [loadingArea, setLoadingArea] = useState(false);
  const [samLoading, setSamLoading] = useState(false);
  const [samNotice, setSamNotice] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const [editCornersMode, setEditCornersMode] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"panel" | "map">("panel");
  const [popupOpen, setPopupOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("setup") === "1") {
        setShowOnboarding(true);
        params.delete("setup");
        const nextSearch = params.toString();
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`,
        );
      }
    } catch {
      // Ignore URL access errors
    }
  }, []);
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
    setSizingError(null);
    setSourcesErrorId(null);
  }, [selectedId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      map.current?.resize();
    }, 60);
    return () => window.clearTimeout(id);
  }, [mobilePane]);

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
      south: Math.max(INDIA_BOUNDS.south, selected.lat - 0.0014),
      west: Math.max(INDIA_BOUNDS.west, selected.lng - 0.0014),
      north: Math.min(INDIA_BOUNDS.north, selected.lat + 0.0014),
      east: Math.min(INDIA_BOUNDS.east, selected.lng + 0.0014),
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
      setPopupOpen(true);
      setMapNotice(null);
      map.current?.flyTo(b.lat, b.lng, b.footprint < 500 ? 20 : 19);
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
      if (!clientPlacesBlockedRef.current && placesLib?.Place?.searchByText) {
        try {
          const { places } = await placesLib.Place.searchByText({
            textQuery: q,
            fields: ["id", "displayName", "formattedAddress", "location"],
            locationRestriction: {
              south: INDIA_BOUNDS.south,
              west: INDIA_BOUNDS.west,
              north: INDIA_BOUNDS.north,
              east: INDIA_BOUNDS.east,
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
            const address = p.formattedAddress?.trim() ?? "India";
            if (!p.id || !name || lat === undefined || lng === undefined) continue;
            if (!isInsideIndia(lat, lng)) continue;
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
        return (data.places ?? []).filter((p) => isInsideIndia(p.lat, p.lng)).slice(0, 6);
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
            name:
              snapped.name.startsWith("Solar Roof #") || snapped.name.startsWith("Thane Roof #")
                ? place.name
                : snapped.name,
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
      if (drawMode) {
        setDrawPoints((prev) => [...prev, [lat, lng]]);
        return;
      }
      setLoadingArea(true);
      setMapNotice(null);
      try {
        const found = await lookupOsmBuildingAtPoint({ data: { lat, lng, strict: true } });
        if (found) {
          focusBuilding(found);
        } else if (isInsideIndia(lat, lng)) {
          const pin = createPinnedThaneBuilding({
            lat,
            lng,
            name: t.customPinName,
            address: "India",
            type: "residential",
          });
          focusBuilding(pin);
          setPanelTab("info");
          setMapNotice(t.customPinNotice);
        } else {
          setMapNotice(t.osmNoBuildingAtPoint);
        }
      } catch {
        setMapNotice("Building lookup failed. Please try another point.");
      } finally {
        setLoadingArea(false);
      }
    },
    [drawMode, focusBuilding, t.customPinName, t.customPinNotice, t.osmNoBuildingAtPoint],
  );

  const startDrawShape = useCallback(() => {
    setEditCornersMode(false);
    setDrawPoints([]);
    setDrawMode(true);
    setPopupOpen(false);
    setIs3d(false);
    setMapNotice(t.drawRoofHint);
  }, [t.drawRoofHint]);

  const cancelDrawShape = useCallback(() => {
    setDrawMode(false);
    setDrawPoints([]);
    setMapNotice(null);
  }, []);

  const finishDrawShape = useCallback(() => {
    if (drawPoints.length < 3) return;
    const area = Math.round(Math.max(15, Math.min(20000, polygonAreaM2(drawPoints))));
    if (selected) {
      updateBuildingPolygon(selected.id, drawPoints);
      setPopupOpen(true);
    } else {
      const avgLat = drawPoints.reduce((s, p) => s + p[0], 0) / drawPoints.length;
      const avgLng = drawPoints.reduce((s, p) => s + p[1], 0) / drawPoints.length;
      const pin = createPinnedThaneBuilding({
        lat: avgLat,
        lng: avgLng,
        name: t.customPinName,
        address: "India",
        type: "society",
      });
      addBuildings([pin]);
      updateBuildingPolygon(pin.id, drawPoints);
      setSelectedId(pin.id);
      setPopupOpen(true);
    }
    setDrawMode(false);
    setDrawPoints([]);
    setEditCornersMode(true);
    const msg = t.drawRoofSaved.replace("{area}", String(area));
    setSamNotice(msg);
    setMapNotice(msg);
  }, [
    addBuildings,
    drawPoints,
    selected,
    setSelectedId,
    t.customPinName,
    t.drawRoofSaved,
    updateBuildingPolygon,
  ]);

  useEffect(() => {
    if (!drawMode) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        cancelDrawShape();
      } else if (ev.key === "Enter" && drawPoints.length >= 3) {
        finishDrawShape();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawMode, drawPoints.length, cancelDrawShape, finishDrawShape]);

  const handleSamDetectRoof = useCallback(
    async (b: Building) => {
      if (samLoading) return;
      setSamLoading(true);
      setSamNotice(null);
      try {
        const res = await segmentRoofWithSam2({ lat: b.lat, lng: b.lng, zoom: 19 });
        updateBuildingPolygon(b.id, res.polygon);
        setEditCornersMode(true);
        const template = res.source === "auto-edge" ? t.samAutoEdgeNotice : t.samDetectedNotice;
        const msg = template.replace("{area}", String(Math.round(res.footprintM2)));
        setSamNotice(msg);
        setMapNotice(msg);
      } catch (err) {
        const code = err instanceof Error ? err.message : "";
        if (code === "FAL_BALANCE_EMPTY") {
          setSamNotice(t.samBalanceEmpty);
        } else if (code === "FAL_NOT_CONFIGURED") {
          setSamNotice(t.samNotConfigured);
        } else if (code === "SAM2_NO_ROOF_FOUND" || code === "SAM2_NO_MASK") {
          setSamNotice(t.samNoMask);
        } else {
          setSamNotice(t.samFailed);
        }
      } finally {
        setSamLoading(false);
      }
    },
    [
      samLoading,
      updateBuildingPolygon,
      t.samAutoEdgeNotice,
      t.samBalanceEmpty,
      t.samDetectedNotice,
      t.samFailed,
      t.samNoMask,
      t.samNotConfigured,
    ],
  );

  const fetchedSourcesRef = useRef<Set<string>>(new Set());
  const runSolarSources = useCallback(
    async (b: Building) => {
      setSourcesLoadingId(b.id);
      setSourcesErrorId((cur) => (cur === b.id ? null : cur));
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
        setSourcesErrorId(b.id);
      } finally {
        setSourcesLoadingId((cur) => (cur === b.id ? null : cur));
      }
    },
    [inputsFor, saveSourcesReport],
  );

  useEffect(() => {
    if (panelTab !== "layers" || !selected) return;
    if (sourcesMap[selected.id] || fetchedSourcesRef.current.has(selected.id)) return;
    fetchedSourcesRef.current.add(selected.id);
    void runSolarSources(selected);
  }, [panelTab, selected, sourcesMap, runSolarSources]);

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
      setPanelTab("info");
      setMobilePane("panel");
      setPopupOpen(true);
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

  const BILL_PRESETS = [2500, 5000, 7900, 9000] as const;
  const monthLabels = t.months;
  const sunshineHours = calibration?.sunshineHoursPerYear ?? cfg.peakSunHours * 365;
  const breakLabel = res ? `${t.breakEven}: ${t.year} ${res.breakEvenYear}` : "";
  const activeTypeIcon = (ty: BuildingType): Icon3dName =>
    ty === "commercial" ? "shop" : ty === "society" ? "society" : "home";
  const panelTabs = [
    { id: "chat", label: t.panelTabChat, icon: MessageSquareText },
    { id: "info", label: t.panelTabInfo, icon: Building2 },
    { id: "panels", label: t.panelTabPanels, icon: Wallet },
    { id: "layers", label: t.panelTabLayers, icon: Layers },
  ] as const;

  const panelBorderBtn = (active: boolean) =>
    cn(
      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors",
      active
        ? "bg-[#d4f56a] text-[#0c0d0c]"
        : "text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-100",
    );

  return (
    <div className="min-h-screen bg-[#0c0d0c] text-neutral-100">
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

      <SidebarNav
        showLangToggle
        hideMobile={mobilePane === "panel" && panelTab === "chat"}
        onQuickSetupClick={() => setShowOnboarding(true)}
        onDashboardClick={() => {
          setPanelTab("chat");
          setMobilePane("panel");
        }}
      />

      {/* Unified Left AI Chat & Info Panel (single main frame) */}
      <aside
        aria-label={t.aiAdvisor}
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex w-full flex-col border-r border-white/[0.08] bg-[#0d0e0d] text-neutral-100 lg:left-14 lg:flex lg:w-[420px] xl:w-[460px]",
          mobilePane === "panel" ? "flex" : "hidden lg:flex",
        )}
      >
        {/* Top Compact Navigation Tabs */}
        <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.08] bg-[#0c0d0c] px-2.5 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
            {panelTabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={panelTab === id}
                onClick={() => setPanelTab(id)}
                className={panelBorderBtn(panelTab === id)}
              >
                <Icon className="size-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMobilePane("map")}
            aria-label={t.mobileFullMap}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#161916] px-2.5 text-[11px] font-semibold text-[#d4f56a] hover:bg-[#1e221e] lg:hidden"
          >
            <MapIcon className="size-3.5" />
            <span>{t.mobileFullMap}</span>
          </button>
        </div>

        {/* Tab: Minimal AI Chat (default primary frame) */}
        {panelTab === "chat" && (
          <SolarAdvisor
            building={selected}
            inputs={inp}
            result={res}
            panelFit={panelFit}
            variant="full"
            onSelectPlace={focusBuilding}
            onMapControl={(cmd) => {
              if (cmd.type === "focus_active_roof" && selected) {
                setPopupOpen(true);
                setMapNotice(null);
                map.current?.flyTo(selected.lat, selected.lng, selected.footprint < 500 ? 20 : 19);
              } else if (cmd.type === "zoom_in") {
                map.current?.zoomIn();
              } else if (cmd.type === "zoom_out") {
                map.current?.zoomOut();
              } else if (cmd.type === "set_3d") {
                setIs3d(cmd.enabled);
              } else if (cmd.type === "set_map_type") {
                setMapType(cmd.mapType === "roadmap" ? "roadmap" : "satellite");
              } else if (cmd.type === "auto_mark_roof" && selected) {
                void handleSamDetectRoof(selected);
              }
            }}
            initialPrompt={pendingAdvisorPrompt}
            onInitialPromptConsumed={() => setPendingAdvisorPrompt(null)}
          />
        )}

        {/* Tab: Roof Info */}
        {panelTab === "info" && (
          <div className="sr-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 pb-20 lg:pb-4">
            {/* Search & Filters */}
            <div className="relative">
              <div className="flex h-10 items-center gap-2 rounded-xl border border-white/[0.09] bg-[#141614] px-3 focus-within:border-[#d4f56a]/50">
                <Search className="size-4 shrink-0 text-neutral-500" />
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
                  className="w-full bg-transparent text-xs text-neutral-100 outline-none placeholder:text-neutral-500 sm:text-sm"
                />
                {searchingOsm && (
                  <Loader2 className="size-4 shrink-0 animate-spin text-[#d4f56a]" />
                )}
                <VoiceMicButton
                  listening={searchSpeech.listening}
                  supported={searchSpeech.supported}
                  t={t}
                  onClick={() => searchSpeech.toggle(query)}
                  className="size-7"
                />
              </div>
              {(searchSpeech.listening || searchSpeech.error) && (
                <p
                  role={searchSpeech.error ? "alert" : "status"}
                  className={cn(
                    "mt-1 px-1 text-[11px]",
                    searchSpeech.error ? "text-amber-300" : "text-[#d4f56a]",
                  )}
                >
                  {searchSpeech.error
                    ? speechErrorMessage(searchSpeech.error, t)
                    : t.voiceListening}
                </p>
              )}

              {searchOpen && (
                <div className="sr-scrollbar absolute inset-x-0 top-11 z-40 max-h-72 overflow-y-auto rounded-xl border border-white/[0.1] bg-[#141614] p-1.5 shadow-2xl">
                  {query.trim().length >= 2 && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleOsmSearch()}
                      className="mb-1 flex w-full items-center gap-2 rounded-lg bg-[#d4f56a]/15 px-3 py-2 text-left text-xs font-semibold text-[#d4f56a] hover:bg-[#d4f56a]/25"
                    >
                      <Search className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {searchingOsm ? t.searchingThane : `${t.osmSearchBtn}: "${query.trim()}"`}
                      </span>
                    </button>
                  )}

                  {googleResults.length > 0 && (
                    <div className="mb-1">
                      <div className="px-3 py-1 text-[10px] font-bold tracking-wider text-[#d4f56a] uppercase">
                        {t.googleSearchSection}
                      </div>
                      {googleResults.map((g) => (
                        <button
                          key={`gmp-${g.id}`}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void selectGooglePlace(g)}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs hover:bg-white/[0.06]"
                        >
                          <MapPin className="size-4 shrink-0 text-[#d4f56a]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold text-neutral-100">
                              {g.name}
                            </span>
                            <span className="block truncate text-[11px] text-neutral-400">
                              {g.address}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {osmResults.length > 0 && (
                    <div className="mb-1">
                      <div className="px-3 py-1 text-[10px] font-bold tracking-wider text-neutral-400 uppercase">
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
                          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-white/[0.06]"
                        >
                          <Globe className="size-4 shrink-0 text-[#d4f56a]" />
                          <span className="min-w-0 flex-1 truncate text-neutral-100">{b.name}</span>
                          <span className="shrink-0 text-[11px] text-neutral-400 tabular-nums">
                            {fmt(b.footprint)} m²
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {matches.length === 0 &&
                    osmResults.length === 0 &&
                    googleResults.length === 0 && (
                      <div className="p-3 text-xs text-neutral-400">
                        {searchingOsm ? t.searchingThane : t.noResults}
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
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-white/[0.06]"
                    >
                      <Building2 className="size-4 shrink-0 text-neutral-500" />
                      <span className="min-w-0 flex-1 truncate text-neutral-100">{b.name}</span>
                      <span className="shrink-0 text-[11px] text-neutral-400">
                        {lang === "mr" ? b.localityMr : b.locality}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {TYPES.map((ty) => (
                <button
                  key={ty}
                  type="button"
                  onClick={() => toggleType(ty)}
                  aria-pressed={types.has(ty)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors",
                    types.has(ty)
                      ? "border-[#d4f56a]/45 bg-[#d4f56a]/15 text-[#d4f56a]"
                      : "border-white/[0.08] bg-[#141614] text-neutral-400 hover:text-neutral-200",
                  )}
                >
                  <Icon3d name={activeTypeIcon(ty)} className="size-4" />
                  {t[ty]}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleLoadArea()}
                  disabled={loadingArea}
                  title={loadingArea ? t.osmLoadingArea : t.osmLoadArea}
                  className="h-8 border-white/[0.1] bg-[#141614] px-2.5 text-[11px] text-neutral-200 hover:border-[#d4f56a]/40 hover:bg-[#1a1d1a] hover:text-[#d4f56a]"
                >
                  {loadingArea ? (
                    <Loader2 className="size-3.5 animate-spin text-[#d4f56a]" />
                  ) : (
                    <ScanSearch className="size-3.5 text-[#d4f56a]" />
                  )}
                  <span className="hidden sm:inline">
                    {loadingArea ? t.osmLoadingArea : t.osmLoadArea}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowOnboarding(true)}
                  title={t.onboardingSetupTrigger}
                  aria-label={t.onboardingSetupTrigger}
                  className="h-8 border-white/[0.1] bg-[#141614] px-2 text-neutral-200 hover:border-[#d4f56a]/40 hover:bg-[#1a1d1a] hover:text-[#d4f56a]"
                >
                  <SlidersHorizontal className="size-3.5 text-[#d4f56a]" />
                </Button>
              </div>
            </div>

            {mapNotice && (
              <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {mapNotice}
              </div>
            )}

            {res && selected && inp ? (
              <div className="space-y-3">
                {/* Selected Building Header */}
                <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <Icon3d
                        name={activeTypeIcon(selected.type)}
                        className="mt-0.5 size-9 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-[15px] font-bold text-white">
                          {selected.name}
                        </h2>
                        <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                          {lang === "mr" ? selected.localityMr : selected.locality} ·{" "}
                          {t[selected.type]}
                          {selected.osmId ? ` · OSM #${selected.osmId}` : ""}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant={analyzed.has(selected.id) ? "secondary" : "hero"}
                      size="sm"
                      onClick={analyze}
                      className={cn(
                        "h-8 shrink-0 px-2.5 text-[11px] font-bold",
                        analyzed.has(selected.id)
                          ? "border border-[#d4f56a]/30 bg-[#d4f56a]/15 text-[#d4f56a] hover:bg-[#d4f56a]/25"
                          : "bg-[#d4f56a] text-[#0c0d0c] hover:bg-[#c8eb58]",
                      )}
                    >
                      {analyzed.has(selected.id) ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Sun className="size-3.5" />
                      )}
                      {analyzed.has(selected.id) ? t.analyzed : t.analyze}
                    </Button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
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
                      footprintLabel={t.photoFootprintLabel}
                      usableRoofLabel={t.photoUsableRoofLabel}
                      capacityPanelsLabel={t.photoCapacityPanelsLabel}
                      annualOutputLabel={t.photoAnnualOutputLabel}
                      confidenceSuffixLabel={t.confidenceSuffix}
                      confidenceLabels={{
                        High: t.confidenceHigh,
                        Medium: t.confidenceMedium,
                        Low: t.confidenceLow,
                      }}
                      buttonClassName="h-7 border-white/[0.1] bg-[#1a1d1a] px-2.5 text-[11px] text-neutral-100 hover:bg-[#232723]"
                    />
                    <Link
                      to="/buildings/$id"
                      params={{ id: selected.id }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.1] bg-[#1a1d1a] px-2.5 text-[11px] font-medium text-[#d4f56a] hover:bg-[#232723]"
                    >
                      {t.viewDetails}
                      <ArrowUpRight className="size-3" />
                    </Link>
                  </div>
                </div>

                {/* Bottom Line Summary (positive savings + remaining bill) */}
                <div className="rounded-xl border border-[#d4f56a]/30 bg-[#d4f56a]/[0.08] p-3">
                  <div className="mb-2 text-[10px] font-bold tracking-wider text-[#d4f56a] uppercase">
                    {t.bottomLineTitle}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-neutral-400">
                        {t.estMonthlySavings}
                      </span>
                      <b className="text-sm text-[#d4f56a] tabular-nums">
                        {fmtInrCompact(res.monthlySavings, lang)}
                        {t.perMonthSuffix}
                      </b>
                    </div>
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-neutral-400">
                        {t.estRemainingBill}
                      </span>
                      <b className="text-sm text-white tabular-nums">
                        {fmtInrCompact(res.remainingMonthlyBill, lang)}
                        {t.perMonthSuffix}
                      </b>
                    </div>
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-neutral-400">
                        {t.estNetCost}
                      </span>
                      <b className="text-white tabular-nums">{fmtInrCompact(res.netCost, lang)}</b>
                    </div>
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-neutral-400">
                        {t.freePowerAfter}
                      </span>
                      <b className="text-white tabular-nums">
                        {fmt(res.payback, 1)} {t.years}
                      </b>
                    </div>
                  </div>
                </div>

                {selected.type === "society" && (
                  <p className="rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2 text-[11px] leading-snug text-neutral-200">
                    {t.societyMeterBanner}
                  </p>
                )}

                {/* Key Roof Insights with 3D Icons */}
                <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#141614] p-3 text-xs">
                  <InsightRow
                    icon="sun"
                    label={t.insightSunshine}
                    value={fmt(sunshineHours)}
                    accent
                  />
                  <InsightRow
                    icon="roofArea"
                    label={t.insightRoofArea}
                    value={`${fmt(res.usableArea)} / ${fmt(res.totalRoofArea)} m²`}
                  />
                  <InsightRow
                    icon="panel"
                    label={t.insightMaxPanels}
                    value={`${fmt(res.maxPanels)} (${fmt((res.maxPanels * res.panelWatt) / 1000, 1)} kW)`}
                  />
                  <InsightRow icon="leaf" label={t.insightCo2} value={fmt(res.co2)} />
                </div>

                {/* AI Recommended System Size */}
                <div className="rounded-xl border border-[#d4f56a]/25 bg-[#141614] px-3 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#d4f56a]">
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
                      className="rounded-md bg-[#d4f56a]/15 px-2 py-0.5 text-[11px] font-semibold text-[#d4f56a] transition-colors hover:bg-[#d4f56a]/25 disabled:opacity-50"
                    >
                      {t.aiSizingRun}
                    </button>
                  </div>
                  {sizingLoadingId === selected.id ? (
                    <p className="mt-1.5 text-[11px] text-neutral-400">{t.aiSizingLoading}</p>
                  ) : sizing ? (
                    <div className="mt-1.5 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-bold text-white tabular-nums">
                          {t.aiSizingApplied}: {sizing.recommendedPanels} × {res.panelWatt}W (
                          {sizing.recommendedKw.toFixed(1)} kW)
                        </span>
                        {res.panels !== res.maxPanels && res.maxPanels > 0 && (
                          <button
                            type="button"
                            onClick={() => patchInputs(selected.id, { panels: res.maxPanels })}
                            className="text-[11px] font-medium text-[#d4f56a] underline-offset-2 hover:underline"
                          >
                            {t.aiSizingMaxRoof} ({res.maxPanels})
                          </button>
                        )}
                      </div>
                      <p className="line-clamp-2 text-[11px] leading-snug text-neutral-400">
                        {sizing.reasoning}
                      </p>
                    </div>
                  ) : sizingError ? (
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-amber-300">
                      <span>{sizingError}</span>
                      <button
                        type="button"
                        onClick={() => void runGroqSizing(selected, true)}
                        className="shrink-0 font-semibold text-[#d4f56a] underline-offset-2 hover:underline"
                      >
                        {t.retry}
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Show Panels + Live Gauges + Panel Slider */}
                <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#141614] p-3">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs font-semibold text-neutral-200">
                    <span>{t.showPanelsOnRoof}</span>
                    <Switch checked={showPanels} onCheckedChange={setShowPanels} />
                  </label>

                  <div className="grid grid-cols-2 gap-2.5">
                    <GaugeCard
                      title={t.panelCountGauge}
                      pct={res.maxPanels > 0 ? (res.panels / res.maxPanels) * 100 : 0}
                      value={`${res.panels}/${res.maxPanels}`}
                      icon="panel"
                      tone="lime"
                    />
                    <GaugeCard
                      title={t.energyOutputGauge}
                      pct={Math.min(100, res.billCover * 100)}
                      value={`${fmt(res.yearlyKwh)} ${t.unitsUnit}`}
                      icon="bolt"
                      tone="emerald"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => (drawMode ? cancelDrawShape() : startDrawShape())}
                        className={cn(
                          "flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2 text-[11px] font-semibold transition-colors",
                          drawMode
                            ? "border-[#d4f56a] bg-[#d4f56a] text-[#0c0d0c]"
                            : "border-white/[0.12] bg-[#1a1d1a] text-neutral-100 hover:border-[#d4f56a]/45 hover:text-[#d4f56a]",
                        )}
                      >
                        <PenTool className="size-3.5 shrink-0" />
                        <span className="truncate">
                          {drawMode ? t.drawRoofCancel : t.drawRoofBtn}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditCornersMode((v) => !v)}
                        className={cn(
                          "flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2 text-[11px] font-semibold transition-colors",
                          editCornersMode
                            ? "border-[#d4f56a]/60 bg-[#d4f56a]/20 text-[#d4f56a]"
                            : "border-white/[0.12] bg-[#1a1d1a] text-neutral-100 hover:border-[#d4f56a]/45 hover:text-[#d4f56a]",
                        )}
                      >
                        <Pencil className="size-3.5 shrink-0" />
                        <span className="truncate">
                          {editCornersMode ? t.editRoofDone : t.editRoofBtn}
                        </span>
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={samLoading}
                      onClick={() => void handleSamDetectRoof(selected)}
                      className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-[#d4f56a]/45 bg-[#d4f56a]/15 px-3 text-xs font-semibold text-[#d4f56a] transition-colors hover:bg-[#d4f56a]/25 disabled:opacity-60"
                    >
                      {samLoading ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="size-3.5" />
                      )}
                      <span>{samLoading ? t.samDetecting : t.samDetectBtn}</span>
                    </button>
                    {samNotice && (
                      <p className="rounded-lg border border-white/[0.08] bg-[#0c0d0c] px-2.5 py-2 text-[11px] leading-snug text-neutral-300">
                        {samNotice}
                      </p>
                    )}
                    {selected.id.startsWith("pin-") && (
                      <Control
                        label={t.customRoofAreaLabel}
                        value={`${fmt(selected.footprint)} m²`}
                      >
                        <Slider
                          min={15}
                          max={1500}
                          step={5}
                          value={[Math.min(1500, Math.max(15, Math.round(selected.footprint)))]}
                          onValueChange={([v]) => {
                            if (v !== undefined) updateBuildingFootprint(selected.id, v);
                          }}
                        />
                        <p className="text-[10px] text-neutral-400">{t.customRoofAreaHint}</p>
                      </Control>
                    )}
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

                {/* City Total Strip */}
                <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#141614] px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-neutral-400">
                    <span className="size-2 rounded-full bg-[#d4f56a]" />
                    {t.total}
                  </span>
                  <span className="font-bold text-[#d4f56a] tabular-nums">
                    <CountUp value={(totalMwh * 1000) / 100000} digits={1} /> {t.lakhUnits}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-4 text-xs text-neutral-400">
                {t.pick}
              </div>
            )}
          </div>
        )}

        {/* Tab: Savings & Solar Array */}
        {panelTab === "panels" && (
          <div className="sr-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 pb-20 lg:pb-4">
            {res && selected && inp ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                  <div className="flex items-center gap-2">
                    <Icon3d name="piggy" className="size-6" />
                    <h2 className="text-sm font-bold text-white">{t.panelTabPanels}</h2>
                  </div>
                  <span className="max-w-[180px] truncate rounded-md border border-white/[0.08] bg-[#141614] px-2 py-0.5 text-[11px] font-medium text-[#d4f56a] tabular-nums">
                    {selected.name} · {res.systemKw.toFixed(1)} kW
                  </span>
                </div>

                {/* Bill Slider & Quick Presets */}
                <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#141614] p-3">
                  <Control label={t.bill} value={`₹${fmt(inp.bill)}${t.perMonthSuffix}`}>
                    <Slider
                      min={500}
                      max={Math.max(selected.bill * 2, 10000)}
                      step={selected.bill > 20000 ? 1000 : 100}
                      value={[inp.bill]}
                      onValueChange={([v]) => patchInputs(selected.id, { bill: v ?? inp.bill })}
                    />
                  </Control>
                  <div className="flex flex-wrap gap-1.5">
                    {BILL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => patchInputs(selected.id, { bill: preset, panels: null })}
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors",
                          inp.bill === preset
                            ? "border-[#d4f56a] bg-[#d4f56a] text-[#0c0d0c]"
                            : "border-white/[0.09] bg-[#0d0e0d] text-neutral-300 hover:border-[#d4f56a]/40 hover:text-[#d4f56a]",
                        )}
                      >
                        ₹{fmt(preset)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-white/[0.08] bg-[#141614] p-3">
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
                      className="h-8 w-full rounded-lg border border-white/[0.1] bg-[#0d0e0d] px-2 text-xs text-neutral-100 outline-none focus:border-[#d4f56a]/50"
                    >
                      {PANEL_WATT_OPTIONS.map((watt) => (
                        <option key={watt} value={watt}>
                          {watt} W
                        </option>
                      ))}
                    </select>
                  </Control>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2 text-neutral-200">
                    <span className="truncate">{t.subsidy}</span>
                    <Switch
                      checked={inp.subsidy}
                      onCheckedChange={(v) => patchInputs(selected.id, { subsidy: v })}
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2 text-neutral-200">
                    <span className="truncate">{t.netMetering}</span>
                    <Switch
                      checked={inp.netMetering ?? cfg.netMeteringDefault}
                      onCheckedChange={(v) => patchInputs(selected.id, { netMetering: v })}
                    />
                  </label>
                </div>

                {/* 6 Stat Cards with 3D Icons */}
                <div className="grid grid-cols-2 gap-2">
                  <Stat
                    icon="wallet"
                    label={t.estMonthlySavings}
                    value={`${fmtInrCompact(res.monthlySavings, lang)}${t.perMonthSuffix}`}
                    accent
                  />
                  <Stat
                    icon="wallet"
                    label={t.estRemainingBill}
                    value={`${fmtInrCompact(res.remainingMonthlyBill, lang)}${t.perMonthSuffix}`}
                  />
                  <Stat
                    icon="clock"
                    label={t.payback}
                    value={`${fmt(res.payback, 1)} ${t.years}`}
                  />
                  <Stat icon="piggy" label={t.netCost} value={fmtInrCompact(res.netCost, lang)} />
                  <Stat
                    icon="growth"
                    label={t.annualSavings}
                    value={fmtInrCompact(res.annualSavings, lang)}
                  />
                  <Stat
                    icon="growth"
                    label={t.net25}
                    value={fmtInrCompact(res.cumulative[25] ?? 0, lang)}
                  />
                </div>

                {/* Bill Cover Bar + Subsidy */}
                <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3
                        className={cn(
                          "size-4",
                          res.billCover > 1 ? "text-amber-300" : "text-[#d4f56a]",
                        )}
                      />
                      <span className="font-bold text-white tabular-nums">
                        <CountUp value={res.billCover * 100} />%
                      </span>
                      <span className="text-neutral-400">{t.billCover}</span>
                    </div>
                    {res.subsidy > 0 && (
                      <span className="text-[11px] font-semibold text-[#d4f56a] tabular-nums">
                        −{fmtInrCompact(res.subsidy, lang)}
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-500",
                        res.billCover > 1 ? "bg-amber-400" : "bg-[#d4f56a]",
                      )}
                      style={{ width: `${Math.min(100, Math.round(res.billCover * 100))}%` }}
                    />
                  </div>
                </div>

                {res.oversized && (
                  <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                    {t.oversizedWarning}
                  </p>
                )}

                {/* Charts / Panel Layout / Math */}
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/[0.08] bg-[#141614] p-1 text-[11px] font-semibold">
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
                          "rounded-lg px-2 py-1.5 transition-colors",
                          arrayTab === id
                            ? "bg-[#d4f56a] text-[#0c0d0c]"
                            : "text-neutral-400 hover:text-neutral-100",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {arrayTab === "monthly" && (
                    <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-2.5">
                      <div className="h-32">
                        <MonthlyBars values={res.monthly} labels={monthLabels} />
                      </div>
                    </div>
                  )}
                  {arrayTab === "savings" && (
                    <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-2.5">
                      <div className="h-32">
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
                      className="border-white/[0.08] bg-[#141614] p-3"
                    />
                  )}
                  {arrayTab === "math" && (
                    <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-3 text-xs">
                      <div className="mb-1.5 font-semibold text-[#d4f56a]">{t.howCalculated}</div>
                      <ul className="list-disc space-y-1 pl-4 text-[11px] text-neutral-400">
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

                <RoiCalculatorCard
                  building={selected}
                  result={res}
                  cfg={cfg}
                  onAskAi={(prompt) => {
                    setPendingAdvisorPrompt(prompt);
                    setPanelTab("chat");
                    setMobilePane("panel");
                  }}
                />

                <Button
                  variant="outline"
                  onClick={() => void downloadPdf()}
                  className="w-full border-white/[0.1] bg-[#141614] text-neutral-100 hover:border-[#d4f56a]/40 hover:bg-[#1a1d1a] hover:text-[#d4f56a]"
                >
                  <FileDown className="size-4 text-[#d4f56a]" />
                  {t.pdf}
                </Button>
              </>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-4 text-xs text-neutral-400">
                {t.pick}
              </div>
            )}
          </div>
        )}

        {/* Tab: Layers, Sources, Bill Calculator & Quotes */}
        {panelTab === "layers" && (
          <div className="sr-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 pb-20 lg:pb-4">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2">
                <span>{t.layerMask}</span>
                <Switch checked={showMask} onCheckedChange={setShowMask} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2">
                <span>{t.layerFlux}</span>
                <Switch checked={showFlux} onCheckedChange={setShowFlux} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2">
                <span>{t.layer3d}</span>
                <Switch checked={is3d} onCheckedChange={setIs3d} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2">
                <span>{t.layerPanels}</span>
                <Switch checked={showPanels} onCheckedChange={setShowPanels} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2">
                <span>{t.layerSatellite}</span>
                <Switch
                  checked={mapType === "satellite"}
                  onCheckedChange={(v) => setMapType(v ? "satellite" : "roadmap")}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setIs3d(true);
                  setHeading((h) => (h + 45) % 360);
                }}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2 font-semibold text-neutral-200 transition-colors hover:border-[#d4f56a]/40 hover:text-[#d4f56a]"
              >
                <RotateCw className="size-3.5 text-[#d4f56a]" />
                {t.layerRotate}
              </button>
            </div>

            {res && selected && inp ? (
              <>
                <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-3">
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
                  <div className="mt-1.5 flex justify-between text-[10px] text-neutral-500">
                    <span>{monthLabels[0]}</span>
                    <span>{monthLabels[4]}</span>
                    <span>{monthLabels[6]}</span>
                    <span>{monthLabels[11]}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.08] bg-[#141614] p-3">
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
                      className="h-8 w-full rounded-lg border border-white/[0.1] bg-[#0d0e0d] px-2 text-xs text-neutral-100 outline-none focus:border-[#d4f56a]/50"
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

                <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-3 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-neutral-100">{t.gridFitLabel}</span>
                    <span className="font-bold text-[#d4f56a] tabular-nums">
                      {panelFit?.fittedCount ?? res.panels} ({panelFit?.rows ?? 0}×
                      {panelFit?.cols ?? 0})
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-neutral-400">
                    {t.roofAxisLabel}: {panelFit?.roofAxisDeg ?? 0}° · {t.panelSpecLabel}
                  </p>
                </div>

                <BuildingDetailsCard
                  building={selected}
                  result={res}
                  className="border-white/[0.08] bg-[#141614] p-3"
                  labels={{
                    details: t.details,
                    floors: t.floors,
                    height: t.height,
                    roof: t.roofType,
                    confidence: t.confidence,
                    shading: t.shading,
                    dataQuality: t.dataQuality,
                    osm: "OSM ID",
                    confidenceLevels: {
                      High: t.confidenceHigh,
                      Medium: t.confidenceMedium,
                      Low: t.confidenceLow,
                    },
                  }}
                />

                {/* Data Sources & Terrain Relief */}
                <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#d4f56a]">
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
                      className="rounded-md border border-white/[0.1] bg-[#0d0e0d] px-2 py-0.5 text-[10px] font-semibold text-neutral-200 hover:border-[#d4f56a]/40 hover:text-[#d4f56a] disabled:opacity-50"
                    >
                      {sourcesLoadingId === selected.id ? "…" : t.analyze}
                    </button>
                  </div>

                  {sourcesErrorId === selected.id ? (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                      <span>{t.analysisFailed}</span>
                      <button
                        type="button"
                        onClick={() => void runSolarSources(selected)}
                        className="shrink-0 font-semibold text-[#d4f56a] underline-offset-2 hover:underline"
                      >
                        {t.retry}
                      </button>
                    </div>
                  ) : sourcesLoadingId === selected.id && !sourcesReport ? (
                    <p className="mt-1.5 text-[11px] text-neutral-400">{t.analyzingSources}</p>
                  ) : sourcesReport ? (
                    <div className="mt-2 space-y-2">
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <div className="rounded-lg border border-white/[0.07] bg-[#0d0e0d] px-2.5 py-1.5">
                          <span className="block text-[10px] text-neutral-400">
                            {t.terrainElevationLabel}
                          </span>
                          <b className="text-white tabular-nums">
                            {sourcesReport.terrainElevationM !== null
                              ? `${sourcesReport.terrainElevationM} m ASL`
                              : "—"}
                          </b>
                        </div>
                        <div className="rounded-lg border border-white/[0.07] bg-[#0d0e0d] px-2.5 py-1.5">
                          <span className="block text-[10px] text-neutral-400">
                            {t.horizonShadowLabel}
                          </span>
                          <b className="text-white tabular-nums">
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
                      <details className="rounded-lg border border-white/[0.07] bg-[#0d0e0d] px-2.5 py-1.5">
                        <summary className="cursor-pointer select-none text-[10px] font-semibold text-neutral-400 hover:text-neutral-200">
                          {t.technicalProofToggle}
                        </summary>
                        <div className="mt-1.5 space-y-1">
                          {sourcesReport.providers.slice(0, 4).map((p) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 text-[10px]"
                            >
                              <span className="truncate text-neutral-400">{p.name}</span>
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 font-semibold",
                                  p.status === "measured"
                                    ? "bg-[#d4f56a]/15 text-[#d4f56a]"
                                    : p.status === "modelled"
                                      ? "bg-amber-500/15 text-amber-300"
                                      : "bg-white/[0.06] text-neutral-400",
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
                    perMonthSuffix: t.perMonthSuffix,
                    perYearSuffix: t.perYearSuffix,
                    billMinHint: t.billMinHint,
                    billCappedNote: t.billCappedNote,
                    retryLabel: t.retry,
                  }}
                  className="border-white/[0.08] bg-[#141614]"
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
                  errorLabel={t.leadInvalidError}
                  className="border-white/[0.08] bg-[#141614]"
                />
              </>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-[#141614] p-4 text-xs text-neutral-400">
                {t.pick}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Right Full-Bleed Google Map Pane */}
      <div className="fixed inset-0 z-0 lg:left-[476px] xl:left-[516px]">
        <MapView
          buildings={visible}
          analyzed={analyzed}
          selectedId={selectedId}
          selectedPanelCount={res?.panels}
          mapType={mapType}
          is3d={is3d}
          heading={heading}
          showFlux={showFlux}
          showFocus={false}
          showMask={showMask}
          showPanels={showPanels}
          fluxIntensity={fluxIntensity}
          hasApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
          missingKeyLabel={t.mapMissingKey}
          loadErrorLabel={t.mapLoadError}
          refererErrorLabel={t.mapRefererError}
          loadingMapLabel={t.loadingMap}
          loadingSlowLabel={t.loadingMapSlow}
          retryLabel={t.retry}
          panelPolygons={panelFit?.panels}
          colorScheme="dark"
          onSelect={select}
          onMapClick={(lat, lng) => void handleMapClick(lat, lng)}
          onUpdatePolygon={updateBuildingPolygon}
          drawMode={drawMode}
          drawPoints={drawPoints}
          editCornersMode={editCornersMode}
          onReady={handleMapReady}
        />

        {drawMode && (
          <div className="pointer-events-auto absolute left-1/2 top-3 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-[#d4f56a]/50 bg-[#0d0e0d]/95 px-3 py-2 text-xs text-white shadow-2xl backdrop-blur">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#d4f56a]">
              <PenTool className="size-3.5" />
              {t.drawRoofPoints.replace("{n}", String(drawPoints.length))}
              {drawPoints.length >= 3 && (
                <span className="font-normal text-neutral-300 tabular-nums">
                  · ~{Math.round(polygonAreaM2(drawPoints))} m²
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={drawPoints.length === 0}
              onClick={() => setDrawPoints((prev) => prev.slice(0, -1))}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.12] bg-[#1a1d1a] px-2 text-[11px] font-medium text-neutral-200 hover:bg-[#232723] disabled:opacity-40"
            >
              <Undo2 className="size-3" />
              {t.drawRoofUndo}
            </button>
            <button
              type="button"
              disabled={drawPoints.length < 3}
              onClick={finishDrawShape}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#d4f56a] px-2.5 text-[11px] font-bold text-[#0c0d0c] hover:bg-[#bef264] disabled:opacity-40"
            >
              <Check className="size-3" />
              {t.drawRoofFinish}
            </button>
            <button
              type="button"
              onClick={cancelDrawShape}
              aria-label={t.drawRoofCancel}
              className="grid size-7 place-items-center rounded-lg border border-white/[0.12] bg-[#1a1d1a] text-neutral-300 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* Top-left Zoom Control Box */}
        <div className="pointer-events-auto absolute left-3 top-3 z-20 flex flex-col overflow-hidden rounded-lg border border-white/[0.12] bg-[#0d0e0d]/95 shadow-lg backdrop-blur">
          <button
            type="button"
            onClick={() => map.current?.zoomIn()}
            title={t.zoomIn}
            aria-label={t.zoomIn}
            className="grid size-8 place-items-center border-b border-white/[0.08] text-neutral-200 transition-colors hover:bg-white/[0.08] hover:text-[#d4f56a]"
          >
            <Plus className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => map.current?.zoomOut()}
            title={t.zoomOut}
            aria-label={t.zoomOut}
            className="grid size-8 place-items-center text-neutral-200 transition-colors hover:bg-white/[0.08] hover:text-[#d4f56a]"
          >
            <Minus className="size-4" />
          </button>
        </div>

        {/* Solar Flux Legend */}
        {showFlux && (
          <div
            className={cn(
              "pointer-events-auto absolute top-3 z-20 hidden items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0d0e0d]/95 px-3 py-1.5 text-[10px] font-semibold backdrop-blur sm:flex",
              popupOpen ? "left-14" : "right-3",
            )}
          >
            <span className="text-neutral-400">{t.heatLow}</span>
            <span
              aria-hidden="true"
              className="h-2 w-16 rounded-full border border-white/10 bg-gradient-to-r from-[#1a1d1a] via-amber-400 to-[#d4f56a]"
            />
            <span className="text-[#d4f56a]">{t.heatHigh}</span>
          </div>
        )}

        {/* Compact Marker Popup Card (photo, panel circle gauge, monthly electricity chart) */}
        {popupOpen && selected && res && (
          <div className="pointer-events-auto absolute inset-x-3 bottom-[76px] z-30 lg:inset-x-auto lg:bottom-auto lg:right-4 lg:top-4">
            <MapRoofPopupCard
              building={selected}
              result={res}
              panelFit={panelFit}
              lang={lang}
              onClose={() => setPopupOpen(false)}
              onOpenInfo={() => {
                setPanelTab("info");
                setMobilePane("panel");
              }}
              onOpenChat={() => {
                setPanelTab("chat");
                setMobilePane("panel");
              }}
            />
          </div>
        )}

        {/* Bottom Matte-Dark Summary & Map Controls Bar */}
        <div className="pointer-events-auto absolute inset-x-3 bottom-3 z-20 flex h-12 items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-[#0d0e0d]/95 px-3 shadow-2xl backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold text-white tabular-nums">
              <Building2 className="size-3.5 text-[#d4f56a]" />
              {t.aiResultsCount.replace("{n}", String(visible.length))}
            </span>
            {selected && res && (
              <>
                <span className="hidden h-4 w-px bg-white/[0.1] sm:inline-block" />
                <button
                  type="button"
                  onClick={() => setPopupOpen((v) => !v)}
                  className={cn(
                    "hidden min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold transition-colors sm:inline-flex",
                    popupOpen
                      ? "bg-[#d4f56a]/15 text-[#d4f56a]"
                      : "text-neutral-200 hover:bg-white/[0.06] hover:text-[#d4f56a]",
                  )}
                >
                  <span className="truncate max-w-[160px]">{selected.name}</span>
                  <span className="shrink-0 text-[11px] text-[#d4f56a] tabular-nums">
                    {res.panels}p
                  </span>
                </button>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => (drawMode ? cancelDrawShape() : startDrawShape())}
              title={t.drawRoofBtn}
              aria-label={t.drawRoofBtn}
              aria-pressed={drawMode}
              className={cn(
                "grid size-8 place-items-center rounded-lg transition-colors",
                drawMode
                  ? "bg-[#d4f56a] text-[#0c0d0c]"
                  : "text-neutral-400 hover:bg-white/[0.06] hover:text-[#d4f56a]",
              )}
            >
              <PenTool className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowPanels((v) => !v)}
              title={t.layerPanels}
              aria-label={t.layerPanels}
              aria-pressed={showPanels}
              className={cn(
                "grid size-8 place-items-center rounded-lg transition-colors",
                showPanels
                  ? "bg-[#d4f56a]/20 text-[#d4f56a]"
                  : "text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-100",
              )}
            >
              <LayoutGrid className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setIs3d((v) => !v)}
              title={t.layer3d}
              aria-label={t.layer3d}
              aria-pressed={is3d}
              className={cn(
                "grid size-8 place-items-center rounded-lg transition-colors",
                is3d
                  ? "bg-[#d4f56a]/20 text-[#d4f56a]"
                  : "text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-100",
              )}
            >
              <Box className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setIs3d(true);
                setHeading((h) => (h + 45) % 360);
              }}
              title={t.layerRotate}
              aria-label={t.layerRotate}
              className="hidden size-8 place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-white/[0.06] hover:text-[#d4f56a] sm:grid"
            >
              <RotateCw className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setMapType((m) => (m === "satellite" ? "roadmap" : "satellite"))}
              title={t.layerSatellite}
              aria-label={t.layerSatellite}
              aria-pressed={mapType === "satellite"}
              className={cn(
                "grid size-8 place-items-center rounded-lg transition-colors",
                mapType === "satellite"
                  ? "bg-[#d4f56a]/20 text-[#d4f56a]"
                  : "text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-100",
              )}
            >
              <Layers className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => void downloadPdf()}
              title={t.pdf}
              aria-label={t.pdf}
              className="hidden size-8 place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-white/[0.06] hover:text-[#d4f56a] sm:grid"
            >
              <FileDown className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobilePane("panel")}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#d4f56a] px-2.5 text-[11px] font-bold text-[#0c0d0c] lg:hidden"
            >
              <MessageSquareText className="size-3.5" />
              <span>{t.panelTabChat}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function InsightRow({
  icon,
  label,
  value,
  accent,
}: {
  icon: Icon3dName;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-2 text-neutral-400">
        <Icon3d name={icon} className={cn("size-5", !accent && "opacity-90")} />
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn("shrink-0 font-bold tabular-nums", accent ? "text-[#d4f56a]" : "text-white")}
      >
        {value}
      </span>
    </div>
  );
}

function GaugeCard({
  title,
  pct,
  value,
  icon,
  tone,
}: {
  title: string;
  pct: number;
  value: string;
  icon: Icon3dName;
  tone: "lime" | "emerald";
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center rounded-xl border border-white/[0.07] bg-[#0d0e0d] p-3 text-center">
      <span className="text-[11px] font-medium text-neutral-400">{title}</span>
      <div className="relative my-2 grid size-16 place-items-center">
        <svg width={64} height={64} className="-rotate-90">
          <circle
            cx={32}
            cy={32}
            r={r}
            fill="none"
            strokeWidth={4}
            className="stroke-white/[0.1]"
          />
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
              tone === "lime" ? "stroke-[#d4f56a]" : "stroke-emerald-400",
            )}
          />
        </svg>
        <Icon3d name={icon} className="absolute size-8" />
      </div>
      <span className="text-xs font-extrabold text-white tabular-nums">{value}</span>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  accent,
}: {
  icon: Icon3dName;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-2.5",
        accent ? "border-[#d4f56a]/30 bg-[#d4f56a]/[0.08]" : "border-white/[0.08] bg-[#141614]",
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-neutral-400">
        <Icon3d name={icon} className="size-5" />
        <span className="truncate">{label}</span>
      </div>
      <div
        className={cn(
          "mt-1 text-sm font-bold tabular-nums",
          accent ? "text-[#d4f56a]" : "text-white",
        )}
      >
        {value}
      </div>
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
        <span className="text-neutral-400">{label}</span>
        <span className="font-bold text-[#d4f56a] tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}
