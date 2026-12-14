// ---------------------------------------------------------------------------
// SunRoof Thane — solar estimation config & real OpenStreetMap building data.
// NOTE: verify against latest official values (MSEDCL tariff orders,
// PM Surya Ghar subsidy slabs, CEA grid emission factor) before relying on them.
// ---------------------------------------------------------------------------
export const PANEL_WATT_OPTIONS = [400, 450, 540, 550] as const;

/**
 * All editable assumptions used by the solar estimate.
 * Subsidy values verified against the official National Portal and MNRE guidelines:
 * https://pmsuryaghar.gov.in/ and https://mnre.gov.in/static/uploads/2025/07/fa89c9df8a171d9bfb30e3c7124fd12e.pdf
 * The 0.71 kg CO2/kWh factor is explicit so the chosen grid-emissions methodology can be updated.
 */
export const DEFAULT_CONFIG = {
  note: "Verify against the latest official values before relying on an estimate.",
  panelAreaM2: 2.58,
  panelPitchAreaM2: 4.3,
  panelWatt: 550,
  peakSunHours: 5.0,
  // Coastal Maharashtra PVsyst-calibrated PR: accounts for Thane construction dust soiling (6%),
  // coastal humidity (3.5%), summer Mar-May cell temperature drop (5.5%), inverter/wiring/IAM (6.5%),
  // and Jun-Sep Konkan monsoon cloud attenuation (~5.5%).
  performanceRatio: 0.73,
  coastalSoilingLossPct: 6.0,
  coastalHumidityLossPct: 3.5,
  tariffResidential: 9,
  tariffCommercial: 13,
  tariffSociety: 10,
  exportRate: 3,
  netMeteringDefault: true,
  costPerKwUpTo10: 55000,
  costPerKwAbove10: 50000,
  gridFactor: 0.71,
  co2PerTreeKg: 21,
  degradationPerYear: 0.005,
  tariffEscalationPerYear: 0.03,
  averageThaneSystemKw: 4,
  averageThaneAnnualKwh: 5600,
  subsidyFirst2Kw: 30000,
  subsidyThirdKw: 18000,
  subsidyCap: 78000,
  subsidySocietyPerKw: 18000,
  subsidySocietyMaxKw: 500,
  // Share of yearly generation per month (Jan..Dec), with a visible Jun-Sep monsoon dip.
  monthlyShare: [0.088, 0.09, 0.103, 0.104, 0.102, 0.068, 0.053, 0.055, 0.07, 0.087, 0.089, 0.091],
  // Legacy & methodology display parameters (includes tilt shadow clearance + walkway per kW).
  usableRoofFraction: 0.45,
  areaPerKw: 4.3 / 0.55,
  irradianceKwhPerKw: 1825,
  costPerKw: 55000,
} as const;

export type SolarConfig = typeof DEFAULT_CONFIG;
export type BuildingType = "residential" | "commercial" | "society";

export interface Building {
  id: string;
  osmId?: number;
  name: string;
  locality: string;
  localityMr: string;
  address: string;
  lat: number;
  lng: number;
  type: BuildingType;
  footprint: number; // m² computed from real OSM polygon geometry
  suitability: number; // %
  bill: number; // Rs per month (estimated baseline)
  polygon?: [number, number][]; // real OpenStreetMap building outline [lat, lng][]
  levels?: number;
  isLiveOsm?: boolean;
}

/** Geodesic planar-projected area (m²) for a lat/lng polygon ring. */
export function polygonAreaM2(polygon: [number, number][]): number {
  if (polygon.length < 3) return 0;
  const R = 6371000;
  const lat0 = (polygon.reduce((s, [lat]) => s + lat, 0) / polygon.length) * (Math.PI / 180);
  const cosLat = Math.cos(lat0);
  const xy: [number, number][] = polygon.map(([lat, lng]) => [
    lng * (Math.PI / 180) * R * cosLat,
    lat * (Math.PI / 180) * R,
  ]);
  let sum = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.max(1, Math.round(Math.abs(sum) / 2));
}

export function polygonCentroid(polygon: [number, number][]): [number, number] {
  if (polygon.length === 0) return [19.2183, 72.9781];
  const lat = polygon.reduce((s, [y]) => s + y, 0) / polygon.length;
  const lng = polygon.reduce((s, [, x]) => s + x, 0) / polygon.length;
  return [+lat.toFixed(6), +lng.toFixed(6)];
}

