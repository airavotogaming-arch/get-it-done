import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  DEFAULT_CONFIG,
  estimateSanctionedLoadKw,
  maxPhysicalPanelsForBuilding,
  subsidyFor,
  type SiteSolarCalibration,
} from "./solar";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const OPEN_METEO_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php";
const USER_AGENT = "SunRoofThane/1.0 (https://sunroof-thane.local)";

const PRIMARY_MODEL = "qwen/qwen3.8-27b";
const FALLBACK_MODEL = "openai/gpt-oss-20b";

const AdvisorContextSchema = z
  .object({
    buildingName: z.string().max(160),
    locality: z.string().max(120),
    buildingType: z.enum(["residential", "commercial", "society"]),
    footprintM2: z.number().nonnegative(),
    suitabilityPct: z.number().min(0).max(100),
    usableAreaM2: z.number().nonnegative(),
    usablePct: z.number().min(1).max(100),
    monthlyBillInr: z.number().nonnegative(),
    systemKw: z.number().nonnegative(),
    panels: z.number().int().nonnegative(),
    panelWatt: z.number().int().min(300).max(700).optional(),
    fittedPanels: z.number().int().nonnegative().optional(),
    roofAxisDeg: z.number().min(0).max(360).optional(),
    yearlyKwh: z.number().nonnegative(),
    dailyKwh: z.number().nonnegative().optional(),
    perPanelDailyKwh: z.number().nonnegative().optional(),
    recommendedInverterKw: z.number().nonnegative().optional(),
    annualSavingsInr: z.number().nonnegative(),
    grossCostInr: z.number().nonnegative(),
    subsidyInr: z.number().nonnegative(),
    netCostInr: z.number().nonnegative(),
    paybackYears: z.number().nonnegative(),
    net25YearInr: z.number(),
    billCoverPct: z.number().nonnegative(),
    co2KgPerYear: z.number().nonnegative(),
    tariffInrPerKwh: z.number().nonnegative(),
    effectiveIrradiance: z.number().nonnegative().optional(),
    effectivePr: z.number().nonnegative().optional(),
    isCalibrated: z.boolean().optional(),
    sunshineHoursPerYear: z.number().nonnegative().optional(),
    meanTempC: z.number().optional(),
    yearLabel: z.string().max(20).optional(),
  })
  .optional();

const AdvisorRequestSchema = z.object({
  question: z.string().trim().min(2).max(600),
  lang: z.enum(["en", "mr"]),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .max(6)
    .optional(),
  context: AdvisorContextSchema,
});

const ResearchRequestSchema = z.object({
  buildingName: z.string().trim().min(1).max(160),
  locality: z.string().trim().min(1).max(120),
  lat: z.number().min(18.7).max(19.6),
  lng: z.number().min(72.6).max(73.4),
  buildingType: z.enum(["residential", "commercial", "society"]),
  footprintM2: z.number().positive(),
  suitabilityPct: z.number().min(0).max(100),
  usableAreaM2: z.number().nonnegative(),
  usablePct: z.number().min(1).max(100),
  monthlyBillInr: z.number().nonnegative(),
  systemKw: z.number().nonnegative(),
  panels: z.number().int().nonnegative(),
  panelWatt: z.number().int().min(300).max(700).optional(),
  fittedPanels: z.number().int().nonnegative(),
  roofAxisDeg: z.number().min(0).max(360),
  tariffInrPerKwh: z.number().nonnegative(),
  subsidyInr: z.number().nonnegative(),
  netCostInr: z.number().nonnegative(),
  lang: z.enum(["en", "mr"]),
});

const SizingRequestSchema = z.object({
  buildingId: z.string().trim().min(1).max(120),
  buildingName: z.string().trim().min(1).max(160),
  locality: z.string().trim().min(1).max(120),
  lat: z.number().min(18.7).max(19.6),
  lng: z.number().min(72.6).max(73.4),
  buildingType: z.enum(["residential", "commercial", "society"]),
  levels: z.number().int().min(1).max(80),
  footprintM2: z.number().positive().max(250000),
  polygon: z
    .array(z.tuple([z.number().min(18.7).max(19.6), z.number().min(72.6).max(73.4)]))
    .max(500)
    .optional(),
  polygonVertices: z.number().int().min(3).max(500),
  roofAxisDeg: z.number().min(0).max(360),
  physicalMaxPanels: z.number().int().min(0).max(5000),
  panelWatt: z.number().int().min(300).max(700),
  tariffInrPerKwh: z.number().positive().max(50),
  baselineMonthlyBillInr: z.number().nonnegative().max(10000000),
  sanctionedLoadKw: z.number().positive().max(10000).optional(),
  lang: z.enum(["en", "mr"]),
});

const GroqSizingOutputSchema = z.object({
  recommendedPanels: z.coerce.number().finite(),
  usableRoofPct: z.coerce.number().finite(),
  estimatedMonthlyBillInr: z.coerce.number().finite(),
  sanctionedLoadKw: z.coerce.number().finite().optional(),
  obstaclesNote: z.string().trim().min(2).max(400),
  loadProfile: z.string().trim().min(2).max(240),
  reasoning: z.string().trim().min(8).max(800),
});

const PeakSunRecordSchema = z.object({
  buildingId: z.string().trim().min(1).max(120),
  buildingName: z.string().trim().min(1).max(160),
  locality: z.string().trim().min(1).max(120),
  lat: z.number().min(18.7).max(19.6),
  lng: z.number().min(72.6).max(73.4),
  suitabilityPct: z.number().min(0).max(100),
  levels: z.number().int().min(1).max(80),
  footprintM2: z.number().positive().max(250000),
  lang: z.enum(["en", "mr"]),
});

const PeakSunGroqOutputSchema = z.object({
  headline: z.string().trim().min(2).max(140),
  recordSummary: z.string().trim().min(10).max(700),
  currentMonthNote: z.string().trim().min(8).max(400).optional(),
  tip: z.string().trim().min(4).max(280),
  aiSunPct: z.coerce.number().min(10).max(98).optional(),
  sources: z.array(z.string().trim().min(1).max(260)).max(5).optional(),
});

