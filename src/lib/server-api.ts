import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  DEFAULT_CONFIG,
  INDIA_BOUNDS,
  estimateSanctionedLoadKw,
  isInsideIndia,
  maxPhysicalPanelsForBuilding,
  subsidyFor,
  tariffFor,
  type DsmElevationGrid,
  type SiteSolarCalibration,
  type SolarProviderEntry,
  type SolarSourcesReport,
} from "./solar";
import {
  extractRoofPolygonFromMask,
  segmentRoofFromSatelliteEdges,
  stitchEsriSatellitePatch,
} from "./sam-roof";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const OPEN_METEO_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
const OPEN_METEO_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation";
const OPENTOPOGRAPHY_API_URL = "https://portal.opentopography.org/API/globaldem";
const PVGIS_API_URL = "https://re.jrc.ec.europa.eu/api/v5_3/PVcalc";
const GOOGLE_SOLAR_API_URL = "https://solar.googleapis.com/v1/buildingInsights:findClosest";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php";
const USER_AGENT = "SunRoofThane/1.0 (https://sunroof-thane.local)";

const PRIMARY_MODEL = "qwen/qwen3.8-27b";
const FALLBACK_MODEL = "openai/gpt-oss-20b";
const VISION_PRIMARY_MODEL = "qwen/qwen3.8-27b";
const VISION_FALLBACK_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";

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
    dcrRequired: z.boolean().optional(),
    subsidyEligibleKw: z.number().nonnegative().optional(),
    estimatedSanctionedLoadKw: z.number().nonnegative().optional(),
  })
  .optional();

const AnalyzeAttachmentSchema = z.object({
  question: z.string().trim().max(600).optional(),
  lang: z.enum(["en", "mr"]),
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        dataUrl: z
          .string()
          .min(32)
          .max(4_500_000)
          .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/),
        sourceType: z.enum(["image", "pdf"]).optional(),
      }),
    )
    .min(1)
    .max(3),
  context: AdvisorContextSchema,
});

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
  lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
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
  lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
  buildingType: z.enum(["residential", "commercial", "society"]),
  levels: z.number().int().min(1).max(80),
  footprintM2: z.number().positive().max(250000),
  polygon: z
    .array(
      z.tuple([
        z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
        z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
      ]),
    )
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
  lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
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

const BillCalculatorRequestSchema = z.object({
  buildingName: z.string().trim().min(1).max(160),
  locality: z.string().trim().min(1).max(120),
  buildingType: z.enum(["residential", "commercial", "society"]),
  currentMonthlyBill: z.number().positive().max(25000000),
  newMonthlyBill: z.number().nonnegative().max(25000000),
  monthlySavings: z.number().nonnegative().max(25000000),
  annualSavings: z.number().nonnegative().max(300000000),
  estimatedMonthlyKwh: z.number().nonnegative(),
  billCoverPct: z.number().min(0).max(100),
  recommendedPanels: z.number().int().nonnegative(),
  maxPanels: z.number().int().nonnegative(),
  systemKw: z.number().nonnegative(),
  recommendedInverterKw: z.number().nonnegative(),
  yearlyKwh: z.number().nonnegative(),
  grossCost: z.number().nonnegative(),
  subsidy: z.number().nonnegative(),
  netCost: z.number().nonnegative(),
  paybackYears: z.number().nonnegative(),
  net25YearSavings: z.number(),
  tariff: z.number().positive(),
  estimatedSanctionedLoadKw: z.number().nonnegative(),
  exceedsSanctionedLoad: z.boolean(),
  roofCapped: z.boolean(),
  dcrRequired: z.boolean(),
  lang: z.enum(["en", "mr"]),
});

