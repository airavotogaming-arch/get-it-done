// ---------------------------------------------------------------------------
// SunRoof Thane — solar estimation config & real OpenStreetMap building data.
// NOTE: verify against latest official values (MSEDCL tariff orders,
// PM Surya Ghar subsidy slabs, CEA grid emission factor) before relying on them.
// ---------------------------------------------------------------------------
export const PANEL_WATT_OPTIONS = [400, 450, 540, 550] as const;
export const MIN_SIZABLE_BILL_INR = 100;
export const MAX_MONTHLY_BILL_INR = 25_000_000;

/**
 * Sanitizes any user-entered monthly electricity bill:
 * - empty / non-finite / negative -> 0
 * - decimals -> nearest rupee
 * - extreme values -> capped at MAX_MONTHLY_BILL_INR
 */
export function sanitizeMonthlyBill(raw: number | string | null | undefined): number {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(MAX_MONTHLY_BILL_INR, Math.round(n));
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(MAX_MONTHLY_BILL_INR, Math.round(raw));
}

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

/** Official Thane city / TMC bounding rectangle (covers Ghodbunder, Naupada, Wagle, Kalwa, Mumbra, Diva). */
export const THANE_BOUNDS = {
  south: 19.131,
  west: 72.91,
  north: 19.302,
  east: 73.078,
} as const;

/** Simplified 42-vertex official Thane Subdistrict / TMC municipal boundary polygon. */
export const THANE_CITY_POLYGON: [number, number][] = [
  [19.244, 72.9104],
  [19.2176, 72.9241],
  [19.2019, 72.9412],
  [19.1886, 72.9407],
  [19.188, 72.9443],
  [19.1879, 72.9464],
  [19.1878, 72.9475],
  [19.1847, 72.9533],
  [19.1852, 72.955],
  [19.1838, 72.9559],
  [19.1827, 72.9573],
  [19.1819, 72.9585],
  [19.1808, 72.959],
  [19.1791, 72.9598],
  [19.1789, 72.9611],
  [19.1784, 72.9625],
  [19.1769, 72.9645],
  [19.1778, 72.9678],
  [19.1759, 72.9687],
  [19.1704, 72.9817],
  [19.1892, 72.9963],
  [19.1844, 73.0103],
  [19.1339, 73.036],
  [19.1429, 73.0736],
  [19.1519, 73.0748],
  [19.1579, 73.0736],
  [19.1673, 73.0708],
  [19.1714, 73.0717],
  [19.1735, 73.0679],
  [19.1782, 73.0698],
  [19.1863, 73.0707],
  [19.1899, 73.0743],
  [19.1969, 73.067],
  [19.2031, 73.0612],
  [19.2044, 73.0217],
  [19.254, 72.9989],
  [19.2842, 72.9849],
  [19.3002, 72.956],
  [19.287, 72.9331],
  [19.2793, 72.9313],
  [19.2702, 72.9289],
  [19.2535, 72.9147],
];

const OUTSIDE_THANE_CITY_RE =
  /\b(airoli|navi mumbai|mulund|bhiwandi|kalyan|dombivli|mira road|bhayandar|borivali|powai|ghansoli|koparkhairane|vashi)\b/i;

