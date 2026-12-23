import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  THANE_BOUNDS,
  estimateBaselineBill,
  estimateSuitability,
  isInsideThaneCity,
  polygonAreaM2,
  polygonCentroid,
  type Building,
  type BuildingType,
} from "./solar";

const OVERPASS_URL = "https://overpass.openstreetmap.fr/api/interpreter";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const PHOTON_URL = "https://photon.komoot.io/api/";
const USER_AGENT = "SunRoofThane/1.0 (https://sunroof-thane.local)";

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

function escapeOverpassRegex(input: string): string {
  return input.replace(/[\\^$.*+?()[\]{}|"]/g, "\\$&");
}

async function snapPointToBuilding(
  lat: number,
  lng: number,
  radiusM = 65,
  preferredName?: string,
  preferredAddress?: string,
): Promise<Building | null> {
  const nearby = await queryOverpass(
    `[out:json][timeout:9];(way["building"](around:${radiusM},${lat.toFixed(6)},${lng.toFixed(6)});relation["building"](around:${radiusM},${lat.toFixed(6)},${lng.toFixed(6)}););out geom 10;`,
  );
  const parsed = nearby
    .map(overpassElementToBuilding)
    .filter((b): b is Building => b !== null && isInsideThaneCity(b.lat, b.lng, b.address));

  if (parsed.length === 0) return null;

  const exact = parsed.find((b) => b.polygon && pointInPolygon(lat, lng, b.polygon));
  const best =
    exact ??
    parsed.sort(
      (a, z) => Math.hypot(a.lat - lat, a.lng - lng) - Math.hypot(z.lat - lat, z.lng - lng),
    )[0] ??
    null;

  if (!best) return null;
  if (preferredName && best.name.startsWith("Thane Roof #")) {
    best.name = preferredName;
  }
  if (preferredAddress && best.address === "Thane, Maharashtra") {
    best.address = preferredAddress;
  }
  return best;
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
      `${NOMINATIM_URL}?q=${encodeURIComponent(q.toLowerCase().includes("thane") ? q : `${q}, Thane, Maharashtra`)}` +
      `&format=json&polygon_geojson=1&addressdetails=1&limit=10` +
      `&viewbox=${THANE_BOUNDS.west},${THANE_BOUNDS.north},${THANE_BOUNDS.east},${THANE_BOUNDS.south}&bounded=1`;

    const photonUrl =
      `${PHOTON_URL}?q=${encodeURIComponent(q.toLowerCase().includes("thane") ? q : `${q} Thane`)}` +
      `&lat=19.2183&lon=72.9781` +
      `&bbox=${THANE_BOUNDS.west},${THANE_BOUNDS.south},${THANE_BOUNDS.east},${THANE_BOUNDS.north}&limit=10`;

    const safeRegex = escapeOverpassRegex(q);
    const overpassQuery =
      `[out:json][timeout:9];` +
      `(way["name"~"${safeRegex}",i]["building"](${THANE_BOUNDS.south},${THANE_BOUNDS.west},${THANE_BOUNDS.north},${THANE_BOUNDS.east});` +
      `node["name"~"${safeRegex}",i](${THANE_BOUNDS.south},${THANE_BOUNDS.west},${THANE_BOUNDS.north},${THANE_BOUNDS.east}););out geom 10;`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    const [nomItems, photonFeatures, overpassItems] = await Promise.all([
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
      queryOverpass(overpassQuery),
    ]).finally(() => clearTimeout(timer));

    const results: Building[] = [];
    const seen = new Set<string>();
    const pointCandidates: Array<{ lat: number; lng: number; name?: string; address?: string }> =
      [];

    // 1. Overpass direct building polygons matching the query name inside Thane
    for (const el of overpassItems) {
      if (el.geometry && el.geometry.length >= 3) {
        const b = overpassElementToBuilding(el);
        if (b && isInsideThaneCity(b.lat, b.lng, b.address) && !seen.has(b.id)) {
          seen.add(b.id);
          results.push(b);
        }
      } else {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        const name = el.tags?.["name"];
        if (lat != null && lng != null && name && isInsideThaneCity(lat, lng)) {
          pointCandidates.push({ lat, lng, name });
        }
      }
    }

    // 2. Nominatim polygons & point POIs strictly inside Thane city
    for (const item of nomItems) {
      if (!item.osm_id) continue;
      if (item.class === "boundary" && item.type === "administrative") continue;

      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!isInsideThaneCity(lat, lng, item.display_name)) continue;

      const ring = extractGeoJsonRing(item.geojson);
      if (ring && ring.length >= 3) {
        const footprint = polygonAreaM2(ring);
        if (footprint >= MIN_OSM_FOOTPRINT_M2 && footprint <= 60000) {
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

      pointCandidates.push({
        lat,
        lng,
        ...(item.name ? { name: item.name } : {}),
        ...(item.display_name ? { address: item.display_name } : {}),
      });
    }

    // 3. Photon OSM geocoder POIs strictly inside Thane city
    for (const feat of photonFeatures) {
      const coords = feat.geometry?.coordinates;
      const p = feat.properties;
      if (!coords || coords.length < 2 || !p?.name) continue;
      const [lng, lat] = coords;
      const addr = [p.name, p.street, p.district ?? p.locality, p.city].filter(Boolean).join(", ");
      if (!isInsideThaneCity(lat, lng, addr)) continue;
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
      `[out:json][timeout:12];way["building"](${bbox});out geom 140;`,
    );

    const parsed = elements
      .map(overpassElementToBuilding)
      .filter((b): b is Building => b !== null && isInsideThaneCity(b.lat, b.lng, b.address));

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
      lat: z.number().min(THANE_BOUNDS.south).max(THANE_BOUNDS.north),
      lng: z.number().min(THANE_BOUNDS.west).max(THANE_BOUNDS.east),
      preferredName: z.string().trim().max(160).optional(),
      preferredAddress: z.string().trim().max(240).optional(),
    }),
  )
  .handler(async ({ data }): Promise<Building | null> => {
    if (!isInsideThaneCity(data.lat, data.lng, data.preferredAddress)) return null;

    const ptKey = `${data.lat.toFixed(4)},${data.lng.toFixed(4)}`;
    const cached = getCachedPoint(ptKey);
    if (cached !== undefined) {
      if (cached && data.preferredName && cached.name.startsWith("Thane Roof #")) {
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
      65,
      data.preferredName,
      data.preferredAddress,
    );
    setCachedPoint(ptKey, best);
    return best;
  });