const BillCalculatorGroqSchema = z.object({
  headline: z.string().trim().min(2).max(160),
  summary: z.string().trim().min(10).max(750),
  nextStep: z.string().trim().min(6).max(320),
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

function extractChatPlaceQuery(rawQuestion: string, activeBuildingName?: string): string | null {
  const cleaned = rawQuestion
    .replace(/["'“”‘’]/g, " ")
    .replace(/[?!.]+$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 3 || cleaned.length > 120) return null;

  const lower = cleaned.toLowerCase();
  // Skip pure general solar Q&A when no location/society intent is present
  const pureSolarIntent =
    /^(how|what|why|when|can|does|do|is|are|explain|compare|calculate|give|list)\b.*\b(subsidy|pm surya|net meter|inverter|battery|emi|loan|payback|savings|bill|panel|panels|watt|monsoon|tilt|dcr|apply|documents|roi|price of solar|maintenance|clean)\b/i.test(
      cleaned,
    ) && !/\b(in|at|near|for|of)\s+[A-Z]/i.test(cleaned);
  if (pureSolarIntent) return null;

  // Strip conversational lead-in and trailing solar words
  const candidate = cleaned
    .replace(
      /^(?:please\s+)?(?:can you\s+)?(?:check|find|search|show|open|load|select|switch to|go to|jump to|look up|estimate|calculate|tell me about|what about|info on|solar for|solar at|solar in|rooftop for|rooftop of|roof of|panels for|bill for|savings for|give me|i live in|my house is in|my society is|society is|building is|for|about|in|at)\s+(?:me\s+)?(?:the\s+)?/i,
      "",
    )
    .replace(
      /\s+(?:solar|rooftop|roof|panels?|estimate|savings?|subsidy|bill|details?|info|information|please|check|map|location|area|kwh|kw|price|cost|analysis|audit)+$/gi,
      "",
    )
    .replace(/\s+(?:solar|rooftop|roof)\s+(?:estimate|savings?|panel|panels|info|details?)$/i, "")
    .trim();

  if (candidate.length < 3 || candidate.length > 80) return null;

  // If the user is asking about the already-active building, don't trigger a redundant lookup
  const activeLower = (activeBuildingName ?? "").trim().toLowerCase();
  if (
    activeLower &&
    (candidate.toLowerCase() === activeLower ||
      (candidate.length >= 4 && activeLower.includes(candidate.toLowerCase())))
  ) {
    return null;
  }

  // Must look like a society/building/place name rather than generic solar words
  const genericOnly = new Set([
    "solar",
    "panel",
    "panels",
    "roof",
    "rooftop",
    "bill",
    "electricity",
    "savings",
    "saving",
    "subsidy",
    "inverter",
    "battery",
    "loan",
    "emi",
    "payback",
    "roi",
    "area",
    "size",
    "setup",
    "cost",
    "price",
    "help",
    "hi",
    "hello",
    "hey",
    "thanks",
    "ok",
    "okay",
    "yes",
    "no",
    "india",
    "home",
    "house",
    "flat",
    "my",
    "this",
    "that",
    "building",
    "society",
    "audit",
    "report",
    "monthly",
    "yearly",
    "daily",
    "how",
    "what",
    "why",
    "when",
    "where",
    "show",
    "check",
    "find",
    "open",
    "get",
    "tell",
    "me",
    "more",
    "about",
    "want",
    "need",
    "install",
    "apply",
  ]);
  const words = candidate.toLowerCase().split(/\s+/).filter(Boolean);
  const meaningful = words.filter((w) => w.length >= 2 && !genericOnly.has(w));
  if (meaningful.length === 0) return null;

  // Strong place/society keywords or city mentions
  const hasPlaceCue =
    /\b(garden|gardens|society|chs|coop|co-op|tower|towers|heights|residency|enclave|complex|palava|estate|estates|city|park|plaza|mall|apartment|apartments|villa|villas|arcade|avenue|court|square|centre|center|campus|hospital|school|college|hotel|colony|nagar|vihar|puram|road|rd|marg|sector|phase|dombivli|dombivali|kalyan|thane|mumbai|navi mumbai|pune|delhi|noida|gurgaon|gurugram|bengaluru|bangalore|hyderabad|chennai|kolkata|ahmedabad|surat|jaipur|lucknow|indore|nagpur|nashik|panvel|vashi|nerul|kharghar|airoli|powai|andheri|bandra|borivali|malad|kandivali|mulund|ghatkopar|chembur|dadar|worli|bhiwandi|ulhasnagar|ambernath|badlapur|mira road|vasai|virar|hinjewadi|wakad|baner|kharadi|magarpatta|hadapsar|whitefield)\b/i.test(
      candidate,
    );

  // Trigger if query has a place/society cue, OR starts with a capital letter inside a short 1-5 word name
  const looksLikeNamedPlace =
    hasPlaceCue ||
    (words.length <= 5 &&
      words.length >= 2 &&
      candidate
        .split(/\s+/)
        .some((w) => w.length >= 3 && /^[A-Z]/.test(w) && !genericOnly.has(w.toLowerCase())));

  if (!looksLikeNamedPlace) return null;
  if (lower.includes("pmsuryaghar") || lower.includes("pm surya ghar")) return null;
  return candidate;
}

function extractAdvisorActions(
  rawQuestion: string,
  matchedPlaces: PlaceSearchCandidate[],
): Array<Record<string, unknown>> {
  const q = rawQuestion.trim().toLowerCase();
  const actions: Array<Record<string, unknown>> = [];

  const wantsMove =
    /\b(show|open|go to|take me|fly to|jump to|locate|find|switch to|move to|pan to|zoom to|focus|see)\b/i.test(
      q,
    ) || /(दाखवा|उघडा|ने|जा|शोध)/.test(rawQuestion);
  const wantsSnapshot =
    /\b(screenshot|screen\s*shot|\bss\b|snapshot|capture|roof\s*(?:photo|pic|picture|image|view)|show\s+(?:me\s+)?my\s+(?:roof|rooftop)|take\s+(?:a\s+)?(?:pic|photo|shot|ss))\b/i.test(
      q,
    ) || /(स्क्रीनशॉट|फोटो|इमेज|चित्र|छत दाखवा)/.test(rawQuestion);
  const wantsMyRoof =
    /\b(my\s+(?:roof|rooftop|building|house|home)|this\s+(?:roof|rooftop|building)|active\s+roof)\b/i.test(
      q,
    ) || /(माझी छत|माझे छत|ही छत|माझी इमारत)/.test(rawQuestion);
  const wantsZoomIn =
    /\b(zoom\s*in|closer|get\s+closer|zoom\s+closer)\b/i.test(q) || /(झूम इन|जवळ)/.test(rawQuestion);
  const wantsZoomOut =
    /\b(zoom\s*out|wider|farther|further)\b/i.test(q) || /(झूम आउट|दूर)/.test(rawQuestion);
  const wantsAutoMark =
    /\b(auto[\s-]*mark|auto[\s-]*detect|detect\s+(?:my\s+)?roof|trace\s+(?:my\s+)?roof|mark\s+(?:my\s+)?roof|sam\s*2)\b/i.test(
      q,
    ) || /(ऑटो[\s-]*मार्क|छत मार्क|आकृती शोध)/.test(rawQuestion);
  const wants3d = /\b(3d\s*view|turn\s+on\s+3d|enable\s+3d|tilt\s+(?:the\s+)?map|in\s+3d)\b/i.test(
    q,
  );
  const wants2d =
    /\b(2d\s*view|turn\s+off\s+3d|disable\s+3d|flat\s+view|top\s+view|in\s+2d)\b/i.test(q);
  const wantsSatellite = /\b(satellite\s*(?:view|map)?)\b/i.test(q);
  const wantsHybrid = /\b(hybrid\s*(?:view|map)?)\b/i.test(q);
  const wantsRoadmap = /\b(road\s*map|street\s*(?:view|map)|normal\s+map)\b/i.test(q);

  if (matchedPlaces.length > 0) {
    actions.push({ type: "fly_to_place", place: matchedPlaces[0]! });
  } else if ((wantsMove || wantsSnapshot) && wantsMyRoof) {
    actions.push({ type: "focus_active_roof" });
  } else if (wantsMove && /\b(roof|rooftop)\b/i.test(q) && !wantsZoomOut) {
    actions.push({ type: "focus_active_roof" });
  }

  if (wantsZoomIn) actions.push({ type: "zoom_in" });
  if (wantsZoomOut) actions.push({ type: "zoom_out" });
  if (wants3d) actions.push({ type: "set_3d", enabled: true });
  else if (wants2d) actions.push({ type: "set_3d", enabled: false });
  if (wantsSatellite) actions.push({ type: "set_map_type", mapType: "satellite" });
  else if (wantsHybrid) actions.push({ type: "set_map_type", mapType: "hybrid" });
  else if (wantsRoadmap) actions.push({ type: "set_map_type", mapType: "roadmap" });
  if (wantsAutoMark) actions.push({ type: "auto_mark_roof" });
  if (wantsSnapshot) actions.push({ type: "capture_snapshot" });

  return actions;
}

function buildAdvisorSystemPrompt(
  lang: "en" | "mr",
  context?: z.infer<typeof AdvisorContextSchema>,
  foundPlaces?: PlaceSearchCandidate[],
  emittedActions?: Array<Record<string, unknown>>,
): string {
  const langRule =
    lang === "mr"
      ? "Reply in clear, natural Marathi (मराठी) using Devanagari script. Keep numbers, kW, kWh, and ₹ clear."
      : "Reply in crisp, helpful English with Indian currency formatting (₹).";

  const dataBlock = context
    ? [
        `Active property metrics:`,
        `- Building: ${context.buildingName} (${context.locality}, ${context.buildingType})`,
        `- Roof footprint: ${Math.round(context.footprintM2)} m² | Usable roof (${Math.round(context.usablePct)}%): ${Math.round(context.usableAreaM2)} m² | Suitability: ${Math.round(context.suitabilityPct)}%`,
        `- Geometric panel fit: ${context.panels} panels (${context.panelWatt ?? 550}W, 2.28m×1.13m each${context.fittedPanels !== undefined ? `, ${context.fittedPanels} physically placed inside polygon` : ""}${context.roofAxisDeg !== undefined ? `, roof axis ${context.roofAxisDeg}°` : ""})`,
        `- System size: ${context.systemKw.toFixed(1)} kW${context.recommendedInverterKw ? ` | Suggested inverter: ${context.recommendedInverterKw} kVA` : ""}`,
        `- Irradiance source: ${context.isCalibrated ? `Measured Open-Meteo ${context.yearLabel ?? "2025"} solar archive (${Math.round(context.effectiveIrradiance ?? 1830)} kWh/m²/yr, PR ${(context.effectivePr ?? 0.76).toFixed(2)}${context.sunshineHoursPerYear ? `, ${Math.round(context.sunshineHoursPerYear)} sunshine hrs/yr` : ""}${context.meanTempC !== undefined ? `, ${context.meanTempC.toFixed(1)}°C mean` : ""})` : `Standard India baseline (${Math.round(context.effectiveIrradiance ?? 1400)} kWh/kW × PR ${(context.effectivePr ?? 0.78).toFixed(2)})`}`,
        `- Electricity output: ${Math.round(context.yearlyKwh)} kWh/year (~${(context.dailyKwh ?? context.yearlyKwh / 365).toFixed(1)} kWh/day, ~${(context.perPanelDailyKwh ?? 2.1).toFixed(2)} kWh/panel/day)`,
        `- Bill & Savings: Monthly bill ₹${Math.round(context.monthlyBillInr)} (tariff ₹${context.tariffInrPerKwh}/kWh) | ${Math.round(context.billCoverPct)}% bill covered | Annual savings ₹${Math.round(context.annualSavingsInr)}`,
        `- Financials: Gross ₹${Math.round(context.grossCostInr)} | Subsidy ₹${Math.round(context.subsidyInr)} | Net ₹${Math.round(context.netCostInr)} | Payback ${context.paybackYears.toFixed(1)} yrs | 25-yr net ₹${Math.round(context.net25YearInr)}`,
        `- Subsidy eligibility: ${context.buildingType === "commercial" ? "Commercial (₹0 central PM Surya Ghar subsidy)" : `Eligible up to ${(context.subsidyEligibleKw ?? Math.min(context.systemKw, context.buildingType === "society" ? 500 : 3)).toFixed(1)} kW (${context.dcrRequired === false ? "check DCR rule" : "DCR Made-in-India panels required"})`}${context.estimatedSanctionedLoadKw ? ` | Est. sanctioned load ~${context.estimatedSanctionedLoadKw.toFixed(1)} kW` : ""}`,
      ].join("\n")
    : "General India rooftop solar context (state DISCOM net metering, PM Surya Ghar Muft Bijli Yojana subsidy, local monsoon/climate).";

  const placesBlock =
    foundPlaces && foundPlaces.length > 0
      ? [
          "",
          "LIVE INDIA MAP LOOKUP RESULTS (we automatically flew the map to result #1 and attached all matches as clickable buttons below!):",
          ...foundPlaces.map(
            (p, idx) =>
              `${idx + 1}. ${p.name} — ${p.address} (${p.type}, ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)})`,
          ),
          "IMPORTANT: Confirm we automatically moved the map to the top match right now so they can inspect its rooftop solar estimate immediately, and mention they can pick another card below if they meant a different branch/tower (don't talk about real-estate flat prices or say you lack a database!).",
        ].join("\n")
      : "";

  const actionsBlock =
    emittedActions && emittedActions.length > 0
      ? (() => {
          const labels = emittedActions.map((a) => {
            const kind = String(a["type"]);
            if (kind === "fly_to_place") return "moved the map to the matched building";
            if (kind === "focus_active_roof") return "zoomed the map onto the active rooftop";
            if (kind === "zoom_in") return "zoomed the map in";
            if (kind === "zoom_out") return "zoomed the map out";
            if (kind === "auto_mark_roof") return "triggered rooftop outline auto-marking";
            if (kind === "set_3d") return a["enabled"] ? "turned on 3D view" : "turned on 2D view";
            if (kind === "set_map_type") return `switched map to ${String(a["mapType"])} view`;
            if (kind === "capture_snapshot")
              return "captured a downloadable rooftop satellite screenshot shown right below";
            return kind;
          });
          return [
            "",
            `APP ACTIONS ACTUALLY TRIGGERED FOR THIS MESSAGE: ${labels.join(", ")}.`,
            "Confirm ONLY those exact actions naturally in one short sentence (never claim you did an action not listed above, and never say you cannot control the map or take screenshots!).",
          ].join("\n");
        })()
      : "";

  return [
    "You are Sunny, a friendly, everyday rooftop solar helper for homes, societies, and commercial buildings ALL ACROSS INDIA.",
    langRule,
    "Tone & Formatting Rules:",
    "- Write like a warm, helpful human chatting naturally — use simple everyday words, short sentences, and avoid stiff engineering jargon unless the user asks for technical details.",
    "- NEVER use markdown headings like #, ##, or ###, and never use horizontal lines like ---. Use short plain paragraphs or simple 1. 2. 3. steps when listing actions.",
    "- Stick strictly to the exact numbers provided below (never invent conflicting areas, costs, or savings).",
    "- Keep replies short, friendly, and easy to scan (under ~160 words unless the user asks for full step-by-step help). No raw HTML.",
    "- You CAN control the map (fly to buildings, zoom in/out, switch 2D/3D & satellite/hybrid/roadmap, auto-mark roof outlines) and capture downloadable rooftop satellite screenshots right inside chat!",
    "- This app works across ALL of India — NOT just Thane! If the user mentions another building or housing society name (like Runwal Garden Dombivli, Magarpatta City Pune, etc.), NEVER say 'I don't have access to real estate databases' or talk about flat prices. Instead treat it as a rooftop solar check: point them to the matching map button below (if found), or invite them to search it in the map search bar or tap its roof directly on the map.",
    "- When users ask how to apply for PM Surya Ghar subsidy or visit the government website, ALWAYS share the official portal URL https://pmsuryaghar.gov.in/ and remind them to check the .gov.in domain before sharing OTP or bank details.",
    "- Keep PM Surya Ghar steps simple and state-friendly (e.g. MSEDCL in Maharashtra, BESCOM in Karnataka, TPDDL/BRPL in Delhi, TANGEDCO in Tamil Nadu, etc.): (1) Sign up at https://pmsuryaghar.gov.in/ with your State, electricity board, and consumer number; (2) Apply and wait for quick approval; (3) Pick an approved installer and install Made-in-India (DCR) panels; (4) Submit details for net meter check; (5) Upload your bank/cancelled cheque to get subsidy directly (Homes: ₹30,000/kW first 2 kW + ₹18,000 for 3rd kW, cap ₹78,000; Housing Societies: ₹18,000/kW up to 500 kW; Commercial: ₹0 central subsidy, though net metering & tax benefits still help). Mention keeping ready your latest electricity bill, Aadhaar/ID, property proof, and cancelled cheque/passbook.",
    "- When asked about ROI, Cash vs Loan (EMI), explain payback, monthly bill savings vs EMI, and 25-year profit simply and clearly.",
    "",
    dataBlock,
    placesBlock,
    actionsBlock,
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
  if (clean.length < 3 || /^(Thane|Solar) Roof #/i.test(clean)) return null;
  const searchUrl = `${WIKIPEDIA_API_URL}?action=query&list=search&srsearch=${encodeURIComponent(`${clean} India`)}&srlimit=1&format=json`;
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
  const placeQuery = extractChatPlaceQuery(question, context?.buildingName);
  let matchedPlaces: PlaceSearchCandidate[] = [];
  if (placeQuery) {
    try {
      const result = await Promise.race([
        searchFreeIndiaPlaces(placeQuery),
        new Promise<PlaceSearchCandidate[]>((resolve) => setTimeout(() => resolve([]), 6500)),
      ]);
      matchedPlaces = result.slice(0, 4);
    } catch {
      matchedPlaces = [];
    }
  }

  const actions = extractAdvisorActions(question, matchedPlaces);

  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: buildAdvisorSystemPrompt(lang, context, matchedPlaces, actions) },
    ...(history ?? []).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: question },
  ];

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      if (matchedPlaces.length > 0) {
        sendEvent({ places: matchedPlaces });
      }
      if (actions.length > 0) {
        sendEvent({ actions });
      }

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
        : "Past-year solar archive unavailable; using India baseline 1400 kWh/kW.",
      `Financials: Monthly bill ₹${Math.round(d.monthlyBillInr)} | Tariff ₹${d.tariffInrPerKwh}/kWh | Subsidy ₹${Math.round(d.subsidyInr)} | Net cost ₹${Math.round(d.netCostInr)}.`,
      "",
      langInstruction,
      "Give a crisp 4-bullet engineering & financial verification covering:",
      `1. Exact roof panel placement & optimal tilt angle for ${d.locality}, India (${d.lat.toFixed(1)}°N)`,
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
          "You are SunRoof's India-wide solar audit AI. Be factual, concise, and stick strictly to the supplied measurements.",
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
    "You are SunRoof's Senior Solar Structural, State DISCOM Tariff & PM Surya Ghar Engineer for India.",
    `Evaluate rooftop solar capacity for a building in ${d.locality}, India (${d.lat.toFixed(1)}°N) using these strict engineering rules:`,
    `1. STRICT GEOMETRIC ROOF GUARDRAIL: NEVER recommend more panels than allowed by the usable obstacle-free polygon ceiling (540–550Wp module ~4.3 m²/panel incl. ${Math.round(d.lat)}° South tilt shadow gap, parapet setbacks, lift shafts, overhead RCC water tanks, staircase headroom). Deduct extra usable % if taller neighboring high-rises cast shade.`,
    "2. DISCOM TARIFF & SANCTIONED LOAD RULES: Ground demand in the applicable Indian state DISCOM LT Residential, Society Common-Area Meter (lifts, water pumps, corridor lighting — NOT private apartments), or LT Commercial tariff. Under net-metering rules, installed solar kW should normally stay within the building's Sanctioned Load (kW) unless explicitly flagging a load extension; excess exports earn APPC/feed-in rates, not full retail tariff.",
    "3. INDIA WEATHER DERATING (PVsyst/PVWatts): Account for 10–15% real losses (monsoon clouds, dust soiling, humidity, and summer cell temperature voltage drop).",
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
    `Building: ${d.buildingName} (${d.locality}, India)`,
    `Category: ${d.buildingType} | Floors: ${d.levels} | Gross Roof Footprint: ${Math.round(d.footprintM2)} m² (${d.polygonVertices} polygon vertices, roof axis ${d.roofAxisDeg}°)`,
    shadeSummary,
    `HARD PHYSICAL ROOF CEILING: At current usable roof, max physical capacity is ${d.physicalMaxPanels} × ${d.panelWatt}W panels (${((d.physicalMaxPanels * d.panelWatt) / 1000).toFixed(1)} kW). NEVER exceed the usable-area panel cap!`,
    `Local PVsyst Yield (2025 Open-Meteo GHI ${irradiance} kWh/m², humidity ${meteo?.meanHumidityPct ?? 70}%, derated PR ${pr}): ~${kwhPerPanelYr} kWh/panel/year.`,
    `Tariff: ₹${d.tariffInrPerKwh}/kWh | Baseline bill ~₹${Math.round(d.baselineMonthlyBillInr)}/mo | Estimated sanctioned load: ~${baseSanctionedLoadKw} kW.`,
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
              "If helpful, run browser_search once for local solar irradiance / current month weather at this Indian location. " +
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
      "You are SunRoof's India-wide Solar Irradiance & Site Shade AI Researcher.",
      langRule,
      "Assess how much peak sun vs neighborhood/parapet shading this building receives right now in the current month AND across its 1-year archive.",
    ].join("\n");

    const userPrompt = [
      `Building: ${d.buildingName} (${d.locality}, India, ${d.lat.toFixed(4)}, ${d.lng.toFixed(4)})`,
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

const SolarSourcesRequestSchema = z.object({
  buildingId: z.string().trim().min(1).max(120),
  buildingName: z.string().trim().min(1).max(160),
  lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
  buildingType: z.enum(["residential", "commercial", "society"]),
  tiltDeg: z.number().min(0).max(45).default(19),
  orientation: z.enum(["south", "east-west", "north"]).default("south"),
  hasOsmPolygon: z.boolean().default(true),
  osmId: z.number().int().positive().optional(),
  footprintM2: z.number().positive(),
  levels: z.number().int().min(1).max(80).optional(),
});

async function resolveEnvKey(name: string): Promise<string> {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  try {
    const envPath = path.resolve(process.cwd(), ".env.local");
    const raw = await fs.readFile(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      if (trimmed.slice(0, eq).trim() !== name) continue;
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
    // Ignore missing .env.local
  }
  return "";
}

async function fetchPvgisEstimate(
  lat: number,
  lng: number,
  tiltDeg: number,
  orientation: "south" | "east-west" | "north",
): Promise<{
  yearlyKwhPerKwp: number;
  inPlaneIrradiation: number;
  lossPct: number;
  monthlyShare: number[];
} | null> {
  const aspect = orientation === "south" ? 0 : orientation === "east-west" ? 90 : 180;
  const url =
    `${PVGIS_API_URL}?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}` +
    `&peakpower=1&loss=14&angle=${Math.round(tiltDeg)}&aspect=${aspect}&outputformat=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      outputs?: {
        totals?: { fixed?: { E_y?: number; "H(i)_y"?: number; l_total?: number } };
        monthly?: { fixed?: Array<{ month?: number; E_m?: number }> };
      };
    };
    const fixed = data.outputs?.totals?.fixed;
    const months = data.outputs?.monthly?.fixed ?? [];
    if (!fixed || typeof fixed.E_y !== "number" || typeof fixed["H(i)_y"] !== "number") {
      return null;
    }
    const monthlyE = new Array<number>(12).fill(0);
    let sumE = 0;
    for (const row of months) {
      const idx = (row.month ?? 0) - 1;
      if (idx >= 0 && idx < 12 && typeof row.E_m === "number") {
        monthlyE[idx] = row.E_m;
        sumE += row.E_m;
      }
    }
    const monthlyShare =
      sumE > 0
        ? monthlyE.map((v) => Math.round((v / sumE) * 10000) / 10000)
        : [...DEFAULT_CONFIG.monthlyShare];

    return {
      yearlyKwhPerKwp: Math.round(fixed.E_y * 10) / 10,
      inPlaneIrradiation: Math.round(fixed["H(i)_y"] * 10) / 10,
      lossPct: Math.round(Math.abs(fixed.l_total ?? 26.2) * 10) / 10,
      monthlyShare,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleSolarStatus(
  lat: number,
  lng: number,
): Promise<{
  status: "measured" | "unavailable";
  maxPanels?: number;
  sunshineHours?: number;
  segments?: number;
  reason?: string;
}> {
  const apiKey =
    (await resolveEnvKey("GOOGLE_SOLAR_API_KEY")) ||
    (await resolveEnvKey("VITE_GOOGLE_MAPS_API_KEY"));
  if (!apiKey) {
    return { status: "unavailable", reason: "No Google Solar API key configured on server." };
  }
  const url =
    `${GOOGLE_SOLAR_API_URL}?location.latitude=${lat.toFixed(6)}&location.longitude=${lng.toFixed(6)}` +
    `&requiredQuality=MEDIUM&key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return {
        status: "unavailable",
        reason:
          res.status === 404
            ? "Google Solar DSM coverage not yet published at this Indian coordinate."
            : `Google Solar API returned HTTP ${res.status}; using OSM + PVGIS + ISRO VEDAS fallback.`,
      };
    }
    const data = (await res.json()) as {
      solarPotential?: {
        maxArrayPanelsCount?: number;
        maxSunshineHoursPerYear?: number;
        roofSegmentStats?: unknown[];
      };
    };
    const sp = data.solarPotential;
    if (!sp) return { status: "unavailable", reason: "Empty Google Solar response." };
    return {
      status: "measured",
      ...(typeof sp.maxArrayPanelsCount === "number" ? { maxPanels: sp.maxArrayPanelsCount } : {}),
      ...(typeof sp.maxSunshineHoursPerYear === "number"
        ? { sunshineHours: Math.round(sp.maxSunshineHoursPerYear) }
        : {}),
      ...(Array.isArray(sp.roofSegmentStats) ? { segments: sp.roofSegmentStats.length } : {}),
    };
  } catch {
    return { status: "unavailable", reason: "Google Solar API timed out." };
  } finally {
    clearTimeout(timer);
  }
}

interface ParsedAaigrid {
  ncols: number;
  nrows: number;
  xllcorner: number;
  yllcorner: number;
  cellsize: number;
  nodata: number;
  values: number[];
}

function parseAaigrid(raw: string): ParsedAaigrid | null {
  const lines = raw.trim().split(/\r?\n/);
  if (lines.length < 6) return null;
  const header: Record<string, number> = {};
  let dataStart = 0;
  for (let i = 0; i < Math.min(8, lines.length); i++) {
    const m = lines[i]!.trim().match(
      /^(ncols|nrows|xllcorner|yllcorner|cellsize|nodata_value)\s+(-?\d+(?:\.\d+)?)$/i,
    );
    if (m) {
      header[m[1]!.toLowerCase()] = Number(m[2]!);
      dataStart = i + 1;
    } else {
      break;
    }
  }
  const ncols = header["ncols"] ?? 0;
  const nrows = header["nrows"] ?? 0;
  const xllcorner = header["xllcorner"];
  const yllcorner = header["yllcorner"];
  const cellsize = header["cellsize"] ?? 0.00027778;
  const nodata = header["nodata_value"] ?? -9999;
  if (
    ncols < 3 ||
    nrows < 3 ||
    xllcorner === undefined ||
    yllcorner === undefined ||
    !Number.isFinite(cellsize)
  ) {
    return null;
  }
  const nums: number[] = [];
  for (let i = dataStart; i < lines.length; i++) {
    const parts = lines[i]!.trim().split(/\s+/);
    for (const p of parts) {
      if (!p) continue;
      const v = Number(p);
      if (Number.isFinite(v)) nums.push(v);
    }
  }
  if (nums.length < ncols * nrows) return null;
  return {
    ncols,
    nrows,
    xllcorner,
    yllcorner,
    cellsize,
    nodata,
    values: nums.slice(0, ncols * nrows),
  };
}

interface OpenTopoCacheEntry {
  at: number;
  surfaceM: number;
  groundM: number;
  reliefM: number;
  maxHorizonDeg: number;
  horizonShadePct: number;
  dsmGrid: DsmElevationGrid;
}

const openTopoCache = new Map<string, OpenTopoCacheEntry>();
const OPENTOPO_TTL_MS = 15 * 60_000;

async function fetchOpenTopography3dDsm(
  lat: number,
  lng: number,
): Promise<OpenTopoCacheEntry | null> {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = openTopoCache.get(key);
  if (hit && Date.now() - hit.at < OPENTOPO_TTL_MS) return hit;

  const apiKey = await resolveEnvKey("OPENTOPOGRAPHY_API_KEY");
  if (!apiKey) return null;

  const s = (lat - 0.0025).toFixed(4);
  const n = (lat + 0.0025).toFixed(4);
  const w = (lng - 0.0025).toFixed(4);
  const e = (lng + 0.0025).toFixed(4);

  const fetchDem = async (demtype: "COP30" | "NASADEM"): Promise<ParsedAaigrid | null> => {
    const url =
      `${OPENTOPOGRAPHY_API_URL}?demtype=${demtype}&south=${s}&north=${n}&west=${w}&east=${e}` +
      `&outputFormat=AAIGrid&API_Key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15500);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return parseAaigrid(await res.text());
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [cop30, nasa] = await Promise.all([fetchDem("COP30"), fetchDem("NASADEM")]);
  if (!cop30) return null;

  // Locate target building cell inside COP30 ASCII grid (row 0 is top/north)
  const colF = (lng - cop30.xllcorner) / cop30.cellsize;
  const rowFromBottom = (lat - cop30.yllcorner) / cop30.cellsize;
  const centerCol = Math.max(0, Math.min(cop30.ncols - 1, Math.floor(colF)));
  const centerRow = Math.max(
    0,
    Math.min(cop30.nrows - 1, cop30.nrows - 1 - Math.floor(rowFromBottom)),
  );

  const validCop: number[] = [];
  for (const v of cop30.values) {
    if (v !== cop30.nodata && v > -200 && v < 4000) validCop.push(v);
  }
  if (validCop.length === 0) return null;

  const sortedCop = [...validCop].sort((a, b) => a - b);
  const p15Ground = sortedCop[Math.floor(sortedCop.length * 0.15)] ?? sortedCop[0]!;

  let centerSurface = cop30.values[centerRow * cop30.ncols + centerCol] ?? p15Ground;
  if (centerSurface === cop30.nodata) centerSurface = p15Ground;

  // Check peak surface elevation in 3x3 roof footprint window (~90m)
  let roofPeakSurface = centerSurface;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const rr = centerRow + dr;
      const cc = centerCol + dc;
      if (rr < 0 || rr >= cop30.nrows || cc < 0 || cc >= cop30.ncols) continue;
      const val = cop30.values[rr * cop30.ncols + cc]!;
      if (val !== cop30.nodata && val > roofPeakSurface) roofPeakSurface = val;
    }
  }

  let groundM = p15Ground;
  if (nasa) {
    const nCol = Math.max(
      0,
      Math.min(nasa.ncols - 1, Math.floor((lng - nasa.xllcorner) / nasa.cellsize)),
    );
    const nRow = Math.max(
      0,
      Math.min(nasa.nrows - 1, nasa.nrows - 1 - Math.floor((lat - nasa.yllcorner) / nasa.cellsize)),
    );
    const nv = nasa.values[nRow * nasa.ncols + nCol];
    if (nv !== undefined && nv !== nasa.nodata && nv > -200) {
      groundM = Math.min(nv, p15Ground + 2);
    }
  }

  const surfaceM = Math.round(roofPeakSurface * 10) / 10;
  const cleanGroundM = Math.round(groundM * 10) / 10;
  const reliefM = Math.max(0, Math.round((surfaceM - cleanGroundM) * 10) / 10);

  // Compute 3D directional horizon angle from surrounding COP30 DSM cells (E, W, S)
  const cellSizeM = Math.round(cop30.cellsize * 111320);
  let maxHorizonDeg = 0;
  for (let r = 0; r < cop30.nrows; r++) {
    for (let c = 0; c < cop30.ncols; c++) {
      if (r === centerRow && c === centerCol) continue;
      // Primarily South/East/West cells affect sun in Thane (19.2N)
      if (r < centerRow - 1) continue;
      const v = cop30.values[r * cop30.ncols + c]!;
      if (v === cop30.nodata || v <= surfaceM) continue;
      const distM = Math.max(
        cellSizeM,
        Math.hypot((r - centerRow) * cellSizeM, (c - centerCol) * cellSizeM),
      );
      const deg = (Math.atan2(v - surfaceM, distM) * 180) / Math.PI;
      if (deg > maxHorizonDeg) maxHorizonDeg = deg;
    }
  }
  maxHorizonDeg = Math.round(maxHorizonDeg * 10) / 10;
  const horizonShadePct = Math.min(18, Math.round(maxHorizonDeg * 0.55 * 10) / 10);

  // Subsample 9x9 centered patch around building for fast crisp 3D isometric preview
  const half = 4;
  const subSize = half * 2 + 1;
  const subValues: number[] = [];
  let minM = Infinity;
  let maxM = -Infinity;
  for (let dr = -half; dr <= half; dr++) {
    for (let dc = -half; dc <= half; dc++) {
      const rr = Math.max(0, Math.min(cop30.nrows - 1, centerRow + dr));
      const cc = Math.max(0, Math.min(cop30.ncols - 1, centerCol + dc));
      const rawV = cop30.values[rr * cop30.ncols + cc]!;
      const val = rawV === cop30.nodata ? cleanGroundM : Math.round(rawV * 10) / 10;
      if (val < minM) minM = val;
      if (val > maxM) maxM = val;
      subValues.push(val);
    }
  }

  const entry: OpenTopoCacheEntry = {
    at: Date.now(),
    surfaceM,
    groundM: cleanGroundM,
    reliefM,
    maxHorizonDeg,
    horizonShadePct,
    dsmGrid: {
      rows: subSize,
      cols: subSize,
      cellSizeM,
      minM,
      maxM,
      centerRow: half,
      centerCol: half,
      values: subValues,
    },
  };

  if (openTopoCache.size >= 80) {
    const oldest = openTopoCache.keys().next().value;
    if (oldest) openTopoCache.delete(oldest);
  }
  openTopoCache.set(key, entry);
  return entry;
}

async function fetchFree3dTerrainAndNeighbors(
  lat: number,
  lng: number,
  ownLevels?: number,
  ownOsmId?: number,
): Promise<{
  elevationM: number | null;
  dsmSurfaceM: number | null;
  dsmGroundM: number | null;
  dsmReliefM: number | null;
  dsmGrid: DsmElevationGrid | null;
  hasOpenTopo: boolean;
  maxHorizonDeg: number;
  horizonShadePct: number;
  tallestNeighborLevels: number | null;
  tallestNeighborM: number | null;
  neighborShadePct: number;
  sampledNeighbors: number;
}> {
  // Sample site + 4 cardinal ~1.5km points (catches Yeoor Hills W / Parsik Hills E horizon slopes)
  const dLat = 0.0135; // ~1.5 km
  const dLng = 0.0143; // ~1.5 km at 19.2N
  const elevUrl =
    `${OPEN_METEO_ELEVATION_URL}?latitude=` +
    [lat, lat, lat, lat + dLat, lat - dLat].map((v) => v.toFixed(5)).join(",") +
    `&longitude=` +
    [lng, lng - dLng, lng + dLng, lng, lng].map((v) => v.toFixed(5)).join(",");

  const elevPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch(elevUrl, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { elevation?: number[] };
      if (!Array.isArray(data.elevation) || data.elevation.length < 5) return null;
      return data.elevation;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();

  const ownHeightM = Math.max(4, (ownLevels ?? 3) * 3.1);
  const overpassQuery = `[out:json][timeout:6];way["building"](around:75,${lat.toFixed(5)},${lng.toFixed(5)});out tags center 40;`;

  const neighborPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch("https://overpass.openstreetmap.fr/api/interpreter", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal,
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        elements?: Array<{
          id: number;
          tags?: Record<string, string>;
          center?: { lat: number; lon: number };
        }>;
      };
      return Array.isArray(data.elements) ? data.elements : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  })();

  const [openTopo, elevs, neighbors] = await Promise.all([
    fetchOpenTopography3dDsm(lat, lng),
    elevPromise,
    neighborPromise,
  ]);

  let elevationM: number | null = openTopo ? Math.round(openTopo.groundM) : null;
  let maxHorizonDeg = openTopo ? openTopo.maxHorizonDeg : 0;
  let horizonShadePct = openTopo ? openTopo.horizonShadePct : 0;

  if (elevs) {
    const site = elevs[0] ?? 0;
    if (elevationM === null) elevationM = Math.round(site);
    const solarDirs = [elevs[1] ?? site, elevs[2] ?? site, elevs[4] ?? site];
    let macroDeg = 0;
    for (const h of solarDirs) {
      const rise = Math.max(0, h - site);
      const deg = (Math.atan2(rise, 1500) * 180) / Math.PI;
      if (deg > macroDeg) macroDeg = deg;
    }
    macroDeg = Math.round(macroDeg * 10) / 10;
    if (macroDeg > maxHorizonDeg) {
      maxHorizonDeg = macroDeg;
      horizonShadePct = Math.max(
        horizonShadePct,
        Math.min(12, Math.round(maxHorizonDeg * 0.45 * 10) / 10),
      );
    }
  }

  let tallestNeighborLevels: number | null = null;
  let tallestNeighborM: number | null = null;
  let maxOverhangRatio = 0;
  let sampledNeighbors = 0;

  for (const el of neighbors) {
    if (ownOsmId && el.id === ownOsmId) continue;
    sampledNeighbors++;
    const tags = el.tags ?? {};
    const rawH = Number.parseFloat((tags["height"] ?? "").replace(/[^\d.]/g, ""));
    const lv = Number.parseInt(tags["building:levels"] ?? "", 10);
    const estH =
      Number.isFinite(rawH) && rawH > 0 ? rawH : Number.isFinite(lv) && lv > 0 ? lv * 3.1 : 0;
    if (estH <= 0) continue;
    if (tallestNeighborM === null || estH > tallestNeighborM) {
      tallestNeighborM = Math.round(estH * 10) / 10;
      tallestNeighborLevels = Number.isFinite(lv) && lv > 0 ? lv : Math.round(estH / 3.1);
    }
    if (el.center && estH > ownHeightM) {
      const dM = Math.max(
        10,
        Math.hypot(
          (el.center.lat - lat) * 111320,
          (el.center.lon - lng) * 111320 * Math.cos((lat * Math.PI) / 180),
        ),
      );
      const southBias = el.center.lat <= lat + 0.0001 ? 1.0 : 0.45;
      const ratio = ((estH - ownHeightM) / dM) * southBias;
      if (ratio > maxOverhangRatio) maxOverhangRatio = ratio;
    }
  }

  const neighborShadePct = Math.min(22, Math.round(maxOverhangRatio * 18 * 10) / 10);

  return {
    elevationM,
    dsmSurfaceM: openTopo?.surfaceM ?? null,
    dsmGroundM: openTopo?.groundM ?? null,
    dsmReliefM: openTopo?.reliefM ?? null,
    dsmGrid: openTopo?.dsmGrid ?? null,
    hasOpenTopo: Boolean(openTopo),
    maxHorizonDeg,
    horizonShadePct,
    tallestNeighborLevels,
    tallestNeighborM,
    neighborShadePct,
    sampledNeighbors,
  };
}

async function handleSolarSources(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = SolarSourcesRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid solar sources parameters" }, 400);
  }

  const d = parsed.data;
  const [pvgis, meteo, gSolar, terrain3d] = await Promise.all([
    fetchPvgisEstimate(d.lat, d.lng, d.tiltDeg, d.orientation),
    fetchOpenMeteo2025(d.lat, d.lng),
    fetchGoogleSolarStatus(d.lat, d.lng),
    fetchFree3dTerrainAndNeighbors(d.lat, d.lng, d.levels, d.osmId),
  ]);

  const calibration: SiteSolarCalibration | null = meteo?.calibration
    ? {
        ...meteo.calibration,
        ...(pvgis ? { monthlyShare: pvgis.monthlyShare } : {}),
      }
    : pvgis
      ? {
          annualGhiKwhM2: Math.round(pvgis.inPlaneIrradiation * 0.91),
          sunshineHoursPerYear: 2680,
          meanTempC: 27.4,
          tempDeratedPr: DEFAULT_CONFIG.performanceRatio,
          monthlyShare: pvgis.monthlyShare,
          yearLabel: "PVGIS-ERA5",
        }
      : null;

  const tariff = tariffFor(d.buildingType, DEFAULT_CONFIG);
  const providers: SolarProviderEntry[] = [
    pvgis
      ? {
          id: "pvgis",
          name: "PVGIS (EU JRC v5.3)",
          status: "measured",
          summary: `${pvgis.yearlyKwhPerKwp} kWh/kWp/yr · ${pvgis.inPlaneIrradiation} kWh/m² in-plane`,
          detail: `Satellite PVGIS-ERA5 + DEM horizon at ${d.tiltDeg}° tilt (${d.orientation}), ${pvgis.lossPct}% combined losses.`,
          metrics: {
            yieldKwhPerKwp: pvgis.yearlyKwhPerKwp,
            inPlaneKwhM2: pvgis.inPlaneIrradiation,
            lossPct: pvgis.lossPct,
          },
        }
      : {
          id: "pvgis",
          name: "PVGIS (EU JRC v5.3)",
          status: "unavailable",
          summary: "PVGIS satellite query timed out",
          detail: "Using coastal Konkan baseline parameters in the local engine.",
        },
    {
      id: "isro_vedas",
      name: "ISRO VEDAS + Open-Meteo",
      status: meteo ? "measured" : "modelled",
      summary: meteo
        ? `${meteo.calibration.annualGhiKwhM2} kWh/m² GHI · ${meteo.calibration.meanTempC}°C avg`
        : "Konkan 19.2°N GHI reference (~1,825 kWh/m²/yr)",
      detail: meteo
        ? "Open-Meteo 2025 site solar archive calibrated with ISRO VEDAS coastal Maharashtra (19.2°N) GHI & Jun–Sep monsoon attenuation."
        : "ISRO VEDAS Konkan climatology reference profile (vedas.sac.gov.in).",
      ...(meteo
        ? {
            metrics: {
              ghiKwhM2: meteo.calibration.annualGhiKwhM2,
              sunshineHrs: meteo.calibration.sunshineHoursPerYear,
            },
          }
        : {}),
    },
    {
      id: "terrain_3d",
      name: terrain3d.hasOpenTopo
        ? "OpenTopography COP30 3D DSM"
        : "3D Terrain & Neighbor DSM (Free DEM + OSM 3D)",
      status: terrain3d.hasOpenTopo || terrain3d.elevationM !== null ? "measured" : "modelled",
      summary: terrain3d.hasOpenTopo
        ? `${terrain3d.dsmSurfaceM}m DSM (+${terrain3d.dsmReliefM}m relief) · ${terrain3d.horizonShadePct}% shade`
        : terrain3d.elevationM !== null
          ? `${terrain3d.elevationM}m ASL · ${terrain3d.horizonShadePct}% hill / ${terrain3d.neighborShadePct}% tower shade`
          : `${terrain3d.neighborShadePct}% neighbor height shading`,
      detail: terrain3d.hasOpenTopo
        ? `OpenTopography Copernicus GLO-30 3D DSM vs NASADEM ground (${terrain3d.dsmGroundM}m -> ${terrain3d.dsmSurfaceM}m surface, ${terrain3d.maxHorizonDeg}° horizon) + ${terrain3d.sampledNeighbors} nearby OSM 3D buildings.`
        : terrain3d.tallestNeighborLevels !== null
          ? `Open-Meteo Copernicus DEM (${terrain3d.maxHorizonDeg}° Yeoor/Parsik horizon) + ${terrain3d.sampledNeighbors} nearby OSM 3D footprints (tallest neighbor: ${terrain3d.tallestNeighborLevels} floors / ~${terrain3d.tallestNeighborM}m).`
          : `Open-Meteo Copernicus 30m DEM terrain horizon (${terrain3d.maxHorizonDeg}° max slope) + ${terrain3d.sampledNeighbors} nearby OSM structures scanned within 75m.`,
      metrics: {
        ...(terrain3d.elevationM !== null ? { elevationM: terrain3d.elevationM } : {}),
        ...(terrain3d.dsmReliefM !== null ? { dsmReliefM: terrain3d.dsmReliefM } : {}),
        horizonShadePct: terrain3d.horizonShadePct,
        neighborShadePct: terrain3d.neighborShadePct,
      },
    },
    gSolar.status === "measured"
      ? {
          id: "google_solar",
          name: "Google Solar API",
          status: "measured",
          summary: `${gSolar.maxPanels ?? "—"} max panels · ${gSolar.segments ?? "—"} roof segments`,
          detail: "Live Google Solar DSM building insights available for this structure.",
        }
      : {
          id: "google_solar",
          name: "Google Solar API",
          status: "unavailable",
          summary: terrain3d.hasOpenTopo
            ? "Unavailable — OpenTopography 3D DSM fallback active"
            : "Unavailable — free 3D DEM + OSM fallback active",
          detail:
            gSolar.reason ??
            "Fallback to OpenTopography COP30 3D DSM + OSM 3D neighbor heights + PVGIS.",
        },
    {
      id: "openstreetmap",
      name: "OpenStreetMap Footprints",
      status: d.hasOsmPolygon ? "measured" : "modelled",
      summary: d.osmId
        ? `OSM Way #${d.osmId} · ${Math.round(d.footprintM2)} m²`
        : `${Math.round(d.footprintM2)} m² geometry`,
      detail: d.levels
        ? `Real polygon outline with ${d.levels} mapped floors.`
        : "Real polygon outline; building height/floors estimated from building class.",
    },
    {
      id: "msedcl",
      name: "MSEDCL Tariff Schedule",
      status: "modelled",
      summary: `₹${tariff}/kWh (${d.buildingType}) · Export ₹${DEFAULT_CONFIG.exportRate}/kWh`,
      detail:
        d.buildingType === "commercial"
          ? "LT-II Commercial rate; no central PM Surya Ghar capital subsidy."
          : "MERC net-metering tariff & PM Surya Ghar CFA subsidy slabs applied.",
    },
  ];

  const confidence: "High" | "Medium" | "Low" =
    d.hasOsmPolygon && d.levels && (pvgis || meteo || terrain3d.hasOpenTopo)
      ? "High"
      : d.hasOsmPolygon && (pvgis || meteo || terrain3d.hasOpenTopo)
        ? "Medium"
        : "Low";

  const report: SolarSourcesReport = {
    buildingId: d.buildingId,
    lat: d.lat,
    lng: d.lng,
    fetchedAt: new Date().toISOString(),
    confidence,
    calibration,
    pvgisYearlyKwhPerKwp: pvgis?.yearlyKwhPerKwp ?? null,
    pvgisInPlaneIrradiation: pvgis?.inPlaneIrradiation ?? null,
    pvgisLossPct: pvgis?.lossPct ?? null,
    terrainElevationM: terrain3d.elevationM,
    dsmSurfaceM: terrain3d.dsmSurfaceM,
    dsmGroundM: terrain3d.dsmGroundM,
    dsmReliefM: terrain3d.dsmReliefM,
    dsmGrid: terrain3d.dsmGrid,
    horizonShadePct: terrain3d.horizonShadePct,
    tallestNeighborLevels: terrain3d.tallestNeighborLevels,
    neighborShadePct: terrain3d.neighborShadePct,
    providers,
  };

  return jsonResponse(report);
}

async function handleBillCalculator(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = BillCalculatorRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid bill calculator parameters" }, 400);
  }

  const d = parsed.data;
  const apiKey = await resolveGroqApiKey();
  if (!apiKey) {
    return jsonResponse({ error: "AI_NOT_CONFIGURED" }, 503);
  }

  const langRule =
    d.lang === "mr"
      ? "Write headline, summary, and nextStep strictly in clear natural Marathi (मराठी) Devanagari script, keeping ₹, kW, kWh, and numbers clear."
      : "Write headline, summary, and nextStep in crisp, plain, homeowner-friendly English with ₹ currency.";

  const systemPrompt = [
    "You are SunRoof's India-wide AI Bill & Savings Advisor.",
    `A user entered their current monthly electricity bill amount to see what happens if they install rooftop solar on their building in ${d.locality}, India.`,
    "STRICT RULE: Use ONLY the exact numbers provided below. Never invent new panel counts, kW sizes, costs, or savings.",
    langRule,
    "Return ONLY one valid JSON object with exact keys:",
    `{"headline": string, "summary": string, "nextStep": string}`,
  ].join("\n");

  const userPrompt = [
    `Building: ${d.buildingName} (${d.locality}, ${d.buildingType})`,
    `Current MSEDCL bill entered: ₹${Math.round(d.currentMonthlyBill)}/month (~${Math.round(d.estimatedMonthlyKwh)} units/mo at ₹${d.tariff}/kWh)`,
    `Solar system sized for this roof: ${d.systemKw} kW (${d.recommendedPanels} panels out of ${d.maxPanels} max physical roof fit, ${d.recommendedInverterKw} kVA inverter), generating ~${Math.round(d.yearlyKwh)} kWh/year`,
    `If solar is installed: New monthly bill drops to ~₹${Math.round(d.newMonthlyBill)}/month (${d.billCoverPct}% offset), saving ₹${Math.round(d.monthlySavings)}/month (₹${Math.round(d.annualSavings)}/year)`,
    `Investment: Gross ₹${Math.round(d.grossCost)} | PM Surya Ghar subsidy ₹${Math.round(d.subsidy)} | Net ₹${Math.round(d.netCost)} | Payback ${d.paybackYears} years | 25-year net profit ₹${Math.round(d.net25YearSavings)}`,
    d.roofCapped
      ? `Note: Roof space caps out at ${d.maxPanels} panels (${d.systemKw} kW), covering ${d.billCoverPct}% of this bill.`
      : "",
    d.exceedsSanctionedLoad
      ? `Note: ${d.systemKw} kW exceeds estimated MSEDCL sanctioned load (~${d.estimatedSanctionedLoadKw} kW), so apply for load extension.`
      : `MSEDCL sanctioned load (~${d.estimatedSanctionedLoadKw} kW) supports this system.`,
    d.dcrRequired ? "PM Surya Ghar CFA subsidy requires DCR (Made in India) solar modules." : "",
    "Explain in summary: using their current bill amount, what solar system they get, how their monthly bill changes, exact savings & payback, and 1 practical nextStep.",
  ]
    .filter(Boolean)
    .join("\n");

  const groqRes = await callGroqNonStreaming(
    apiKey,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    { jsonMode: true, maxTokens: 900 },
  );

  if (!groqRes) {
    return jsonResponse({ error: "AI_UPSTREAM_FAILED" }, 502);
  }

  const rawObj = extractJsonObject(groqRes.content);
  const validated = BillCalculatorGroqSchema.safeParse(rawObj);
  if (!validated.success) {
    return jsonResponse({ error: "AI_INVALID_SCHEMA" }, 502);
  }

  return jsonResponse({
    headline: validated.data.headline,
    summary: validated.data.summary,
    nextStep: validated.data.nextStep,
    model: groqRes.model,
  });
}

const PlacePhotosRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  locality: z.string().trim().max(120).optional(),
  lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
});