async function resolveGroqApiKey(): Promise<string> {
  const fromEnv = process.env["GROQ_API_KEY"]?.trim();
  if (fromEnv) return fromEnv;

  try {
    const envPath = path.resolve(process.cwd(), ".env.local");
    const raw = await fs.readFile(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (key !== "GROQ_API_KEY") continue;
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  } catch {
    // No .env.local in production
  }
  return "";
}

function isSameOriginPost(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser or same-origin server call without Origin
  try {
    const originHost = new URL(origin).host;
    const forwardedHost = request.headers.get("x-forwarded-host");
    const host = forwardedHost ?? request.headers.get("host");
    return Boolean(host && originHost === host);
  } catch {
    return false;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const API_RATE_WINDOW_MS = 60_000;
const MAX_API_RPM = 30;
const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (cf || realIp || forwarded || "unknown-client").slice(0, 120);
}

function isWithinApiRateLimit(request: Request): boolean {
  const clientKey = getClientIp(request);
  const now = Date.now();
  const current = apiRateBuckets.get(clientKey);
  if (!current || current.resetAt <= now) {
    apiRateBuckets.set(clientKey, { count: 1, resetAt: now + API_RATE_WINDOW_MS });
  } else if (current.count >= MAX_API_RPM) {
    return false;
  } else {
    current.count += 1;
  }

  if (apiRateBuckets.size > 1_000) {
    for (const [key, value] of apiRateBuckets) {
      if (value.resetAt <= now) apiRateBuckets.delete(key);
    }
  }
  return true;
}

function buildAdvisorSystemPrompt(
  lang: "en" | "mr",
  context?: z.infer<typeof AdvisorContextSchema>,
): string {
  const langRule =
    lang === "mr"
      ? "Reply in clear, natural Marathi (मराठी) using Devanagari script. Keep numbers, kW, kWh, and ₹ clear."
      : "Reply in crisp, helpful English with Indian currency formatting (₹).";

  const dataBlock = context
    ? [
        `Active property metrics in SunRoof Thane:`,
        `- Building: ${context.buildingName} (${context.locality}, ${context.buildingType})`,
        `- Roof footprint: ${Math.round(context.footprintM2)} m² | Usable roof (${Math.round(context.usablePct)}%): ${Math.round(context.usableAreaM2)} m² | Suitability: ${Math.round(context.suitabilityPct)}%`,
        `- Geometric panel fit: ${context.panels} panels (${context.panelWatt ?? 550}W, 2.28m×1.13m each${context.fittedPanels !== undefined ? `, ${context.fittedPanels} physically placed inside polygon` : ""}${context.roofAxisDeg !== undefined ? `, roof axis ${context.roofAxisDeg}°` : ""})`,
        `- System size: ${context.systemKw.toFixed(1)} kW${context.recommendedInverterKw ? ` | Suggested inverter: ${context.recommendedInverterKw} kVA` : ""}`,
        `- Irradiance source: ${context.isCalibrated ? `Measured Open-Meteo ${context.yearLabel ?? "2025"} solar archive (${Math.round(context.effectiveIrradiance ?? 1830)} kWh/m²/yr, PR ${(context.effectivePr ?? 0.76).toFixed(2)}${context.sunshineHoursPerYear ? `, ${Math.round(context.sunshineHoursPerYear)} sunshine hrs/yr` : ""}${context.meanTempC !== undefined ? `, ${context.meanTempC.toFixed(1)}°C mean` : ""})` : `Standard Thane baseline (${Math.round(context.effectiveIrradiance ?? 1400)} kWh/kW × PR ${(context.effectivePr ?? 0.78).toFixed(2)})`}`,
        `- Electricity output: ${Math.round(context.yearlyKwh)} kWh/year (~${(context.dailyKwh ?? context.yearlyKwh / 365).toFixed(1)} kWh/day, ~${(context.perPanelDailyKwh ?? 2.1).toFixed(2)} kWh/panel/day)`,
        `- Bill & Savings: Monthly bill ₹${Math.round(context.monthlyBillInr)} (tariff ₹${context.tariffInrPerKwh}/kWh) | ${Math.round(context.billCoverPct)}% bill covered | Annual savings ₹${Math.round(context.annualSavingsInr)}`,
        `- Financials: Gross ₹${Math.round(context.grossCostInr)} | Subsidy ₹${Math.round(context.subsidyInr)} | Net ₹${Math.round(context.netCostInr)} | Payback ${context.paybackYears.toFixed(1)} yrs | 25-yr net ₹${Math.round(context.net25YearInr)}`,
      ].join("\n")
    : "General Thane, Maharashtra rooftop solar context (MSEDCL net metering, PM Surya Ghar subsidy, Konkan monsoon).";

  return [
    "You are the SunRoof Thane Solar Engineering & Subsidy Advisor.",
    langRule,
    "Rules:",
    "- Show clear calculation reasoning using ONLY the exact numbers provided below (never invent conflicting areas or costs).",
    "- Explain *why* panels fit where they do (19.2°N Thane latitude -> ~18–20° South-facing tilt, parapet setback, row spacing) and *how* electricity is generated per day/month.",
    "- Keep answers concise, structured, and directly useful (under 180 words unless asked for more). No raw HTML.",
    "",
    dataBlock,
  ].join("\n");
}

async function fetchOpenMeteo2025(
  lat: number,
  lng: number,
): Promise<{
  calibration: SiteSolarCalibration;
  peakMonthIdx: number;
  lowMonthIdx: number;
  avgDailyKwhM2: number;
  meanHumidityPct: number;
} | null> {
  const url =
    `${OPEN_METEO_ARCHIVE_URL}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&start_date=2025-01-01&end_date=2025-12-31` +
    `&daily=shortwave_radiation_sum,sunshine_duration,temperature_2m_mean,relative_humidity_2m_mean&timezone=Asia/Kolkata`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      daily?: {
        time?: string[];
        shortwave_radiation_sum?: Array<number | null>;
        sunshine_duration?: Array<number | null>;
        temperature_2m_mean?: Array<number | null>;
        relative_humidity_2m_mean?: Array<number | null>;
      };
    };

    const times = data.daily?.time ?? [];
    const rads = data.daily?.shortwave_radiation_sum ?? [];
    const suns = data.daily?.sunshine_duration ?? [];
    const temps = data.daily?.temperature_2m_mean ?? [];
    const hums = data.daily?.relative_humidity_2m_mean ?? [];
    if (times.length < 300 || rads.length !== times.length) return null;

    const monthlyMj = new Array<number>(12).fill(0);
    let totalMj = 0;
    let totalSunSec = 0;
    let tempSum = 0;
    let tempCount = 0;
    let humSum = 0;
    let humCount = 0;

    for (let i = 0; i < times.length; i++) {
      const m = Number(times[i]!.slice(5, 7)) - 1;
      const mj = rads[i] ?? 0;
      if (m >= 0 && m < 12 && Number.isFinite(mj)) {
        monthlyMj[m]! += mj;
        totalMj += mj;
      }
      const sun = suns[i] ?? 0;
      if (Number.isFinite(sun)) totalSunSec += sun;
      const t = temps[i];
      if (typeof t === "number" && Number.isFinite(t)) {
        tempSum += t;
        tempCount++;
      }
      const h = hums[i];
      if (typeof h === "number" && Number.isFinite(h)) {
        humSum += h;
        humCount++;
      }
    }

    if (totalMj <= 0) return null;
    const annualGhiKwhM2 = Math.round((totalMj / 3.6) * 10) / 10;
    const sunshineHoursPerYear = Math.round(totalSunSec / 3600);
    const meanTempC = tempCount > 0 ? Math.round((tempSum / tempCount) * 10) / 10 : 27.4;
    const meanHumidityPct = humCount > 0 ? Math.round(humSum / humCount) : 74;

    // Coastal Maharashtra PVsyst/PVWatts derated PR:
    // Base system efficiency (inverter + DC/AC wiring + IAM = 0.87)
    // * Thermal cell loss (NOCT ~ meanTemp + 20°C in Thane sun)
    // * Construction dust soiling + Konkan coastal humidity factor (~9% total loss -> ~0.71–0.74 PR)
    const estimatedCellTemp = meanTempC + 20;
    const tempLoss = Math.max(0.04, (estimatedCellTemp - 25) * 0.0038);
    const coastalSoilingAndHumidityFactor = meanHumidityPct >= 70 ? 0.905 : 0.92;
    const tempDeratedPr =
      Math.round(
        Math.max(0.67, Math.min(0.76, 0.87 * coastalSoilingAndHumidityFactor * (1 - tempLoss))) *
          1000,
      ) / 1000;

    const monthlyShare = monthlyMj.map((v) => Math.round((v / totalMj) * 10000) / 10000);
    let peakMonthIdx = 0;
    let lowMonthIdx = 0;
    for (let i = 1; i < 12; i++) {
      if (monthlyMj[i]! > monthlyMj[peakMonthIdx]!) peakMonthIdx = i;
      if (monthlyMj[i]! < monthlyMj[lowMonthIdx]!) lowMonthIdx = i;
    }

    return {
      calibration: {
        annualGhiKwhM2,
        sunshineHoursPerYear,
        meanTempC,
        tempDeratedPr,
        monthlyShare,
        yearLabel: "2025",
      },
      peakMonthIdx,
      lowMonthIdx,
      avgDailyKwhM2: Math.round((annualGhiKwhM2 / times.length) * 100) / 100,
      meanHumidityPct,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNearbyBuildingShadeContext(
  lat: number,
  lng: number,
  targetLevels: number,
): Promise<{ tallerNeighbors: number; maxNeighborLevels: number }> {
  const query = `[out:json][timeout:3];(way["building"]["building:levels"](around:75,${lat.toFixed(5)},${lng.toFixed(5)});relation["building"]["building:levels"](around:75,${lat.toFixed(5)},${lng.toFixed(5)}););out tags center 24;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2600);
  try {
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) return { tallerNeighbors: 0, maxNeighborLevels: targetLevels };
    const data = (await res.json()) as {
      elements?: Array<{ tags?: Record<string, string> }>;
    };
    let tallerNeighbors = 0;
    let maxNeighborLevels = targetLevels;
    for (const el of data.elements ?? []) {
      const lv = Number(el.tags?.["building:levels"] ?? 0);
      if (Number.isFinite(lv) && lv > targetLevels) {
        tallerNeighbors += 1;
        if (lv > maxNeighborLevels) maxNeighborLevels = lv;
      }
    }
    return { tallerNeighbors, maxNeighborLevels };
  } catch {
    return { tallerNeighbors: 0, maxNeighborLevels: targetLevels };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenMeteoOneYearAndCurrent(
  lat: number,
  lng: number,
): Promise<{
  annualGhiKwhM2: number;
  peakDayKwhM2: number;
  peakDate: string;
  sunnyDaysCount: number;
  meanTempC: number;
  peakMonthsLabel: string;
  currentMonthLabel: string;
  currentMonthAvgKwhM2: number;
  currentMonthPeakKwhM2: number;
  currentMonthTotalKwhM2: number;
  currentMonthSunnyDays: number;
  currentMonthDaysCount: number;
  currentMonthMeanTempC: number;
} | null> {
  const now = new Date();
  const fmtIso = (d: Date) => d.toISOString().slice(0, 10);
  const endArchive = new Date(now.getTime() - 5 * 86400_000);
  const startArchive = new Date(endArchive.getTime() - 365 * 86400_000);
  const currentMonthPrefix = fmtIso(now).slice(0, 7); // YYYY-MM

  const archiveUrl =
    `${OPEN_METEO_ARCHIVE_URL}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&start_date=${fmtIso(startArchive)}&end_date=${fmtIso(endArchive)}` +
    `&daily=shortwave_radiation_sum,temperature_2m_mean&timezone=Asia/Kolkata`;

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&daily=shortwave_radiation_sum,temperature_2m_mean&past_days=31&forecast_days=1&timezone=Asia/Kolkata`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const [archRes, curRes] = await Promise.all([
      fetch(archiveUrl, { signal: controller.signal }),
      fetch(forecastUrl, { signal: controller.signal }),
    ]);

    let annualGhiKwhM2 = 1825;
    let peakDayKwhM2 = 7.25;
    let peakDate = `${now.getUTCFullYear()}-04-18`;
    let sunnyDaysCount = 165;
    let meanTempC = 27.4;
    let peakMonthsLabel = "Mar–May";
    let hasData = false;

    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    if (archRes.ok) {
      const data = (await archRes.json()) as {
        daily?: {
          time?: string[];
          shortwave_radiation_sum?: Array<number | null>;
          temperature_2m_mean?: Array<number | null>;
        };
      };
      const times = data.daily?.time ?? [];
      const rads = data.daily?.shortwave_radiation_sum ?? [];
      const temps = data.daily?.temperature_2m_mean ?? [];
      if (times.length >= 200 && rads.length === times.length) {
        hasData = true;
        let totalMj = 0;
        let peakMj = 0;
        let highDays = 0;
        let tSum = 0;
        let tCnt = 0;
        const monthlyMj = new Array<number>(12).fill(0);

        for (let i = 0; i < times.length; i++) {
          const mj = rads[i] ?? 0;
          const dateStr = times[i] ?? "";
          const m = Number(dateStr.slice(5, 7)) - 1;
          if (Number.isFinite(mj) && mj > 0) {
            totalMj += mj;
            if (m >= 0 && m < 12) monthlyMj[m]! += mj;
            if (mj / 3.6 >= 5.5) highDays += 1;
            if (mj > peakMj) {
              peakMj = mj;
              peakDate = dateStr;
            }
          }
          const t = temps[i];
          if (typeof t === "number" && Number.isFinite(t)) {
            tSum += t;
            tCnt += 1;
          }
        }
        const scaleYear = 365 / Math.max(1, times.length);
        annualGhiKwhM2 = Math.round((totalMj / 3.6) * scaleYear * 10) / 10;
        peakDayKwhM2 = Math.round((peakMj / 3.6) * 100) / 100;
        sunnyDaysCount = Math.round(highDays * scaleYear);
        meanTempC = tCnt > 0 ? Math.round((tSum / tCnt) * 10) / 10 : 27.4;
        peakMonthsLabel =
          monthlyMj
            .map((val, idx) => ({ idx, val }))
            .sort((a, b) => b.val - a.val)
            .slice(0, 3)
            .sort((a, b) => a.idx - b.idx)
            .map((item) => months[item.idx] ?? "")
            .join("–") || "Mar–May";
      }
    }

    const monthNum = Math.max(0, Math.min(11, Number(currentMonthPrefix.slice(5, 7)) - 1));
    const currentMonthLabel = `${months[monthNum] ?? "Dec"} ${currentMonthPrefix.slice(0, 4)}`;
    let currentMonthTotalKwhM2 = 62;
    let currentMonthAvgKwhM2 = 4.4;
    let currentMonthPeakKwhM2 = 5.1;
    let currentMonthSunnyDays = 10;
    let currentMonthDaysCount = now.getUTCDate();
    let currentMonthMeanTempC = 25.8;

    if (curRes.ok) {
      const curData = (await curRes.json()) as {
        daily?: {
          time?: string[];
          shortwave_radiation_sum?: Array<number | null>;
          temperature_2m_mean?: Array<number | null>;
        };
      };
      const times = curData.daily?.time ?? [];
      const rads = curData.daily?.shortwave_radiation_sum ?? [];
      const temps = curData.daily?.temperature_2m_mean ?? [];
      let mTotalMj = 0;
      let mPeakMj = 0;
      let mDays = 0;
      let mSunny = 0;
      let mTSum = 0;
      let mTCnt = 0;

      for (let i = 0; i < times.length; i++) {
        const dStr = times[i] ?? "";
        if (!dStr.startsWith(currentMonthPrefix)) continue;
        const mj = rads[i];
        if (typeof mj === "number" && Number.isFinite(mj) && mj > 0) {
          mTotalMj += mj;
          mDays += 1;
          if (mj > mPeakMj) mPeakMj = mj;
          if (mj / 3.6 >= 4.2) mSunny += 1;
        }
        const t = temps[i];
        if (typeof t === "number" && Number.isFinite(t)) {
          mTSum += t;
          mTCnt += 1;
        }
      }

      if (mDays > 0) {
        hasData = true;
        currentMonthTotalKwhM2 = Math.round((mTotalMj / 3.6) * 10) / 10;
        currentMonthAvgKwhM2 = Math.round((currentMonthTotalKwhM2 / mDays) * 100) / 100;
        currentMonthPeakKwhM2 = Math.round((mPeakMj / 3.6) * 100) / 100;
        currentMonthSunnyDays = mSunny;
        currentMonthDaysCount = mDays;
        if (mTCnt > 0) currentMonthMeanTempC = Math.round((mTSum / mTCnt) * 10) / 10;
      }
    }

    if (!hasData) return null;
    return {
      annualGhiKwhM2,
      peakDayKwhM2,
      peakDate,
      sunnyDaysCount,
      meanTempC,
      peakMonthsLabel,
      currentMonthLabel,
      currentMonthAvgKwhM2,
      currentMonthPeakKwhM2,
      currentMonthTotalKwhM2,
      currentMonthSunnyDays,
      currentMonthDaysCount,
      currentMonthMeanTempC,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNominatimAddress(lat: number, lng: number): Promise<string | null> {
  const url = `${NOMINATIM_REVERSE_URL}?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&format=json&addressdetails=1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { display_name?: string };
    return data.display_name ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWikipediaSummary(
  query: string,
): Promise<{ title: string; extract: string } | null> {
  const clean = query.replace(/\(.*\)/g, "").trim();
  if (clean.length < 3 || /^Thane Roof #/i.test(clean)) return null;
  const searchUrl = `${WIKIPEDIA_API_URL}?action=query&list=search&srsearch=${encodeURIComponent(`${clean} Thane`)}&srlimit=1&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(searchUrl, {
      headers: { "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };
    const hit = data.query?.search?.[0];
    if (!hit?.title) return null;
    const plainSnippet = (hit.snippet ?? "").replace(/<[^>]+>/g, "").trim();
    return { title: hit.title, extract: plainSnippet };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callGroqNonStreaming(
  apiKey: string,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  options?: { jsonMode?: boolean; maxTokens?: number },
): Promise<{ content: string; model: string } | null> {
  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const payload: Record<string, unknown> = {
        model,
        messages,
        temperature: options?.jsonMode ? 0.15 : 0.3,
        max_tokens: options?.maxTokens ?? 1500,
      };
      if (options?.jsonMode && model === PRIMARY_MODEL) {
        payload["response_format"] = { type: "json_object" };
      }
      const res = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/<think>[\s\S]*?(<\/think>|$)/gi, "").trim();
      if (cleaned) return { content: cleaned, model };
    } catch {
      // try fallback
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function extractJsonObject(raw: string): unknown | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function handleSolarAdvisorStream(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = AdvisorRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid request parameters" }, 400);
  }

  const apiKey = await resolveGroqApiKey();
  if (!apiKey) {
    return jsonResponse({ error: "AI_NOT_CONFIGURED" }, 503);
  }

  const { question, lang, history, context } = parsed.data;
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: buildAdvisorSystemPrompt(lang, context) },
    ...(history ?? []).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: question },
  ];

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      let succeeded = false;
      for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 22000);
        try {
          const upstream = await fetch(GROQ_API_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              messages,
              temperature: 0.35,
              max_tokens: 550,
              stream: true,
            }),
            signal: abort.signal,
          });

          if (!upstream.ok || !upstream.body) {
            clearTimeout(timer);
            continue;
          }

          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let insideThink = false;
          let emittedAny = false;

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const dataPart = trimmed.slice(5).trim();
              if (dataPart === "[DONE]") continue;
              try {
                const chunk = JSON.parse(dataPart) as {
                  choices?: Array<{ delta?: { content?: string } }>;
                };
                let delta = chunk.choices?.[0]?.delta?.content ?? "";
                if (!delta) continue;

                // Filter out <think>...</think> if emitted by reasoning models
                if (delta.includes("<think>")) {
                  insideThink = true;
                  delta = delta.split("<think>")[0] ?? "";
                }
                if (insideThink) {
                  if (delta.includes("</think>")) {
                    insideThink = false;
                    delta = delta.split("</think>").slice(1).join("");
                  } else {
                    continue;
                  }
                }
                if (delta) {
                  emittedAny = true;
                  sendEvent({ delta });
                }
              } catch {
                // Ignore partial SSE JSON
              }
            }
          }

          clearTimeout(timer);
          if (emittedAny) {
            succeeded = true;
            sendEvent({ done: true, model });
            break;
          }
        } catch {
          clearTimeout(timer);
        }
      }

      if (!succeeded) {
        sendEvent({ error: "AI_UPSTREAM_FAILED" });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

async function handleSolarResearch(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = ResearchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid research parameters" }, 400);
  }

  const d = parsed.data;
  const apiKey = await resolveGroqApiKey();

  const [meteo, osmAddress, wiki] = await Promise.all([
    fetchOpenMeteo2025(d.lat, d.lng),
    fetchNominatimAddress(d.lat, d.lng),
    fetchWikipediaSummary(d.buildingName),
  ]);

  const monthsEn = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const cal = meteo?.calibration ?? null;
  const calibratedYearlyKwh = cal
    ? Math.round(d.systemKw * cal.annualGhiKwhM2 * cal.tempDeratedPr)
    : null;
  const calibratedDailyKwh = calibratedYearlyKwh ? +(calibratedYearlyKwh / 365).toFixed(1) : null;

  let aiSummary = "";
  if (apiKey) {
    const langInstruction =
      d.lang === "mr"
        ? "Write strictly in natural Marathi (मराठी) Devanagari script."
        : "Write in clear, concise English.";
    const prompt = [
      `Building: ${d.buildingName} (${d.locality}, ${d.buildingType})`,
      osmAddress ? `Verified OSM location: ${osmAddress}` : "",
      wiki ? `Landmark context (${wiki.title}): ${wiki.extract}` : "",
      `Measured roof polygon: ${Math.round(d.footprintM2)} m² footprint | Usable ${Math.round(d.usableAreaM2)} m² (${Math.round(d.usablePct)}%) | Roof axis ${d.roofAxisDeg}°`,
      `Geometric panel placement: ${d.fittedPanels} physically fitted ${d.panelWatt ?? 550}W panels (target ${d.panels} panels = ${d.systemKw.toFixed(1)} kW)`,
      cal
        ? `Past-year 2025 Open-Meteo measured solar report at (${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}): Annual GHI ${cal.annualGhiKwhM2} kWh/m², ${cal.sunshineHoursPerYear} sunshine hours, mean temp ${cal.meanTempC}°C, thermal PR ${cal.tempDeratedPr}, Peak month ${monthsEn[meteo!.peakMonthIdx]}, Monsoon low ${monthsEn[meteo!.lowMonthIdx]}. Calibrated yield = ${calibratedYearlyKwh} kWh/yr (${calibratedDailyKwh} kWh/day).`
        : "Past-year solar archive unavailable; using Thane baseline 1400 kWh/kW.",
      `Financials: Monthly bill ₹${Math.round(d.monthlyBillInr)} | Tariff ₹${d.tariffInrPerKwh}/kWh | Subsidy ₹${Math.round(d.subsidyInr)} | Net cost ₹${Math.round(d.netCostInr)}.`,
      "",
      langInstruction,
      "Give a crisp 4-bullet engineering & financial verification covering:",
      "1. Exact roof panel placement & tilt angle for Thane (19.2°N)",
      "2. Electricity math (daily kWh, per-panel output, summer vs monsoon)",
      "3. Past-year solar data check & bill impact",
      "4. Inverter sizing & next step on site.",
    ]
      .filter(Boolean)
      .join("\n");

    const groqRes = await callGroqNonStreaming(apiKey, [
      {
        role: "system",
        content:
          "You are SunRoof Thane's solar audit AI. Be factual, concise, and stick strictly to the supplied measurements.",
      },
      { role: "user", content: prompt },
    ]);
    aiSummary = groqRes?.content ?? "";
  }

  return jsonResponse({
    calibration: cal,
    peakMonthIdx: meteo?.peakMonthIdx ?? 3,
    lowMonthIdx: meteo?.lowMonthIdx ?? 6,
    avgDailyKwhM2: meteo?.avgDailyKwhM2 ?? null,
    osmAddress,
    landmarkTitle: wiki?.title ?? null,
    landmarkExtract: wiki?.extract ?? null,
    aiSummary,
    sources: [
      "OpenStreetMap Roof Geometry",
      ...(cal ? [`Open-Meteo Solar Archive (${cal.yearLabel})`] : []),
      ...(wiki ? [`Wikipedia (${wiki.title})`] : []),
      ...(aiSummary ? ["Groq Qwen 3.8 Solar Audit"] : []),
    ],
  });
}

