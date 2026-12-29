import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  INDIA_BOUNDS,
  estimateBaselineBill,
  estimateSuitability,
  isInsideIndia,
  polygonAreaM2,
  polygonCentroid,
  type Building,
  type BuildingType,
} from "./solar";

const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
] as const;
const OSM_CORE_MAP_URL = "https://api.openstreetmap.org/api/0.6/map.json";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const PHOTON_URL = "https://photon.komoot.io/api/";
const PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse";
const USER_AGENT = "SunRoofIndia/1.0 (https://sunroof-india.local)";

export const MIN_OSM_FOOTPRINT_M2 = 15;

const THANE_LOCALITY_MR: Record<string, string> = {
  thane: "ठाणे",
  "thane west": "ठाणे (प.)",
  "thane (w)": "ठाणे (प.)",
  "thane east": "ठाणे (पू.)",
  "thane (e)": "ठाणे (पू.)",
  naupada: "नौपाडा",
  majiwada: "माजिवडा",
  "samata nagar": "समता नगर",
  kapurbawdi: "कापूरबावडी",
  manpada: "मानपाडा",
  chendani: "चेंदणी",
  patlipada: "पातलीपाडा",
  "hiranandani estate": "हिरानंदानी इस्टेट",
  "vartak nagar": "वर्तक नगर",
  "panch pakhadi": "पाचपाखाडी",
  panchpakhadi: "पाचपाखाडी",
  "chaiti nagar": "चैती नगर",
  kopri: "कोपरी",
  kolshet: "कोळशेत",
  balkum: "बाळकुम",
  "wagle estate": "वागळे इस्टेट",
  "wagle industrial estate": "वागळे इस्टेट",
  pokhran: "पोखरण",
  "pokhran road": "पोखरण रोड",
  ghodbunder: "घोडबंदर",
  "ghodbunder road": "घोडबंदर रोड",
  kasarvadavali: "कासारवडवली",
  brahmand: "ब्रह्मांड",
  owale: "ओवळे",
  "anand nagar": "आनंद नगर",
  upvan: "उपवन",
  charai: "चराई",
  rabodi: "राबोडी",
  kalwa: "कळवा",
  mumbra: "मुंब्रा",
  diva: "दिवा",
  "lokmanya nagar": "लोकमान्य नगर",
  vrindavan: "वृंदावन",
  "vrindavan society": "वृंदावन सोसायटी",
  "louis wadi": "लुईस वाडी",
  louiswadi: "लुईस वाडी",
  yeoor: "येऊर",
  teenhathnaka: "तीन हात नाका",
  "teen hath naka": "तीन हात नाका",
  cadbury: "कॅडबरी जंक्शन",
  "khewra circle": "खेवरा सर्कल",
  "shree nagar": "श्री नगर",
  "shastri nagar": "शास्त्री नगर",
  "kisan nagar": "किसन नगर",
  "tulsi dham": "तुळशी धाम",
  "azad nagar": "आझाद नगर",
  "vasant vihar": "वसंत विहार",
  kavesar: "कावेसर",
  waghbil: "वाघबीळ",
  bhayandarpada: "भायंदरपाडा",
};

function translateLocalityMr(locality: string): string {
  const cleaned = locality.trim();
  if (!cleaned) return "ठाणे";
  const lower = cleaned.toLowerCase();
  const exact = THANE_LOCALITY_MR[lower];
  if (exact) return exact;
  for (const [enKey, mrVal] of Object.entries(THANE_LOCALITY_MR)) {
    if (lower.includes(enKey)) {
      return mrVal;
    }
  }
  return cleaned;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{
    type: string;
    role: string;
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    osm_key?: string;
    osm_value?: string;
  };
}

interface NominatimItem {
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  class?: string;
  type?: string;
  name?: string;
  display_name?: string;
  address?: Record<string, string>;
  geojson?: {
    type?: string;
    coordinates?: unknown;
  };
}