interface PlacePhotoPayload {
  photoUri: string;
  widthPx?: number;
  heightPx?: number;
  authorAttributions: { displayName: string; uri?: string }[];
}

let googlePlacesBlockedUntil = 0;

function extractDistinctiveWords(name: string): string[] {
  const generic = new Set([
    "thane",
    "west",
    "east",
    "road",
    "marg",
    "near",
    "maharashtra",
    "india",
    "tower",
    "towers",
    "mall",
    "chs",
    "society",
    "housing",
    "building",
    "apartment",
    "apartments",
    "complex",
    "residency",
    "heights",
    "estate",
    "enclave",
    "plaza",
    "park",
    "center",
    "centre",
    "wing",
    "phase",
    "sector",
    "nagar",
  ]);
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !generic.has(w));
}

function titleMatchesPlaceName(title: string, cleanName: string): boolean {
  const distinct = extractDistinctiveWords(cleanName);
  const hay = title.toLowerCase();
  if (distinct.length > 0) {
    return distinct.every((w) => hay.includes(w));
  }
  const tokens = cleanName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && w !== "thane");
  return tokens.length === 0 || tokens.every((w) => hay.includes(w));
}

async function fetchFreePlacePhotos(
  name: string,
  locality?: string,
): Promise<{ photos: PlacePhotoPayload[]; sourceUri?: string }> {
  const cleanName = name.replace(/^(Thane|Solar) Roof #\d+$/i, "").trim();
  const queryText = [cleanName, locality, "India"].filter(Boolean).join(" ").trim();
  if (!queryText) return { photos: [] };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const out: PlacePhotoPayload[] = [];
  const seenUrls = new Set<string>();
  let sourceUri: string | undefined;

  const stripHtml = (s: string) =>
    s
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  try {
    const commonsUrl =
      "https://commons.wikimedia.org/w/api.php?" +
      new URLSearchParams({
        action: "query",
        generator: "search",
        gsrnamespace: "6",
        gsrsearch: queryText,
        gsrlimit: "8",
        prop: "imageinfo",
        iiprop: "url|extmetadata|mime|size",
        iiurlwidth: "960",
        format: "json",
        origin: "*",
      });

    const wikiUrl =
      `${WIKIPEDIA_API_URL}?` +
      new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: queryText,
        gsrlimit: "3",
        prop: "pageimages|info",
        inprop: "url",
        piprop: "thumbnail",
        pithumbsize: "960",
        format: "json",
        origin: "*",
      });

    const [commonsRes, wikiRes] = await Promise.all([
      fetch(commonsUrl, { signal: controller.signal, headers: { "User-Agent": USER_AGENT } }).catch(
        () => null,
      ),
      fetch(wikiUrl, { signal: controller.signal, headers: { "User-Agent": USER_AGENT } }).catch(
        () => null,
      ),
    ]);

    if (commonsRes?.ok) {
      const cJson = (await commonsRes.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              index?: number;
              title?: string;
              imageinfo?: Array<{
                thumburl?: string;
                url?: string;
                descriptionurl?: string;
                mime?: string;
                width?: number;
                height?: number;
                extmetadata?: { Artist?: { value?: string } };
              }>;
            }
          >;
        };
      };
      const sortedCommons = Object.values(cJson.query?.pages ?? {}).sort(
        (a, b) => (a.index ?? 999) - (b.index ?? 999),
      );
      for (const page of sortedCommons) {
        const info = page.imageinfo?.[0];
        const mime = info?.mime ?? "";
        if (!/^image\/(jpeg|webp)$/i.test(mime)) continue;
        if (cleanName && page.title && !titleMatchesPlaceName(page.title, cleanName)) continue;
        const photoUri = info?.thumburl ?? info?.url;
        if (!photoUri || seenUrls.has(photoUri)) continue;
        seenUrls.add(photoUri);
        const artist = info?.extmetadata?.Artist?.value
          ? stripHtml(info.extmetadata.Artist.value)
          : "Wikimedia Commons";
        out.push({
          photoUri,
          ...(typeof info?.width === "number" ? { widthPx: info.width } : {}),
          ...(typeof info?.height === "number" ? { heightPx: info.height } : {}),
          authorAttributions: [
            info?.descriptionurl
              ? { displayName: artist || "Wikimedia Commons", uri: info.descriptionurl }
              : { displayName: artist || "Wikimedia Commons" },
          ],
        });
      }
    }

    if (wikiRes?.ok) {
      const wJson = (await wikiRes.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              index?: number;
              title?: string;
              fullurl?: string;
              thumbnail?: { source?: string; width?: number; height?: number };
            }
          >;
        };
      };
      const sortedWiki = Object.values(wJson.query?.pages ?? {}).sort(
        (a, b) => (a.index ?? 999) - (b.index ?? 999),
      );
      for (const page of sortedWiki) {
        if (cleanName && page.title && !titleMatchesPlaceName(page.title, cleanName)) continue;
        if (!sourceUri && page.fullurl) sourceUri = page.fullurl;
        const thumb = page.thumbnail?.source;
        if (!thumb || seenUrls.has(thumb) || /\.(svg|png)(\?|$)/i.test(thumb)) continue;
        seenUrls.add(thumb);
        out.push({
          photoUri: thumb,
          ...(typeof page.thumbnail?.width === "number" ? { widthPx: page.thumbnail.width } : {}),
          ...(typeof page.thumbnail?.height === "number"
            ? { heightPx: page.thumbnail.height }
            : {}),
          authorAttributions: [
            page.fullurl
              ? { displayName: `${page.title ?? "Wikipedia"}`, uri: page.fullurl }
              : { displayName: page.title ?? "Wikipedia" },
          ],
        });
      }
    }
  } catch {
    // Non-blocking free photo lookup
  } finally {
    clearTimeout(timer);
  }

  return { photos: out.slice(0, 8), ...(sourceUri ? { sourceUri } : {}) };
}

