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

export async function streamSolarAdvisor(
  params: {
    question: string;
    lang: "en" | "mr";
    history?: Array<{ role: "user" | "assistant"; content: string }> | undefined;
    context?: SolarAdvisorContext | undefined;
  },
  onDelta: (chunk: string) => void,
  signal?: AbortSignal | undefined,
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
          error?: string;
          done?: boolean;
        };
        if (msg.error) {
          throw new Error(msg.error);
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