async function handleSolarSizing(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = SizingRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid sizing parameters" }, 400);
  }

  const d = parsed.data;
  const apiKey = await resolveGroqApiKey();
  if (!apiKey) {
    return jsonResponse({ error: "AI_NOT_CONFIGURED" }, 503);
  }

  const [meteo, neighborShade] = await Promise.all([
    fetchOpenMeteo2025(d.lat, d.lng),
    fetchNearbyBuildingShadeContext(d.lat, d.lng, d.levels),
  ]);
  const cal = meteo?.calibration ?? null;
  const irradiance = cal?.annualGhiKwhM2 ?? 1825;
  const pr = cal?.tempDeratedPr ?? DEFAULT_CONFIG.performanceRatio;
  const kwhPerPanelYr = Math.round((d.panelWatt / 1000) * irradiance * pr);
  const baseSanctionedLoadKw =
    d.sanctionedLoadKw ??
    estimateSanctionedLoadKw(d.buildingType, d.baselineMonthlyBillInr, d.levels);

  const langRule =
    d.lang === "mr"
      ? "Write obstaclesNote, loadProfile, and reasoning strictly in natural Marathi (मराठी) Devanagari script."
      : "Write obstaclesNote, loadProfile, and reasoning in concise, factual English.";

  const systemPrompt = [
    "You are SunRoof Thane's Senior Solar Structural, MSEDCL Tariff & PM Surya Ghar Engineer.",
    "Evaluate rooftop solar capacity for a Thane, Maharashtra (19.2°N) building using these strict engineering rules:",
    "1. STRICT GEOMETRIC ROOF GUARDRAIL: NEVER recommend more panels than allowed by the usable obstacle-free polygon ceiling (540–550Wp module ~4.3 m²/panel incl. 19° South tilt shadow gap, parapet setbacks, lift shafts, overhead RCC water tanks, staircase headroom). Deduct extra usable % if taller neighboring high-rises cast shade.",
    "2. MSEDCL TARIFF & SANCTIONED LOAD RULES: Ground demand in MSEDCL LT-I Residential (slab ₹4.7–₹11.8/kWh), Society Common-Area Meter (~₹9.5–₹10.5/kWh for lifts, water pumps, corridor lighting — NOT private apartments), or LT-II Commercial (~₹12.5–₹14.5/kWh). Under MERC Net-Metering rules, installed solar kW should normally stay within the building's MSEDCL Sanctioned Load (kW) unless explicitly flagging a load extension; excess exports earn APPC (~₹3/kWh), not full retail tariff.",
    "3. THANE COASTAL WEATHER DERATING (PVsyst/PVWatts): Account for 10–15% real losses (Jun–Sep Konkan monsoon clouds, construction dust soiling, coastal humidity, and Mar–May high cell temperature voltage drop -> PR ~0.70–0.74, ~1,260–1,350 kWh/kW/yr).",
    "4. PM SURYA GHAR CFA & DCR COMPLIANCE: Residential CFA = ₹30,000/kW first 2 kW + ₹18,000 for 3rd kW (cap ₹78,000); Group Housing Societies (GHS/RWA) CFA = ₹18,000/kW up to 500 kW for common facilities — BOTH require DCR (Domestic Content Requirement) panels. Commercial receives ₹0 central subsidy.",
    langRule,
    "Return ONLY one compact valid JSON object (keep all string values concise, under 180 characters each) with exact keys:",
    `{"recommendedPanels": number, "usableRoofPct": number, "estimatedMonthlyBillInr": number, "sanctionedLoadKw": number, "obstaclesNote": string, "loadProfile": string, "reasoning": string}`,
  ].join("\n");

  const shadeSummary =
    neighborShade.tallerNeighbors > 0
      ? `Nearby 3D OSM shade hazard: ${neighborShade.tallerNeighbors} taller buildings within 75m (up to ${neighborShade.maxNeighborLevels} floors vs ${d.levels} floors)`
      : `Nearby 3D OSM check: No taller buildings mapped within 75m (${d.levels} floors)`;

  const userPrompt = [
    `Building: ${d.buildingName} (${d.locality}, Thane)`,
    `Category: ${d.buildingType} | Floors: ${d.levels} | Gross Roof Footprint: ${Math.round(d.footprintM2)} m² (${d.polygonVertices} polygon vertices, roof axis ${d.roofAxisDeg}°)`,
    shadeSummary,
    `HARD PHYSICAL ROOF CEILING: At current usable roof, max physical capacity is ${d.physicalMaxPanels} × ${d.panelWatt}W panels (${((d.physicalMaxPanels * d.panelWatt) / 1000).toFixed(1)} kW). NEVER exceed the usable-area panel cap!`,
    `Thane Coastal PVsyst Yield (2025 Open-Meteo GHI ${irradiance} kWh/m², humidity ${meteo?.meanHumidityPct ?? 74}%, derated PR ${pr}): ~${kwhPerPanelYr} kWh/panel/year.`,
    `MSEDCL Tariff: ₹${d.tariffInrPerKwh}/kWh | Baseline bill ~₹${Math.round(d.baselineMonthlyBillInr)}/mo | Estimated MSEDCL sanctioned load: ~${baseSanctionedLoadKw} kW.`,
    `Return JSON with realistic usableRoofPct (20..70), sanctionedLoadKw, nonzero estimatedMonthlyBillInr, and integer recommendedPanels strictly <= physical capacity at your chosen usableRoofPct.`,
  ].join("\n");

  const groqRes = await callGroqNonStreaming(
    apiKey,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    { jsonMode: true, maxTokens: 1600 },
  );

  if (!groqRes) {
    return jsonResponse({ error: "AI_UPSTREAM_FAILED", calibration: cal }, 502);
  }

  const rawObj = extractJsonObject(groqRes.content);
  const validated = GroqSizingOutputSchema.safeParse(rawObj);
  if (!validated.success) {
    return jsonResponse({ error: "AI_INVALID_SCHEMA", calibration: cal }, 502);
  }

  // Deterministic geometric & neighbor-shade bounds so AI can NEVER recommend impossible panel counts
  const maxAllowedRoofPct = neighborShade.tallerNeighbors > 0 ? 55 : 70;
  const usableRoofPct = Math.round(
    Math.min(maxAllowedRoofPct, Math.max(20, validated.data.usableRoofPct)),
  );
  const physicalAtUsable = maxPhysicalPanelsForBuilding(
    {
      footprint: d.footprintM2,
      lat: d.lat,
      lng: d.lng,
      type: d.buildingType,
      ...(d.polygon ? { polygon: d.polygon } : {}),
      levels: d.levels,
    },
    usableRoofPct,
    DEFAULT_CONFIG,
  ).maxPanels;

  const hardMaxPanels = Math.max(
    0,
    d.physicalMaxPanels > 0 ? Math.min(physicalAtUsable, physicalAtUsable) : physicalAtUsable,
  );
  const estimatedMonthlyBillInr =
    Math.round(Math.min(5000000, Math.max(1500, validated.data.estimatedMonthlyBillInr)) / 100) *
    100;
  const sanctionedLoadKw = Math.max(
    2,
    Math.round(
      validated.data.sanctionedLoadKw ??
        estimateSanctionedLoadKw(d.buildingType, estimatedMonthlyBillInr, d.levels),
    ),
  );
  const recommendedPanels =
    hardMaxPanels <= 0
      ? 0
      : Math.round(Math.min(hardMaxPanels, Math.max(1, validated.data.recommendedPanels)));
  const recommendedKw = +((recommendedPanels * d.panelWatt) / 1000).toFixed(2);
  const subsidyEligibleInr = Math.round(subsidyFor(d.buildingType, recommendedKw, DEFAULT_CONFIG));
  const dcrRequired = d.buildingType !== "commercial" && subsidyEligibleInr > 0;

  return jsonResponse({
    buildingId: d.buildingId,
    recommendedPanels,
    recommendedKw,
    physicalMaxPanels: hardMaxPanels,
    usableRoofPct,
    estimatedMonthlyBillInr,
    sanctionedLoadKw,
    subsidyEligibleInr,
    dcrRequired,
    obstaclesNote: validated.data.obstaclesNote,
    loadProfile: validated.data.loadProfile,
    reasoning: validated.data.reasoning,
    model: groqRes.model,
    calibration: cal,
  });
}