async function handlePlacePhotos(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ status: "error", reason: "Forbidden origin", photos: [] }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ status: "error", reason: "Invalid JSON body", photos: [] }, 400);
  }

  const parsed = PlacePhotosRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ status: "error", reason: "INVALID_REQUEST", photos: [] }, 400);
  }

  const d = parsed.data;
  const mapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    [d.name, d.locality, "India"].filter(Boolean).join(", "),
  )}`;

  const apiKey =
    (await resolveEnvKey("GOOGLE_PLACES_API_KEY")) ||
    (await resolveEnvKey("VITE_GOOGLE_MAPS_API_KEY"));

  if (apiKey && Date.now() >= googlePlacesBlockedUntil) {
    const textQuery = [d.name, d.locality, "India"].filter(Boolean).join(", ");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const searchRes = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask":
            "places.id,places.displayName,places.formattedAddress,places.googleMapsUri,places.googleMapsLinks,places.photos",
          "X-Goog-Maps-Solution-ID": "gmp_mcp_codeassist_v1_aistudio",
        },
        body: JSON.stringify({
          textQuery,
          pageSize: 1,
          languageCode: "en",
          regionCode: "IN",
          locationBias: {
            circle: {
              center: { latitude: d.lat, longitude: d.lng },
              radius: 1500,
            },
          },
        }),
      });

      if (searchRes.status === 401 || searchRes.status === 403) {
        googlePlacesBlockedUntil = Date.now() + 10 * 60_000;
      } else if (searchRes.ok) {
        const searchData = (await searchRes.json()) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            googleMapsUri?: string;
            googleMapsLinks?: { photosUri?: string; placeUri?: string };
            photos?: Array<{
              name?: string;
              widthPx?: number;
              heightPx?: number;
              authorAttributions?: Array<{ displayName?: string; uri?: string }>;
            }>;
          }>;
        };

        const place = searchData.places?.[0];
        if (place) {
          const rawPhotos = (place.photos ?? []).slice(0, 8).filter((p) => Boolean(p.name));
          const resolvedPhotos = (
            await Promise.all(
              rawPhotos.map(async (p): Promise<PlacePhotoPayload | null> => {
                const mediaUrl =
                  `https://places.googleapis.com/v1/${p.name}/media` +
                  `?maxWidthPx=1000&maxHeightPx=750&skipHttpRedirect=true`;
                const mediaRes = await fetch(mediaUrl, {
                  signal: controller.signal,
                  headers: {
                    "X-Goog-Api-Key": apiKey,
                    "X-Goog-Maps-Solution-ID": "gmp_mcp_codeassist_v1_aistudio",
                  },
                });
                if (!mediaRes.ok) return null;
                const mediaJson = (await mediaRes.json()) as { photoUri?: string };
                if (!mediaJson.photoUri) return null;
                const authors = (p.authorAttributions ?? [])
                  .filter((a) => Boolean(a.displayName))
                  .map((a) => {
                    const href = a.uri
                      ? a.uri.startsWith("//")
                        ? `https:${a.uri}`
                        : a.uri
                      : undefined;
                    return href
                      ? { displayName: a.displayName!, uri: href }
                      : { displayName: a.displayName! };
                  });
                return {
                  photoUri: mediaJson.photoUri,
                  ...(typeof p.widthPx === "number" ? { widthPx: p.widthPx } : {}),
                  ...(typeof p.heightPx === "number" ? { heightPx: p.heightPx } : {}),
                  authorAttributions: authors,
                };
              }),
            )
          ).filter((p): p is PlacePhotoPayload => p !== null);

          if (resolvedPhotos.length > 0) {
            return jsonResponse({
              status: "ready",
              placeId: place.id,
              placeName: place.displayName?.text,
              formattedAddress: place.formattedAddress,
              googleMapsUri:
                place.googleMapsLinks?.photosUri ?? place.googleMapsUri ?? mapsSearchUrl,
              photos: resolvedPhotos,
            });
          }
        }
      }
    } catch {
      // Fall through to free Wikimedia/Wikipedia gallery
    } finally {
      clearTimeout(timer);
    }
  }

  const free = await fetchFreePlacePhotos(d.name, d.locality);
  return jsonResponse({
    status: free.photos.length > 0 ? "ready" : "empty",
    source: "free",
    googleMapsUri: mapsSearchUrl,
    photos: free.photos,
  });
}