export function estimateBaselineBill(type: BuildingType, footprintM2: number, levels = 1): number {
  const effectiveArea = footprintM2 * Math.max(1, Math.min(levels, 8));
  if (type === "commercial") return Math.max(18000, Math.round((effectiveArea * 85) / 1000) * 1000);
  // Society solar offsets common-area loads (lifts, water pumps, corridor/compound lighting).
  if (type === "society") {
    const commonLoadBill = 11000 + Math.max(3, levels) * 1400 + footprintM2 * 3;
    return Math.min(180000, Math.max(12000, Math.round(commonLoadBill / 500) * 500));
  }
  return Math.max(3000, Math.round((footprintM2 * 24) / 100) * 100);
}

export function estimateSuitability(footprintM2: number, vertices: number): number {
  const sizeBonus = footprintM2 >= 1500 ? 12 : footprintM2 >= 500 ? 8 : 3;
  const shapePenalty = vertices > 20 ? 4 : 0;
  return Math.min(94, Math.max(68, 74 + sizeBonus - shapePenalty));
}

interface RawOsmSeed {
  id: string;
  osmId: number;
  name: string;
  locality: string;
  localityMr: string;
  address: string;
  type: BuildingType;
  levels?: number;
  suitability?: number;
  polygon: [number, number][];
}

