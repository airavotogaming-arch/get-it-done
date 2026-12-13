// ---------------------------------------------------------------------------
// SunRoof Thane — editable assumptions (config.json-style).
// NOTE: verify against latest official values (MSEDCL tariff orders,
// PM Surya Ghar subsidy slabs, CEA grid emission factor) before relying on them.
// ---------------------------------------------------------------------------
export const DEFAULT_CONFIG = {
  note: "verify against latest official values",
  usableRoofFraction: 0.5, // usable_area = footprint_area * 0.5
  areaPerKw: 7, // m² of roof needed per kW
  irradianceKwhPerKw: 1400, // kWh per kW per year for Thane
  performanceRatio: 0.78,
  tariffResidential: 9, // Rs per kWh
  tariffCommercial: 13,
  tariffSociety: 10,
  gridFactor: 0.75, // kg CO2 per kWh
  panelWatt: 540,
  costPerKw: 55000, // Rs installed cost per kW
  subsidyFirst2Kw: 30000, // Rs per kW, residential, first 2 kW
  subsidyThirdKw: 18000, // Rs for the 3rd kW
  subsidyCap: 78000, // Rs residential cap
  subsidySocietyPerKw: 18000, // Rs per kW for housing societies
  subsidySocietyMaxKw: 500,
  co2PerTreeKg: 21, // kg CO2 absorbed per tree per year
  degradationPerYear: 0.005,
  // Share of yearly generation per month (Jan..Dec), monsoon dip Jun-Sep.
  monthlyShare: [0.088, 0.09, 0.103, 0.104, 0.102, 0.068, 0.053, 0.055, 0.07, 0.087, 0.089, 0.091],
};

export type SolarConfig = typeof DEFAULT_CONFIG;
export type BuildingType = "residential" | "commercial" | "society";

export interface Building {
  id: string;
  name: string;
  locality: string;
  localityMr: string;
  address: string;
  lat: number;
  lng: number;
  type: BuildingType;
  footprint: number; // m²
  suitability: number; // %
  bill: number; // Rs per month
}

// Sample buildings (illustrative, not real survey data).
export const BUILDINGS: Building[] = [
  { id: "vartak", name: "Sai Darshan CHS", locality: "Vartak Nagar", localityMr: "वर्तक नगर", address: "Pokhran Road No. 1, Vartak Nagar, Thane (W) 400606", lat: 19.2096, lng: 72.962, type: "society", footprint: 840, suitability: 82, bill: 68000 },
  { id: "ghodbunder", name: "Lake View Residency", locality: "Ghodbunder Road", localityMr: "घोडबंदर रोड", address: "Ghodbunder Road, Kasarvadavali, Thane (W) 400615", lat: 19.253, lng: 72.9712, type: "society", footprint: 1260, suitability: 88, bill: 110000 },
  { id: "majiwada", name: "Majiwada Trade Centre", locality: "Majiwada", localityMr: "माजिवडा", address: "Majiwada Junction, Thane (W) 400601", lat: 19.216, lng: 72.979, type: "commercial", footprint: 1680, suitability: 76, bill: 240000 },
  { id: "kopri", name: "Shanti Niwas", locality: "Kopri", localityMr: "कोपरी", address: "Kopri Colony, Thane (E) 400603", lat: 19.181, lng: 72.975, type: "residential", footprint: 140, suitability: 71, bill: 4200 },
  { id: "naupada", name: "Gokhale Bungalow", locality: "Naupada", localityMr: "नौपाडा", address: "Gokhale Road, Naupada, Thane (W) 400602", lat: 19.188, lng: 72.97, type: "residential", footprint: 196, suitability: 79, bill: 6500 },
  { id: "wagle", name: "Wagle Industrial Unit 14", locality: "Wagle Estate", localityMr: "वागळे इस्टेट", address: "Road No. 16, Wagle Industrial Estate, Thane (W) 400604", lat: 19.195, lng: 72.95, type: "commercial", footprint: 2520, suitability: 91, bill: 380000 },
  { id: "kolshet", name: "Kolshet Greens Tower", locality: "Kolshet", localityMr: "कोलशेत", address: "Kolshet Road, Thane (W) 400607", lat: 19.239, lng: 72.988, type: "society", footprint: 980, suitability: 85, bill: 82000 },
  { id: "manpada", name: "Hillside Row House", locality: "Manpada", localityMr: "मानपाडा", address: "Manpada, Ghodbunder Road, Thane (W) 400610", lat: 19.233, lng: 72.974, type: "residential", footprint: 112, suitability: 67, bill: 3600 },
];