function parseLabeledResearchLines(raw: string): {
  headline?: string;
  recordSummary?: string;
  currentMonthNote?: string;
  tip?: string;
  aiSunPct?: number;
  sources?: string[];
} | null {
  const clean = raw
    .replace(/【[^】]+】/g, "")
    .replace(/\*\*/g, "")
    .trim();
  const extractField = (label: string) => {
    const rx = new RegExp(
      `(?:^|\\n)\\s*${label}\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:HEADLINE|SUMMARY|CURRENT_MONTH|TIP|SCORE|SOURCES)\\s*:|$)`,
      "i",
    );
    return clean.match(rx)?.[1]?.replace(/\s+/g, " ").trim();
  };

  const headline = extractField("HEADLINE");
  const recordSummary = extractField("SUMMARY");
  const currentMonthNote = extractField("CURRENT_MONTH");
  const tip = extractField("TIP");
  const scoreRaw = extractField("SCORE");
  const sourcesRaw = extractField("SOURCES");

  const scoreMatch = scoreRaw?.match(/\b(\d{1,3})\b/);
  const scoreVal = scoreMatch ? Number(scoreMatch[1]) : undefined;
  const aiSunPct =
    scoreVal !== undefined && Number.isFinite(scoreVal)
      ? Math.max(12, Math.min(98, scoreVal))
      : undefined;

  const sources = sourcesRaw
    ? sourcesRaw
        .split(/[·,;|\n]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2)
        .slice(0, 4)
    : undefined;

  if (!headline && !recordSummary) return null;
  return {
    ...(headline ? { headline: headline.slice(0, 140) } : {}),
    ...(recordSummary ? { recordSummary: recordSummary.slice(0, 700) } : {}),
    ...(currentMonthNote ? { currentMonthNote: currentMonthNote.slice(0, 400) } : {}),
    ...(tip ? { tip: tip.slice(0, 280) } : {}),
    ...(aiSunPct !== undefined ? { aiSunPct } : {}),
    ...(sources && sources.length > 0 ? { sources } : {}),
  };
}

