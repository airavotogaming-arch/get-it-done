import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  estimateBaselineBill,
  estimateSuitability,
  polygonAreaM2,
  polygonCentroid,
  type Building,
  type BuildingType,
} from "./solar";

const OVERPASS_URL = "https://overpass.openstreetmap.fr/api/interpreter";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "SunRoofThane/1.0 (https://sunroof-thane.local)";

// Thane bounding box guard
const THANE_BOUNDS = {
  south: 19.14,
  west: 72.92,
  north: 19.31,
  east: 73.04,
};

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
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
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
  if (!el.geometry || el.geometry.length < 3) return null;
  const tags = el.tags ?? {};
  const polygon = cleanRing(
    el.geometry.map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6)] as [number, number]),
  );
  if (polygon.length < 3) return null;

  const footprint = polygonAreaM2(polygon);
  if (footprint < 45 || footprint > 60000) return null;

  const [lat, lng] = polygonCentroid(polygon);
  const type = classifyOsmType(tags);
  const levelsNum = Number(tags["building:levels"]);
  const levels = Number.isFinite(levelsNum) && levelsNum > 0 ? levelsNum : undefined;

  const street = tags["addr:street"] ?? "";
  const suburb = tags["addr:suburb"] ?? tags["addr:neighbourhood"] ?? (street || "Thane");
  const name =
    tags["name"] ??
    tags["addr:housename"] ??
    (street ? `${street} Building` : `Thane Roof #${el.id}`);

  const addrParts = [
    tags["addr:housenumber"],
    tags["addr:housename"] && tags["addr:housename"] !== name ? tags["addr:housename"] : undefined,
    street,
    tags["addr:suburb"],
    tags["addr:city"] ?? "Thane",
    tags["addr:postcode"],
  ].filter(Boolean);

  const address =
    tags["addr:full"] ?? (addrParts.length > 0 ? addrParts.join(", ") : "Thane, Maharashtra");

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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);
  try {
    const res = await fetch(OVERPASS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { elements?: OverpassElement[] };
    return Array.isArray(data.elements) ? data.elements : [];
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

export const searchOsmBuildings = createServerFn({ method: "GET" })
  .validator(
    z.object({
      query: z.string().trim().min(2).max(120),
    }),
  )
  .handler(async ({ data }): Promise<Building[]> => {
    const q = data.query;
    const url =
      `${NOMINATIM_URL}?q=${encodeURIComponent(`${q}, Thane, Maharashtra`)}` +
      `&format=json&polygon_geojson=1&addressdetails=1&limit=8` +
      `&viewbox=${THANE_BOUNDS.west},${THANE_BOUNDS.north},${THANE_BOUNDS.east},${THANE_BOUNDS.south}&bounded=1`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    let items: NominatimItem[] = [];
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      });
      if (res.ok) {
        items = (await res.json()) as NominatimItem[];
      }
    } catch {
      items = [];
    } finally {
      clearTimeout(timer);
    }

    const results: Building[] = [];
    const seen = new Set<string>();

    for (const item of items) {
      if (!item.osm_id) continue;
      // Skip giant city/suburb administrative boundaries
      if (item.class === "boundary" || item.class === "place") continue;

      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const ring = extractGeoJsonRing(item.geojson);
      if (ring && ring.length >= 3) {
        const footprint = polygonAreaM2(ring);
        if (footprint >= 45 && footprint <= 60000) {
          const tags: Record<string, string> = {
            name:
              item.name || item.address?.["building"] || item.address?.["shop"] || "Thane Building",
            building: item.type ?? "yes",
            ...(item.class ? { [item.class]: item.type ?? "yes" } : {}),
          };
          const type = classifyOsmType(tags);
          const locality =
            item.address?.["suburb"] ||
            item.address?.["neighbourhood"] ||
            item.address?.["road"] ||
            "Thane";
          const id = `osm-${item.osm_id}`;
          if (!seen.has(id)) {
            seen.add(id);
            results.push({
              id,
              osmId: item.osm_id,
              name: tags["name"]!,
              locality,
              localityMr: translateLocalityMr(locality),
              address: item.display_name ?? `${locality}, Thane, Maharashtra`,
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

      // If Nominatim returned a point (e.g. a shop/clinic inside a building), snap to nearby Overpass building
      const nearby = await queryOverpass(
        `[out:json][timeout:8];way["building"](around:40,${lat},${lng});out geom 3;`,
      );
      for (const el of nearby) {
        const parsed = overpassElementToBuilding(el);
        if (!parsed) continue;
        if (item.name && parsed.name.startsWith("Thane Roof #")) {
          parsed.name = item.name;
        }
        if (!seen.has(parsed.id)) {
          seen.add(parsed.id);
          results.push(parsed);
        }
        break;
      }
    }

    return results;
  });

export const fetchOsmBuildingsInBounds = createServerFn({ method: "GET" })
  .validator(
    z.object({
      south: z.number().min(THANE_BOUNDS.south).max(THANE_BOUNDS.north),
      west: z.number().min(THANE_BOUNDS.west).max(THANE_BOUNDS.east),
      north: z.number().min(THANE_BOUNDS.south).max(THANE_BOUNDS.north),
      east: z.number().min(THANE_BOUNDS.west).max(THANE_BOUNDS.east),
    }),
  )
  .handler(async ({ data }): Promise<Building[]> => {
    const s = Math.max(THANE_BOUNDS.south, data.south);
    const w = Math.max(THANE_BOUNDS.west, data.west);
    const n = Math.min(THANE_BOUNDS.north, data.north);
    const e = Math.min(THANE_BOUNDS.east, data.east);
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

    const elements = await queryOverpass(
      `[out:json][timeout:12];way["building"](${bbox});out geom 45;`,
    );

    const parsed = elements.map(overpassElementToBuilding).filter((b): b is Building => b !== null);

    // Prioritize named buildings and larger roofs
    parsed.sort((a, z) => {
      const aNamed = a.name.startsWith("Thane Roof #") ? 0 : 1;
      const zNamed = z.name.startsWith("Thane Roof #") ? 0 : 1;
      if (aNamed !== zNamed) return zNamed - aNamed;
      return z.footprint - a.footprint;
    });

    const sliced = parsed.slice(0, 40);
    if (sliced.length > 0) setCachedBounds(cacheKey, sliced);
    return sliced;
  });

export const lookupOsmBuildingAtPoint = createServerFn({ method: "GET" })
  .validator(
    z.object({
      lat: z.number().min(THANE_BOUNDS.south).max(THANE_BOUNDS.north),
      lng: z.number().min(THANE_BOUNDS.west).max(THANE_BOUNDS.east),
    }),
  )
  .handler(async ({ data }): Promise<Building | null> => {
    const ptKey = `${data.lat.toFixed(4)},${data.lng.toFixed(4)}`;
    const cached = getCachedPoint(ptKey);
    if (cached !== undefined) return cached;

    const elements = await queryOverpass(
      `[out:json][timeout:10];way["building"](around:35,${data.lat.toFixed(6)},${data.lng.toFixed(6)});out geom 8;`,
    );
    const buildings = elements
      .map(overpassElementToBuilding)
      .filter((b): b is Building => b !== null);

    if (buildings.length === 0) {
      setCachedPoint(ptKey, null);
      return null;
    }

    // Prefer a polygon that contains the clicked coordinate
    const exact = buildings.find((b) => b.polygon && pointInPolygon(data.lat, data.lng, b.polygon));
    if (exact) {
      setCachedPoint(ptKey, exact);
      return exact;
    }

    // Otherwise nearest centroid
    buildings.sort((a, z) => {
      const da = Math.hypot(a.lat - data.lat, a.lng - data.lng);
      const dz = Math.hypot(z.lat - data.lat, z.lng - data.lng);
      return da - dz;
    });
    const best = buildings[0] ?? null;
    setCachedPoint(ptKey, best);
    return best;
  });
