import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { STRINGS, fmt, fmtInrCompact, type Lang, type Strings } from "./i18n";
import type { SolarResearchResult, SolarSizingResult } from "./ai";
import {
  BUILDINGS,
  DEFAULT_CONFIG,
  calc,
  defaultInputs,
  estimateBaselineBill,
  estimateSuitability,
  footprintPolygon,
  polygonAreaM2,
  polygonCentroid,
  type Building,
  type BuildingType,
  type Inputs,
  type SolarConfig,
  type SolarSourcesReport,
} from "./solar";

const STORAGE_KEY = "sunroof-thane-state-v4";
const LEGACY_STORAGE_KEY = "sunroof-thane-state-v3";
const TYPES: BuildingType[] = ["residential", "commercial", "society"];

interface PersistedState {
  lang?: Lang;
  cfg?: Partial<SolarConfig>;
  inputs?: Record<string, Inputs>;
  analyzed?: string[];
  selectedId?: string | null;
  liveBuildings?: Building[];
  sizingMap?: Record<string, SolarSizingResult>;
}

interface SolarContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Strings;
  cfg: SolarConfig;
  setCfg: React.Dispatch<React.SetStateAction<SolarConfig>>;
  resetCfg: () => void;
  buildings: Building[];
  addBuildings: (incoming: Building[]) => void;
  updateBuildingFootprint: (id: string, footprint: number) => void;
  updateBuildingPolygon: (id: string, polygon: [number, number][]) => void;
  types: Set<BuildingType>;
  setTypes: React.Dispatch<React.SetStateAction<Set<BuildingType>>>;
  toggleType: (ty: BuildingType) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  analyzed: Set<string>;
  toggleAnalyzed: (id: string) => void;
  markAnalyzed: (id: string) => void;
  inputs: Record<string, Inputs>;
  inputsFor: (b: Building) => Inputs;
  patchInputs: (id: string, patch: Partial<Inputs>, fallbackBuilding?: Building) => void;
  resetAllInputs: () => void;
  totalMwh: number;
  avgKwh: number;
  researchMap: Record<string, SolarResearchResult>;
  saveResearch: (id: string, result: SolarResearchResult) => void;
  sourcesMap: Record<string, SolarSourcesReport>;
  saveSourcesReport: (id: string, report: SolarSourcesReport) => void;
  sizingMap: Record<string, SolarSizingResult>;
  saveSizing: (id: string, result: SolarSizingResult) => void;
  downloadPdf: (buildingIds?: string[]) => Promise<void>;
  downloadCsv: (buildingIds?: string[]) => void;
}

const SolarContext = createContext<SolarContextValue | null>(null);