/** Returns true strictly for coordinates inside Thane Municipal Corporation / Thane city limits. */
export function isInsideThaneCity(lat: number, lng: number, address?: string): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (
    lat < THANE_BOUNDS.south ||
    lat > THANE_BOUNDS.north ||
    lng < THANE_BOUNDS.west ||
    lng > THANE_BOUNDS.east
  ) {
    return false;
  }
  if (address && OUTSIDE_THANE_CITY_RE.test(address) && !/\bthane\b/i.test(address)) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = THANE_CITY_POLYGON.length - 1; i < THANE_CITY_POLYGON.length; j = i++) {
    const [yi, xi] = THANE_CITY_POLYGON[i]!;
    const [yj, xj] = THANE_CITY_POLYGON[j]!;
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Bounding rectangle covering all of India (mainland, islands, and territories). */
export const INDIA_BOUNDS = {
  south: 6.5,
  west: 68.0,
  north: 37.6,
  east: 97.5,
} as const;

/** Returns true for finite coordinates anywhere inside India's bounding box. */
export function isInsideIndia(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.south &&
    lat <= INDIA_BOUNDS.north &&
    lng >= INDIA_BOUNDS.west &&
    lng <= INDIA_BOUNDS.east
  );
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
  {
    id: "osm-353408201",
    osmId: 353408201,
    name: "Jupiter Hospital",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Eastern Express Highway, Majiwada, Thane (W) 400601",
    type: "commercial",
    levels: 9,
    suitability: 91,
    polygon: [
      [19.209838, 72.972888],
      [19.209392, 72.972427],
      [19.209849, 72.971925],
      [19.209965, 72.972047],
      [19.209975, 72.972057],
      [19.210021, 72.972008],
      [19.210107, 72.972099],
      [19.209742, 72.972489],
      [19.209889, 72.972643],
      [19.209917, 72.972612],
      [19.210009, 72.972709],
    ],
  },
  {
    id: "osm-725461236",
    osmId: 725461236,
    name: "Eternity Mall",
    locality: "Teen Hath Naka",
    localityMr: "तीन हात नाका",
    address: "LBS Marg, Teen Hath Naka, Thane (W) 400604",
    type: "commercial",
    levels: 4,
    suitability: 90,
    polygon: [
      [19.186809, 72.962549],
      [19.187086, 72.963341],
      [19.187283, 72.963273],
      [19.187329, 72.963233],
      [19.187466, 72.963008],
      [19.187458, 72.962946],
      [19.187195, 72.962394],
    ],
  },
  {
    id: "osm-234977124",
    osmId: 234977124,
    name: "Lake City Mall",
    locality: "Kapurbawdi",
    localityMr: "कापूरबावडी",
    address: "Agra Road, Kapurbawdi Junction, Thane (W) 400607",
    type: "commercial",
    levels: 4,
    suitability: 89,
    polygon: [
      [19.217109, 72.97997],
      [19.217028, 72.979469],
      [19.216861, 72.979458],
      [19.216861, 72.979117],
      [19.216937, 72.978753],
      [19.216998, 72.978704],
      [19.217058, 72.978688],
      [19.217132, 72.978745],
      [19.217243, 72.978871],
      [19.217264, 72.978916],
      [19.217418, 72.979927],
    ],
  },
  {
    id: "osm-390037567",
    osmId: 390037567,
    name: "DMart Head Office",
    locality: "Wagle Estate",
    localityMr: "वागळे इस्टेट",
    address: "Anjaneya Premises, Wagle Industrial Estate, Thane (W) 400604",
    type: "commercial",
    levels: 5,
    suitability: 89,
    polygon: [
      [19.203612, 72.953595],
      [19.204041, 72.953727],
      [19.203955, 72.954097],
      [19.203504, 72.953957],
    ],
  },
  {
    id: "osm-352808017",
    osmId: 352808017,
    name: "DMart (Kolshet)",
    locality: "Kolshet",
    localityMr: "कोळशेत",
    address: "Kolshet Road, Dokali Pada, Thane (W) 400607",
    type: "commercial",
    levels: 2,
    suitability: 86,
    polygon: [
      [19.223934, 72.979459],
      [19.223758, 72.979478],
      [19.22374, 72.97929],
      [19.223916, 72.979271],
    ],
  },
  {
    id: "osm-930747034",
    osmId: 930747034,
    name: "Sheth Cnergy",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Pokhran Road 1, Majiwada, Thane (W) 400606",
    type: "commercial",
    levels: 13,
    suitability: 88,
    polygon: [
      [19.213117, 72.976208],
      [19.212815, 72.976719],
      [19.212279, 72.976208],
      [19.21248, 72.975917],
    ],
  },
  {
    id: "osm-352804460",
    osmId: 352804460,
    name: "Balaji Infotech Park",
    locality: "Wagle Estate",
    localityMr: "वागळे इस्टेट",
    address: "Road No. 16A, Ambica Nagar, Wagle Estate, Thane (W) 400604",
    type: "commercial",
    levels: 10,
    suitability: 85,
    polygon: [
      [19.201621, 72.954778],
      [19.201629, 72.954991],
      [19.201449, 72.954999],
      [19.201441, 72.954785],
    ],
  },
  {
    id: "osm-917432976",
    osmId: 917432976,
    name: "Bayer House",
    locality: "Hiranandani Estate",
    localityMr: "हिरानंदानी इस्टेट",
    address: "Central Avenue, Hiranandani Estate, Thane (W) 400607",
    type: "commercial",
    levels: 6,
    suitability: 88,
    polygon: [
      [19.260873, 72.984162],
      [19.260682, 72.984701],
      [19.260508, 72.984631],
      [19.260699, 72.984093],
    ],
  },
  {
    id: "osm-319269230",
    osmId: 319269230,
    name: "Oscar Hospital",
    locality: "Manpada",
    localityMr: "मानपाडा",
    address: "Tikujini Wadi Road, Manpada, Thane (W) 400607",
    type: "commercial",
    levels: 4,
    suitability: 84,
    polygon: [
      [19.236717, 72.974276],
      [19.236922, 72.974306],
      [19.236951, 72.97408],
      [19.236746, 72.97405],
    ],
  },
  {
    id: "osm-352789582",
    osmId: 352789582,
    name: "EuroSchool Thane",
    locality: "Kasarvadavali",
    localityMr: "कासारवडवली",
    address: "Off Ghodbunder Road, Kasarvadavali, Thane (W) 400615",
    type: "commercial",
    levels: 4,
    suitability: 90,
    polygon: [
      [19.259529, 72.955941],
      [19.259442, 72.955899],
      [19.259457, 72.955864],
      [19.259414, 72.955843],
      [19.259401, 72.955874],
      [19.259208, 72.95578],
      [19.259224, 72.955742],
      [19.259171, 72.955716],
      [19.259157, 72.95575],
      [19.259077, 72.955711],
      [19.259153, 72.955535],
      [19.259216, 72.955565],
      [19.259232, 72.955527],
      [19.259175, 72.955499],
      [19.259258, 72.955306],
      [19.259417, 72.955383],
      [19.259325, 72.955596],
      [19.259435, 72.955649],
      [19.259524, 72.955443],
      [19.259711, 72.955534],
      [19.25963, 72.955722],
      [19.259559, 72.955688],
      [19.259539, 72.955733],
      [19.259605, 72.955765],
    ],
  },
  {
    id: "osm-725445819",
    osmId: 725445819,
    name: "Rustomjee Urbania Athena",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Rustomjee Urbania, Majiwada, Thane (W) 400601",
    type: "society",
    levels: 27,
    suitability: 84,
    polygon: [
      [19.211933, 72.985879],
      [19.211711, 72.985866],
      [19.211729, 72.985646],
      [19.211965, 72.985667],
    ],
  },
  {
    id: "osm-355408694",
    osmId: 355408694,
    name: "Lodha Aristo",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Eastern Express Highway, Majiwada, Thane (W) 400601",
    type: "society",
    levels: 18,
    suitability: 83,
    polygon: [
      [19.212024, 72.984061],
      [19.212041, 72.984261],
      [19.211824, 72.984281],
      [19.211808, 72.984082],
    ],
  },
  {
    id: "osm-946542619",
    osmId: 946542619,
    name: "Dosti Oak",
    locality: "Balkum",
    localityMr: "बाळकुम",
    address: "Dosti West County, Balkum Pada, Thane (W) 400608",
    type: "society",
    levels: 30,
    suitability: 85,
    polygon: [
      [19.227766, 72.993757],
      [19.227763, 72.993848],
      [19.227668, 72.993844],
      [19.22761, 72.993842],
      [19.227617, 72.993648],
      [19.227676, 72.993651],
      [19.227681, 72.993524],
      [19.227841, 72.993531],
      [19.227833, 72.99376],
    ],
  },
  {
    id: "osm-352793038",
    osmId: 352793038,
    name: "Swati (Tarangan II CHS)",
    locality: "Samata Nagar",
    localityMr: "समता नगर",
    address: "Pokhran Road 1, Samata Nagar, Thane (W) 400606",
    type: "society",
    levels: 7,
    suitability: 82,
    polygon: [
      [19.203765, 72.963966],
      [19.203976, 72.963902],
      [19.203997, 72.963979],
      [19.204024, 72.964078],
      [19.203812, 72.964142],
    ],
  },
  {
    id: "osm-352793082",
    osmId: 352793082,
    name: "Paridhi CHS",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Majiwada Village Road, Thane (W) 400601",
    type: "society",
    levels: 10,
    suitability: 81,
    polygon: [
      [19.204279, 72.976149],
      [19.204249, 72.976315],
      [19.204021, 72.976269],
      [19.204051, 72.976103],
    ],
  },
  {
    id: "osm-352808036",
    osmId: 352808036,
    name: "Shiv Anand CHS",
    locality: "Manpada",
    localityMr: "मानपाडा",
    address: "Manpada, Ghodbunder Road, Thane (W) 400607",
    type: "society",
    levels: 7,
    suitability: 81,
    polygon: [
      [19.22503, 72.972878],
      [19.225007, 72.97304],
      [19.224763, 72.973],
      [19.224787, 72.972838],
    ],
  },
  {
    id: "osm-352923450",
    osmId: 352923450,
    name: "Nirlac Solitaire Residency",
    locality: "Manpada",
    localityMr: "मानपाडा",
    address: "Manpada Flyover, Ghodbunder Road, Thane (W) 400610",
    type: "society",
    levels: 13,
    suitability: 86,
    polygon: [
      [19.233322, 72.976022],
      [19.233193, 72.975919],
      [19.233328, 72.975729],
      [19.233417, 72.975801],
      [19.233678, 72.975771],
      [19.233694, 72.975749],
      [19.233733, 72.975694],
      [19.233905, 72.975833],
      [19.233812, 72.975963],
      [19.233725, 72.975894],
      [19.233691, 72.975898],
      [19.233413, 72.975929],
      [19.233387, 72.975932],
    ],
  },
  {
    id: "osm-352929567",
    osmId: 352929567,
    name: "Satya Apartments",
    locality: "Naupada",
    localityMr: "नौपाडा",
    address: "Gavand Path, Naupada, Thane (W) 400602",
    type: "society",
    levels: 5,
    suitability: 79,
    polygon: [
      [19.187543, 72.964964],
      [19.187485, 72.965094],
      [19.187303, 72.965004],
      [19.187361, 72.964873],
    ],
  },
  {
    id: "osm-1567066322",
    osmId: 1567066322,
    name: "Shivai-Upvan Housing Society",
    locality: "Upvan",
    localityMr: "उपवन",
    address: "Pokhran Road 1, Upvan, Thane (W) 400606",
    type: "society",
    levels: 7,
    suitability: 87,
    polygon: [
      [19.21674, 72.956513],
      [19.216537, 72.957029],
      [19.216952, 72.957197],
      [19.217031, 72.956973],
      [19.217135, 72.956677],
      [19.217011, 72.956632],
    ],
  },
  {
    id: "osm-920997406",
    osmId: 920997406,
    name: "Dosti Vasanta-A",
    locality: "Vartak Nagar",
    localityMr: "वर्तक नगर",
    address: "Dosti Vihar Road, Vartak Nagar, Thane (W) 400606",
    type: "society",
    levels: 20,
    suitability: 84,
    polygon: [
      [19.205978, 72.960234],
      [19.205761, 72.960272],
      [19.205755, 72.960232],
      [19.20563, 72.960255],
      [19.205617, 72.960166],
      [19.205752, 72.960144],
      [19.205741, 72.960075],
      [19.205949, 72.960039],
      [19.205958, 72.960097],
      [19.206066, 72.960078],
      [19.206082, 72.96018],
      [19.205973, 72.960199],
    ],
  },
  {
    id: "osm-681367977",
    osmId: 681367977,
    name: "Ramraj Cottage",
    locality: "Kopri",
    localityMr: "कोपरी",
    address: "Kopri Colony, Thane (E) 400603",
    type: "residential",
    levels: 2,
    suitability: 79,
    polygon: [
      [19.182807, 72.97369],
      [19.18281, 72.973817],
      [19.182702, 72.973824],
      [19.182704, 72.973697],
    ],
  },
  {
    id: "osm-685840628",
    osmId: 685840628,
    name: "Yashoda Bungalow",
    locality: "Charai",
    localityMr: "चराई",
    address: "Charai, Uthalsar, Thane (W) 400601",
    type: "residential",
    levels: 2,
    suitability: 78,
    polygon: [
      [19.196072, 72.975515],
      [19.196061, 72.97561],
      [19.195976, 72.975599],
      [19.195987, 72.975504],
    ],
  },
  {
    id: "osm-355417854",
    osmId: 355417854,
    name: "Okel-Den Bungalow",
    locality: "Majiwada",
    localityMr: "माजिवडा",
    address: "Majiwada Gaon, Thane (W) 400601",
    type: "residential",
    levels: 2,
    suitability: 81,
    polygon: [
      [19.204304, 72.975942],
      [19.204279, 72.97606],
      [19.204108, 72.97602],
      [19.204132, 72.975902],
    ],
  },
  {
    id: "osm-979872859",
    osmId: 979872859,
    name: "Nataraj Sadan",
    locality: "Wagle Estate",
    localityMr: "वागळे इस्टेट",
    address: "Indira Nagar, Wagle Estate, Thane (W) 400604",
    type: "residential",
    levels: 2,
    suitability: 77,
    polygon: [
      [19.189997, 72.948464],
      [19.189971, 72.948543],
      [19.18994, 72.948528],
      [19.189944, 72.948514],
      [19.189773, 72.948513],
      [19.189777, 72.948456],
      [19.189855, 72.948458],
      [19.189895, 72.948467],
      [19.189901, 72.948448],
      [19.189953, 72.948454],
    ],
  },
  {
    id: "osm-994875159",
    osmId: 994875159,
    name: "Savitri Niwas",
    locality: "Manpada",
    localityMr: "मानपाडा",
    address: "Azad Nagar, Manpada, Thane (W) 400607",
    type: "residential",
    levels: 2,
    suitability: 78,
    polygon: [
      [19.23556, 72.972099],
      [19.235616, 72.97218],
      [19.235491, 72.972277],
      [19.235435, 72.972196],
    ],
  },
  {
    id: "osm-979872895",
    osmId: 979872895,
    name: "Gadkari Niwas",
    locality: "Wagle Estate",
    localityMr: "वागळे इस्टेट",
    address: "Indira Nagar, Wagle Estate, Thane (W) 400604",
    type: "residential",
    levels: 1,
    suitability: 76,
    polygon: [
      [19.190036, 72.948604],
      [19.18998, 72.948747],
      [19.189925, 72.948723],
      [19.18998, 72.94858],
    ],
  },
  {
    id: "osm-1352852831",
    osmId: 1352852831,
    name: "Shelke Chawl",
    locality: "Vartak Nagar",
    localityMr: "वर्तक नगर",
    address: "Lokmanya Nagar, Vartak Nagar, Thane (W) 400606",
    type: "residential",
    levels: 1,
    suitability: 83,
    polygon: [
      [19.215932, 72.956755],
      [19.215743, 72.957174],
      [19.215625, 72.957135],
      [19.215637, 72.957084],
      [19.215593, 72.957061],
      [19.21545, 72.957003],
      [19.215595, 72.956778],
      [19.215715, 72.956658],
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
  const safeBill = sanitizeMonthlyBill(inp.bill);
  const annualConsumptionKwh = tariff > 0 ? (safeBill * 12) / tariff : 0;
  const perPanelAnnualKwh =
    (panelWatt / 1000) * effectiveIrradiance * effectivePr * orientationFactor * tiltFactor;
  const demandMatchedPanels =
    perPanelAnnualKwh > 0 && annualConsumptionKwh > 0
      ? Math.max(1, Math.round(annualConsumptionKwh / perPanelAnnualKwh))
      : 0;
  const recommendedPanels = maxPanels > 0 ? clamp(demandMatchedPanels, 0, maxPanels) : 0;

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
  const annualBill = safeBill * 12;
  const annualSavings = Math.min(flow.rawSavings, annualBill);
  const monthlySavings = safeBill > 0 ? Math.min(safeBill, Math.round(annualSavings / 12)) : 0;
  const remainingMonthlyBill = Math.max(0, safeBill - monthlySavings);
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
    monthlySavings,
    remainingMonthlyBill,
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

export interface BillScenario {
  currentMonthlyBill: number;
  newMonthlyBill: number;
  monthlySavings: number;
  annualSavings: number;
  annualBillBefore: number;
  annualBillAfter: number;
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
}

export function estimateBillScenario(
  b: Building,
  currentMonthlyBillInr: number,
  inp: Inputs,
  cfg: SolarConfig,
  calibration?: SiteSolarCalibration,
): BillScenario {
  const safeBill = sanitizeMonthlyBill(currentMonthlyBillInr);
  const sim = calc(b, { ...inp, bill: safeBill, panels: null }, cfg, calibration);
  const annualSavings = Math.round(sim.annualSavings);
  const monthlySavings = sim.monthlySavings;
  const newMonthlyBill = sim.remainingMonthlyBill;
  const annualBillBefore = safeBill * 12;
  const annualBillAfter = Math.max(0, annualBillBefore - annualSavings);
  const estimatedMonthlyKwh = sim.tariff > 0 ? Math.round(safeBill / sim.tariff) : 0;
  const billCoverPct = Math.min(100, Math.round(sim.billCover * 100));
  const roofCapped = sim.panels >= sim.maxPanels && billCoverPct < 88 && sim.maxPanels > 0;

  return {
    currentMonthlyBill: safeBill,
    newMonthlyBill,
    monthlySavings,
    annualSavings,
    annualBillBefore,
    annualBillAfter,
    estimatedMonthlyKwh,
    billCoverPct,
    recommendedPanels: sim.recommendedPanels,
    maxPanels: sim.maxPanels,
    systemKw: +sim.systemKw.toFixed(1),
    recommendedInverterKw: sim.recommendedInverterKw,
    yearlyKwh: Math.round(sim.yearlyKwh),
    grossCost: Math.round(sim.grossCost),
    subsidy: Math.round(sim.subsidy),
    netCost: Math.round(sim.netCost),
    paybackYears: +sim.payback.toFixed(1),
    net25YearSavings: Math.round(sim.cumulative[25] ?? 0),
    tariff: sim.tariff,
    estimatedSanctionedLoadKw: sim.estimatedSanctionedLoadKw,
    exceedsSanctionedLoad: sim.exceedsSanctionedLoad,
    roofCapped,
    dcrRequired: sim.dcrRequired,
  };
}

const BILL_PRESETS_BY_TYPE: Record<BuildingType, readonly number[]> = {
  residential: [2500, 5000, 9000, 15000],
  society: [15000, 35000, 75000, 120000],
  commercial: [25000, 75000, 150000, 300000],
};

export function defaultBillForType(type: BuildingType): number {
  return BILL_PRESETS_BY_TYPE[type][1] ?? 5000;
}

export function billPresetsForType(type: BuildingType, baselineBill?: number): number[] {
  const base = BILL_PRESETS_BY_TYPE[type];
  if (baselineBill && Number.isFinite(baselineBill) && baselineBill >= 500) {
    return Array.from(new Set([Math.round(baselineBill), ...base])).slice(0, 4);
  }
  return [...base];
}

const PIN_FOOTPRINT_BY_TYPE: Record<BuildingType, { footprint: number; levels: number }> = {
  residential: { footprint: 140, levels: 2 },
  society: { footprint: 340, levels: 7 },
  commercial: { footprint: 480, levels: 4 },
};

export function createPinnedThaneBuilding(params: {
  lat: number;
  lng: number;
  name: string;
  address: string;
  locality?: string;
  type: BuildingType;
}): Building {
  const spec = PIN_FOOTPRINT_BY_TYPE[params.type];
  const derivedAddrLoc = params.address
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^\d{6}$/.test(p) && p.toLowerCase() !== "india")
    .slice(0, 2)
    .join(", ");
  const loc = params.locality?.trim() || derivedAddrLoc || "India";
  const slug = `${params.lat.toFixed(5)}-${params.lng.toFixed(5)}`.replaceAll(".", "");
  const lat = +params.lat.toFixed(6);
  const lng = +params.lng.toFixed(6);
  const halfW = Math.sqrt(spec.footprint * 1.4) / 2;
  const halfH = spec.footprint / (halfW * 4);
  const mLat = 111320;
  const mLng = 111320 * Math.cos((lat * Math.PI) / 180);
  const dLat = halfH / mLat;
  const dLng = halfW / mLng;
  const polygon: [number, number][] = [
    [+(lat + dLat).toFixed(6), +(lng - dLng).toFixed(6)],
    [+(lat + dLat).toFixed(6), +(lng + dLng).toFixed(6)],
    [+(lat - dLat).toFixed(6), +(lng + dLng).toFixed(6)],
    [+(lat - dLat).toFixed(6), +(lng - dLng).toFixed(6)],
  ];
  return {
    id: `pin-${slug}`,
    name: params.name.trim() || "Custom House Roof",
    locality: loc,
    localityMr: loc,
    address: params.address.trim() || "India",
    lat,
    lng,
    type: params.type,
    footprint: polygonAreaM2(polygon),
    suitability: estimateSuitability(spec.footprint, 4),
    bill: estimateBaselineBill(params.type, spec.footprint, spec.levels),
    polygon,
    levels: spec.levels,
    isLiveOsm: true,
  };
}

export type SolarSourceStatus = "measured" | "modelled" | "unavailable";

export interface SolarProviderEntry {
  id: "pvgis" | "isro_vedas" | "terrain_3d" | "google_solar" | "openstreetmap" | "msedcl";
  name: string;
  status: SolarSourceStatus;
  summary: string;
  detail: string;
  metrics?: Record<string, string | number>;
}

export interface DsmElevationGrid {
  rows: number;
  cols: number;
  cellSizeM: number;
  minM: number;
  maxM: number;
  centerRow: number;
  centerCol: number;
  values: number[];
}

export interface SolarSourcesReport {
  buildingId: string;
  lat: number;
  lng: number;
  fetchedAt: string;
  confidence: "High" | "Medium" | "Low";
  calibration: SiteSolarCalibration | null;
  pvgisYearlyKwhPerKwp: number | null;
  pvgisInPlaneIrradiation: number | null;
  pvgisLossPct: number | null;
  terrainElevationM: number | null;
  dsmSurfaceM: number | null;
  dsmGroundM: number | null;
  dsmReliefM: number | null;
  dsmGrid: DsmElevationGrid | null;
  horizonShadePct: number | null;
  tallestNeighborLevels: number | null;
  neighborShadePct: number | null;
  providers: SolarProviderEntry[];
}

export type SolarPotentialTier = "excellent" | "good" | "moderate" | "low" | "unanalysed";
export type AssessmentStatus = "not_analysed" | "estimated" | "verified";

export const MAPDWELL_COLORS: Record<
  SolarPotentialTier,
  { fill: string; stroke: string; textClass: string }
> = {
  excellent: { fill: "#22c55e", stroke: "#4ade80", textClass: "text-emerald-400" },
  good: { fill: "#eab308", stroke: "#facc15", textClass: "text-yellow-400" },
  moderate: { fill: "#f97316", stroke: "#fb923c", textClass: "text-orange-400" },
  low: { fill: "#ef4444", stroke: "#f87171", textClass: "text-red-400" },
  unanalysed: { fill: "#64748b", stroke: "#94a3b8", textClass: "text-slate-400" },
};

/** Deterministic solar potential tier & verification status (never randomized). */
export function assessSolarTier(
  b: Pick<Building, "suitability">,
  res: Pick<Result, "notSuitable" | "maxPanels" | "isCalibrated">,
  isAnalyzed: boolean,
): { tier: SolarPotentialTier; status: AssessmentStatus } {
  if (!isAnalyzed) {
    return { tier: "unanalysed", status: "not_analysed" };
  }
  const status: AssessmentStatus = res.isCalibrated ? "verified" : "estimated";
  if (res.notSuitable || res.maxPanels < 2 || b.suitability < 55) {
    return { tier: "low", status };
  }
  if (b.suitability >= 84 && res.maxPanels >= 8) {
    return { tier: "excellent", status };
  }
  if (b.suitability >= 78 && res.maxPanels >= 4) {
    return { tier: "good", status };
  }
  return { tier: "moderate", status };
}

export interface GeoJsonBuildingFeature {
  type: "Feature";
  id: string;
  geometry: {
    type: "Polygon";
    coordinates: [number, number][][];
  };
  properties: {
    id: string;
    osmId: number | null;
    name: string;
    locality: string;
    type: BuildingType;
    tier: SolarPotentialTier;
    status: AssessmentStatus;
    fillColor: string;
    strokeColor: string;
    footprintM2: number;
    usableAreaM2: number;
    maxPanels: number;
    recommendedKw: number;
    yearlyKwh: number;
    annualSavingsInr: number;
    netCostInr: number;
    co2KgYr: number;
    confidence: "High" | "Medium" | "Low";
  };
}

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: GeoJsonBuildingFeature[];
}

/** Converts Thane OpenStreetMap buildings + deterministic solar calculations to RFC 7946 GeoJSON. */
export function buildingsToGeoJson(
  buildings: Building[],
  analyzed: Set<string>,
  inputsFor: (b: Building) => Inputs,
  cfg: SolarConfig,
  calibrations?: Record<string, SiteSolarCalibration | undefined>,
): GeoJsonFeatureCollection {
  const features: GeoJsonBuildingFeature[] = [];
  for (const b of buildings) {
    const ringLatLng = footprintPolygon(b);
    if (ringLatLng.length < 3) continue;
    const coordsLngLat: [number, number][] = ringLatLng.map(([lat, lng]) => [lng, lat]);
    const first = coordsLngLat[0]!;
    const last = coordsLngLat[coordsLngLat.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coordsLngLat.push([first[0], first[1]]);
    }

    const res = calc(b, inputsFor(b), cfg, calibrations?.[b.id]);
    const { tier, status } = assessSolarTier(b, res, analyzed.has(b.id));
    const palette = MAPDWELL_COLORS[tier];

    features.push({
      type: "Feature",
      id: b.id,
      geometry: {
        type: "Polygon",
        coordinates: [coordsLngLat],
      },
      properties: {
        id: b.id,
        osmId: b.osmId ?? null,
        name: b.name,
        locality: b.locality,
        type: b.type,
        tier,
        status,
        fillColor: palette.fill,
        strokeColor: palette.stroke,
        footprintM2: Math.round(res.totalRoofArea),
        usableAreaM2: Math.round(res.usableArea),
        maxPanels: res.maxPanels,
        recommendedKw: +res.systemKw.toFixed(2),
        yearlyKwh: Math.round(res.yearlyKwh),
        annualSavingsInr: Math.round(res.annualSavings),
        netCostInr: Math.round(res.netCost),
        co2KgYr: Math.round(res.co2),
        confidence: res.confidence,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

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

export const PM_SURYA_GHAR_PORTAL_URL = "https://pmsuryaghar.gov.in/";

export const ROI_DEFAULTS = {
  downPaymentPct: 20,
  interestRatePct: 8.5,
  tenureYears: 5,
  tariffEscalationPct: DEFAULT_CONFIG.tariffEscalationPerYear * 100,
  horizonYears: 25,
} as const;

export type RoiMode = "cash" | "loan";

export interface RoiInputs {
  mode: RoiMode;
  downPaymentPct: number;
  interestRatePct: number;
  tenureYears: number;
  tariffEscalationPct: number;
}

export interface RoiResult {
  mode: RoiMode;
  netCost: number;
  upfrontCash: number;
  loanPrincipal: number;
  monthlyEmi: number;
  totalLoanPaid: number;
  totalInterest: number;
  totalOutlay: number;
  year1MonthlySavings: number;
  monthlyCashflowDuringLoan: number;
  monthlyCashflowAfterLoan: number;
  totalSavings25Yr: number;
  netProfit25Yr: number;
  totalRoiPct: number;
  annualizedRoiPct: number;
  simplePaybackYears: number;
  breakEvenYear: number;
  cumulativeCashflow: number[];
}

/** Calculates 25-year solar ROI, cashflow, and loan EMI metrics using the active calc() result. */
export function calcSolarRoi(
  res: Pick<Result, "netCost" | "annualSavings" | "monthlySavings" | "yearlySavings">,
  opts: Partial<RoiInputs> = {},
  cfg: Pick<SolarConfig, "tariffEscalationPerYear"> = DEFAULT_CONFIG,
): RoiResult {
  const mode: RoiMode = opts.mode === "loan" ? "loan" : "cash";
  const netCost = Math.max(0, Number.isFinite(res.netCost) ? res.netCost : 0);
  const downPct = clamp(
    Number.isFinite(opts.downPaymentPct) ? opts.downPaymentPct! : ROI_DEFAULTS.downPaymentPct,
    0,
    100,
  );
  const ratePct = clamp(
    Number.isFinite(opts.interestRatePct) ? opts.interestRatePct! : ROI_DEFAULTS.interestRatePct,
    0,
    24,
  );
  const tenureYears = Math.round(
    clamp(Number.isFinite(opts.tenureYears) ? opts.tenureYears! : ROI_DEFAULTS.tenureYears, 1, 15),
  );
  const escPct = clamp(
    Number.isFinite(opts.tariffEscalationPct)
      ? opts.tariffEscalationPct!
      : cfg.tariffEscalationPerYear * 100,
    0,
    12,
  );
  const baseEsc = cfg.tariffEscalationPerYear;
  const customEsc = escPct / 100;
  const horizon = ROI_DEFAULTS.horizonYears;

  const isLoan = mode === "loan" && netCost > 0 && downPct < 100;
  const upfrontCash = isLoan ? netCost * (downPct / 100) : netCost;
  const loanPrincipal = isLoan ? Math.max(0, netCost - upfrontCash) : 0;
  const loanMonths = tenureYears * 12;
  const monthlyEmi = isLoan ? emiFor(loanPrincipal, ratePct, loanMonths) : 0;
  const totalLoanPaid = isLoan ? monthlyEmi * loanMonths : 0;
  const totalInterest = Math.max(0, totalLoanPaid - loanPrincipal);
  const totalOutlay = upfrontCash + totalLoanPaid;

  const year1MonthlySavings = Math.max(0, res.monthlySavings);
  const monthlyCashflowDuringLoan = year1MonthlySavings - monthlyEmi;
  const monthlyCashflowAfterLoan = year1MonthlySavings;

  let cumulative = -upfrontCash;
  const cumulativeCashflow: number[] = [Math.round(cumulative)];
  let totalSavings25Yr = 0;
  let breakEvenYear = 0;

  for (let year = 1; year <= horizon; year++) {
    const baseYearSaving = res.yearlySavings[year - 1] ?? Math.max(0, res.annualSavings);
    // Adjust the year's baseline savings cleanly for any custom tariff escalation assumption.
    const baseFactor = Math.pow(1 + baseEsc, year - 1);
    const customFactor = Math.pow(1 + customEsc, year - 1);
    const yearSaving =
      baseFactor > 0 ? baseYearSaving * (customFactor / baseFactor) : baseYearSaving;
    const yearLoanOutflow = isLoan && year <= tenureYears ? monthlyEmi * 12 : 0;

    totalSavings25Yr += yearSaving;
    cumulative += yearSaving - yearLoanOutflow;
    cumulativeCashflow.push(Math.round(cumulative));

    if (breakEvenYear === 0 && cumulative >= 0 && yearSaving > 0) {
      breakEvenYear = year;
    }
  }

  const netProfit25Yr = totalSavings25Yr - totalOutlay;
  const totalRoiPct = totalOutlay > 0 ? (netProfit25Yr / totalOutlay) * 100 : 0;
  const wealthMultiple = totalOutlay > 0 ? totalSavings25Yr / totalOutlay : 0;
  const annualizedRoiPct =
    wealthMultiple > 0 ? (Math.pow(wealthMultiple, 1 / horizon) - 1) * 100 : 0;
  const simplePaybackYears = res.annualSavings > 0 ? netCost / res.annualSavings : 0;

  return {
    mode: isLoan ? "loan" : "cash",
    netCost: Math.round(netCost),
    upfrontCash: Math.round(upfrontCash),
    loanPrincipal: Math.round(loanPrincipal),
    monthlyEmi: Math.round(monthlyEmi),
    totalLoanPaid: Math.round(totalLoanPaid),
    totalInterest: Math.round(totalInterest),
    totalOutlay: Math.round(totalOutlay),
    year1MonthlySavings: Math.round(year1MonthlySavings),
    monthlyCashflowDuringLoan: Math.round(monthlyCashflowDuringLoan),
    monthlyCashflowAfterLoan: Math.round(monthlyCashflowAfterLoan),
    totalSavings25Yr: Math.round(totalSavings25Yr),
    netProfit25Yr: Math.round(netProfit25Yr),
    totalRoiPct,
    annualizedRoiPct,
    simplePaybackYears,
    breakEvenYear,
    cumulativeCashflow,
  };
}
