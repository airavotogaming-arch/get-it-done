import type { SiteSolarCalibration, SolarSourcesReport } from "./solar";

export interface SolarAdvisorContext {
  buildingName: string;
  locality: string;
  buildingType: "residential" | "commercial" | "society";
  footprintM2: number;
  suitabilityPct: number;
  usableAreaM2: number;
  usablePct: number;
  monthlyBillInr: number;
  systemKw: number;
  panels: number;
  panelWatt?: number | undefined;
  fittedPanels?: number | undefined;
  roofAxisDeg?: number | undefined;
  yearlyKwh: number;
  dailyKwh?: number | undefined;
  perPanelDailyKwh?: number | undefined;
  recommendedInverterKw?: number | undefined;
  annualSavingsInr: number;
  grossCostInr: number;
  subsidyInr: number;
  netCostInr: number;
  paybackYears: number;
  net25YearInr: number;
  billCoverPct: number;
  co2KgPerYear: number;
  tariffInrPerKwh: number;
  effectiveIrradiance?: number | undefined;
  effectivePr?: number | undefined;
  isCalibrated?: boolean | undefined;
  sunshineHoursPerYear?: number | undefined;
  meanTempC?: number | undefined;
  yearLabel?: string | undefined;
  dcrRequired?: boolean | undefined;
  subsidyEligibleKw?: number | undefined;
  estimatedSanctionedLoadKw?: number | undefined;
}

export interface SolarResearchResult {
  calibration: SiteSolarCalibration | null;
  peakMonthIdx: number;
  lowMonthIdx: number;
  avgDailyKwhM2: number | null;
  osmAddress: string | null;
  landmarkTitle: string | null;
  landmarkExtract: string | null;
  aiSummary: string;
  sources: string[];
}

export interface SolarSizingResult {
  buildingId: string;
  recommendedPanels: number;
  recommendedKw: number;
  physicalMaxPanels: number;
  usableRoofPct: number;
  estimatedMonthlyBillInr: number;
  sanctionedLoadKw?: number | undefined;
  subsidyEligibleInr?: number | undefined;
  dcrRequired?: boolean | undefined;
  obstaclesNote: string;
  loadProfile: string;
  reasoning: string;
  model: string;
  calibration: SiteSolarCalibration | null;
}

export interface AdvisorPlaceMatch {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  type: "residential" | "commercial" | "society";
}

export type AdvisorAction =
  | { type: "fly_to_place"; place: AdvisorPlaceMatch }
  | { type: "focus_active_roof" }
  | { type: "zoom_in" }
  | { type: "zoom_out" }
  | { type: "auto_mark_roof" }
  | { type: "capture_snapshot" }
  | { type: "set_3d"; enabled: boolean }
  | { type: "set_map_type"; mapType: "satellite" | "hybrid" | "roadmap" };

export async function streamSolarAdvisor(
  params: {
    question: string;
    lang: "en" | "mr";
    history?: Array<{ role: "user" | "assistant"; content: string }> | undefined;
    context?: SolarAdvisorContext | undefined;
  },
  onDelta: (chunk: string) => void,
  signal?: AbortSignal | undefined,
  onPlaces?: ((places: AdvisorPlaceMatch[]) => void) | undefined,
  onActions?: ((actions: AdvisorAction[]) => void) | undefined,
): Promise<void> {
  const res = await fetch("/api/solar-advisor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  if (!res.body) {
    throw new Error("EMPTY_STREAM");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";

    for (const evt of events) {
      for (const line of evt.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;
        const msg = JSON.parse(jsonStr) as {
          delta?: string;
          places?: AdvisorPlaceMatch[];
          actions?: AdvisorAction[];
          error?: string;
          done?: boolean;
        };
        if (msg.error) {
          throw new Error(msg.error);
        }
        if (Array.isArray(msg.places) && msg.places.length > 0) {
          onPlaces?.(msg.places);
        }
        if (Array.isArray(msg.actions) && msg.actions.length > 0) {
          onActions?.(msg.actions);
        }
        if (msg.delta) {
          onDelta(msg.delta);
        }
      }
    }
  }
}

