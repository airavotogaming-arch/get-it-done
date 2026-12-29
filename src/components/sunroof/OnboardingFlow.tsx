import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Compass,
  Globe,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Icon3d, type Icon3dName } from "./Icon3d";
import { fmt, fmtInrCompact } from "@/lib/i18n";
import { lookupOsmBuildingAtPoint, searchOsmBuildings } from "@/lib/osm";
import {
  billPresetsForType,
  createPinnedThaneBuilding,
  defaultBillForType,
  defaultInputs,
  estimateBillScenario,
  isInsideIndia,
  MAX_MONTHLY_BILL_INR,
  MIN_SIZABLE_BILL_INR,
  sanitizeMonthlyBill,
  type Building,
  type BuildingType,
} from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { BrandLogo } from "./BrandLogo";
import { useSpeechRecognition } from "@/lib/use-speech-recognition";
import { VoiceMicButton, speechErrorMessage } from "./VoiceMicButton";

export interface OnboardingResult {
  propertyType: BuildingType;
  building: Building;
  monthlyBillInr: number;
}

interface SearchPlaceHit {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface GridTile {
  col: number;
  row: number;
  x: number;
  y: number;
  size: number;
  baseLime: boolean;
  phase: number;
  restAlpha: number;
  heat: number;
}

interface GridRipple {
  x: number;
  y: number;
  bornMs: number;
}

function tileHash(col: number, row: number): number {
  const n = Math.sin(col * 127.1 + row * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function buildPerimeterTiles(width: number, height: number): GridTile[] {
  const size = width < 640 ? 28 : 34;
  const cols = Math.ceil(width / size) + 1;
  const rows = Math.ceil(height / size) + 1;
  const offsetX = Math.floor((width - Math.floor(width / size) * size) / 2);
  const cxCenter = width / 2;
  const cyCenter = height / 2;

  // Protected center zone so squares stay strictly around corners/edges and never clutter the center UI
  const clearHalfW = width < 640 ? width * 0.44 : Math.min(Math.max(295, width * 0.27), 380);
  const clearHalfH = height < 640 ? height * 0.37 : Math.min(Math.max(255, height * 0.35), 340);

  const tiles: GridTile[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = offsetX + c * size;
      const y = r * size;
      const tcx = x + size * 0.5;
      const tcy = y + size * 0.5;

      const ndx = Math.abs(tcx - cxCenter) / clearHalfW;
      const ndy = Math.abs(tcy - cyCenter) / clearHalfH;
      if (Math.pow(ndx, 2.4) + Math.pow(ndy, 2.4) < 1.0) continue;

      const u = tcx / Math.max(1, width);
      const v = tcy / Math.max(1, height);
      const h = tileHash(c, r);

      // Corner & side-edge architectural field weights (rich top-left, right-side-down, bottom-right)
      const topLeftWeight = Math.max(0, 1.38 - (u * 2.15 + v * 1.45));
      const rightSideDownWeight = Math.max(0, (u - 0.52) * 1.85 + v * 1.05 + (u > 0.78 ? 0.24 : 0));
      const topRightWeight = Math.max(0, (u - 0.62) * 1.9 + (0.46 - v) * 1.25);
      const bottomLeftWeight = Math.max(0, (0.44 - u) * 1.65 + (v - 0.58) * 1.55);

      const field = Math.max(
        topLeftWeight,
        rightSideDownWeight,
        topRightWeight * 0.88,
        bottomLeftWeight * 0.92,
      );

      // Stepped solid edge near corners transitioning into organic scattered perimeter squares
      const include =
        field > 0.72 ||
        (field > 0.38 && h > 0.22) ||
        (field > 0.16 && h > 0.62) ||
        (field > 0.04 && h > 0.86);

      if (!include) continue;

      const baseLime = h > 0.855;
      const restAlpha = Math.min(1, 0.55 + field * 0.45);
      tiles.push({
        col: c,
        row: r,
        x,
        y,
        size,
        baseLime,
        phase: h * Math.PI * 2,
        restAlpha,
        heat: 0,
      });
    }
  }

  return tiles;
}

function InteractiveSquareGrid() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let tiles = buildPerimeterTiles(width, height);

    const pointer = { x: -9999, y: -9999, active: false };
    const ripples: GridRipple[] = [];
    let rafId = 0;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      tiles = buildPerimeterTiles(width, height);
    };