function classifyOsmType(tags: Record<string, string>): BuildingType {
  const b = (tags["building"] ?? "").toLowerCase();
  const name = (tags["name"] ?? "").toLowerCase();
  const levels = Number(tags["building:levels"] ?? 0);

  if (
    tags["shop"] ||
    tags["office"] ||
    tags["amenity"] ||
    [
      "commercial",
      "retail",
      "mall",
      "industrial",
      "hospital",
      "school",
      "college",
      "office",
      "hotel",
      "warehouse",
    ].includes(b)
  ) {
    return "commercial";
  }

  if (
    b === "apartments" ||
    levels >= 4 ||
    /\b(chs|society|tower|towers|residency|heights|hights|apartment|apartments|complex)\b/i.test(
      name,
    )
  ) {
    return "society";
  }

  return "residential";
}

function cleanRing(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (Math.abs(first[0] - last[0]) < 1e-7 && Math.abs(first[1] - last[1]) < 1e-7) {
    return pts.slice(0, -1);
  }
  return pts;
}

function overpassElementToBuilding(el: OverpassElement): Building | null {
  let rawGeom = el.geometry;
  if ((!rawGeom || rawGeom.length < 3) && Array.isArray(el.members)) {
    const outer = el.members.find(
      (m) => m.role === "outer" && m.geometry && m.geometry.length >= 3,
    );
    rawGeom = outer?.geometry;
  }
  if (!rawGeom || rawGeom.length < 3) return null;
  const tags = el.tags ?? {};
  const polygon = cleanRing(
    rawGeom.map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6)] as [number, number]),
  );
  if (polygon.length < 3) return null;

  const footprint = polygonAreaM2(polygon);
  if (footprint < MIN_OSM_FOOTPRINT_M2 || footprint > 60000) return null;

  const [lat, lng] = polygonCentroid(polygon);
  const type = classifyOsmType(tags);
  const levelsNum = Number(tags["building:levels"]);
  const levels = Number.isFinite(levelsNum) && levelsNum > 0 ? levelsNum : undefined;

  const street = tags["addr:street"] ?? "";
  const city = tags["addr:city"] ?? tags["addr:town"] ?? tags["addr:village"] ?? "";
  const state = tags["addr:state"] ?? "";
  const suburb = tags["addr:suburb"] ?? tags["addr:neighbourhood"] ?? (street || city || "India");
  const name =
    tags["name"] ??
    tags["addr:housename"] ??
    (street ? `${street} Building` : `Solar Roof #${el.id}`);

  const addrParts = [
    tags["addr:housenumber"],
    tags["addr:housename"] && tags["addr:housename"] !== name ? tags["addr:housename"] : undefined,
    street,
    tags["addr:suburb"],
    city,
    state,
    tags["addr:postcode"],
  ].filter(Boolean);

  const address = tags["addr:full"] ?? (addrParts.length > 0 ? addrParts.join(", ") : "India");

  return {
    id: `osm-${el.id}`,
    osmId: el.id,
    name,
    locality: suburb,
    localityMr: translateLocalityMr(suburb),
    address,
    lat,
    lng,
    type,
    footprint,
    suitability: estimateSuitability(footprint, polygon.length),
    bill: estimateBaselineBill(type, footprint, levels ?? (type === "residential" ? 1 : 3)),
    polygon,
    ...(levels !== undefined ? { levels } : {}),
    isLiveOsm: true,
  };
}