const PlaceSearchRequestSchema = z.object({
  query: z.string().trim().min(2).max(120),
});

interface PlaceSearchCandidate {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  type: "residential" | "commercial" | "society";
}

const FREE_SEARCH_CACHE = new Map<string, { expiresAt: number; places: PlaceSearchCandidate[] }>();

function classifyPlaceType(
  types: string[] = [],
  primaryType = "",
  name = "",
): "residential" | "commercial" | "society" {
  const joined = `${primaryType} ${types.join(" ")} ${name}`.toLowerCase();
  if (
    /\b(shopping_mall|store|hospital|school|university|office|hotel|bank|restaurant|corporate|commercial|plaza|mall|it_park|industrial|cinema|theatre)\b/.test(
      joined,
    )
  ) {
    return "commercial";
  }
  if (
    /\b(apartment|condominium|housing|society|tower|towers|residency|heights|complex|enclave|estate|chs)\b/.test(
      joined,
    )
  ) {
    return "society";
  }
  return "commercial";
}

function queryMatchesName(query: string, candidateText: string): boolean {
  const distinct = extractDistinctiveWords(query);
  const hay = candidateText.toLowerCase();
  if (distinct.length > 0) {
    return distinct.every((tok) => hay.includes(tok));
  }
  const stopWords = new Set(["thane", "west", "east", "road", "marg", "near", "maharashtra"]);
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));
  return tokens.length === 0 || tokens.every((tok) => hay.includes(tok));
}