async function callGroqSolarResearch(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
): Promise<{
  parsed: z.infer<typeof PeakSunGroqOutputSchema>;
  model: string;
} | null> {
  // 1. Live Groq browser_search pass using plain labeled text (no conflicting tool_choice/json instruction)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);
  try {
    const res = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        messages: [
          {
            role: "system",
            content:
              `${systemPrompt}\n` +
              "If helpful, run browser_search once for Thane solar irradiance / current month weather. " +
              "Then respond ONLY in plain labeled lines (never write JSON or code blocks):\n" +
              "HEADLINE: <short title>\n" +
              "SUMMARY: <2 crisp sentences combining the 1-year record and local roof potential>\n" +
              "CURRENT_MONTH: <1 crisp sentence on current month performance vs annual peak>\n" +
              "TIP: <1 practical engineering tip>\n" +
              "SCORE: <integer 15 to 96 representing net rooftop sun exposure vs shade>\n" +
              "SOURCES: <short source names separated by ·>",
          },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.25,
        max_completion_tokens: 900,
        reasoning_effort: "low",
        tools: [{ type: "browser_search" }],
      }),
      signal: controller.signal,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const labeled = parseLabeledResearchLines(raw);
      if (labeled?.headline && labeled.recordSummary && labeled.tip) {
        const checked = PeakSunGroqOutputSchema.safeParse(labeled);
        if (checked.success) {
          return { parsed: checked.data, model: "Groq Search (gpt-oss-120b)" };
        }
      }
    }
  } catch {
    // Fallback to Qwen 3.8 JSON mode below
  } finally {
    clearTimeout(timer);
  }

  // 2. Reliable Qwen 3.8 JSON synthesis fallback
  const jsonPrompt =
    `${systemPrompt}\n` +
    `Return ONLY one valid JSON object with keys: {"headline": string, "recordSummary": string, "currentMonthNote": string, "tip": string, "aiSunPct": number, "sources": string[]}`;
  const fallback = await callGroqNonStreaming(
    apiKey,
    [
      { role: "system", content: jsonPrompt },
      { role: "user", content: userPrompt },
    ],
    { jsonMode: true, maxTokens: 1600 },
  );
  if (!fallback) return null;
  const validated = PeakSunGroqOutputSchema.safeParse(extractJsonObject(fallback.content));
  if (!validated.success) return null;
  return { parsed: validated.data, model: `Groq AI (${fallback.model})` };
}