export function SolarProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>("en");
  const [cfg, setCfg] = useState<SolarConfig>(DEFAULT_CONFIG);
  const [liveBuildings, setLiveBuildings] = useState<Building[]>([]);
  const [types, setTypes] = useState<Set<BuildingType>>(() => new Set(TYPES));
  const [selectedId, setSelectedId] = useState<string | null>(BUILDINGS[0]?.id ?? null);
  const [analyzed, setAnalyzed] = useState<Set<string>>(
    () =>
      new Set(
        [
          BUILDINGS[0]?.id ?? "", // Viviana Mall -> Green (Excellent)
          BUILDINGS[1]?.id ?? "", // Korum Mall -> Green (Excellent)
          BUILDINGS[8]?.id ?? "", // Tarangan Towers -> Yellow (Good)
          BUILDINGS[10]?.id ?? "", // Vidarbh Sah Niwas Chawl -> Orange (Moderate)
        ].filter(Boolean),
      ),
  );
  const [inputs, setInputs] = useState<Record<string, Inputs>>({});
  const [researchMap, setResearchMap] = useState<Record<string, SolarResearchResult>>({});
  const [sourcesMap, setSourcesMap] = useState<Record<string, SolarSourcesReport>>({});
  const [sizingMap, setSizingMap] = useState<Record<string, SolarSizingResult>>({});
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw =
        window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedState;
        if (parsed.lang === "en" || parsed.lang === "mr") setLang(parsed.lang);
        if (parsed.cfg && typeof parsed.cfg === "object") {
          const nextCfg = { ...DEFAULT_CONFIG, ...parsed.cfg };
          // Migrate legacy 0.78 baseline PR from older versions to coastal Thane 0.73 calibration
          if (Math.abs(nextCfg.performanceRatio - 0.78) < 0.001) {
            nextCfg.performanceRatio = DEFAULT_CONFIG.performanceRatio;
          }
          setCfg(nextCfg);
        }
        if (parsed.inputs && typeof parsed.inputs === "object") {
          setInputs(parsed.inputs);
        }
        if (Array.isArray(parsed.analyzed)) {
          setAnalyzed(new Set(parsed.analyzed));
        }
        if (Array.isArray(parsed.liveBuildings)) {
          const validBuildings = parsed.liveBuildings.filter(
            (b): b is Building =>
              Boolean(b) &&
              typeof b === "object" &&
              typeof b.id === "string" &&
              typeof b.name === "string" &&
              Number.isFinite(b.lat) &&
              Number.isFinite(b.lng) &&
              Number.isFinite(b.footprint) &&
              b.footprint > 0,
          );
          setLiveBuildings(validBuildings);
        }
        if (parsed.sizingMap && typeof parsed.sizingMap === "object") {
          const cleanedSizing: Record<string, SolarSizingResult> = {};
          for (const [id, entry] of Object.entries(parsed.sizingMap)) {
            if (
              entry &&
              typeof entry === "object" &&
              entry.sanctionedLoadKw !== undefined &&
              entry.recommendedPanels <= Math.max(1, entry.physicalMaxPanels)
            ) {
              cleanedSizing[id] = entry;
            }
          }
          setSizingMap(cleanedSizing);
        }
        if (parsed.selectedId !== undefined) {
          setSelectedId(parsed.selectedId);
        }
      }
    } catch {
      // Ignore malformed local storage
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const payload: PersistedState = {
        lang,
        cfg,
        inputs,
        analyzed: Array.from(analyzed),
        selectedId,
        liveBuildings: liveBuildings.slice(-120),
        sizingMap,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [hydrated, lang, cfg, inputs, analyzed, selectedId, liveBuildings, sizingMap]);

  const buildings = useMemo(() => {
    const byId = new Map<string, Building>();
    for (const b of BUILDINGS) byId.set(b.id, b);
    for (const b of liveBuildings) {
      if (!byId.has(b.id)) byId.set(b.id, b);
    }
    return Array.from(byId.values());
  }, [liveBuildings]);

  const addBuildings = useCallback((incoming: Building[]) => {
    if (incoming.length === 0) return;
    setLiveBuildings((prev) => {
      const existing = new Map(prev.map((b) => [b.id, b]));
      for (const item of incoming) {
        if (!BUILDINGS.some((seed) => seed.id === item.id)) {
          existing.set(item.id, item);
        }
      }
      return Array.from(existing.values()).slice(-120);
    });
  }, []);

  const updateBuildingFootprint = useCallback((id: string, footprint: number) => {
    if (!id.startsWith("pin-")) return;
    const clamped = Math.max(15, Math.min(1500, Math.round(footprint)));
    setLiveBuildings((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        let nextPolygon = b.polygon;
        if (b.polygon && b.polygon.length >= 3) {
          const oldArea = Math.max(1, polygonAreaM2(b.polygon));
          const scale = Math.sqrt(clamped / oldArea);
          const [cLat, cLng] = polygonCentroid(b.polygon);
          nextPolygon = b.polygon.map(
            ([pLat, pLng]) =>
              [
                +(cLat + (pLat - cLat) * scale).toFixed(6),
                +(cLng + (pLng - cLng) * scale).toFixed(6),
              ] as [number, number],
          );
        }
        return {
          ...b,
          footprint: clamped,
          ...(nextPolygon ? { polygon: nextPolygon } : {}),
          suitability: estimateSuitability(clamped, nextPolygon?.length ?? 4),
          bill: estimateBaselineBill(b.type, clamped, b.levels ?? 2),
        };
      }),
    );
  }, []);

  const updateBuildingPolygon = useCallback((id: string, polygon: [number, number][]) => {
    if (polygon.length < 3) return;
    const clean = polygon.map(
      ([lat, lng]) => [+lat.toFixed(6), +lng.toFixed(6)] as [number, number],
    );
    const area = Math.max(15, Math.min(20000, polygonAreaM2(clean)));
    const [lat, lng] = polygonCentroid(clean);
    setLiveBuildings((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        return {
          ...b,
          lat,
          lng,
          polygon: clean,
          footprint: area,
          suitability: estimateSuitability(area, clean.length),
          bill: estimateBaselineBill(b.type, area, b.levels ?? 2),
        };
      }),
    );
  }, []);

  const t = STRINGS[lang];

  const inputsFor = useCallback(
    (b: Building) => inputs[b.id] ?? defaultInputs(b, cfg),
    [inputs, cfg],
  );

  const patchInputs = useCallback(
    (id: string, patch: Partial<Inputs>, fallbackBuilding?: Building) => {
      const b = buildings.find((x) => x.id === id) ?? fallbackBuilding;
      if (!b) return;
      setInputs((prev) => {
        const current = prev[id] ?? defaultInputs(b, cfg);
        return { ...prev, [id]: { ...current, ...patch } };
      });
    },
    [buildings, cfg],
  );

  const toggleAnalyzed = useCallback((id: string) => {
    setAnalyzed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const markAnalyzed = useCallback((id: string) => {
    setAnalyzed((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const toggleType = useCallback((ty: BuildingType) => {
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(ty)) next.delete(ty);
      else next.add(ty);
      return next.size ? next : prev;
    });
  }, []);

  const resetCfg = useCallback(() => setCfg(DEFAULT_CONFIG), []);
  const resetAllInputs = useCallback(() => setInputs({}), []);
  const saveResearch = useCallback((id: string, result: SolarResearchResult) => {
    setResearchMap((prev) => ({ ...prev, [id]: result }));
  }, []);
  const saveSourcesReport = useCallback((id: string, report: SolarSourcesReport) => {
    setSourcesMap((prev) => ({ ...prev, [id]: report }));
    if (report.calibration) {
      const cal = report.calibration;
      setResearchMap((prev) => ({
        ...prev,
        [id]: {
          calibration: cal,
          peakMonthIdx: prev[id]?.peakMonthIdx ?? 3,
          lowMonthIdx: prev[id]?.lowMonthIdx ?? 6,
          avgDailyKwhM2: +(cal.annualGhiKwhM2 / 365).toFixed(2),
          osmAddress: prev[id]?.osmAddress ?? null,
          landmarkTitle: prev[id]?.landmarkTitle ?? null,
          landmarkExtract: prev[id]?.landmarkExtract ?? null,
          aiSummary: prev[id]?.aiSummary ?? "",
          sources: report.providers.filter((p) => p.status !== "unavailable").map((p) => p.name),
        },
      }));
    }
  }, []);
  const saveSizing = useCallback((id: string, result: SolarSizingResult) => {
    setSizingMap((prev) => ({ ...prev, [id]: result }));
    if (result.calibration) {
      setResearchMap((prev) => {
        if (prev[id]?.calibration) return prev;
        return {
          ...prev,
          [id]: {
            calibration: result.calibration,
            peakMonthIdx: 3,
            lowMonthIdx: 6,
            avgDailyKwhM2: +(result.calibration!.annualGhiKwhM2 / 365).toFixed(2),
            osmAddress: null,
            landmarkTitle: null,
            landmarkExtract: null,
            aiSummary: result.reasoning,
            sources: [
              result.model,
              "Open-Meteo Solar Archive (2025)",
              "OpenStreetMap Roof Geometry",
            ],
          },
        };
      });
    }
  }, []);

  const avgKwh = useMemo(
    () =>
      buildings.reduce((s, b) => s + calc(b, defaultInputs(b, cfg), cfg).yearlyKwh, 0) /
      Math.max(1, buildings.length),
    [buildings, cfg],
  );

  const totalMwh = useMemo(
    () =>
      buildings
        .filter((b) => analyzed.has(b.id))
        .reduce((s, b) => s + calc(b, inputsFor(b), cfg).yearlyKwh, 0) / 1000,
    [buildings, analyzed, inputsFor, cfg],
  );

  const downloadPdf = useCallback(
    async (buildingIds?: string[]) => {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();
      const ascii = (s: string) =>
        s
          .replaceAll("CO₂", "CO2")
          .replaceAll("₹", "Rs ")
          .replaceAll("°", " deg")
          .replaceAll("·", "-")
          .replaceAll("—", "-")
          .replaceAll("–", "-")
          .replace(/[^\x20-\x7E]/g, " ");

      const paintDarkPage = () => {
        doc.setFillColor(13, 17, 18);
        doc.rect(0, 0, 210, 297, "F");
        doc.setTextColor(235, 240, 238);
      };

      const targetBuildings = buildingIds?.length
        ? buildings.filter((b) => buildingIds.includes(b.id))
        : buildings.filter((b) => analyzed.has(b.id) || b.id === selectedId);

      const calcForPdf = (b: Building) =>
        calc(b, inputsFor(b), cfg, researchMap[b.id]?.calibration ?? undefined);

      const moneyText = (amount: number) =>
        lang === "mr" ? fmtInrCompact(amount, "mr") : `Rs ${fmt(amount)}`;

      const orientationLabel = (orient?: string) =>
        orient === "east-west" ? t.eastWest : orient === "north" ? t.north : t.south;

      const confidenceLabel = (c: "High" | "Medium" | "Low") =>
        c === "High" ? t.confidenceHigh : c === "Medium" ? t.confidenceMedium : t.confidenceLow;

      const buildSingleRows = (b: Building, r: ReturnType<typeof calc>) => {
        const bInp = inputsFor(b);
        return [
          t.pdfRoofSummary
            .replace("{total}", fmt(r.totalRoofArea, 1))
            .replace("{pct}", String(r.usablePercent))
            .replace("{usable}", fmt(r.usableArea, 1)),
          t.pdfSystemSummary
            .replace("{kw}", fmt(r.systemKw, 1))
            .replace("{panels}", String(r.panels))
            .replace("{watt}", String(r.panelWatt)),
          t.pdfSavingsSummary
            .replace("{monthly}", moneyText(r.monthlySavings))
            .replace("{remaining}", moneyText(r.remainingMonthlyBill))
            .replace("{annual}", moneyText(r.annualSavings)),
          t.pdfGenerationSummary
            .replace("{kwh}", fmt(r.yearlyKwh))
            .replace("{net}", moneyText(r.netCost))
            .replace("{subsidy}", moneyText(r.subsidy)),
          t.pdfPaybackSummary
            .replace("{years}", fmt(r.payback, 1))
            .replace("{load}", String(r.estimatedSanctionedLoadKw)),
          t.pdfOrientationSummary
            .replace("{orient}", orientationLabel(bInp.orientation))
            .replace("{tilt}", String(bInp.roofTilt ?? 20))
            .replace("{conf}", confidenceLabel(r.confidence)),
        ];
      };

      const fetchSatImageDataUrl = async (b: Building): Promise<string | null> => {
        const key = import.meta.env["VITE_GOOGLE_MAPS_API_KEY"] ?? "";
        if (!key) return null;
        const imageUrl = `https://maps.googleapis.com/maps/api/staticmap?center=${b.lat},${b.lng}&zoom=19&size=900x300&maptype=satellite&key=${key}`;
        try {
          const response = await fetch(imageUrl);
          if (!response.ok) return null;
          const blob = await response.blob();
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        } catch {
          return null;
        }
      };

      const drawVectorFootprint = (b: Building, r: ReturnType<typeof calc>) => {
        doc.setFillColor(18, 24, 26);
        doc.setDrawColor(70, 88, 72);
        doc.rect(14, 42, 182, 61, "FD");
        const outline = footprintPolygon(b);
        if (outline.length >= 3) {
          const lats = outline.map((p) => p[0]);
          const lngs = outline.map((p) => p[1]);
          const minLat = Math.min(...lats);
          const maxLat = Math.max(...lats);
          const minLng = Math.min(...lngs);
          const maxLng = Math.max(...lngs);
          const span = Math.max(1e-6, maxLat - minLat, maxLng - minLng);
          const cx = 105;
          const cy = 72.5;
          const scale = 46 / span;
          const midLat = (minLat + maxLat) / 2;
          const midLng = (minLng + maxLng) / 2;
          doc.setDrawColor(190, 242, 100);
          doc.setLineWidth(0.7);
          const pts = outline.map(([lat, lng]) => [
            cx + (lng - midLng) * scale,
            cy - (lat - midLat) * scale,
          ]);
          for (let i = 0; i < pts.length; i++) {
            const p1 = pts[i]!;
            const p2 = pts[(i + 1) % pts.length]!;
            doc.line(p1[0]!, p1[1]!, p2[0]!, p2[1]!);
          }
        }
        if (lang !== "mr") {
          doc.setFontSize(8);
          doc.setTextColor(170, 185, 180);
          doc.text(
            ascii(
              `OSM Vector Roof Footprint (${fmt(r.totalRoofArea)} m2) - ${b.lat.toFixed(4)}, ${b.lng.toFixed(4)}`,
            ),
            18,
            98,
          );
        }
      };

      // Rasterize crisp Devanagari / Unicode text blocks onto a transparent/dark Canvas when Marathi is active
      // because jsPDF's built-in Type1 Helvetica font only encodes WinAnsi ASCII characters.
      const renderUnicodePdfLines = (
        lines: Array<{ text: string; size?: number; color?: string; bold?: boolean }>,
        startXmm: number,
        startYmm: number,
        widthMm = 182,
      ) => {
        const pxPerMm = 6;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(widthMm * pxPerMm);
        const lineHeights = lines.map((l) => Math.round((l.size ?? 10) * 1.45 * 2.2));
        const totalPx = lineHeights.reduce((a, b) => a + b, 0) + 16;
        canvas.height = Math.max(40, totalPx);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#0d1112";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let curY = 12;
        for (let i = 0; i < lines.length; i++) {
          const item = lines[i]!;
          const pxSize = Math.round((item.size ?? 10) * 2.35);
          ctx.font = `${item.bold ? "700" : "400"} ${pxSize}px "Noto Sans Devanagari", system-ui, sans-serif`;
          ctx.fillStyle = item.color ?? "#ebf0ee";
          ctx.textBaseline = "top";
          ctx.fillText(item.text, 0, curY, canvas.width - 4);
          curY += lineHeights[i]!;
        }
        const heightMm = canvas.height / pxPerMm;
        doc.addImage(canvas.toDataURL("image/png"), "PNG", startXmm, startYmm, widthMm, heightMm);
      };

      const sumMwh = targetBuildings.reduce((s, b) => s + calcForPdf(b).yearlyKwh, 0) / 1000;

      if (targetBuildings.length === 1) {
        const b = targetBuildings[0];
        if (!b) return;
        const r = calcForPdf(b);
        paintDarkPage();

        if (lang === "mr") {
          renderUnicodePdfLines(
            [
              { text: t.pdfReportTitle, size: 17, color: "#bef264", bold: true },
              {
                text: `${b.name} (${b.localityMr})`,
                size: 12,
                color: "#ebf0ee",
                bold: true,
              },
              {
                text: `${b.address}${b.osmId ? ` · OSM #${b.osmId}` : ""}`,
                size: 9,
                color: "#aab9b4",
              },
            ],
            14,
            10,
          );
          const satUrl = await fetchSatImageDataUrl(b);
          if (satUrl) {
            doc.addImage(satUrl, "JPEG", 14, 42, 182, 61);
          } else {
            drawVectorFootprint(b, r);
          }
          const rows = buildSingleRows(b, r);
          renderUnicodePdfLines(
            [
              ...rows.map((text) => ({ text, size: 10.5, color: "#ebf0ee" })),
              {
                text: t.pdfAssumptionsLine
                  .replace("{irradiance}", fmt(r.effectiveIrradiance))
                  .replace("{pr}", r.effectivePr.toFixed(2))
                  .replace("{grid}", String(cfg.gridFactor)),
                size: 9,
                color: "#aab9b4",
              },
              { text: t.pdfRefLine, size: 9, color: "#aab9b4" },
              { text: t.pdfDisclaimer, size: 8.5, color: "#aab9b4" },
            ],
            14,
            112,
          );
          doc.save(`sunroof-thane-${b.id}-report-mr.pdf`);
          return;
        }

        doc.setTextColor(190, 242, 100);
        doc.setFontSize(18);
        doc.text(ascii(t.pdfReportTitle), 14, 18);
        doc.setTextColor(235, 240, 238);
        doc.setFontSize(13);
        doc.text(ascii(b.name), 14, 28);
        doc.setFontSize(9);
        doc.text(ascii(`${b.address} - ${b.osmId ? `OSM #${b.osmId}` : t.osmSourceTag}`), 14, 35);

        const satUrl = await fetchSatImageDataUrl(b);
        if (satUrl) {
          doc.addImage(satUrl, "JPEG", 14, 42, 182, 61);
        } else {
          drawVectorFootprint(b, r);
        }

        doc.setTextColor(235, 240, 238);
        doc.setFontSize(10);
        const rows = buildSingleRows(b, r);
        rows.forEach((text, index) => doc.text(ascii(text), 14, 116 + index * 9));
        doc.setFontSize(9);
        doc.setTextColor(170, 185, 180);
        doc.text(
          ascii(
            t.pdfAssumptionsLine
              .replace("{irradiance}", fmt(r.effectiveIrradiance))
              .replace("{pr}", r.effectivePr.toFixed(2))
              .replace("{grid}", String(cfg.gridFactor)),
          ),
          14,
          176,
        );
        doc.text(ascii(t.pdfRefLine), 14, 184);
        doc.text(ascii(t.pdfDisclaimer), 14, 194, { maxWidth: 180 });
        doc.save(`sunroof-thane-${b.id}-report.pdf`);
        return;
      }

      paintDarkPage();
      if (lang === "mr") {
        const blocks: Array<{ text: string; size?: number; color?: string; bold?: boolean }> = [
          { text: t.pdfReportTitle, size: 17, color: "#bef264", bold: true },
          {
            text: t.pdfSelectedTotal
              .replace("{mwh}", fmt(sumMwh, 1))
              .replace("{count}", String(targetBuildings.length)),
            size: 11,
            color: "#ebf0ee",
          },
        ];
        targetBuildings.slice(0, 6).forEach((b) => {
          const r = calcForPdf(b);
          blocks.push(
            {
              text: `${b.name} (${b.localityMr})`,
              size: 12,
              color: "#bef264",
              bold: true,
            },
            {
              text: `${t.suitability}: ${b.suitability}% · ${t.usableArea}: ${fmt(r.usableArea)} m² · ${t.systemSize}: ${fmt(r.systemKw, 1)} kW (${r.panels} ${t.panels})`,
              size: 9.5,
              color: "#ebf0ee",
            },
            {
              text: t.pdfSavingsSummary
                .replace("{monthly}", moneyText(r.monthlySavings))
                .replace("{remaining}", moneyText(r.remainingMonthlyBill))
                .replace("{annual}", moneyText(r.annualSavings)),
              size: 9.5,
              color: "#ebf0ee",
            },
            {
              text: t.pdfGenerationSummary
                .replace("{kwh}", fmt(r.yearlyKwh))
                .replace("{net}", moneyText(r.netCost))
                .replace("{subsidy}", moneyText(r.subsidy)),
              size: 9.5,
              color: "#ebf0ee",
            },
          );
        });
        blocks.push({ text: t.pdfDisclaimer, size: 8.5, color: "#aab9b4" });
        renderUnicodePdfLines(blocks, 14, 14);
        doc.save("sunroof-thane-report-mr.pdf");
        return;
      }

      let y = 20;
      const line = (text: string, size = 11, gap = 7) => {
        doc.setFontSize(size);
        doc.text(ascii(text), 16, y);
        y += gap;
      };
      doc.setTextColor(190, 242, 100);
      line(t.pdfReportTitle, 18, 10);
      doc.setTextColor(235, 240, 238);
      line(
        t.pdfSelectedTotal
          .replace("{mwh}", fmt(sumMwh, 1))
          .replace("{count}", String(targetBuildings.length)),
        11,
        12,
      );
      targetBuildings.forEach((b) => {
        const r = calcForPdf(b);
        if (y > 230) {
          doc.addPage();
          paintDarkPage();
          y = 20;
        }
        doc.setTextColor(190, 242, 100);
        line(`${b.name} (${b.locality})${b.osmId ? ` [OSM #${b.osmId}]` : ""}`, 13, 7);
        doc.setTextColor(175, 185, 182);
        line(b.address, 9, 6);
        doc.setTextColor(235, 240, 238);
        line(
          `${t.suitability}: ${b.suitability}%   ${t.usableArea}: ${fmt(r.usableArea)} m2   ${t.systemSize}: ${fmt(r.systemKw, 1)} kW (${r.panels})`,
        );
        line(
          t.pdfSavingsSummary
            .replace("{monthly}", moneyText(r.monthlySavings))
            .replace("{remaining}", moneyText(r.remainingMonthlyBill))
            .replace("{annual}", moneyText(r.annualSavings)),
        );
        line(
          `${t.yearlyGeneration}: ${fmt(r.yearlyKwh)} kWh   ${t.payback}: ${fmt(r.payback, 1)} ${t.years}`,
        );
        line(`${t.netCost}: ${moneyText(r.netCost)} (${t.subsidy}: ${moneyText(r.subsidy)})`);
        line(`${t.co2}: ${fmt(r.co2)} ${t.kgYear}   ${t.trees}: ${fmt(r.trees)}`, 11, 12);
      });
      doc.setTextColor(170, 185, 180);
      line(
        t.pdfAssumptionsLine
          .replace("{irradiance}", fmt(cfg.irradianceKwhPerKw))
          .replace("{pr}", String(cfg.performanceRatio))
          .replace("{grid}", String(cfg.gridFactor)),
        9,
        6,
      );
      line(t.pdfDisclaimer, 9, 7);
      doc.save("sunroof-thane-report.pdf");
    },
    [buildings, analyzed, selectedId, inputsFor, cfg, researchMap, lang, t],
  );

  const downloadCsv = useCallback(
    (buildingIds?: string[]) => {
      const targetBuildings = buildingIds?.length
        ? buildings.filter((b) => buildingIds.includes(b.id))
        : buildings;
      const headers = [
        "ID",
        "OSM_Way_ID",
        "Name",
        "Locality",
        "Type",
        "Footprint_m2",
        "Suitability_%",
        "System_kW",
        "Panels",
        "Yearly_kWh",
        "Annual_Savings_INR",
        "Gross_Cost_INR",
        "Subsidy_INR",
        "Net_Cost_INR",
        "Payback_Years",
        "CO2_Avoided_kg_yr",
      ];
      const rows = targetBuildings.map((b) => {
        const r = calc(b, inputsFor(b), cfg);
        return [
          b.id,
          b.osmId ?? "",
          `"${b.name.replaceAll('"', '""')}"`,
          `"${b.locality}"`,
          b.type,
          b.footprint,
          b.suitability,
          r.systemKw.toFixed(2),
          r.panels,
          Math.round(r.yearlyKwh),
          Math.round(r.annualSavings),
          Math.round(r.grossCost),
          Math.round(r.subsidy),
          Math.round(r.netCost),
          r.payback.toFixed(2),
          Math.round(r.co2),
        ].join(",");
      });
      const csv = [headers.join(","), ...rows].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sunroof-thane-estimates.csv";
      a.click();
      URL.revokeObjectURL(url);
    },
    [buildings, inputsFor, cfg],
  );

  const value: SolarContextValue = {
    lang,
    setLang,
    t,
    cfg,
    setCfg,
    resetCfg,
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
    toggleAnalyzed,
    markAnalyzed,
    inputs,
    inputsFor,
    patchInputs,
    resetAllInputs,
    totalMwh,
    avgKwh,
    researchMap,
    saveResearch,
    sourcesMap,
    saveSourcesReport,
    sizingMap,
    saveSizing,
    downloadPdf,
    downloadCsv,
  };

  return <SolarContext.Provider value={value}>{children}</SolarContext.Provider>;
}

export function useSolar() {
  const ctx = useContext(SolarContext);
  if (!ctx) throw new Error("useSolar must be used inside SolarProvider");
  return ctx;
}