// Real Thane buildings with exact OpenStreetMap Way IDs & polygon outlines.
const RAW_OSM_BUILDINGS: RawOsmSeed[] = [
  {
    id: "osm-384551648",
    osmId: 384551648,
    name: "Viviana Mall",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Eastern Express Highway, Majiwada, Thane (W) 400601",
    type: "commercial",
    levels: 3,
    suitability: 92,
    polygon: [
      [19.209156, 72.970789],
      [19.20906, 72.970687],
      [19.208966, 72.970669],
      [19.20887, 72.97065],
      [19.208677, 72.970593],
      [19.208573, 72.970725],
      [19.208468, 72.970618],
      [19.20834, 72.970489],
      [19.207843, 72.971015],
      [19.20758, 72.971293],
      [19.207593, 72.971377],
      [19.208095, 72.971881],
      [19.208214, 72.971878],
      [19.208391, 72.971709],
      [19.208528, 72.971857],
      [19.208333, 72.972103],
      [19.208471, 72.972281],
      [19.208893, 72.972715],
      [19.209375, 72.972218],
      [19.209882, 72.97169],
      [19.209619, 72.971411],
      [19.209792, 72.971234],
      [19.209412, 72.9708],
      [19.209204, 72.970743],
    ],
  },
  {
    id: "osm-194579567",
    osmId: 194579567,
    name: "Korum Mall",
    locality: "Samata Nagar",
    localityMr: "समता नगर",
    address: "Cadbury Junction, Eastern Express Highway, Thane (W) 400606",
    type: "commercial",
    levels: 4,
    suitability: 90,
    polygon: [
      [19.203499, 72.964246],
      [19.202269, 72.965542],
      [19.202593, 72.965886],
      [19.203443, 72.964991],
      [19.203543, 72.965097],
      [19.203922, 72.964697],
    ],
  },
  {
    id: "osm-234977123",
    osmId: 234977123,
    name: "High Street Mall",
    locality: "Kapurbawdi",
    localityMr: "कापूरबावडी",
    address: "Agra Road, Kapurbawdi Junction, Thane (W) 400607",
    type: "commercial",
    levels: 3,
    suitability: 88,
    polygon: [
      [19.217402, 72.980244],
      [19.216867, 72.980333],
      [19.216897, 72.980536],
      [19.216796, 72.980553],
      [19.216925, 72.981423],
      [19.217561, 72.981317],
    ],
  },
  {
    id: "osm-353157826",
    osmId: 353157826,
    name: "R-Mall (Ghodbunder)",
    locality: "Manpada",
    localityMr: "मानपाडा",
    address: "Ghodbunder Road, Manpada, Thane (W) 400607",
    type: "commercial",
    levels: 4,
    suitability: 87,
    polygon: [
      [19.229462, 72.97714],
      [19.230516, 72.977027],
      [19.230523, 72.977127],
      [19.230637, 72.977118],
      [19.230671, 72.977589],
      [19.230435, 72.97761],
      [19.230422, 72.977582],
      [19.230285, 72.977596],
      [19.230273, 72.977501],
      [19.229496, 72.977567],
    ],
  },
  {
    id: "osm-234978229",
    osmId: 234978229,
    name: "VPM'S Polytechnic",
    locality: "Chendani",
    localityMr: "चेंदणी",
    address: "Chendani Bunder Road, Thane (E) 400601",
    type: "commercial",
    levels: 2,
    suitability: 86,
    polygon: [
      [19.190511, 72.980798],
      [19.190404, 72.98075],
      [19.19033, 72.980935],
      [19.190238, 72.980897],
      [19.190309, 72.98071],
      [19.190201, 72.980665],
      [19.19013, 72.980863],
      [19.19003, 72.980824],
      [19.190102, 72.980623],
      [19.189968, 72.980564],
      [19.189806, 72.980999],
      [19.19025, 72.981184],
      [19.190203, 72.981323],
      [19.190389, 72.981402],
      [19.190441, 72.981274],
      [19.19057, 72.981323],
      [19.190653, 72.981099],
      [19.190731, 72.980885],
      [19.190623, 72.980842],
      [19.190551, 72.981019],
      [19.190451, 72.98098],
    ],
  },
  {
    id: "osm-352774599",
    osmId: 352774599,
    name: "Hiranandani Hospital",
    locality: "Patlipada",
    localityMr: "पातलीपाडा",
    address: "Hamilton B, Hiranandani Estate, Off Ghodbunder Rd, Thane (W) 400607",
    type: "commercial",
    levels: 5,
    suitability: 84,
    polygon: [
      [19.25254, 72.979932],
      [19.252672, 72.979998],
      [19.252722, 72.980034],
      [19.252755, 72.980111],
      [19.252747, 72.98017],
      [19.252692, 72.980259],
      [19.252647, 72.98028],
      [19.252433, 72.980175],
    ],
  },
  {
    id: "osm-352774598",
    osmId: 352774598,
    name: "Broadway (Hiranandani Estate)",
    locality: "Hiranandani Estate",
    localityMr: "हिरानंदानी इस्टेट",
    address: "Hiranandani Estate, Ghodbunder Road, Thane (W) 400607",
    type: "society",
    levels: 12,
    suitability: 85,
    polygon: [
      [19.254935, 72.980736],
      [19.255145, 72.980906],
      [19.255121, 72.980938],
      [19.255151, 72.980962],
      [19.255059, 72.98109],
      [19.25507, 72.981099],
      [19.25487, 72.981376],
      [19.254833, 72.981346],
      [19.254811, 72.981376],
      [19.254653, 72.981248],
      [19.254612, 72.981199],
      [19.254694, 72.981085],
      [19.254821, 72.981187],
      [19.254957, 72.980998],
      [19.254823, 72.98089],
    ],
  },
  {
    id: "osm-353981752",
    osmId: 353981752,
    name: "Milan Hills",
    locality: "Vartak Nagar",
    localityMr: "वर्तक नगर",
    address: "Pu La Deshpande Marg, Vartak Nagar, Thane (W) 400606",
    type: "society",
    levels: 18,
    suitability: 83,
    polygon: [
      [19.214416, 72.956896],
      [19.214184, 72.956911],
      [19.214128, 72.956827],
      [19.214181, 72.956609],
      [19.214247, 72.956665],
      [19.214296, 72.956601],
      [19.214464, 72.956745],
      [19.214418, 72.956806],
    ],
  },
  {
    id: "osm-355404285",
    osmId: 355404285,
    name: "Tarangan Towers",
    locality: "Panch Pakhadi",
    localityMr: "पाचपाखाडी",
    address: "Nitin-Cadbury Flyover, Panch Pakhadi, Thane (W) 400606",
    type: "society",
    levels: 12,
    suitability: 81,
    polygon: [
      [19.20237, 72.964045],
      [19.202576, 72.964109],
      [19.202505, 72.964364],
      [19.202498, 72.964389],
      [19.202292, 72.964325],
    ],
  },
  {
    id: "osm-353191818",
    osmId: 353191818,
    name: "Vidya CHS",
    locality: "Naupada",
    localityMr: "नौपाडा",
    address: "Vishnunagar Lane 2, Naupada, Thane (W) 400602",
    type: "society",
    levels: 7,
    suitability: 79,
    polygon: [
      [19.188856, 72.970508],
      [19.188856, 72.970538],
      [19.188876, 72.970537],
      [19.188877, 72.970598],
      [19.188701, 72.9706],
      [19.1887, 72.97051],
    ],
  },
  {
    id: "osm-171177345",
    osmId: 171177345,
    name: "Vidarbh Sah Niwas Chawl",
    locality: "Chaiti Nagar",
    localityMr: "चैती नगर",
    address: "1864 Chaiti Nagar, Thane (W) 400606",
    type: "residential",
    levels: 1,
    suitability: 77,
    polygon: [
      [19.210777, 72.953084],
      [19.210792, 72.953322],
      [19.210901, 72.953328],
      [19.210899, 72.953079],
    ],
  },
  {
    id: "osm-355404413",
    osmId: 355404413,
    name: "Nadh Bungalow",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Service Road, Majiwada, Thane (W) 400601",
    type: "residential",
    levels: 2,
    suitability: 80,
    polygon: [
      [19.208545, 72.97007],
      [19.208474, 72.970257],
      [19.208358, 72.970207],
      [19.208429, 72.970021],
    ],
  },
];

