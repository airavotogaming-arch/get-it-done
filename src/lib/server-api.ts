import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { SiteSolarCalibration } from "./solar";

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
  fittedPanels: z.number().int().nonnegative(),
  roofAxisDeg: z.number().min(0).max(360),
  tariffInrPerKwh: z.number().nonnegative(),
  subsidyInr: z.number().nonnegative(),
  netCostInr: z.number().nonnegative(),
  lang: z.enum(["en", "mr"]),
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
        `- Geometric panel fit: ${context.panels} panels (540W, 2.28m×1.13m each${context.fittedPanels !== undefined ? `, ${context.fittedPanels} physically placed inside polygon` : ""}${context.roofAxisDeg !== undefined ? `, roof axis ${context.roofAxisDeg}°` : ""})`,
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
} | null> {
  const url =
    `${OPEN_METEO_ARCHIVE_URL}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&start_date=2025-01-01&end_date=2025-12-31` +
    `&daily=shortwave_radiation_sum,sunshine_duration,temperature_2m_mean&timezone=Asia/Kolkata`;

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
      };
    };

    const times = data.daily?.time ?? [];
    const rads = data.daily?.shortwave_radiation_sum ?? [];
    const suns = data.daily?.sunshine_duration ?? [];
    const temps = data.daily?.temperature_2m_mean ?? [];
    if (times.length < 300 || rads.length !== times.length) return null;

    const monthlyMj = new Array<number>(12).fill(0);
    let totalMj = 0;
    let totalSunSec = 0;
    let tempSum = 0;
    let tempCount = 0;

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
    }

    if (totalMj <= 0) return null;
    const annualGhiKwhM2 = Math.round((totalMj / 3.6) * 10) / 10;
    const sunshineHoursPerYear = Math.round(totalSunSec / 3600);
    const meanTempC = tempCount > 0 ? Math.round((tempSum / tempCount) * 10) / 10 : 27.2;

    // Realistic PR adjusted for Thane ambient heat (cell temp ~ ambient + 18°C under irradiance)
    const estimatedCellTemp = meanTempC + 18;
    const tempLoss = Math.max(0.03, (estimatedCellTemp - 25) * 0.0038);
    // Base system efficiency (inverter + wiring + soiling = 0.855) * thermal factor
    const tempDeratedPr =
      Math.round(Math.max(0.68, Math.min(0.82, 0.855 * (1 - tempLoss))) * 1000) / 1000;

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
): Promise<string> {
  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.3,
          max_tokens: 460,
        }),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      if (cleaned) return cleaned;
    } catch {
      // try fallback
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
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
      `Geometric panel placement: ${d.fittedPanels} physically fitted 540W panels (target ${d.panels} panels = ${d.systemKw.toFixed(1)} kW)`,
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

    aiSummary = await callGroqNonStreaming(apiKey, [
      {
        role: "system",
        content:
          "You are SunRoof Thane's solar audit AI. Be factual, concise, and stick strictly to the supplied measurements.",
      },
      { role: "user", content: prompt },
    ]);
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

export async function handleApiRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/api/solar-advisor" && request.method === "POST") {
    return handleSolarAdvisorStream(request);
  }
  if (url.pathname === "/api/solar-research" && request.method === "POST") {
    return handleSolarResearch(request);
  }
  return null;
}