function extractGeoJsonRing(geojson?: NominatimItem["geojson"]): [number, number][] | null {
  if (!geojson?.type || !geojson.coordinates) return null;
  if (geojson.type === "Polygon" && Array.isArray(geojson.coordinates)) {
    const outer = geojson.coordinates[0];
    if (!Array.isArray(outer)) return null;
    const pts = outer
      .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2)
      .map(([lon, lat]) => [+Number(lat).toFixed(6), +Number(lon).toFixed(6)] as [number, number]);
    return cleanRing(pts);
  }
  if (geojson.type === "MultiPolygon" && Array.isArray(geojson.coordinates)) {
    const firstPoly = geojson.coordinates[0];
    if (!Array.isArray(firstPoly)) return null;
    const outer = firstPoly[0];
    if (!Array.isArray(outer)) return null;
    const pts = outer
      .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2)
      .map(([lon, lat]) => [+Number(lat).toFixed(6), +Number(lon).toFixed(6)] as [number, number]);
    return cleanRing(pts);
  }
  return null;
}

async function queryOverpass(query: string): Promise<OverpassElement[]> {
  for (const url of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const res = await fetch(`${url}?data=${encodeURIComponent(query)}`, {
        method: "GET",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(data.elements) && data.elements.length > 0) {
        return data.elements;
      }
      // Valid empty JSON response from mirror — return empty without wasting extra mirror waits
      if (Array.isArray(data.elements)) return [];
    } catch {
      // Try next mirror
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

interface OsmCoreElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

/** Direct OpenStreetMap 0.6 map API fallback when public Overpass mirrors are down/rate-limited. */
async function fetchOsmCoreBuildings(
  south: number,
  west: number,
  north: number,
  east: number,
): Promise<OverpassElement[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const bbox = `${west.toFixed(6)},${south.toFixed(6)},${east.toFixed(6)},${north.toFixed(6)}`;
    const res = await fetch(`${OSM_CORE_MAP_URL}?bbox=${bbox}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { elements?: OsmCoreElement[] };
    const els = Array.isArray(data.elements) ? data.elements : [];
    const nodes = new Map<number, { lat: number; lon: number }>();
    for (const el of els) {
      if (el.type === "node" && typeof el.lat === "number" && typeof el.lon === "number") {
        nodes.set(el.id, { lat: el.lat, lon: el.lon });
      }
    }
    const ways: OverpassElement[] = [];
    for (const el of els) {
      if (el.type !== "way" || !el.tags?.["building"] || !Array.isArray(el.nodes)) continue;
      const geometry: Array<{ lat: number; lon: number }> = [];
      for (const nid of el.nodes) {
        const pt = nodes.get(nid);
        if (pt) geometry.push(pt);
      }
      if (geometry.length >= 3) {
        ways.push({ type: "way", id: el.id, tags: el.tags, geometry });
      }
    }
    return ways;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 80;
const boundsCache = new Map<string, { at: number; data: Building[] }>();
const pointCache = new Map<string, { at: number; data: Building | null }>();

function getCachedBounds(key: string): Building[] | null {
  const hit = boundsCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    boundsCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedBounds(key: string, data: Building[]) {
  if (boundsCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = boundsCache.keys().next().value;
    if (oldestKey) boundsCache.delete(oldestKey);
  }
  boundsCache.set(key, { at: Date.now(), data });
}

function getCachedPoint(key: string): Building | null | undefined {
  const hit = pointCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    pointCache.delete(key);
    return undefined;
  }
  return hit.data;
}

function setCachedPoint(key: string, data: Building | null) {
  if (pointCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = pointCache.keys().next().value;
    if (oldestKey) pointCache.delete(oldestKey);
  }
  pointCache.set(key, { at: Date.now(), data });
}

function pointInPolygon(lat: number, lng: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i]!;
    const [yj, xj] = poly[j]!;
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Shortest distance in meters from point (lat, lng) to polygon perimeter edges. */
function pointToPolygonEdgeMeters(lat: number, lng: number, poly: [number, number][]): number {
  const mLat = 111320;
  const mLng = 111320 * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [aLat, aLng] = poly[i]!;
    const [bLat, bLng] = poly[(i + 1) % poly.length]!;
    const ax = (aLng - lng) * mLng;
    const ay = (aLat - lat) * mLat;
    const bx = (bLng - lng) * mLng;
    const by = (bLat - lat) * mLat;
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, -(ax * abx + ay * aby) / lenSq)) : 0;
    const dx = ax + t * abx;
    const dy = ay + t * aby;
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return best;
}

async function snapPointToBuilding(
  lat: number,
  lng: number,
  radiusM = 65,
  preferredName?: string,
  preferredAddress?: string,
): Promise<Building | null> {
  let nearby = await queryOverpass(
    `[out:json][timeout:8];(way["building"](around:${radiusM},${lat.toFixed(6)},${lng.toFixed(6)});relation["building"](around:${radiusM},${lat.toFixed(6)},${lng.toFixed(6)}););out geom 20;`,
  );

  if (nearby.length === 0) {
    const mLat = 111320;
    const mLng = 111320 * Math.cos((lat * Math.PI) / 180);
    const padLat = Math.min(radiusM + 25, 95) / mLat;
    const padLng = Math.min(radiusM + 25, 95) / mLng;
    nearby = await fetchOsmCoreBuildings(lat - padLat, lng - padLng, lat + padLat, lng + padLng);
  }

  const parsed = nearby
    .map(overpassElementToBuilding)
    .filter((b): b is Building => b !== null && isInsideIndia(b.lat, b.lng));

  if (parsed.length === 0) return null;

  // Prefer the smallest polygon that directly contains the clicked coordinate (avoids picking an outer compound over a wing).
  const containing = parsed
    .filter((b) => b.polygon && pointInPolygon(lat, lng, b.polygon))
    .sort((a, z) => a.footprint - z.footprint);

  let best: Building | null = containing[0] ?? null;

  if (!best) {
    const edgeSorted = parsed
      .map((b) => ({
        b,
        dist: b.polygon
          ? pointToPolygonEdgeMeters(lat, lng, b.polygon)
          : Math.hypot(
              (b.lat - lat) * 111320,
              (b.lng - lng) * 111320 * Math.cos((lat * Math.PI) / 180),
            ),
      }))
      .filter((entry) => entry.dist <= radiusM)
      .sort((a, z) => a.dist - z.dist);
    best = edgeSorted[0]?.b ?? null;
  }

  if (!best) return null;

  const isGenericName = (n: string) =>
    !n || /^(Solar|Thane) Roof #\d+$/i.test(n) || /^Custom Pin$/i.test(n);
  const isGenericPlace = (s: string) =>
    !s || s === "India" || s === "Thane, Maharashtra" || s === "Thane";

  if (preferredName && isGenericName(best.name)) {
    best.name = preferredName;
  }
  if (preferredAddress && isGenericPlace(best.address)) {
    best.address = preferredAddress;
  }
  if (preferredAddress && isGenericPlace(best.locality)) {
    const derived = deriveLocalityFromAddress(preferredAddress);
    if (derived) {
      best.locality = derived;
      best.localityMr = translateLocalityMr(derived);
    }
  }

  // Enrich untagged OSM polygons with real street / building / locality from reverse geocoding.
  if (isGenericName(best.name) || isGenericPlace(best.locality) || isGenericPlace(best.address)) {
    const rev = await reverseGeocodePlace(best.lat, best.lng);
    if (rev) {
      if (isGenericName(best.name) && rev.name) {
        best.name = rev.name;
      }
      if (isGenericPlace(best.locality) && rev.locality) {
        best.locality = rev.locality;
        best.localityMr = translateLocalityMr(rev.locality);
      }
      if (isGenericPlace(best.address) && rev.address) {
        best.address = rev.address;
      }
    }
  }

  return best;
}

const REVERSE_CACHE = new Map<
  string,
  { expiresAt: number; value: { name?: string; locality?: string; address?: string } | null }
>();

function deriveLocalityFromAddress(address: string): string {
  const parts = address
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^\d{6}$/.test(p) && p.toLowerCase() !== "india");
  if (parts.length >= 2) return `${parts[0]}, ${parts[1]}`;
  return parts[0] ?? "";
}

async function reverseGeocodePlace(
  lat: number,
  lng: number,
): Promise<{ name?: string; locality?: string; address?: string } | null> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = REVERSE_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const nomRes = await fetch(
      `${NOMINATIM_REVERSE_URL}?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1&format=json`,
      { headers: { "User-Agent": USER_AGENT }, signal: ctrl.signal },
    );
    if (nomRes.ok) {
      const data = (await nomRes.json()) as {
        name?: string;
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const addr = data.address ?? {};
      const road = addr["road"] ?? addr["pedestrian"] ?? addr["residential"] ?? "";
      const suburb =
        addr["suburb"] ?? addr["neighbourhood"] ?? addr["quarter"] ?? addr["city_district"] ?? "";
      const city = addr["city"] ?? addr["town"] ?? addr["village"] ?? addr["state_district"] ?? "";
      const state = addr["state"] ?? "";
      const specificName =
        (data.name && data.name.trim()) ||
        addr["building"] ||
        addr["apartments"] ||
        addr["amenity"] ||
        addr["office"] ||
        addr["shop"] ||
        (road && addr["house_number"] ? `${addr["house_number"]}, ${road}` : road) ||
        "";
      const locality = [suburb || road, city].filter(Boolean).join(", ") || state || "";
      const addressStr =
        [specificName && specificName !== road ? specificName : "", road, suburb, city, state]
          .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
          .join(", ") ||
        data.display_name ||
        "";
      if (specificName || locality || addressStr) {
        const value = {
          ...(specificName ? { name: specificName } : {}),
          ...(locality ? { locality } : {}),
          ...(addressStr ? { address: addressStr } : {}),
        };
        REVERSE_CACHE.set(key, { expiresAt: Date.now() + 30 * 60_000, value });
        return value;
      }
    }
  } catch {
    // Fallback to Photon reverse
  } finally {
    clearTimeout(timer);
  }

  const pCtrl = new AbortController();
  const pTimer = setTimeout(() => pCtrl.abort(), 2500);
  try {
    const phRes = await fetch(
      `${PHOTON_REVERSE_URL}?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`,
      { headers: { "User-Agent": USER_AGENT }, signal: pCtrl.signal },
    );
    if (phRes.ok) {
      const json = (await phRes.json()) as {
        features?: Array<{ properties?: Record<string, string | undefined> }>;
      };
      const p = json.features?.[0]?.properties;
      if (p) {
        const specificName = p["name"] ?? p["street"] ?? "";
        const locality =
          [p["district"] ?? p["suburb"] ?? p["locality"], p["city"]].filter(Boolean).join(", ") ||
          p["state"] ||
          "";
        const addressStr = [p["name"], p["street"], p["district"], p["city"], p["state"]]
          .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
          .join(", ");
        const value = {
          ...(specificName ? { name: specificName } : {}),
          ...(locality ? { locality } : {}),
          ...(addressStr ? { address: addressStr } : {}),
        };
        REVERSE_CACHE.set(key, { expiresAt: Date.now() + 30 * 60_000, value });
        return value;
      }
    }
  } catch {
    // Ignore reverse geocode failure
  } finally {
    clearTimeout(pTimer);
  }

  REVERSE_CACHE.set(key, { expiresAt: Date.now() + 5 * 60_000, value: null });
  return null;
}

export const searchOsmBuildings = createServerFn({ method: "GET" })
  .validator(
    z.object({
      query: z.string().trim().min(2).max(120),
    }),
  )
  .handler(async ({ data }): Promise<Building[]> => {
    const q = data.query;
    const nomUrl =
      `${NOMINATIM_URL}?q=${encodeURIComponent(q)}` +
      `&format=json&polygon_geojson=1&addressdetails=1&countrycodes=in&limit=10`;

    const photonUrl =
      `${PHOTON_URL}?q=${encodeURIComponent(q)}` +
      `&bbox=${INDIA_BOUNDS.west},${INDIA_BOUNDS.south},${INDIA_BOUNDS.east},${INDIA_BOUNDS.north}&limit=10`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    // Use Nominatim + Photon for India-wide text search (avoids global Overpass regex timeouts)
    const [nomItems, photonFeatures] = await Promise.all([
      fetch(nomUrl, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      })
        .then((r) => (r.ok ? (r.json() as Promise<NominatimItem[]>) : []))
        .catch(() => [] as NominatimItem[]),
      fetch(photonUrl, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) return [] as PhotonFeature[];
          const payload = (await r.json()) as { features?: PhotonFeature[] };
          return Array.isArray(payload.features) ? payload.features : [];
        })
        .catch(() => [] as PhotonFeature[]),
    ]).finally(() => clearTimeout(timer));

    const results: Building[] = [];
    const seen = new Set<string>();
    const pointCandidates: Array<{ lat: number; lng: number; name?: string; address?: string }> =
      [];

    // 1. Nominatim polygons & point POIs anywhere inside India
    for (const item of nomItems) {
      if (!item.osm_id) continue;
      if (item.class === "boundary" && item.type === "administrative") continue;

      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!isInsideIndia(lat, lng)) continue;

      const ring = extractGeoJsonRing(item.geojson);
      if (ring && ring.length >= 3) {
        const footprint = polygonAreaM2(ring);
        if (footprint >= MIN_OSM_FOOTPRINT_M2 && footprint <= 60000) {
          const tags: Record<string, string> = {
            name:
              item.name || item.address?.["building"] || item.address?.["shop"] || "Solar Building",
            building: item.type ?? "yes",
            ...(item.class ? { [item.class]: item.type ?? "yes" } : {}),
          };
          const type = classifyOsmType(tags);
          const locality =
            item.address?.["suburb"] ||
            item.address?.["neighbourhood"] ||
            item.address?.["city"] ||
            item.address?.["town"] ||
            item.address?.["road"] ||
            "India";
          const id = `osm-${item.osm_id}`;
          if (!seen.has(id)) {
            seen.add(id);
            results.push({
              id,
              osmId: item.osm_id,
              name: tags["name"]!,
              locality,
              localityMr: translateLocalityMr(locality),
              address: item.display_name ?? `${locality}, India`,
              lat,
              lng,
              type,
              footprint,
              suitability: estimateSuitability(footprint, ring.length),
              bill: estimateBaselineBill(type, footprint, type === "residential" ? 1 : 3),
              polygon: ring,
              isLiveOsm: true,
            });
          }
          continue;
        }
      }

      pointCandidates.push({
        lat,
        lng,
        ...(item.name ? { name: item.name } : {}),
        ...(item.display_name ? { address: item.display_name } : {}),
      });
    }

    // 2. Photon OSM geocoder POIs anywhere inside India
    for (const feat of photonFeatures) {
      const coords = feat.geometry?.coordinates;
      const p = feat.properties;
      if (!coords || coords.length < 2 || !p?.name) continue;
      const [lng, lat] = coords;
      const addr = [p.name, p.street, p.district ?? p.locality, p.city].filter(Boolean).join(", ");
      if (!isInsideIndia(lat, lng)) continue;
      pointCandidates.push({ lat, lng, name: p.name, address: addr });
    }

    // Snap top point candidates to real OSM building footprints (up to 4 extra snaps)
    for (const pt of pointCandidates.slice(0, 4)) {
      if (results.length >= 8) break;
      const snapped = await snapPointToBuilding(pt.lat, pt.lng, 65, pt.name, pt.address);
      if (snapped && !seen.has(snapped.id)) {
        seen.add(snapped.id);
        results.push(snapped);
      }
    }

    return results.slice(0, 8);
  });

export const fetchOsmBuildingsInBounds = createServerFn({ method: "GET" })
  .validator(
    z.object({
      south: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
      west: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
      north: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
      east: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
    }),
  )
  .handler(async ({ data }): Promise<Building[]> => {
    const s = Math.max(INDIA_BOUNDS.south, data.south);
    const w = Math.max(INDIA_BOUNDS.west, data.west);
    const n = Math.min(INDIA_BOUNDS.north, data.north);
    const e = Math.min(INDIA_BOUNDS.east, data.east);
    if (n <= s || e <= w) return [];

    // Keep box focused around center if viewport is too wide
    const latSpan = n - s;
    const lngSpan = e - w;
    const cLat = (s + n) / 2;
    const cLng = (w + e) / 2;
    const halfLat = Math.min(latSpan / 2, 0.008);
    const halfLng = Math.min(lngSpan / 2, 0.008);

    const bbox = `${(cLat - halfLat).toFixed(5)},${(cLng - halfLng).toFixed(5)},${(cLat + halfLat).toFixed(5)},${(cLng + halfLng).toFixed(5)}`;
    const cacheKey = `${(cLat - halfLat).toFixed(3)},${(cLng - halfLng).toFixed(3)},${(cLat + halfLat).toFixed(3)},${(cLng + halfLng).toFixed(3)}`;
    const cached = getCachedBounds(cacheKey);
    if (cached) return cached;

    let elements = await queryOverpass(
      `[out:json][timeout:10];way["building"](${bbox});out geom 140;`,
    );

    if (elements.length === 0) {
      const coreHalfLat = Math.min(halfLat, 0.0028);
      const coreHalfLng = Math.min(halfLng, 0.0028);
      elements = await fetchOsmCoreBuildings(
        cLat - coreHalfLat,
        cLng - coreHalfLng,
        cLat + coreHalfLat,
        cLng + coreHalfLng,
      );
    }

    const parsed = elements
      .map(overpassElementToBuilding)
      .filter((b): b is Building => b !== null && isInsideIndia(b.lat, b.lng));

    // Sort by distance to viewport center so small houses aren't crowded out by giant roofs
    parsed.sort((a, z) => {
      const da = (a.lat - cLat) * (a.lat - cLat) + (a.lng - cLng) * (a.lng - cLng);
      const dz = (z.lat - cLat) * (z.lat - cLat) + (z.lng - cLng) * (z.lng - cLng);
      return da - dz;
    });

    const sliced = parsed.slice(0, 120);
    if (sliced.length > 0) setCachedBounds(cacheKey, sliced);
    return sliced;
  });

export const lookupOsmBuildingAtPoint = createServerFn({ method: "GET" })
  .validator(
    z.object({
      lat: z.number().min(INDIA_BOUNDS.south).max(INDIA_BOUNDS.north),
      lng: z.number().min(INDIA_BOUNDS.west).max(INDIA_BOUNDS.east),
      preferredName: z.string().trim().max(160).optional(),
      preferredAddress: z.string().trim().max(240).optional(),
      strict: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }): Promise<Building | null> => {
    if (!isInsideIndia(data.lat, data.lng)) return null;

    const radiusM = data.strict ? 24 : 65;
    const ptKey = `${data.lat.toFixed(5)},${data.lng.toFixed(5)},${radiusM}`;
    const cached = getCachedPoint(ptKey);
    if (cached !== undefined) {
      if (
        cached &&
        data.preferredName &&
        (cached.name.startsWith("Solar Roof #") || cached.name.startsWith("Thane Roof #"))
      ) {
        return {
          ...cached,
          name: data.preferredName,
          ...(data.preferredAddress ? { address: data.preferredAddress } : {}),
        };
      }
      return cached;
    }

    const best = await snapPointToBuilding(
      data.lat,
      data.lng,
      radiusM,
      data.preferredName,
      data.preferredAddress,
    );
    setCachedPoint(ptKey, best);
    return best;
  });