export async function fetchSolarResearch(
  params: {
    buildingName: string;
    locality: string;
    lat: number;
    lng: number;
    buildingType: "residential" | "commercial" | "society";
    footprintM2: number;
    suitabilityPct: number;
    usableAreaM2: number;
    usablePct: number;
    monthlyBillInr: number;
    systemKw: number;
    panels: number;
    panelWatt?: number | undefined;
    fittedPanels: number;
    roofAxisDeg: number;
    tariffInrPerKwh: number;
    subsidyInr: number;
    netCostInr: number;
    lang: "en" | "mr";
  },
  signal?: AbortSignal | undefined,
): Promise<SolarResearchResult> {
  const res = await fetch("/api/solar-research", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as SolarResearchResult;
}

export async function fetchSolarSizing(
  params: {
    buildingId: string;
    buildingName: string;
    locality: string;
    lat: number;
    lng: number;
    buildingType: "residential" | "commercial" | "society";
    levels: number;
    footprintM2: number;
    polygon?: [number, number][] | undefined;
    polygonVertices: number;
    roofAxisDeg: number;
    physicalMaxPanels: number;
    panelWatt: number;
    tariffInrPerKwh: number;
    baselineMonthlyBillInr: number;
    sanctionedLoadKw?: number | undefined;
    lang: "en" | "mr";
  },
  signal?: AbortSignal | undefined,
): Promise<SolarSizingResult> {
  const res = await fetch("/api/solar-sizing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as SolarSizingResult;
}

export interface PeakSunRecordResult {
  buildingId: string;
  buildingName: string;
  locality: string;
  aiSunPct: number;
  zone: "shade" | "mid" | "peak";
  headline: string;
  recordSummary: string;
  currentMonthNote: string;
  tip: string;
  // 1-year rolling record
  annualGhiKwhM2: number;
  peakDayKwhM2: number;
  peakDate: string;
  sunnyDaysCount: number;
  meanTempC: number;
  peakMonthsLabel: string;
  // Current month live record
  currentMonthLabel: string;
  currentMonthAvgKwhM2: number;
  currentMonthPeakKwhM2: number;
  currentMonthTotalKwhM2: number;
  currentMonthSunnyDays: number;
  currentMonthDaysCount: number;
  currentMonthMeanTempC: number;
  model: string;
  sources: string[];
}

export async function fetchPeakSunRecord(
  params: {
    buildingId: string;
    buildingName: string;
    locality: string;
    lat: number;
    lng: number;
    suitabilityPct: number;
    levels: number;
    footprintM2: number;
    lang: "en" | "mr";
  },
  signal?: AbortSignal | undefined,
): Promise<PeakSunRecordResult> {
  const res = await fetch("/api/peak-sun-record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as PeakSunRecordResult;
}

export async function fetchSolarSources(
  params: {
    buildingId: string;
    buildingName: string;
    lat: number;
    lng: number;
    buildingType: "residential" | "commercial" | "society";
    tiltDeg: number;
    orientation: "south" | "east-west" | "north";
    hasOsmPolygon: boolean;
    osmId?: number | undefined;
    footprintM2: number;
    levels?: number | undefined;
  },
  signal?: AbortSignal | undefined,
): Promise<SolarSourcesReport> {
  const res = await fetch("/api/solar-sources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as SolarSourcesReport;
}

export interface BillCalculatorAiResult {
  headline: string;
  summary: string;
  nextStep: string;
  model: string;
}

export async function fetchBillCalculatorAnalysis(
  params: {
    buildingName: string;
    locality: string;
    buildingType: "residential" | "commercial" | "society";
    currentMonthlyBill: number;
    newMonthlyBill: number;
    monthlySavings: number;
    annualSavings: number;
    estimatedMonthlyKwh: number;
    billCoverPct: number;
    recommendedPanels: number;
    maxPanels: number;
    systemKw: number;
    recommendedInverterKw: number;
    yearlyKwh: number;
    grossCost: number;
    subsidy: number;
    netCost: number;
    paybackYears: number;
    net25YearSavings: number;
    tariff: number;
    estimatedSanctionedLoadKw: number;
    exceedsSanctionedLoad: boolean;
    roofCapped: boolean;
    dcrRequired: boolean;
    lang: "en" | "mr";
  },
  signal?: AbortSignal | undefined,
): Promise<BillCalculatorAiResult> {
  const res = await fetch("/api/bill-calculator", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as BillCalculatorAiResult;
}

export interface AttachmentAnalysisResult {
  reply: string;
  kind: "bill" | "roof" | "other";
  extractedBillInr: number | null;
  extractedUnitsKwh: number | null;
  extractedLoadKw: number | null;
  model: string;
}

export async function analyzeChatAttachments(
  params: {
    question?: string | undefined;
    lang: "en" | "mr";
    attachments: Array<{ name: string; dataUrl: string; sourceType?: "image" | "pdf" }>;
    context?: SolarAdvisorContext | undefined;
  },
  signal?: AbortSignal | undefined,
): Promise<AttachmentAnalysisResult> {
  const res = await fetch("/api/analyze-attachment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as AttachmentAnalysisResult;
}

export interface SamRoofResult {
  polygon: [number, number][];
  footprintM2: number;
  source: "sam2" | "auto-edge";
}

export async function segmentRoofWithSam2(
  params: { lat: number; lng: number; zoom?: number },
  signal?: AbortSignal | undefined,
): Promise<SamRoofResult> {
  const res = await fetch("/api/segment-roof", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as SamRoofResult;
}

export interface RooftopSnapshotRaw {
  imageDataUrl: string;
  width: number;
  height: number;
  originTileX: number;
  originTileY: number;
  zoom: number;
  lat: number;
  lng: number;
}

export interface RooftopSnapshotCard {
  imageDataUrl: string;
  buildingName: string;
  subtitle: string;
  lat: number;
  lng: number;
  zoom: number;
  footprintM2?: number | undefined;
  systemKw?: number | undefined;
}

export async function fetchRooftopSnapshot(
  params: { lat: number; lng: number; zoom?: number },
  signal?: AbortSignal | undefined,
): Promise<RooftopSnapshotRaw> {
  const res = await fetch("/api/rooftop-snapshot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }

  return (await res.json()) as RooftopSnapshotRaw;
}

function projectToPatchPx(
  lat: number,
  lng: number,
  originTileX: number,
  originTileY: number,
  zoom: number,
): [number, number] {
  const tileSize = 256;
  const n = 2 ** zoom;
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [(xFloat - originTileX) * tileSize, (yFloat - originTileY) * tileSize];
}

export async function renderRooftopSnapshotWithOverlay(
  raw: RooftopSnapshotRaw,
  meta: {
    buildingName: string;
    subtitle: string;
    polygon?: [number, number][] | undefined;
    footprintM2?: number | undefined;
    systemKw?: number | undefined;
  },
): Promise<RooftopSnapshotCard> {
  const outW = 768;
  const outH = 768;
  const scaleX = outW / raw.width;
  const scaleY = outH / raw.height;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("SNAPSHOT_IMAGE_LOAD_FAILED"));
    el.src = raw.imageDataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      imageDataUrl: raw.imageDataUrl,
      buildingName: meta.buildingName,
      subtitle: meta.subtitle,
      lat: raw.lat,
      lng: raw.lng,
      zoom: raw.zoom,
      footprintM2: meta.footprintM2,
      systemKw: meta.systemKw,
    };
  }

  ctx.drawImage(img, 0, 0, outW, outH);

  // Subtle dark vignette around edges for matte-obsidian polish
  const vignette = ctx.createRadialGradient(
    outW / 2,
    outH / 2,
    outW * 0.28,
    outW / 2,
    outH / 2,
    outW * 0.72,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(10,11,10,0.42)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, outW, outH);

  // Draw crisp electric-lime rooftop polygon or target crosshair
  const poly = meta.polygon && meta.polygon.length >= 3 ? meta.polygon : null;
  if (poly) {
    ctx.save();
    ctx.beginPath();
    poly.forEach(([plat, plng], i) => {
      const [px, py] = projectToPatchPx(plat, plng, raw.originTileX, raw.originTileY, raw.zoom);
      if (i === 0) ctx.moveTo(px * scaleX, py * scaleY);
      else ctx.lineTo(px * scaleX, py * scaleY);
    });
    ctx.closePath();
    ctx.fillStyle = "rgba(212, 245, 106, 0.22)";
    ctx.fill();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(12, 13, 12, 0.65)";
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = "#d4f56a";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
  } else {
    const [cx, cy] = projectToPatchPx(raw.lat, raw.lng, raw.originTileX, raw.originTileY, raw.zoom);
    const rx = cx * scaleX;
    const ry = cy * scaleY;
    ctx.save();
    ctx.beginPath();
    ctx.arc(rx, ry, 24, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(212, 245, 106, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "#d4f56a";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#d4f56a";
    ctx.fill();
    ctx.restore();
  }

  // Bottom matte-obsidian caption strip
  const barH = 84;
  ctx.fillStyle = "rgba(12, 13, 12, 0.86)";
  ctx.fillRect(0, outH - barH, outW, barH);
  ctx.fillStyle = "#d4f56a";
  ctx.fillRect(0, outH - barH, outW, 2);

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 22px system-ui, -apple-system, sans-serif";
  const clippedName =
    meta.buildingName.length > 36 ? `${meta.buildingName.slice(0, 35)}…` : meta.buildingName;
  ctx.fillText(clippedName, 22, outH - 46);

  ctx.fillStyle = "#a3a3a3";
  ctx.font = "500 14px system-ui, -apple-system, sans-serif";
  const coords = `${raw.lat.toFixed(5)}, ${raw.lng.toFixed(5)}`;
  const statsParts = [
    meta.footprintM2 ? `${Math.round(meta.footprintM2)} m²` : null,
    meta.systemKw ? `${meta.systemKw.toFixed(1)} kW` : null,
    coords,
  ].filter(Boolean);
  ctx.fillText(statsParts.join("  •  "), 22, outH - 20);

  return {
    imageDataUrl: canvas.toDataURL("image/png"),
    buildingName: meta.buildingName,
    subtitle: meta.subtitle,
    lat: raw.lat,
    lng: raw.lng,
    zoom: raw.zoom,
    footprintM2: meta.footprintM2,
    systemKw: meta.systemKw,
  };
}