export const BUILDINGS: Building[] = RAW_OSM_BUILDINGS.map((seed) => {
  const footprint = polygonAreaM2(seed.polygon);
  const [lat, lng] = polygonCentroid(seed.polygon);
  return {
    id: seed.id,
    osmId: seed.osmId,
    name: seed.name,
    locality: seed.locality,
    localityMr: seed.localityMr,
    address: seed.address,
    lat,
    lng,
    type: seed.type,
    footprint,
    suitability: seed.suitability ?? estimateSuitability(footprint, seed.polygon.length),
    bill: estimateBaselineBill(seed.type, footprint, seed.levels ?? 1),
    polygon: seed.polygon,
    ...(seed.levels !== undefined ? { levels: seed.levels } : {}),
  };
});

export interface Inputs {
  roofPct: number;
  panels: number | null;
  panelWatt?: number;
  subsidy: boolean;
  bill: number;
  netMetering?: boolean;
  orientation?: "south" | "east-west" | "north";
  roofTilt?: number;
}

export const ORIENTATION_FACTORS = {
  south: 1,
  "east-west": 0.9,
  north: 0.75,
} as const;

export function orientationFactorFor(orientation: Inputs["orientation"] = "south"): number {
  return ORIENTATION_FACTORS[orientation ?? "south"];
}

export function tiltFactorFor(tilt = 20): number {
  if (!Number.isFinite(tilt)) return 1;
  return clamp(1 - Math.abs(tilt - 20) * 0.006, 0.82, 1);
}

export function buildingConfidence(b: Building): "High" | "Medium" | "Low" {
  if (b.polygon && b.polygon.length >= 4 && b.levels) return "High";
  if (b.polygon && b.polygon.length >= 3) return "Medium";
  return "Low";
}

export function estimatedHeightFor(b: Building): number {
  return (b.levels ?? 3) * 3.1;
}

export function roofTypeFor(b: Building): "Flat" | "Pitched" {
  return b.type === "commercial" || b.type === "society" ? "Flat" : "Flat";
}

export function emiFor(principal: number, annualRatePct: number, months: number): number {
  const p = Math.max(0, principal);
  const n = Math.max(1, Math.floor(months));
  const monthlyRate = Math.max(0, annualRatePct) / 1200;
  if (monthlyRate === 0) return p / n;
  return (p * monthlyRate * Math.pow(1 + monthlyRate, n)) / (Math.pow(1 + monthlyRate, n) - 1);
}

export function tariffFor(type: BuildingType, cfg: SolarConfig): number {
  if (type === "commercial") return cfg.tariffCommercial;
  if (type === "society") return cfg.tariffSociety;
  return cfg.tariffResidential;
}

export function estimateSanctionedLoadKw(type: BuildingType, billInr: number, levels = 3): number {
  const safeBill = Math.max(0, billInr);
  if (type === "commercial") {
    // LT-II / HT commercial demand scales roughly 1 kW per ~₹1,800 monthly bill
    return Math.max(10, Math.round(safeBill / 1800));
  }
  if (type === "society") {
    // MSEDCL common-area meter (lifts, hydro-pneumatic pumps, corridor lights)
    return Math.max(5, Math.min(250, Math.round(Math.max(levels * 1.4, safeBill / 1350))));
  }
  // LT-I Residential single/three-phase sanctioned load (typical 2–12 kW)
  return Math.max(2, Math.min(25, Math.round(safeBill / 1100)));
}

export function defaultRoofPercent(type: BuildingType, levels = 3): number {
  if (type === "commercial") return 50;
  // High-rise housing societies lose significant terrace area to lift rooms, water tanks & stair headroom.
  if (type === "society") return levels >= 8 ? 38 : 45;
  return 55;
}

export function subsidyFor(type: BuildingType, kw: number, cfg: SolarConfig): number {
  const capacity = Math.max(0, kw);
  if (type === "commercial") return 0;
  if (type === "society")
    return Math.min(capacity, cfg.subsidySocietyMaxKw) * cfg.subsidySocietyPerKw;
  const first = Math.min(capacity, 2) * cfg.subsidyFirst2Kw;
  const third = Math.max(0, Math.min(capacity, 3) - 2) * cfg.subsidyThirdKw;
  return Math.min(first + third, cfg.subsidyCap);
}