// Grey count bubbles: buildings not yet analysed, grouped by area (mock).
export const CLUSTERS = [
  { lat: 19.2245, lng: 72.9585, count: 18 },
  { lat: 19.2025, lng: 72.9835, count: 38 },
  { lat: 19.2455, lng: 72.9595, count: 12 },
  { lat: 19.1905, lng: 72.9895, count: 5 },
  { lat: 19.2275, lng: 72.9975, count: 24 },
];

export interface Inputs {
  roofPct: number; // usable roof area %
  panels: number | null; // null = fill the usable roof
  subsidy: boolean;
  bill: number; // Rs per month
}

export function tariffFor(type: BuildingType, cfg: SolarConfig): number {
  if (type === "commercial") return cfg.tariffCommercial;
  if (type === "society") return cfg.tariffSociety;
  return cfg.tariffResidential;
}

export function subsidyFor(type: BuildingType, kw: number, cfg: SolarConfig): number {
  if (type === "commercial") return 0;
  if (type === "society") return Math.min(kw, cfg.subsidySocietyMaxKw) * cfg.subsidySocietyPerKw;
  const first = Math.min(kw, 2) * cfg.subsidyFirst2Kw;
  const third = Math.max(0, Math.min(kw, 3) - 2) * cfg.subsidyThirdKw;
  return Math.min(first + third, cfg.subsidyCap);
}

export function defaultInputs(b: Building, cfg: SolarConfig): Inputs {
  return { roofPct: Math.round(cfg.usableRoofFraction * 100), panels: null, subsidy: true, bill: b.bill };
}

export function calc(b: Building, inp: Inputs, cfg: SolarConfig) {
  const usableArea = b.footprint * (inp.roofPct / 100);
  const maxKw = usableArea / cfg.areaPerKw;
  const panelKw = cfg.panelWatt / 1000;
  const maxPanels = Math.max(1, Math.ceil(maxKw / panelKw));
  const panels = Math.min(maxPanels, Math.max(1, inp.panels ?? maxPanels));
  const systemKw = Math.min(maxKw, panels * panelKw);
  const yearlyKwh = systemKw * cfg.irradianceKwhPerKw * cfg.performanceRatio;
  const tariff = tariffFor(b.type, cfg);
  const annualSavings = yearlyKwh * tariff;
  const co2 = yearlyKwh * cfg.gridFactor;
  const trees = co2 / cfg.co2PerTreeKg;
  const grossCost = systemKw * cfg.costPerKw;
  const subsidy = inp.subsidy ? subsidyFor(b.type, systemKw, cfg) : 0;
  const netCost = Math.max(0, grossCost - subsidy);
  const payback = annualSavings > 0 ? netCost / annualSavings : 0;
  const monthly = cfg.monthlyShare.map((s) => s * yearlyKwh);
  // Net position after each year (savings so far minus what was paid).
  const cumulative: number[] = [-netCost];
  let run = -netCost;
  let breakEvenYear = 0;
  for (let y = 1; y <= 25; y++) {
    run += annualSavings * Math.pow(1 - cfg.degradationPerYear, y - 1);
    cumulative.push(run);
    if (breakEvenYear === 0 && run >= 0) breakEvenYear = y;
  }
  const billCover = inp.bill > 0 ? annualSavings / (inp.bill * 12) : 0;
  return {
    usableArea, maxPanels, panels, systemKw, yearlyKwh, tariff, annualSavings, co2, trees,
    grossCost, subsidy, netCost, payback, monthly, cumulative, breakEvenYear, billCover,
  };
}

export type Result = ReturnType<typeof calc>;

/** Rectangle roof outline (lat/lng corners) sized to the footprint area. */
export function footprintPolygon(b: Building): [number, number][] {
  const w = Math.sqrt(b.footprint * 1.5);
  const h = b.footprint / w;
  const rot = ((b.lat * 1000 + b.lng * 700) % 60) * (Math.PI / 180);
  const mLat = 111320;
  const mLng = 111320 * Math.cos((b.lat * Math.PI) / 180);
  const corners: [number, number][] = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return corners.map(([x, y]) => {
    const rx = x * Math.cos(rot) - y * Math.sin(rot);
    const ry = x * Math.sin(rot) + y * Math.cos(rot);
    return [b.lat + ry / mLat, b.lng + rx / mLng];
  });
}