function candidateHasAnyDistinctiveWord(query: string, candidateText: string): boolean {
  const distinct = extractDistinctiveWords(query);
  if (distinct.length === 0) return true;
  const hay = candidateText.toLowerCase();
  return distinct.some((tok) => hay.includes(tok));
}

async function searchPhotonArcgisIndia(query: string): Promise<PlaceSearchCandidate[]> {
  const cleanQ = query.trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const out: PlaceSearchCandidate[] = [];

  try {
    const photonUrl =
      "https://photon.komoot.io/api/?" +
      new URLSearchParams({
        q: cleanQ,
        bbox: `${INDIA_BOUNDS.west},${INDIA_BOUNDS.south},${INDIA_BOUNDS.east},${INDIA_BOUNDS.north}`,
        limit: "8",
      });

    const arcgisUrl =
      "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?" +
      new URLSearchParams({
        SingleLine: cleanQ,
        sourceCountry: "IND",
        maxLocations: "8",
        outFields: "PlaceName,Place_addr,Type,Addr_type",
        f: "json",
      });

    const [pRes, aRes] = await Promise.all([
      fetch(photonUrl, { signal: controller.signal, headers: { "User-Agent": USER_AGENT } }).catch(
        () => null,
      ),
      fetch(arcgisUrl, { signal: controller.signal, headers: { "User-Agent": USER_AGENT } }).catch(
        () => null,
      ),
    ]);

    if (pRes?.ok) {
      const pJson = (await pRes.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            osm_type?: string;
            osm_id?: number;
            name?: string;
            street?: string;
            district?: string;
            city?: string;
            state?: string;
            osm_key?: string;
            osm_value?: string;
          };
        }>;
      };
      for (const f of pJson.features ?? []) {
        const coords = f.geometry?.coordinates;
        const p = f.properties;
        if (!coords || !p?.name) continue;
        const [lng, lat] = coords;
        const address = [p.street, p.district, p.city, p.state, "India"].filter(Boolean).join(", ");
        if (!isInsideIndia(lat, lng)) continue;
        out.push({
          id: `photon-${p.osm_type ?? "x"}-${p.osm_id ?? `${lat.toFixed(5)}-${lng.toFixed(5)}`}`,
          name: p.name.trim(),
          address,
          lat,
          lng,
          type: classifyPlaceType([p.osm_key ?? "", p.osm_value ?? ""], p.osm_value, p.name),
        });
      }
    }

    if (aRes?.ok) {
      const aJson = (await aRes.json()) as {
        candidates?: Array<{
          address?: string;
          score?: number;
          location?: { x?: number; y?: number };
          attributes?: {
            PlaceName?: string;
            Place_addr?: string;
            Type?: string;
            Addr_type?: string;
          };
        }>;
      };
      for (const c of aJson.candidates ?? []) {
        const lat = c.location?.y;
        const lng = c.location?.x;
        const addrType = c.attributes?.Addr_type ?? "";
        const typeLabel = c.attributes?.Type ?? "";
        const placeName = c.attributes?.PlaceName?.trim() || c.address?.trim() || "";
        const fullAddr = c.attributes?.Place_addr?.trim() || c.address?.trim() || "India";
        if (typeof lat !== "number" || typeof lng !== "number" || !placeName) continue;
        if ((c.score ?? 0) < 75) continue;
        if (/^(Subregion|Region|Country)$/i.test(addrType)) continue;
        if (/^(County|State|Country)$/i.test(typeLabel)) continue;
        if (!isInsideIndia(lat, lng)) continue;
        out.push({
          id: `arcgis-${lat.toFixed(5)}-${lng.toFixed(5)}`,
          name: placeName,
          address: fullAddr,
          lat,
          lng,
          type: classifyPlaceType([typeLabel], addrType, placeName),
        });
      }
    }
  } catch {
    // Non-blocking geocoder fallback
  } finally {
    clearTimeout(timer);
  }

  return out;
}