async function handlePeakSunRecord(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = PeakSunRecordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid peak-sun record parameters" }, 400);
  }

  const d = parsed.data;
  const apiKey = await resolveGroqApiKey();
  const [meteo, osmAddress] = await Promise.all([
    fetchOpenMeteoOneYearAndCurrent(d.lat, d.lng),
    fetchNominatimAddress(d.lat, d.lng),
  ]);

  const effectiveAnnual = meteo?.annualGhiKwhM2 ?? 1825;
  const effectivePeakDay = meteo?.peakDayKwhM2 ?? 7.25;
  const currentMonthLabel = meteo?.currentMonthLabel ?? "Dec 2026";
  const currentMonthAvgKwhM2 = meteo?.currentMonthAvgKwhM2 ?? 4.4;
  const currentMonthPeakKwhM2 = meteo?.currentMonthPeakKwhM2 ?? 5.1;
  const currentMonthTotalKwhM2 = meteo?.currentMonthTotalKwhM2 ?? 61.6;
  const currentMonthSunnyDays = meteo?.currentMonthSunnyDays ?? 10;
  const currentMonthDaysCount = meteo?.currentMonthDaysCount ?? 14;
  const currentMonthMeanTempC = meteo?.currentMonthMeanTempC ?? 25.8;

  // Algorithmic baseline AI sun exposure score (0..100) from building suitability, height & current irradiance
  const heightBonus = Math.min(12, Math.max(0, d.levels - 2) * 1.2);
  const currentRatio = Math.min(1, currentMonthAvgKwhM2 / 6.2);
  let aiSunPct = Math.round(
    Math.max(18, Math.min(96, d.suitabilityPct * 0.62 + currentRatio * 28 + heightBonus)),
  );

  const langRule =
    d.lang === "mr"
      ? "Write all narrative text strictly in natural Marathi (मराठी) Devanagari script."
      : "Write all narrative text in crisp, factual English.";

  let headline =
    d.lang === "mr"
      ? `${d.locality} — ${currentMonthLabel} आणि १-वर्षीय सौर संशोधन`
      : `${d.locality} — ${currentMonthLabel} & 1-Yr Solar Research`;

  let recordSummary =
    d.lang === "mr"
      ? `मागील १ वर्षात ${d.locality} येथे एकूण ${effectiveAnnual} kWh/m² सौर ऊर्जा व कमाल ${effectivePeakDay} kWh/m²/दिवस (${meteo?.peakDate ?? "Mar–May"}) नोंद झाली. ${d.levels} मजली उंची व ${Math.round(d.suitabilityPct)}% छत योग्यतेनुसार सध्याची सौर पातळी ${aiSunPct}% आहे.`
      : `Over the past 1 year at ${d.locality}, total irradiance reached ${effectiveAnnual} kWh/m²/yr with a peak day of ${effectivePeakDay} kWh/m² (${meteo?.peakDate ?? "Mar–May"}). With ${d.levels} floors and ${Math.round(d.suitabilityPct)}% roof suitability, AI rates current sun exposure at ${aiSunPct}%.`;

  let currentMonthNote =
    d.lang === "mr"
      ? `${currentMonthLabel} मध्ये आतापर्यंत सरासरी ${currentMonthAvgKwhM2} kWh/m²/दिवस (कमाल ${currentMonthPeakKwhM2} kWh/m²) नोंदवले गेले आहेत.`
      : `${currentMonthLabel} so far averages ${currentMonthAvgKwhM2} kWh/m²/day (${currentMonthSunnyDays}/${currentMonthDaysCount} bright days, peak ${currentMonthPeakKwhM2} kWh/m²).`;

  let tip =
    d.lang === "mr"
      ? "दक्षिण दिशेला १९° कोनात पॅनेल बसवा आणि पॅरापेट सावली टाळा."
      : "Orient panels 19° South and keep parapet clearance to retain winter/summer yield.";

  const sources: string[] = [
    `Open-Meteo ${currentMonthLabel} Live`,
    "Open-Meteo 1-Year Archive",
    ...(osmAddress ? ["OpenStreetMap"] : []),
  ];
  let model = "open-meteo-1yr-live";

  if (apiKey) {
    const systemPrompt = [
      "You are SunRoof Thane's Solar Irradiance & Site Shade AI Researcher.",
      langRule,
      "Assess how much peak sun vs neighborhood/parapet shading this building receives right now in the current month AND across its 1-year archive.",
    ].join("\n");

    const userPrompt = [
      `Building: ${d.buildingName} (${d.locality}, Thane, ${d.lat.toFixed(4)}, ${d.lng.toFixed(4)})`,
      osmAddress ? `Verified address: ${osmAddress}` : "",
      `Structure: ${d.levels} floors, ${Math.round(d.footprintM2)} m² footprint, roof suitability ${Math.round(d.suitabilityPct)}%`,
      `1-Year Rolling Record: ${effectiveAnnual} kWh/m²/yr, Peak Day ${effectivePeakDay} kWh/m² on ${meteo?.peakDate ?? "Mar–May"}, ${meteo?.sunnyDaysCount ?? 165} peak sun days/yr, Peak window ${meteo?.peakMonthsLabel ?? "Mar–May"}, Mean ${meteo?.meanTempC ?? 27.4}°C.`,
      `Current Month (${currentMonthLabel} up to today): ${currentMonthAvgKwhM2} kWh/m²/day avg, ${currentMonthPeakKwhM2} kWh/m² peak day, ${currentMonthTotalKwhM2} kWh/m² MTD total, ${currentMonthSunnyDays}/${currentMonthDaysCount} sunny days, ${currentMonthMeanTempC}°C.`,
      "Determine aiSunPct (15..96) reflecting net unshaded solar exposure + current-month strength, summarize the 1-year record vs current month, and give one actionable roof tip.",
    ]
      .filter(Boolean)
      .join("\n");

    const groqResult = await callGroqSolarResearch(apiKey, systemPrompt, userPrompt);
    if (groqResult) {
      model = groqResult.model;
      headline = groqResult.parsed.headline;
      recordSummary = groqResult.parsed.recordSummary;
      if (groqResult.parsed.currentMonthNote) {
        currentMonthNote = groqResult.parsed.currentMonthNote;
      }
      tip = groqResult.parsed.tip;
      if (groqResult.parsed.aiSunPct !== undefined) {
        aiSunPct = Math.round(groqResult.parsed.aiSunPct);
      }
      for (const src of groqResult.parsed.sources ?? []) {
        if (!sources.includes(src)) sources.push(src);
      }
      if (!sources.some((s) => s.toLowerCase().includes("groq"))) {
        sources.unshift(groqResult.model);
      }
    }
  }

  const zone = aiSunPct >= 70 ? "peak" : aiSunPct >= 40 ? "mid" : "shade";

  return jsonResponse({
    buildingId: d.buildingId,
    buildingName: d.buildingName,
    locality: d.locality,
    aiSunPct,
    zone,
    headline,
    recordSummary,
    currentMonthNote,
    tip,
    annualGhiKwhM2: effectiveAnnual,
    peakDayKwhM2: effectivePeakDay,
    peakDate: meteo?.peakDate ?? "2026-04-18",
    sunnyDaysCount: meteo?.sunnyDaysCount ?? 165,
    meanTempC: meteo?.meanTempC ?? 27.4,
    peakMonthsLabel: meteo?.peakMonthsLabel ?? "Mar–May",
    currentMonthLabel,
    currentMonthAvgKwhM2,
    currentMonthPeakKwhM2,
    currentMonthTotalKwhM2,
    currentMonthSunnyDays,
    currentMonthDaysCount,
    currentMonthMeanTempC,
    model,
    sources: sources.slice(0, 5),
  });
}

export async function handleApiRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "POST") return null;

  const isAdvisor = url.pathname === "/api/solar-advisor";
  const isResearch = url.pathname === "/api/solar-research";
  const isSizing = url.pathname === "/api/solar-sizing";
  const isPeakSun = url.pathname === "/api/peak-sun-record";
  if (!isAdvisor && !isResearch && !isSizing && !isPeakSun) {
    return null;
  }

  if (!isWithinApiRateLimit(request)) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429);
  }

  if (isAdvisor) return handleSolarAdvisorStream(request);
  if (isResearch) return handleSolarResearch(request);
  if (isSizing) return handleSolarSizing(request);
  return handlePeakSunRecord(request);
}