export function defaultInputs(b: Building, cfg: SolarConfig): Inputs {
  return {
    roofPct: defaultRoofPercent(b.type, b.levels),
    panels: null,
    panelWatt: cfg.panelWatt,
    subsidy: b.type !== "commercial",
    bill: b.bill,
    netMetering: cfg.netMeteringDefault,
    orientation: "south",
    roofTilt: 20,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function annualSavingsForGeneration(
  generationKwh: number,
  annualConsumptionKwh: number,
  tariff: number,
  exportRate: number,
  netMetering: boolean,
) {
  const selfUsedKwh = Math.min(generationKwh, annualConsumptionKwh);
  const exportedKwh = Math.max(0, generationKwh - selfUsedKwh);
  const rawSavings = selfUsedKwh * tariff + (netMetering ? exportedKwh * exportRate : 0);
  return { selfUsedKwh, exportedKwh, rawSavings };
}

export interface SiteSolarCalibration {
  annualGhiKwhM2: number;
  sunshineHoursPerYear: number;
  meanTempC: number;
  tempDeratedPr: number;
  monthlyShare: number[];
  yearLabel: string;
}

export interface RoofPanelFit {
  panels: [number, number][][];
  fittedCount: number;
  maxFitCount: number;
  rows: number;
  cols: number;
  roofAxisDeg: number;
}

/** Pure estimate: every displayed solar, cost, savings and impact number derives from these inputs. */
export function calc(
  b: Building,
  inp: Inputs,
  cfg: SolarConfig,
  calibration?: SiteSolarCalibration,
) {
  const totalRoofArea = Math.max(0, b.footprint);
  const usablePercent = clamp(
    Number.isFinite(inp.roofPct) ? inp.roofPct : defaultRoofPercent(b.type, b.levels),
    0,
    100,
  );
  const usableArea = totalRoofArea * (usablePercent / 100);
  const panelWatt = PANEL_WATT_OPTIONS.includes(
    (inp.panelWatt ?? cfg.panelWatt) as (typeof PANEL_WATT_OPTIONS)[number],
  )
    ? (inp.panelWatt ?? cfg.panelWatt)
    : cfg.panelWatt;
  const effectivePitchM2 = Math.max(cfg.panelAreaM2, cfg.panelPitchAreaM2);
  const { areaMaxPanels, geomFitMax, maxPanels } = maxPhysicalPanelsForBuilding(
    b,
    usablePercent,
    cfg,
  );

  const orientationFactor = orientationFactorFor(inp.orientation);
  const tiltFactor = tiltFactorFor(inp.roofTilt);
  const isCalibrated = Boolean(calibration && calibration.annualGhiKwhM2 > 0);
  const effectiveIrradiance = isCalibrated ? calibration!.annualGhiKwhM2 : cfg.peakSunHours * 365;
  const effectivePr = isCalibrated ? calibration!.tempDeratedPr : cfg.performanceRatio;
  const tariff = tariffFor(b.type, cfg);
  const annualConsumptionKwh = tariff > 0 ? (Math.max(0, inp.bill) * 12) / tariff : 0;
  const perPanelAnnualKwh =
    (panelWatt / 1000) * effectiveIrradiance * effectivePr * orientationFactor * tiltFactor;
  const demandMatchedPanels =
    perPanelAnnualKwh > 0 && annualConsumptionKwh > 0
      ? Math.max(1, Math.round(annualConsumptionKwh / perPanelAnnualKwh))
      : maxPanels;
  const recommendedPanels = maxPanels > 0 ? clamp(demandMatchedPanels, 1, maxPanels) : 0;

  const requestedPanels = inp.panels ?? recommendedPanels;
  const panels = clamp(Math.floor(requestedPanels), 0, maxPanels);
  const systemKw = (panels * panelWatt) / 1000;
  const annualKwh = systemKw * effectiveIrradiance * effectivePr * orientationFactor * tiltFactor;
  const netMetering = inp.netMetering ?? cfg.netMeteringDefault;
  const flow = annualSavingsForGeneration(
    annualKwh,
    annualConsumptionKwh,
    tariff,
    cfg.exportRate,
    netMetering,
  );
  const annualBill = Math.max(0, inp.bill) * 12;
  const annualSavings = Math.min(flow.rawSavings, annualBill);
  const co2 = annualKwh * cfg.gridFactor;
  const trees = co2 / cfg.co2PerTreeKg;
  const grossCost =
    systemKw <= 10
      ? systemKw * cfg.costPerKwUpTo10
      : 10 * cfg.costPerKwUpTo10 + (systemKw - 10) * cfg.costPerKwAbove10;
  const subsidy = inp.subsidy ? subsidyFor(b.type, systemKw, cfg) : 0;
  const netCost = Math.max(0, grossCost - subsidy);
  const payback = annualSavings > 0 ? netCost / annualSavings : 0;
  const activeShares =
    isCalibrated && calibration!.monthlyShare.length === 12
      ? calibration!.monthlyShare
      : cfg.monthlyShare;
  const monthly = activeShares.map((share) => share * annualKwh);
  const dailyKwh = annualKwh / 365;
  const perPanelDailyKwh = panels > 0 ? dailyKwh / panels : 0;
  const recommendedInverterKw =
    systemKw > 0 ? Math.max(1, Math.round((systemKw / 1.15) * 2) / 2) : 0;
  const peakMonthKwh = monthly.length > 0 ? Math.max(...monthly) : 0;
  const monsoonLowKwh = monthly.length > 0 ? Math.min(...monthly) : 0;
  const cumulative: number[] = [-netCost];
  const yearlySavings: number[] = [];
  let run = -netCost;
  let breakEvenYear = 0;
  for (let year = 1; year <= 25; year++) {
    const generation = annualKwh * Math.pow(1 - cfg.degradationPerYear, year - 1);
    const yearTariff = tariff * Math.pow(1 + cfg.tariffEscalationPerYear, year - 1);
    const yearExportRate = cfg.exportRate * Math.pow(1 + cfg.tariffEscalationPerYear, year - 1);
    const yearFlow = annualSavingsForGeneration(
      generation,
      annualConsumptionKwh,
      yearTariff,
      yearExportRate,
      netMetering,
    );
    const savings = Math.min(
      yearFlow.rawSavings,
      annualBill * Math.pow(1 + cfg.tariffEscalationPerYear, year - 1),
    );
    yearlySavings.push(savings);
    run += savings;
    cumulative.push(run);
    if (breakEvenYear === 0 && run >= 0) breakEvenYear = year;
  }
  const estimatedSanctionedLoadKw = estimateSanctionedLoadKw(b.type, inp.bill, b.levels ?? 3);
  const exceedsSanctionedLoad = systemKw > estimatedSanctionedLoadKw;
  const subsidyEligibleKw =
    b.type === "commercial"
      ? 0
      : b.type === "society"
        ? Math.min(systemKw, cfg.subsidySocietyMaxKw)
        : Math.min(systemKw, 3);
  const dcrRequired = inp.subsidy && b.type !== "commercial" && subsidy > 0;
  return {
    totalRoofArea,
    usableArea,
    usablePercent,
    panelWatt,
    effectivePitchM2,
    areaMaxPanels,
    geomFitMax,
    maxPanels,
    recommendedPanels,
    panels,
    systemKw,
    annualKwh,
    yearlyKwh: annualKwh,
    dailyKwh,
    perPanelDailyKwh,
    recommendedInverterKw,
    peakMonthKwh,
    monsoonLowKwh,
    effectiveIrradiance,
    effectivePr,
    isCalibrated,
    tariff,
    estimatedSanctionedLoadKw,
    exceedsSanctionedLoad,
    subsidyEligibleKw,
    dcrRequired,
    annualConsumptionKwh,
    selfUsedKwh: flow.selfUsedKwh,
    exportedKwh: flow.exportedKwh,
    annualSavings,
    co2,
    trees,
    grossCost,
    subsidy,
    netCost,
    payback,
    monthly,
    cumulative,
    yearlySavings,
    breakEvenYear,
    billCover: annualBill > 0 ? annualSavings / annualBill : 0,
    oversized: annualKwh > annualConsumptionKwh && annualConsumptionKwh > 0,
    notSuitable: totalRoofArea < 10 || maxPanels === 0,
    orientationFactor,
    tiltFactor,
    confidence: buildingConfidence(b),
    estimatedHeightM: estimatedHeightFor(b),
    roofType: roofTypeFor(b),
  };
}

export function maxPhysicalPanelsForBuilding(
  b: Pick<Building, "footprint" | "lat" | "lng" | "type" | "polygon" | "levels">,
  usablePct: number,
  cfg: Pick<SolarConfig, "panelAreaM2" | "panelPitchAreaM2"> = DEFAULT_CONFIG,
): { areaMaxPanels: number; geomFitMax: number; maxPanels: number } {
  const usable = clamp(Number.isFinite(usablePct) ? usablePct : 45, 0, 100);
  const usableArea = Math.max(0, b.footprint) * (usable / 100);
  const effectivePitchM2 = Math.max(cfg.panelAreaM2, cfg.panelPitchAreaM2);
  const areaMaxPanels = Math.floor(usableArea / effectivePitchM2);
  const geomFitMax = b.polygon?.length
    ? fitPanelsOnRoof(
        {
          id: "cap",
          name: "cap",
          locality: "",
          localityMr: "",
          address: "",
          lat: b.lat,
          lng: b.lng,
          type: b.type,
          footprint: b.footprint,
          suitability: 80,
          bill: 0,
          polygon: b.polygon,
          ...(b.levels !== undefined ? { levels: b.levels } : {}),
        },
        Math.max(1, areaMaxPanels),
        usable,
      ).maxFitCount
    : areaMaxPanels;
  return {
    areaMaxPanels,
    geomFitMax,
    maxPanels: Math.max(0, Math.min(areaMaxPanels, geomFitMax)),
  };
}

export type Result = ReturnType<typeof calc>;

export function panelLayoutFor(panelCount: number): {
  columns: number;
  rows: number;
  cells: number;
} {
  const cells = Math.max(0, Math.floor(panelCount));
  const columns = Math.max(1, Math.ceil(Math.sqrt(cells || 1)));
  const rows = Math.max(1, Math.ceil(cells / columns));
  return { columns, rows, cells };
}

/** Real OpenStreetMap roof outline when available; rectangle fallback for minimal fixtures. */
export function footprintPolygon(b: Building): [number, number][] {
  if (b.polygon && b.polygon.length >= 3) {
    return b.polygon;
  }
  const w = Math.sqrt(b.footprint * 1.5);
  const h = b.footprint / w;
  const rot = ((b.lat * 1000 + b.lng * 700) % 60) * (Math.PI / 180);
  const mLat = 111320;
  const mLng = 111320 * Math.cos((b.lat * Math.PI) / 180);
  const corners: [number, number][] = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
  return corners.map(([x, y]) => {
    const rx = x * Math.cos(rot) - y * Math.sin(rot);
    const ry = x * Math.sin(rot) + y * Math.cos(rot);
    return [b.lat + ry / mLat, b.lng + rx / mLng];
  });
}

function pointInXYPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Ear-clipping triangulation of a 2D polygon into vertex index triples for WebGL fill. */
export function triangulatePolygonXY(pts: [number, number][]): number[] {
  const n = pts.length;
  if (n < 3) return [];
  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % n]!;
    signedArea += x1 * y2 - x2 * y1;
  }
  const indices = Array.from({ length: n }, (_, i) => i);
  if (signedArea < 0) indices.reverse();

  const cross = (a: [number, number], b: [number, number], c: [number, number]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

  const pointInTri = (
    p: [number, number],
    a: [number, number],
    b: [number, number],
    c: [number, number],
  ) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;

  const out: number[] = [];
  let guard = 0;
  while (indices.length > 3 && guard < n * n * 2) {
    guard++;
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const prevIdx = indices[(i - 1 + indices.length) % indices.length]!;
      const currIdx = indices[i]!;
      const nextIdx = indices[(i + 1) % indices.length]!;
      const a = pts[prevIdx]!;
      const b = pts[currIdx]!;
      const c = pts[nextIdx]!;
      if (cross(a, b, c) <= 1e-9) continue;

      let containsOther = false;
      for (let j = 0; j < indices.length; j++) {
        const testIdx = indices[j]!;
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        if (pointInTri(pts[testIdx]!, a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        out.push(prevIdx, currIdx, nextIdx);
        indices.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (indices.length === 3) {
    out.push(indices[0]!, indices[1]!, indices[2]!);
  }
  return out;
}

/** Places rectangular solar panels physically aligned to the building's longest roof edge with Thane tilt clearance. */
export function fitPanelsOnRoof(b: Building, targetPanels: number, roofPct = 45): RoofPanelFit {
  const outline = footprintPolygon(b);
  if (outline.length < 3) {
    return { panels: [], fittedCount: 0, maxFitCount: 0, rows: 0, cols: 0, roofAxisDeg: 0 };
  }

  const mLat = 111320;
  const mLng = 111320 * Math.cos((b.lat * Math.PI) / 180);
  const xy: [number, number][] = outline.map(([lat, lng]) => [
    (lng - b.lng) * mLng,
    (lat - b.lat) * mLat,
  ]);

  // Dominant roof axis from longest polygon edge
  let bestLenSq = -1;
  let axisAngle = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      axisAngle = Math.atan2(dy, dx);
    }
  }

  const cosA = Math.cos(-axisAngle);
  const sinA = Math.sin(-axisAngle);
  const rotPoly: [number, number][] = xy.map(([x, y]) => [
    x * cosA - y * sinA,
    x * sinA + y * cosA,
  ]);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of rotPoly) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Standard 540–550Wp module (1.13m × 2.28m) + 19.2°N Thane tilt row shadow gap & walkways (~4.3 m²/panel)
  const panelW = 1.13;
  const panelH = 2.28;
  const gapU = 0.22;
  const gapV = 0.92;
  const setback = roofPct < 42 ? 1.35 : 0.95;
  const stepU = panelW + gapU;
  const stepV = panelH + gapV;

  const cosB = Math.cos(axisAngle);
  const sinB = Math.sin(axisAngle);

  interface Candidate {
    corners: [number, number][];
    rowIdx: number;
    colIdx: number;
    distFromCenter: number;
  }
  const candidates: Candidate[] = [];
  const centerU = (minU + maxU) / 2;
  const centerV = (minV + maxV) / 2;

  let rowIdx = 0;
  for (
    let v = minV + setback;
    v + panelH <= maxV - setback && candidates.length < 1800;
    v += stepV
  ) {
    let colIdx = 0;
    for (
      let u = minU + setback;
      u + panelW <= maxU - setback && candidates.length < 1800;
      u += stepU
    ) {
      const cornersUV: [number, number][] = [
        [u, v],
        [u + panelW, v],
        [u + panelW, v + panelH],
        [u, v + panelH],
      ];
      const cx = u + panelW / 2;
      const cy = v + panelH / 2;
      const fits =
        pointInXYPolygon(cx, cy, rotPoly) &&
        cornersUV.every(([cu, cv]) => pointInXYPolygon(cu, cv, rotPoly));

      if (fits) {
        const latLngCorners: [number, number][] = cornersUV.map(([cu, cv]) => {
          const x = cu * cosB - cv * sinB;
          const y = cu * sinB + cv * cosB;
          return [+(b.lat + y / mLat).toFixed(6), +(b.lng + x / mLng).toFixed(6)];
        });
        candidates.push({
          corners: latLngCorners,
          rowIdx,
          colIdx,
          distFromCenter: Math.hypot(cx - centerU, cy - centerV),
        });
      }
      colIdx++;
    }
    rowIdx++;
  }

  // Apply usable obstacle factor (lift shaft, water tanks, chiller zone) to compute realistic physical max fit
  const maxFitCount = Math.min(
    candidates.length,
    Math.max(0, Math.round(candidates.length * clamp(roofPct / 65, 0.35, 1))),
  );
  const limit = Math.min(Math.max(0, Math.floor(targetPanels)), maxFitCount);

  // Fill whole rows so any panel count reads as a tidy block: from the middle of the roof
  // outwards, or from the outer rows on society towers (lift and tank core in the middle).
  let minRow = Infinity;
  let maxRow = -Infinity;
  let minCol = Infinity;
  let maxCol = -Infinity;
  for (const c of candidates) {
    if (c.rowIdx < minRow) minRow = c.rowIdx;
    if (c.rowIdx > maxRow) maxRow = c.rowIdx;
    if (c.colIdx < minCol) minCol = c.colIdx;
    if (c.colIdx > maxCol) maxCol = c.colIdx;
  }
  const midRow = (minRow + maxRow) / 2;
  const midCol = (minCol + maxCol) / 2;
  const outerFirst = b.type === "society" && candidates.length > 16;
  const ordered = [...candidates].sort((a, z) => {
    const rowDiff = Math.abs(a.rowIdx - midRow) - Math.abs(z.rowIdx - midRow);
    if (rowDiff !== 0) return outerFirst ? -rowDiff : rowDiff;
    if (a.rowIdx !== z.rowIdx) return a.rowIdx - z.rowIdx;
    return Math.abs(a.colIdx - midCol) - Math.abs(z.colIdx - midCol);
  });
  const chosen = ordered.slice(0, limit);

  const rowSet = new Set<number>();
  const colSet = new Set<number>();
  for (const item of chosen) {
    rowSet.add(item.rowIdx);
    colSet.add(item.colIdx);
  }

  const normalizedDeg = ((Math.round((axisAngle * 180) / Math.PI) % 180) + 180) % 180;
  return {
    panels: chosen.map((c) => c.corners),
    fittedCount: chosen.length,
    maxFitCount,
    rows: rowSet.size,
    cols: colSet.size,
    roofAxisDeg: normalizedDeg,
  };
}