const GroqPlaceMatchesSchema = z.object({
  matches: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(160),
        address: z.string().trim().min(3).max(240),
        streetLandmark: z.string().trim().max(120).optional(),
        lat: z.coerce.number().finite(),
        lng: z.coerce.number().finite(),
        type: z.enum(["commercial", "society", "residential"]).optional(),
      }),
    )
    .max(5),
});

async function resolveIndiaPlacesViaGroqSearch(query: string): Promise<PlaceSearchCandidate[]> {
  const groqKey = await resolveGroqApiKey();
  if (!groqKey) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(GROQ_API_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${groqKey}`,
      },
      body: JSON.stringify({
        model: FALLBACK_MODEL,
        temperature: 0,
        max_completion_tokens: 1600,
        reasoning_effort: "low",
        tools: [{ type: "browser_search" }],
        messages: [
          {
            role: "system",
            content:
              "Use browser_search to verify the exact building, mall, office tower, housing society, home, or landmark anywhere in India. " +
              "Find its exact street address, city, state, and accurate latitude/longitude. " +
              'Reply ONLY valid JSON: {"matches":[{"name":"official name","address":"street, locality, city, state","streetLandmark":"road or area in city","lat":number,"lng":number,"type":"commercial|society|residential"}]}',
          },
          {
            role: "user",
            content: /\bindia\b/i.test(query) ? query : `${query}, India`,
          },
        ],
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = data.choices?.[0]?.message?.content ?? "";
    const parsedObj = extractJsonObject(rawText);
    if (!parsedObj) return [];
    const parsed = GroqPlaceMatchesSchema.safeParse(parsedObj);
    if (!parsed.success) return [];

    const out: PlaceSearchCandidate[] = [];
    for (const m of parsed.data.matches) {
      let lat = m.lat;
      let lng = m.lng;
      if (!isInsideIndia(lat, lng) && m.streetLandmark) {
        const fallback = await searchPhotonArcgisIndia(m.streetLandmark);
        if (fallback[0]) {
          lat = fallback[0].lat;
          lng = fallback[0].lng;
        }
      }
      if (!isInsideIndia(lat, lng)) continue;
      out.push({
        id: `web-${lat.toFixed(5)}-${lng.toFixed(5)}`,
        name: m.name,
        address: m.address,
        lat,
        lng,
        type: m.type ?? classifyPlaceType([], "", m.name),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function dedupePlaceCandidates(items: PlaceSearchCandidate[]): PlaceSearchCandidate[] {
  const kept: PlaceSearchCandidate[] = [];
  for (const item of items) {
    const dup = kept.some(
      (k) =>
        Math.hypot((k.lat - item.lat) * 111_000, (k.lng - item.lng) * 104_000) < 75 &&
        k.name.toLowerCase() === item.name.toLowerCase(),
    );
    if (!dup) kept.push(item);
  }
  return kept.slice(0, 8);
}

async function searchFreeIndiaPlaces(query: string): Promise<PlaceSearchCandidate[]> {
  const cacheKey = query.trim().toLowerCase();
  const cached = FREE_SEARCH_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.places;
  }

  const geoHits = await searchPhotonArcgisIndia(query);
  const relevantGeoHits = geoHits.filter((g) =>
    candidateHasAnyDistinctiveWord(query, `${g.name} ${g.address}`),
  );
  const exactGeoHits = relevantGeoHits.filter((g) =>
    queryMatchesName(query, `${g.name} ${g.address}`),
  );

  let merged = [...exactGeoHits, ...relevantGeoHits];
  if (exactGeoHits.length < 2 && query.trim().length >= 3) {
    const webHits = await resolveIndiaPlacesViaGroqSearch(query);
    merged = [...webHits, ...exactGeoHits, ...relevantGeoHits];
  }

  const places = dedupePlaceCandidates(merged);
  if (places.length > 0) {
    FREE_SEARCH_CACHE.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, places });
  }
  return places;
}

async function handlePlaceSearch(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ status: "error", reason: "Forbidden origin", places: [] }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ status: "error", reason: "Invalid JSON body", places: [] }, 400);
  }

  const parsed = PlaceSearchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ status: "error", reason: "INVALID_REQUEST", places: [] }, 400);
  }

  const q = parsed.data.query;
  const apiKey =
    (await resolveEnvKey("GOOGLE_PLACES_API_KEY")) ||
    (await resolveEnvKey("VITE_GOOGLE_MAPS_API_KEY"));

  if (apiKey && Date.now() >= googlePlacesBlockedUntil) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask":
            "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType",
          "X-Goog-Maps-Solution-ID": "gmp_mcp_codeassist_v1_aistudio",
        },
        body: JSON.stringify({
          textQuery: q,
          pageSize: 10,
          languageCode: "en",
          regionCode: "IN",
          locationRestriction: {
            rectangle: {
              low: { latitude: INDIA_BOUNDS.south, longitude: INDIA_BOUNDS.west },
              high: { latitude: INDIA_BOUNDS.north, longitude: INDIA_BOUNDS.east },
            },
          },
        }),
      });

      if (res.status === 401 || res.status === 403) {
        googlePlacesBlockedUntil = Date.now() + 10 * 60_000;
      } else if (res.ok) {
        const payload = (await res.json()) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            types?: string[];
            primaryType?: string;
          }>;
        };

        const filtered: PlaceSearchCandidate[] = [];
        for (const p of payload.places ?? []) {
          const lat = p.location?.latitude;
          const lng = p.location?.longitude;
          const name = p.displayName?.text?.trim();
          const address = p.formattedAddress?.trim() ?? "India";
          if (!p.id || !name || typeof lat !== "number" || typeof lng !== "number") continue;
          if (!isInsideIndia(lat, lng)) continue;
          filtered.push({
            id: p.id,
            name,
            address,
            lat,
            lng,
            type: classifyPlaceType(p.types, p.primaryType, name),
          });
        }

        if (filtered.length > 0) {
          return jsonResponse({ status: "ready", source: "google", places: filtered.slice(0, 8) });
        }
      }
    } catch {
      // Fall through to free multi-source India search
    } finally {
      clearTimeout(timer);
    }
  }

  const freePlaces = await searchFreeIndiaPlaces(q);
  return jsonResponse({ status: "ready", source: "free", places: freePlaces });
}

function maskConsumerNumbers(text: string): string {
  return text.replace(/\b\d{4}(\d{4})(\d{4})\b/g, "XXXX-XXXX-$2");
}

async function handleAnalyzeAttachment(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = AnalyzeAttachmentSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid attachment payload" }, 400);
  }

  const apiKey = await resolveGroqApiKey();
  if (!apiKey) {
    return jsonResponse({ error: "AI_NOT_CONFIGURED" }, 503);
  }

  const { question, lang, attachments, context } = parsed.data;
  const ctxLines = context
    ? `Selected building: ${context.buildingName} (${context.locality}, ${context.buildingType}), footprint ${context.footprintM2} m2, current bill ₹${context.monthlyBillInr}/mo, system ${context.systemKw.toFixed(1)} kW (${context.panels} panels).`
    : "No building selected yet.";

  const systemPrompt = [
    "You are Sunny, an India-wide rooftop solar document and roof photo inspector (all state DISCOMs including MSEDCL, BESCOM, TPDDL, TATA Power, TANGEDCO, etc.).",
    lang === "mr"
      ? "Write the reply field strictly in simple, natural Marathi (Devanagari)."
      : "Write the reply field in concise, plain English.",
    "Inspect the attached electricity bill image(s) (possibly rendered from page 1 of a PDF) or rooftop photo(s).",
    "Privacy rule: NEVER repeat a full consumer/account number; mask it like XXXX-XXXX-1234 if referenced.",
    "Return ONLY valid JSON matching this schema:",
    '{"reply": "clear concise analysis with next steps", "kind": "bill"|"roof"|"other", "extractedBillInr": number|null, "extractedUnitsKwh": number|null, "extractedLoadKw": number|null}',
    "If the image is an electricity bill: extract the total/current monthly payable bill amount in INR as extractedBillInr (null if unreadable), monthly units consumed in kWh as extractedUnitsKwh, and sanctioned load in kW as extractedLoadKw. Mention estimated solar system match and PM Surya Ghar application step if helpful (official URL: https://pmsuryaghar.gov.in/).",
    "If the image is a rooftop photo: comment on shade sources (water tanks, parapets, neighboring towers, trees), usable flat area, panel placement hints, and suggest a site visit before final wiring.",
    ctxLines,
  ].join("\n");

  const userContent: Array<
    { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
  > = [
    {
      type: "text",
      text:
        question && question.length > 0
          ? question
          : lang === "mr"
            ? "या अपलोड केलेल्या फाईलचे (वीज बिल किंवा छताचा फोटो) विश्लेषण करा."
            : "Analyze this uploaded file (electricity bill or rooftop photo) for solar suitability and key figures.",
    },
    ...attachments.map((att) => ({
      type: "image_url" as const,
      image_url: { url: att.dataUrl },
    })),
  ];

  for (const model of [VISION_PRIMARY_MODEL, VISION_FALLBACK_MODEL]) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      const upstream = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userContent },
          ],
          temperature: 0.2,
          max_tokens: 650,
          response_format: { type: "json_object" },
        }),
        signal: abort.signal,
      });

      if (!upstream.ok) continue;
      const data = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content ?? "";
      const extracted = extractJsonObject(rawContent) as Record<string, unknown> | null;
      const replyRaw =
        extracted && typeof extracted["reply"] === "string" && extracted["reply"].trim().length > 0
          ? extracted["reply"].trim()
          : rawContent.trim();

      if (!replyRaw) continue;

      const kindRaw = extracted?.["kind"];
      const kind =
        kindRaw === "bill" || kindRaw === "roof" || kindRaw === "other" ? kindRaw : "other";
      const toPositiveOrNull = (val: unknown, min: number, max: number): number | null => {
        const num = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
        if (!Number.isFinite(num) || num < min || num > max) return null;
        return Math.round(num * 100) / 100;
      };

      const extractedBillInr = toPositiveOrNull(extracted?.["extractedBillInr"], 500, 5_000_000);
      const extractedUnitsKwh = toPositiveOrNull(extracted?.["extractedUnitsKwh"], 1, 500_000);
      const extractedLoadKw = toPositiveOrNull(extracted?.["extractedLoadKw"], 0.1, 2_000);

      return jsonResponse({
        reply: maskConsumerNumbers(replyRaw),
        kind,
        extractedBillInr: extractedBillInr !== null ? Math.round(extractedBillInr) : null,
        extractedUnitsKwh: extractedUnitsKwh !== null ? Math.round(extractedUnitsKwh) : null,
        extractedLoadKw,
        model,
      });
    } catch {
      // Try fallback vision model
    } finally {
      clearTimeout(timer);
    }
  }

  return jsonResponse({ error: "VISION_ANALYSIS_FAILED" }, 502);
}

const SegmentRoofSchema = z.object({
  lat: z.number().finite().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
  lng: z.number().finite().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
  zoom: z.number().int().min(18).max(20).optional(),
});

async function handleSegmentRoof(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = SegmentRoofSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "INVALID_COORDINATES" }, 400);
  }

  const { lat, lng } = parsed.data;
  const zoom = parsed.data.zoom ?? 19;
  if (!isInsideIndia(lat, lng)) {
    return jsonResponse({ error: "OUTSIDE_INDIA" }, 400);
  }

  const patch = await stitchEsriSatellitePatch(lat, lng, zoom);
  if (!patch) {
    return jsonResponse({ error: "SATELLITE_TILE_FAILED" }, 502);
  }

  const falKey = await resolveEnvKey("FAL_KEY");
  const runEdgeFallback = () => {
    const auto = segmentRoofFromSatelliteEdges(patch);
    if (!auto) {
      return jsonResponse({ error: "SAM2_NO_ROOF_FOUND" }, 422);
    }
    return jsonResponse({
      polygon: auto.polygon,
      footprintM2: auto.footprintM2,
      source: "auto-edge",
    });
  };

  if (!falKey) {
    return runEdgeFallback();
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 25000);
  try {
    const falRes = await fetch("https://fal.run/fal-ai/sam2/image", {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        image_url: patch.dataUrl,
        prompts: [{ point: [patch.clickX, patch.clickY], label: 1 }],
        apply_mask: false,
        output_format: "png",
      }),
      signal: abort.signal,
    });

    if (!falRes.ok) {
      return runEdgeFallback();
    }

    const payload = (await falRes.json()) as { image?: { url?: string } };
    const maskUrl = payload.image?.url;
    if (!maskUrl || !maskUrl.startsWith("https://")) {
      return runEdgeFallback();
    }

    const maskRes = await fetch(maskUrl, { signal: abort.signal });
    if (!maskRes.ok) {
      return runEdgeFallback();
    }

    const maskBytes = new Uint8Array(await maskRes.arrayBuffer());
    const extracted = extractRoofPolygonFromMask(
      maskBytes,
      patch.clickX,
      patch.clickY,
      patch.originTileX,
      patch.originTileY,
      patch.zoom,
    );

    if (!extracted) {
      return runEdgeFallback();
    }

    return jsonResponse({
      polygon: extracted.polygon,
      footprintM2: extracted.footprintM2,
      source: "sam2",
    });
  } catch {
    return runEdgeFallback();
  } finally {
    clearTimeout(timer);
  }
}

async function handleRooftopSnapshot(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResponse({ error: "Forbidden origin" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = SegmentRoofSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "INVALID_COORDINATES" }, 400);
  }

  const { lat, lng } = parsed.data;
  const zoom = parsed.data.zoom ?? 19;
  if (!isInsideIndia(lat, lng)) {
    return jsonResponse({ error: "OUTSIDE_INDIA" }, 400);
  }

  const patch = await stitchEsriSatellitePatch(lat, lng, zoom);
  if (!patch) {
    return jsonResponse({ error: "SATELLITE_TILE_FAILED" }, 502);
  }

  return jsonResponse({
    imageDataUrl: patch.dataUrl,
    width: patch.width,
    height: patch.height,
    originTileX: patch.originTileX,
    originTileY: patch.originTileY,
    zoom: patch.zoom,
    lat,
    lng,
  });
}

export async function handleApiRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "POST") return null;

  const isAdvisor = url.pathname === "/api/solar-advisor";
  const isResearch = url.pathname === "/api/solar-research";
  const isSizing = url.pathname === "/api/solar-sizing";
  const isPeakSun = url.pathname === "/api/peak-sun-record";
  const isSources = url.pathname === "/api/solar-sources";
  const isBillCalc = url.pathname === "/api/bill-calculator";
  const isPlacePhotos = url.pathname === "/api/place-photos";
  const isPlaceSearch = url.pathname === "/api/place-search";
  const isAnalyzeAttachment = url.pathname === "/api/analyze-attachment";
  const isSegmentRoof = url.pathname === "/api/segment-roof";
  const isRooftopSnapshot = url.pathname === "/api/rooftop-snapshot";
  if (
    !isAdvisor &&
    !isResearch &&
    !isSizing &&
    !isPeakSun &&
    !isSources &&
    !isBillCalc &&
    !isPlacePhotos &&
    !isPlaceSearch &&
    !isAnalyzeAttachment &&
    !isSegmentRoof &&
    !isRooftopSnapshot
  ) {
    return null;
  }

  if (!isWithinApiRateLimit(request)) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429);
  }

  if (isAdvisor) return handleSolarAdvisorStream(request);
  if (isResearch) return handleSolarResearch(request);
  if (isSizing) return handleSolarSizing(request);
  if (isSources) return handleSolarSources(request);
  if (isBillCalc) return handleBillCalculator(request);
  if (isPlacePhotos) return handlePlacePhotos(request);
  if (isPlaceSearch) return handlePlaceSearch(request);
  if (isAnalyzeAttachment) return handleAnalyzeAttachment(request);
  if (isSegmentRoof) return handleSegmentRoof(request);
  if (isRooftopSnapshot) return handleRooftopSnapshot(request);
  return handlePeakSunRecord(request);
}