    const drawFrame = (nowMs: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const t = nowMs * 0.001;
      const hoverRadius = width < 640 ? 115 : 165;

      // Subtle lime ambient cursor glow on dark canvas (still skips strictly over active center card via subtle alpha)
      if (pointer.active) {
        const grad = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 190);
        grad.addColorStop(0, "rgba(212, 245, 106, 0.065)");
        grad.addColorStop(1, "rgba(212, 245, 106, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // Prune expired click/tap ripples
      while (ripples.length > 0 && nowMs - ripples[0]!.bornMs > 1450) {
        ripples.shift();
      }

      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i]!;
        const cx = tile.x + tile.size * 0.5;
        const cy = tile.y + tile.size * 0.5;

        // Smooth decay of interactive cursor/touch trail
        tile.heat *= reducedMotion ? 0.78 : 0.915;

        if (pointer.active) {
          const dist = Math.hypot(cx - pointer.x, cy - pointer.y);
          if (dist < hoverRadius) {
            const boost = Math.pow(1 - dist / hoverRadius, 1.45);
            if (boost > tile.heat) tile.heat = boost;
          }
        }

        // Expanding click/tap ripple energy
        let rippleEnergy = 0;
        for (let r = 0; r < ripples.length; r++) {
          const rip = ripples[r]!;
          const ageSec = (nowMs - rip.bornMs) / 1000;
          const waveRadius = ageSec * 520;
          const band = 92;
          const d = Math.abs(Math.hypot(cx - rip.x, cy - rip.y) - waveRadius);
          if (d < band) {
            const fade = Math.max(0, 1 - ageSec / 1.45);
            const ring = (1 - d / band) * fade;
            if (ring > rippleEnergy) rippleEnergy = ring;
          }
        }
        if (rippleEnergy > tile.heat) tile.heat = rippleEnergy;

        // Continuous organic wave shimmer along perimeter tiles
        const wave = reducedMotion
          ? 0
          : 0.5 + 0.5 * Math.sin(tile.col * 0.32 + tile.row * 0.42 - t * 1.45 + tile.phase * 0.4);
        const twinkle = reducedMotion ? 0 : Math.pow(wave, 5);

        const energy = Math.min(1, tile.heat + twinkle * 0.22);

        // Crisp 1px architectural tile fill + border
        if (tile.baseLime || energy > 0.08) {
          const fillAlpha = tile.baseLime ? 0.045 + energy * 0.17 : 0.008 + energy * 0.16;
          ctx.fillStyle = `rgba(212, 245, 106, ${fillAlpha.toFixed(3)})`;
          ctx.fillRect(tile.x + 1, tile.y + 1, tile.size - 1, tile.size - 1);
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.012 * tile.restAlpha).toFixed(3)})`;
          ctx.fillRect(tile.x + 1, tile.y + 1, tile.size - 1, tile.size - 1);
        }

        if (tile.baseLime || energy > 0.12) {
          const limeBorder = tile.baseLime ? 0.28 + energy * 0.64 : 0.1 + energy * 0.82;
          ctx.strokeStyle = `rgba(212, 245, 106, ${Math.min(0.95, limeBorder).toFixed(3)})`;
        } else {
          const whiteBorder = (0.075 + wave * 0.038) * tile.restAlpha;
          ctx.strokeStyle = `rgba(255, 255, 255, ${whiteBorder.toFixed(3)})`;
        }
        ctx.lineWidth = 1;
        ctx.strokeRect(tile.x + 0.5, tile.y + 0.5, tile.size, tile.size);
      }
    };

    const loop = (nowMs: number) => {
      drawFrame(nowMs);
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      if (reducedMotion) drawFrame(performance.now());
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      pointer.x = touch.clientX;
      pointer.y = touch.clientY;
      pointer.active = true;
      if (reducedMotion) drawFrame(performance.now());
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      ripples.push({ x: e.clientX, y: e.clientY, bornMs: performance.now() });
      if (ripples.length > 5) ripples.shift();
      if (reducedMotion) drawFrame(performance.now());
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    resize();
    if (reducedMotion) {
      drawFrame(performance.now());
    } else {
      rafId = window.requestAnimationFrame(loop);
    }

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    document.addEventListener("mouseleave", handlePointerLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("mouseleave", handlePointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 select-none"
    />
  );
}

export function OnboardingFlow({
  onComplete,
  onSkip,
  searchPlaces,
}: {
  onComplete: (result: OnboardingResult) => void;
  onSkip: () => void;
  searchPlaces: (query: string) => Promise<SearchPlaceHit[]>;
}) {
  const { lang, setLang, t, cfg, buildings, addBuildings, selectedId } = useSolar();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const initialSelected = useMemo(
    () => buildings.find((b) => b.id === selectedId) ?? buildings[0] ?? null,
    [buildings, selectedId],
  );

  const [propertyType, setPropertyType] = useState<BuildingType>(
    initialSelected?.type ?? "residential",
  );
  const [chosenBuilding, setChosenBuilding] = useState<Building | null>(initialSelected);
  const [userPickedBuilding, setUserPickedBuilding] = useState(false);

  const [billText, setBillText] = useState<string>(() =>
    String(defaultBillForType(initialSelected?.type ?? "residential")),
  );
  const [userEditedBill, setUserEditedBill] = useState(false);

  // Location search state
  const [locQuery, setLocQuery] = useState("");
  const locSpeech = useSpeechRecognition({
    lang,
    maxLength: 140,
    onTranscript: (text) => {
      setLocQuery(text);
    },
  });
  const [searchingLoc, setSearchingLoc] = useState(false);
  const [snappingLoc, setSnappingLoc] = useState(false);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [locPermState, setLocPermState] = useState<"prompt" | "denied">("prompt");
  const [placeHits, setPlaceHits] = useState<SearchPlaceHit[]>([]);
  const [osmHits, setOsmHits] = useState<Building[]>([]);
  const searchSeq = useRef(0);
  const snapSeq = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Keep default building aligned with propertyType until user explicitly picks a roof
  const selectPropertyType = (nextType: BuildingType) => {
    setPropertyType(nextType);
    if (!userPickedBuilding) {
      const match = buildings.find((b) => b.type === nextType) ?? buildings[0] ?? null;
      setChosenBuilding(match);
    }
    if (!userEditedBill) {
      setBillText(String(defaultBillForType(nextType)));
    }
  };

  // Curated quick Thane buildings sorted by selected propertyType first
  const suggestedRoofs = useMemo(() => {
    const preferred = buildings.filter((b) => b.type === propertyType).slice(0, 3);
    const others = buildings.filter((b) => b.type !== propertyType).slice(0, 4 - preferred.length);
    return [...preferred, ...others];
  }, [buildings, propertyType]);

  // Local instant catalog matches when typing
  const localMatches = useMemo(() => {
    const q = locQuery.trim().toLowerCase();
    if (!q) return [];
    return buildings
      .filter((b) =>
        `${b.name} ${b.locality} ${b.localityMr} ${b.address}`.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [buildings, locQuery]);

  // Debounced live Thane-only search (Places + Web + OSM)
  useEffect(() => {
    if (step !== 2) return;
    const q = locQuery.trim();
    if (q.length < 2) {
      setPlaceHits([]);
      setOsmHits([]);
      setSearchingLoc(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearchingLoc(true);
    setLocNotice(null);
    const timer = setTimeout(() => {
      void Promise.all([
        searchPlaces(q).catch(() => [] as SearchPlaceHit[]),
        searchOsmBuildings({ data: { query: q } }).catch(() => [] as Building[]),
      ])
        .then(([places, osm]) => {
          if (searchSeq.current !== seq) return;
          setPlaceHits(places);
          setOsmHits(osm);
          if (osm.length > 0) addBuildings(osm);
        })
        .finally(() => {
          if (searchSeq.current === seq) setSearchingLoc(false);
        });
    }, 340);

    return () => clearTimeout(timer);
  }, [step, locQuery, searchPlaces, addBuildings]);

  const pickBuilding = useCallback(
    (b: Building) => {
      searchSeq.current += 1;
      setSearchingLoc(false);
      setChosenBuilding(b);
      setUserPickedBuilding(true);
      setLocNotice(null);
      setLocQuery("");
      setPlaceHits([]);
      setOsmHits([]);
      if (!userEditedBill && b.bill >= 500) {
        setBillText(String(Math.round(b.bill)));
      }
    },
    [userEditedBill],
  );

  const snapCoordinatesToBuilding = useCallback(
    async (lat: number, lng: number, name: string, address: string) => {
      const mySnap = ++snapSeq.current;
      searchSeq.current += 1;
      setSearchingLoc(false);
      setLocNotice(null);

      // Select the clicked place immediately so the UI responds right away and never feels stuck.
      const instantPin = createPinnedThaneBuilding({
        lat,
        lng,
        name,
        address,
        type: propertyType,
      });
      addBuildings([instantPin]);
      pickBuilding(instantPin);

      // Upgrade silently to the exact OpenStreetMap building polygon if found quickly.
      setSnappingLoc(true);
      try {
        const snapped = await Promise.race([
          lookupOsmBuildingAtPoint({
            data: {
              lat,
              lng,
              preferredName: name,
              preferredAddress: address,
            },
          }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
        ]);
        if (snapSeq.current !== mySnap) return;
        if (snapped) {
          const resolved: Building = {
            ...snapped,
            name:
              snapped.name.startsWith("Solar Roof #") || snapped.name.startsWith("Thane Roof #")
                ? name
                : snapped.name,
            address: address || snapped.address,
          };
          addBuildings([resolved]);
          setChosenBuilding(resolved);
          setUserPickedBuilding(true);
          if (!userEditedBill && resolved.bill >= 500) {
            setBillText(String(Math.round(resolved.bill)));
          }
        }
      } catch {
        // Keep the instant pin selected
      } finally {
        if (snapSeq.current === mySnap) setSnappingLoc(false);
      }
    },
    [addBuildings, pickBuilding, propertyType, userEditedBill],
  );

  const handleUseMyLocation = () => {
    if (gpsLoading) return;
    if (!("geolocation" in navigator)) {
      setLocNotice(t.onboardingLocUnavailable);
      return;
    }
    setGpsLoading(true);
    setLocNotice(null);

    const onSuccess = (pos: GeolocationPosition) => {
      const { latitude, longitude } = pos.coords;
      if (!isInsideIndia(latitude, longitude)) {
        setGpsLoading(false);
        setLocNotice(t.onboardingLocOutsideThane);
        return;
      }
      void lookupOsmBuildingAtPoint({
        data: { lat: latitude, lng: longitude },
      })
        .then((found) => {
          if (found) {
            addBuildings([found]);
            pickBuilding(found);
          } else {
            const pinned = createPinnedThaneBuilding({
              lat: latitude,
              lng: longitude,
              name: `${t.locateMe} (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
              address: "India",
              type: propertyType,
            });
            addBuildings([pinned]);
            pickBuilding(pinned);
            setLocNotice(t.onboardingLocNoGpsBuilding);
          }
        })
        .catch(() => {
          setLocNotice(t.onboardingLocNoGpsBuilding);
        })
        .finally(() => setGpsLoading(false));
    };

    const showGeoError = (err: GeolocationPositionError) => {
      setGpsLoading(false);
      if (err.code === err.PERMISSION_DENIED) {
        setLocNotice(t.onboardingLocDenied);
        setLocPermState("denied");
        setLocModalOpen(true);
      } else if (err.code === err.TIMEOUT) {
        setLocNotice(t.onboardingLocTimeout);
      } else {
        setLocNotice(t.onboardingLocUnavailable);
      }
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        // Desktop browsers often fail high-accuracy GPS; retry once with Wi-Fi / coarse location.
        if (err.code === err.POSITION_UNAVAILABLE || err.code === err.TIMEOUT) {
          navigator.geolocation.getCurrentPosition(onSuccess, showGeoError, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 300000,
          });
          return;
        }
        showGeoError(err);
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 },
    );
  };

  const handleOpenLocationPrompt = async () => {
    if (gpsLoading || snappingLoc) return;
    if (!("geolocation" in navigator)) {
      setLocNotice(t.onboardingLocUnavailable);
      return;
    }
    try {
      if ("permissions" in navigator && typeof navigator.permissions.query === "function") {
        const status = await navigator.permissions.query({ name: "geolocation" });
        if (status.state === "granted") {
          handleUseMyLocation();
          return;
        }
        setLocPermState(status.state === "denied" ? "denied" : "prompt");
        setLocModalOpen(true);
        return;
      }
    } catch {
      // Fallback to showing the permission popup when Permissions API is restricted
    }
    setLocPermState("prompt");
    setLocModalOpen(true);
  };

  useEffect(() => {
    if (!locModalOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setLocModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [locModalOpen]);

  const activeBuilding = chosenBuilding ?? suggestedRoofs[0] ?? buildings[0] ?? null;
  const rawNumericBill = Number(billText);
  const parsedBill = sanitizeMonthlyBill(billText);
  const billBelowMin = parsedBill < MIN_SIZABLE_BILL_INR;
  const billWasCapped = Number.isFinite(rawNumericBill) && rawNumericBill > MAX_MONTHLY_BILL_INR;

  const billPresets = useMemo(
    () => billPresetsForType(propertyType, activeBuilding?.bill),
    [propertyType, activeBuilding?.bill],
  );

  const previewScenario = useMemo(() => {
    if (!activeBuilding) return null;
    const baseInp = defaultInputs(activeBuilding, cfg);
    return estimateBillScenario(
      activeBuilding,
      parsedBill,
      { ...baseInp, subsidy: propertyType !== "commercial" },
      cfg,
    );
  }, [activeBuilding, parsedBill, cfg, propertyType]);

  const finishOnboarding = () => {
    if (billBelowMin) return;
    if (!activeBuilding) {
      onSkip();
      return;
    }
    onComplete({
      propertyType,
      building: activeBuilding,
      monthlyBillInr: parsedBill,
    });
  };

  const propertyOptions: ReadonlyArray<{
    type: BuildingType;
    label: string;
    desc: string;
    icon: Icon3dName;
  }> = [
    {
      type: "residential",
      label: t.residential,
      desc: t.onboardingTypeResidentialDesc,
      icon: "home",
    },
    {
      type: "society",
      label: t.society,
      desc: t.onboardingTypeSocietyDesc,
      icon: "society",
    },
    {
      type: "commercial",
      label: t.commercial,
      desc: t.onboardingTypeCommercialDesc,
      icon: "shop",
    },
  ];

  const hasTypedQuery = locQuery.trim().length >= 2;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.onboardingKicker}
      className="fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden bg-[#070808] text-white"
    >
      {/* Subtle architectural lime halo behind focal stack */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(52% 40% at 50% 34%, rgba(212, 245, 106, 0.055), transparent 72%)",
        }}
      />

      {/* Interactive Animated Stepped Perimeter Square Grids (strictly framing edges, clear center) */}
      <InteractiveSquareGrid />

      {/* Top Navigation & Language Strip */}
      <header className="relative z-10 mx-auto flex w-full max-w-5xl shrink-0 items-center justify-between gap-2 px-3 pt-3 sm:gap-3 sm:px-8 sm:pt-6 short:pt-3!">
        <div className="flex shrink-0 items-center gap-2 bg-[#070808]/80 px-2 py-1.5 backdrop-blur-[2px] sm:gap-3 sm:px-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={cn(
                  "h-[2px] w-3 transition-colors motion-reduce:transition-none sm:w-6",
                  n <= step ? "bg-[#d4f56a]" : "bg-white/15",
                )}
              />
            ))}
          </div>
          <span className="hidden whitespace-nowrap text-xs font-medium tracking-wide text-neutral-300 tabular-nums sm:inline">
            {t.onboardingStepLabel.replace("{n}", String(step))}
          </span>
          <span className="whitespace-nowrap text-xs font-medium text-neutral-300 tabular-nums sm:hidden">
            {step}/3
          </span>
        </div>

        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div
            role="group"
            aria-label="Language"
            className="flex border border-white/12 bg-[#0b0d0c]"
          >
            {(["en", "mr"] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-pressed={lang === code}
                className={cn(
                  "h-9 whitespace-nowrap px-2 text-xs font-semibold transition-colors sm:px-3",
                  lang === code
                    ? "bg-[#d4f56a] text-[#070808]"
                    : "text-neutral-400 hover:text-white",
                )}
              >
                {code === "en" ? "English" : "मराठी"}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onSkip}
            className="h-9 min-w-0 truncate border border-white/12 bg-[#0b0d0c] px-2.5 text-xs font-medium text-neutral-300 transition-colors hover:border-[#d4f56a]/50 hover:text-[#d4f56a]"
          >
            {t.onboardingSkip}
          </button>
        </div>
      </header>

      {/* Centered Single-Column Focal Flow */}
      <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto my-auto flex w-full max-w-[490px] flex-col px-4 py-6 sm:px-6 short:py-3!">
          {/* SunRoof Thane Brand Mark */}
          <div className="mb-5 flex shrink-0 flex-col items-center short:mb-3! tiny:hidden">
            <div className="mb-3 grid h-14 w-20 place-items-center short:hidden border border-[#d4f56a]/30 bg-[#0d100c] px-2.5">
              <BrandLogo className="h-9 w-auto" />
            </div>
            <span className="text-[11px] font-semibold tracking-[0.2em] text-[#d4f56a] uppercase">
              {t.onboardingKicker}
            </span>
          </div>

          {/* STEP 1: PROPERTY TYPE */}
          {step === 1 && (
            <section className="flex shrink-0 flex-col gap-6 short:gap-4! tiny:gap-2.5!">
              <div className="shrink-0 text-center">
                <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-white min-[400px]:text-[26px] sm:text-[31px] short:text-[22px]! tiny:text-lg!">
                  {t.onboardingTypeTitle}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400 short:mt-1! short:text-[13px]! tiny:hidden">
                  {t.onboardingTypeSubtitle}
                </p>
              </div>

              <div className="space-y-2.5">
                {propertyOptions.map((opt) => {
                  const active = propertyType === opt.type;
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      aria-pressed={active}
                      onClick={() => selectPropertyType(opt.type)}
                      className={cn(
                        "flex min-h-[64px] w-full items-center gap-3.5 border px-4 py-3 short:min-h-[54px]! short:py-2! tiny:min-h-[42px]! tiny:py-1.5! text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d4f56a]",
                        active
                          ? "border-[#d4f56a] bg-[#d4f56a]/[0.08]"
                          : "border-white/14 bg-[#0b0d0c]/90 hover:border-white/30 hover:bg-white/[0.03]",
                      )}
                    >
                      <Icon3d
                        name={opt.icon}
                        className={cn(
                          "size-12 transition-[filter,transform] duration-200 short:size-10! tiny:size-8!",
                          active ? "scale-105" : "opacity-85",
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white">{opt.label}</div>
                        <div className="mt-0.5 text-xs leading-snug text-neutral-400 tiny:hidden">
                          {opt.desc}
                        </div>
                      </div>
                      <div
                        className={cn(
                          "grid size-5 shrink-0 place-items-center border",
                          active
                            ? "border-[#d4f56a] bg-[#d4f56a] text-[#070808]"
                            : "border-white/20 text-transparent",
                        )}
                      >
                        <Check className="size-3.5 stroke-[2.5]" />
                      </div>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex h-12 shrink-0 tiny:h-10! w-full items-center justify-center gap-2 bg-[#d4f56a] px-5 text-sm font-bold text-[#070808] transition-colors hover:bg-[#e1fb8b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
              >
                <span>{t.onboardingContinue}</span>
                <ArrowRight className="size-4" />
              </button>
            </section>
          )}

          {/* STEP 2: THANE LOCATION / BUILDING */}
          {step === 2 && (
            <section className="flex min-h-0 flex-col gap-5 short:gap-3.5! tiny:gap-2.5!">
              <div className="shrink-0 text-center">
                <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-white min-[400px]:text-[26px] sm:text-[31px] short:text-[22px]! tiny:text-lg!">
                  {t.onboardingLocTitle}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400 short:mt-1! short:text-[13px]! tiny:hidden">
                  {t.onboardingLocSubtitle}
                </p>
              </div>

              <div className="flex min-h-0 flex-col gap-2.5">
                {/* Sharp Hairline Search Input */}
                <div className="flex h-12 shrink-0 tiny:h-10! items-center gap-2.5 border border-white/15 bg-[#0c0e0d] px-3.5 transition-colors focus-within:border-[#d4f56a]">
                  <Search className="size-4 shrink-0 text-neutral-400" />
                  <input
                    ref={searchInputRef}
                    value={locQuery}
                    onChange={(e) => setLocQuery(e.target.value)}
                    placeholder={t.onboardingLocPlaceholder}
                    aria-label={t.onboardingLocPlaceholder}
                    className="w-full bg-transparent text-sm text-white outline-none placeholder:text-neutral-500"
                  />
                  {(searchingLoc || snappingLoc) && (
                    <Loader2 className="size-4 shrink-0 animate-spin text-[#d4f56a]" />
                  )}
                  <VoiceMicButton
                    listening={locSpeech.listening}
                    supported={locSpeech.supported}
                    disabled={snappingLoc}
                    t={t}
                    onClick={() => locSpeech.toggle(locQuery)}
                    sharp
                  />
                </div>
                {(locSpeech.listening || locSpeech.error) && (
                  <p
                    role={locSpeech.error ? "alert" : "status"}
                    className={cn(
                      "px-0.5 text-[11px]",
                      locSpeech.error ? "text-amber-300" : "text-[#d4f56a]",
                    )}
                  >
                    {locSpeech.error ? speechErrorMessage(locSpeech.error, t) : t.voiceListening}
                  </p>
                )}

                {/* GPS Location Row */}
                <button
                  type="button"
                  onClick={() => void handleOpenLocationPrompt()}
                  disabled={gpsLoading || snappingLoc}
                  className="flex h-11 w-full shrink-0 items-center tiny:h-9! justify-center gap-2 border border-white/14 bg-[#0b0d0c] px-4 text-xs font-semibold text-neutral-200 transition-colors hover:border-[#d4f56a]/60 hover:text-[#d4f56a] disabled:opacity-50"
                >
                  {gpsLoading ? (
                    <Loader2 className="size-3.5 animate-spin text-[#d4f56a]" />
                  ) : (
                    <Compass className="size-3.5 text-[#d4f56a]" />
                  )}
                  <span>{gpsLoading ? t.locating : t.onboardingUseGps}</span>
                </button>

                {snappingLoc && (
                  <div className="border border-[#d4f56a]/30 bg-[#d4f56a]/[0.06] px-3.5 py-2 text-xs text-[#d4f56a]">
                    {t.onboardingLocSnapping}
                  </div>
                )}

                {locNotice && (
                  <div className="border border-amber-400/35 bg-amber-400/10 px-3.5 py-2 text-xs text-amber-200">
                    {locNotice}
                  </div>
                )}

                {/* Search Results or Quick Thane Roofs */}
                <div className="sr-scrollbar max-h-48 min-h-24 shrink-0 overflow-y-auto tiny:min-h-14! border border-white/12 bg-[#0b0d0c] divide-y divide-white/[0.07]">
                  {hasTypedQuery ? (
                    <>
                      {placeHits.map((p) => (
                        <button
                          key={`p-${p.id}`}
                          type="button"
                          onClick={() =>
                            void snapCoordinatesToBuilding(p.lat, p.lng, p.name, p.address)
                          }
                          className="flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#d4f56a]/[0.06]"
                        >
                          <MapPin className="size-4 shrink-0 text-[#d4f56a]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-white">
                              {p.name}
                            </span>
                            <span className="block truncate text-[11px] text-neutral-400">
                              {p.address}
                            </span>
                          </span>
                        </button>
                      ))}

                      {osmHits.map((b) => (
                        <button
                          key={`osm-${b.id}`}
                          type="button"
                          onClick={() => pickBuilding(b)}
                          className="flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#d4f56a]/[0.06]"
                        >
                          <Globe className="size-4 shrink-0 text-[#d4f56a]" />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                            {b.name}
                          </span>
                          <span className="shrink-0 text-xs text-neutral-400 tabular-nums">
                            {fmt(b.footprint)} m²
                          </span>
                        </button>
                      ))}

                      {localMatches.map((b) => (
                        <button
                          key={`loc-${b.id}`}
                          type="button"
                          onClick={() => pickBuilding(b)}
                          className="flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#d4f56a]/[0.06]"
                        >
                          <Building2 className="size-4 shrink-0 text-neutral-400" />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                            {b.name}
                          </span>
                          <span className="shrink-0 text-xs text-neutral-400">
                            {lang === "mr" ? b.localityMr : b.locality}
                          </span>
                        </button>
                      ))}

                      {placeHits.length === 0 &&
                        osmHits.length === 0 &&
                        localMatches.length === 0 && (
                          <div className="px-3.5 py-4 text-center text-xs text-neutral-400">
                            {searchingLoc ? t.searchingThane : t.noResults}
                          </div>
                        )}
                    </>
                  ) : (
                    <>
                      <div className="px-3.5 py-2 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                        {t.onboardingLocSuggested}
                      </div>
                      {suggestedRoofs.map((b) => {
                        const active = activeBuilding?.id === b.id;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => pickBuilding(b)}
                            className={cn(
                              "flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors",
                              active ? "bg-[#d4f56a]/[0.09]" : "hover:bg-white/[0.03]",
                            )}
                          >
                            <Building2
                              className={cn(
                                "size-4 shrink-0",
                                active ? "text-[#d4f56a]" : "text-neutral-400",
                              )}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-white">
                                {b.name}
                              </span>
                              <span className="block truncate text-[11px] text-neutral-400">
                                {lang === "mr" ? b.localityMr : b.locality}
                              </span>
                            </span>
                            <span className="shrink-0 text-xs text-neutral-400 tabular-nums">
                              {fmt(b.footprint)} m²
                            </span>
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>

                {/* Active Selection Summary Strip */}
                {activeBuilding && (
                  <div className="flex shrink-0 items-center justify-between gap-3 border border-[#d4f56a]/45 bg-[#d4f56a]/[0.06] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold tracking-wider text-[#d4f56a] uppercase">
                        {t.onboardingLocSelected}
                      </span>
                      <span className="mt-0.5 block truncate font-semibold text-white">
                        {activeBuilding.name} ·{" "}
                        {lang === "mr" ? activeBuilding.localityMr : activeBuilding.locality}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold text-[#d4f56a] tabular-nums">
                      {fmt(activeBuilding.footprint)} m²
                    </span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex h-12 shrink-0 tiny:h-10! items-center justify-center gap-1.5 border border-white/14 bg-[#0b0d0c] px-4 text-sm font-medium text-neutral-300 transition-colors hover:border-white/30 hover:text-white"
                >
                  <ArrowLeft className="size-4" />
                  <span>{t.onboardingBack}</span>
                </button>
                <button
                  type="button"
                  disabled={!activeBuilding}
                  onClick={() => setStep(3)}
                  className="flex h-12 shrink-0 tiny:h-10! flex-1 items-center justify-center gap-2 bg-[#d4f56a] px-5 text-sm font-bold text-[#070808] transition-colors hover:bg-[#e1fb8b] disabled:opacity-50"
                >
                  <span>{t.onboardingContinue}</span>
                  <ArrowRight className="size-4" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 3: CURRENT MONTHLY ELECTRICITY BILL */}
          {step === 3 && (
            <section className="flex min-h-0 flex-col gap-5 short:gap-3.5! tiny:gap-2.5!">
              <div className="shrink-0 text-center">
                <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-white min-[400px]:text-[26px] sm:text-[31px] short:text-[22px]! tiny:text-lg!">
                  {t.onboardingBillTitle}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400 short:mt-1! short:text-[13px]! tiny:hidden">
                  {t.onboardingBillSubtitle}
                </p>
              </div>

              <div className="space-y-3 short:space-y-2!">
                {/* Hairline Bill Numeric Box */}
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-neutral-400">
                    {t.onboardingBillInputLabel}
                  </span>
                  <div className="flex h-14 items-center gap-2 short:h-12! tiny:h-10! border border-white/15 bg-[#0c0e0d] px-4 transition-colors focus-within:border-[#d4f56a]">
                    <span className="text-xl font-bold text-[#d4f56a]">₹</span>
                    <input
                      type="number"
                      min={0}
                      max={MAX_MONTHLY_BILL_INR}
                      step={500}
                      placeholder="5000"
                      value={billText}
                      onChange={(e) => {
                        setBillText(e.target.value);
                        setUserEditedBill(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          finishOnboarding();
                        }
                      }}
                      className="w-full bg-transparent text-2xl short:text-xl! font-bold text-white outline-none tabular-nums placeholder:text-neutral-600"
                    />
                    <span className="shrink-0 text-xs font-medium text-neutral-400">
                      {t.onboardingPerMonth}
                    </span>
                  </div>
                </label>

                {billBelowMin ? (
                  <p className="border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                    {t.billMinHint.replace("{min}", String(MIN_SIZABLE_BILL_INR))}
                  </p>
                ) : billWasCapped ? (
                  <p className="border border-white/15 bg-[#0b0d0c] px-3 py-2 text-xs text-neutral-300">
                    {t.billCappedNote}
                  </p>
                ) : null}

                {/* Quick Bill Amount Buttons */}
                <div className="grid grid-cols-4 gap-2">
                  {billPresets.map((preset) => {
                    const active = Math.abs(parsedBill - preset) < 10;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setBillText(String(preset));
                          setUserEditedBill(true);
                        }}
                        className={cn(
                          "h-10 whitespace-nowrap border px-1 text-xs font-semibold tabular-nums transition-colors tiny:h-8! sm:px-2",
                          active
                            ? "border-[#d4f56a] bg-[#d4f56a]/15 text-[#d4f56a]"
                            : "border-white/12 bg-[#0b0d0c] text-neutral-300 hover:border-white/30 hover:text-white",
                        )}
                      >
                        {fmtInrCompact(preset, lang)}
                      </button>
                    );
                  })}
                </div>

                {/* Instant Real Solar Preview Grid */}
                {previewScenario && activeBuilding && (
                  <div className="border border-white/14 bg-[#0b0d0c]">
                    <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2 text-[11px]">
                      <span className="font-semibold tracking-wider text-neutral-400 uppercase">
                        {t.onboardingBillPreviewTitle}
                      </span>
                      <span className="truncate font-medium text-white">{activeBuilding.name}</span>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-y divide-white/10 tiny:sm:grid-cols-4!">
                      <div className="p-3 short:p-2!">
                        <span className="block text-[11px] text-neutral-400">
                          {t.estMonthlySavings}
                        </span>
                        <span className="mt-1 block text-base font-bold text-[#d4f56a] tabular-nums">
                          {fmtInrCompact(previewScenario.monthlySavings, lang)}
                          {t.onboardingPerMonth}
                        </span>
                      </div>
                      <div className="p-3 short:p-2!">
                        <span className="block text-[11px] text-neutral-400">
                          {t.estRemainingBill}
                        </span>
                        <span className="mt-1 block text-base font-bold text-white tabular-nums">
                          {fmtInrCompact(previewScenario.newMonthlyBill, lang)}
                          {t.onboardingPerMonth}
                        </span>
                      </div>
                      <div className="p-3 short:p-2!">
                        <span className="block text-[11px] text-neutral-400">
                          {t.recommendedSolarLabel}
                        </span>
                        <span className="mt-1 block text-sm font-bold text-white tabular-nums">
                          {previewScenario.systemKw} kW{" "}
                          <span className="text-xs font-medium text-neutral-400">
                            ({previewScenario.recommendedPanels} {t.panels})
                          </span>
                        </span>
                      </div>
                      <div className="p-3 short:p-2!">
                        <span className="block text-[11px] text-neutral-400">{t.estNetCost}</span>
                        <span className="mt-1 block text-sm font-bold text-white tabular-nums">
                          {fmtInrCompact(previewScenario.netCost, lang)}
                          {previewScenario.paybackYears > 0 && (
                            <span className="ml-1 text-[11px] font-normal text-neutral-400">
                              · {fmt(previewScenario.paybackYears, 1)} {t.years}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex h-12 shrink-0 tiny:h-10! items-center justify-center gap-1.5 border border-white/14 bg-[#0b0d0c] px-4 text-sm font-medium text-neutral-300 transition-colors hover:border-white/30 hover:text-white"
                >
                  <ArrowLeft className="size-4" />
                  <span>{t.onboardingBack}</span>
                </button>
                <button
                  type="button"
                  disabled={billBelowMin}
                  onClick={finishOnboarding}
                  className="flex h-12 shrink-0 tiny:h-10! flex-1 items-center justify-center gap-2 bg-[#d4f56a] px-5 text-sm font-bold text-[#070808] transition-colors hover:bg-[#e1fb8b] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>{t.onboardingLaunch}</span>
                  <ArrowRight className="size-4" />
                </button>
              </div>
            </section>
          )}
        </div>
      </main>

      {locModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sr-loc-perm-title"
          onClick={() => setLocModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(ev) => ev.stopPropagation()}
            className="w-full max-w-sm border border-[#d4f56a]/35 bg-[#0d0e0d] p-5 text-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="grid size-10 shrink-0 place-items-center border border-[#d4f56a]/40 bg-[#d4f56a]/12 text-[#d4f56a]">
                  {locPermState === "denied" ? (
                    <MapPin className="size-5" />
                  ) : (
                    <Compass className="size-5" />
                  )}
                </div>
                <h3 id="sr-loc-perm-title" className="text-base font-bold leading-snug text-white">
                  {locPermState === "denied" ? t.locModalDeniedTitle : t.locModalTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLocModalOpen(false)}
                aria-label={t.locModalNotNow}
                className="grid size-7 shrink-0 place-items-center border border-white/10 text-neutral-400 transition-colors hover:border-white/25 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-neutral-300">
              {locPermState === "denied" ? t.locModalDeniedBody : t.locModalBody}
            </p>

            {locPermState === "prompt" && (
              <div className="mt-3 flex items-center gap-2 border border-white/[0.08] bg-[#141614] px-3 py-2 text-[11px] text-neutral-400">
                <ShieldCheck className="size-3.5 shrink-0 text-[#d4f56a]" />
                <span>{t.onboardingLocSubtitle}</span>
              </div>
            )}

            <div className="mt-5 flex items-center gap-2">
              {locPermState === "denied" ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setLocModalOpen(false);
                      searchInputRef.current?.focus();
                    }}
                    className="flex h-10 flex-1 items-center justify-center border border-white/14 bg-[#141614] px-3 text-xs font-medium text-neutral-200 transition-colors hover:border-white/30 hover:text-white"
                  >
                    {t.locModalSearchInstead}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLocModalOpen(false);
                      handleUseMyLocation();
                    }}
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 bg-[#d4f56a] px-3 text-xs font-bold text-[#070808] transition-colors hover:bg-[#e1fb8b]"
                  >
                    <Compass className="size-3.5" />
                    {t.locModalTryAgain}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setLocModalOpen(false)}
                    className="flex h-10 flex-1 items-center justify-center border border-white/14 bg-[#141614] px-3 text-xs font-medium text-neutral-300 transition-colors hover:border-white/30 hover:text-white"
                  >
                    {t.locModalNotNow}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLocModalOpen(false);
                      handleUseMyLocation();
                    }}
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 bg-[#d4f56a] px-3 text-xs font-bold text-[#070808] transition-colors hover:bg-[#e1fb8b]"
                  >
                    <Compass className="size-3.5" />
                    {t.locModalAllow}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
