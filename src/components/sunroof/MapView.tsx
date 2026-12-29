import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import {
  APILoadingStatus,
  ColorScheme,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import {
  estimatedHeightFor,
  footprintPolygon,
  triangulatePolygonXY,
  type Building,
} from "@/lib/solar";
import { BrandLogo } from "./BrandLogo";

export const THANE_CENTER: google.maps.LatLngLiteral = { lat: 19.2024, lng: 72.9642 };

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface MapController {
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  getBounds: () => MapBounds | null;
  resize: () => void;
}

interface Props {
  buildings: Building[];
  analyzed: Set<string>;
  selectedId: string | null;
  selectedPanelCount?: number | undefined;
  mapType: "satellite" | "hybrid" | "roadmap";
  is3d: boolean;
  heading: number;
  showFlux: boolean;
  showFocus: boolean;
  showMask: boolean;
  showPanels: boolean;
  fluxIntensity: number;
  missingKeyLabel: string;
  loadErrorLabel: string;
  refererErrorLabel: string;
  loadingMapLabel: string;
  loadingSlowLabel: string;
  retryLabel: string;
  hasApiKey: boolean;
  onSelect: (id: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onUpdatePolygon?: (id: string, polygon: [number, number][]) => void;
  onReady: (controller: MapController) => void;
  panelPolygons?: [number, number][][] | undefined;
  colorScheme?: "dark" | "light" | undefined;
  drawMode?: boolean | undefined;
  drawPoints?: [number, number][] | undefined;
  editCornersMode?: boolean | undefined;
}

interface CallbackProps {
  is3d: boolean;
  heading: number;
  onMapClick: ((lat: number, lng: number) => void) | undefined;
  onReady: (controller: MapController) => void;
  onTilesLoaded: () => void;
}

type Rgba = [number, number, number, number];

function zoomForFootprint(footprintM2: number): number {
  if (footprintM2 >= 8000) return 18;
  if (footprintM2 >= 1800) return 18.6;
  if (footprintM2 >= 500) return 19.6;
  return 20.3;
}

function focusHalfBoxMeters(footprintM2: number): number {
  return Math.max(34, Math.min(160, Math.sqrt(Math.max(50, footprintM2)) * 2.3));
}

function isVectorMap(map: google.maps.Map): boolean {
  if (typeof map.getRenderingType !== "function") return false;
  const vectorType = google.maps.RenderingType?.VECTOR ?? "VECTOR";
  return map.getRenderingType() === vectorType;
}

function MapBridge({ is3d, heading, onReady, onMapClick, onTilesLoaded }: CallbackProps) {
  const map = useMap();
  const readyRef = useRef(onReady);
  const clickRef = useRef(onMapClick);
  const tilesRef = useRef(onTilesLoaded);
  const cameraRef = useRef({ is3d, heading });
  readyRef.current = onReady;
  clickRef.current = onMapClick;
  tilesRef.current = onTilesLoaded;
  cameraRef.current = { is3d, heading };

  useEffect(() => {
    if (!map) return;
    readyRef.current({
      flyTo: (lat, lng, zoom) => {
        map.moveCamera({
          center: { lat, lng },
          zoom: zoom ?? 19,
          tilt: cameraRef.current.is3d ? 45 : 0,
          heading: cameraRef.current.heading,
        });
      },
      zoomIn: () => {
        const zoom = map.getZoom();
        if (typeof zoom === "number") map.setZoom(zoom + 1);
      },
      zoomOut: () => {
        const zoom = map.getZoom();
        if (typeof zoom === "number") map.setZoom(zoom - 1);
      },
      getBounds: () => {
        const bounds = map.getBounds();
        if (!bounds) return null;
        const northEast = bounds.getNorthEast();
        const southWest = bounds.getSouthWest();
        return {
          south: southWest.lat(),
          west: southWest.lng(),
          north: northEast.lat(),
          east: northEast.lng(),
        };
      },
      resize: () => {
        const g = (
          window as unknown as {
            google?: { maps?: { event?: { trigger?: (inst: unknown, ev: string) => void } } };
          }
        ).google;
        g?.maps?.event?.trigger?.(map, "resize");
      },
    });

    const clickListener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      const point = event.latLng;
      if (point) clickRef.current?.(point.lat(), point.lng());
    });
    const tilesListener = map.addListener("tilesloaded", () => {
      tilesRef.current();
    });
    const idleListener = map.addListener("idle", () => {
      tilesRef.current();
    });
    return () => {
      clickListener.remove();
      tilesListener.remove();
      idleListener.remove();
    };
  }, [map]);

  useEffect(() => {
    if (!map) return;
    map.moveCamera({
      tilt: is3d ? 45 : 0,
      heading,
    });
  }, [map, is3d, heading]);

  return null;
}

function worldPoint(lat: number, lng: number, zoom: number) {
  const scale = 256 * 2 ** zoom;
  const sinLatitude = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * Math.PI)) * scale,
  };
}

function markerContent(
  building: Building,
  selected: boolean,
  done: boolean,
  selectedPanelCount?: number,
) {
  const container = document.createElement("div");
  container.className = "sr-google-marker-content";
  const marker = document.createElement("span");
  marker.className = `sr-marker${done ? " sr-marker-done" : ""}${selected ? " sr-marker-selected" : ""}`;
  marker.style.setProperty(
    "--progress",
    `${done ? Math.max(0, Math.min(100, building.suitability)) * 3.6 : 0}deg`,
  );
  marker.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${selected ? 13 : 18}" height="${selected ? 13 : 18}" viewBox="0 0 24 24" fill="none" stroke="${selected ? "#0a0b0a" : "#d4f56a"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></svg>`;
  container.append(marker);

  if (selected) {
    const label = document.createElement("span");
    label.className = "sr-roof-label";
    label.textContent =
      selectedPanelCount !== undefined
        ? `${building.footprint.toFixed(0)} m² · ${selectedPanelCount}p`
        : `${building.footprint.toFixed(0)} m² roof`;
    container.append(label);
  }
  return container;
}

const GOOGLE_MAPS_MAP_ID = (import.meta.env["VITE_GOOGLE_MAPS_MAP_ID"] ?? "").trim();

interface MapPinHandle {
  attach: (m: google.maps.Map | null) => void;
}

function createOverlayPin(opts: {
  lat: number;
  lng: number;
  title: string;
  content: HTMLElement;
  zIndex: number;
  onClick: () => void;
}): MapPinHandle {
  let wrapper: HTMLButtonElement | null = null;

  class HtmlPinOverlay extends google.maps.OverlayView {
    override onAdd() {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = opts.title;
      btn.setAttribute("aria-label", opts.title);
      btn.style.position = "absolute";
      btn.style.transform = "translate(-50%, -50%)";
      btn.style.background = "transparent";
      btn.style.border = "0";
      btn.style.padding = "0";
      btn.style.margin = "0";
      btn.style.cursor = "pointer";
      btn.style.zIndex = String(opts.zIndex);
      btn.append(opts.content);
      btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
      btn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opts.onClick();
      });
      wrapper = btn;
      this.getPanes()?.overlayMouseTarget.append(btn);
    }

    override draw() {
      if (!wrapper) return;
      const proj = this.getProjection();
      if (!proj) return;
      const point = proj.fromLatLngToDivPixel(new google.maps.LatLng(opts.lat, opts.lng));
      if (!point) return;
      wrapper.style.left = `${point.x}px`;
      wrapper.style.top = `${point.y}px`;
    }

    override onRemove() {
      wrapper?.remove();
      wrapper = null;
    }
  }

  const overlay = new HtmlPinOverlay();
  return {
    attach: (m) => {
      try {
        overlay.setMap(m);
      } catch {
        // Ignore teardown errors when Google Maps tears down the container early
      }
    },
  };
}

function createPinHandle(
  map: google.maps.Map,
  opts: {
    lat: number;
    lng: number;
    title: string;
    content: HTMLElement;
    zIndex: number;
    onClick: () => void;
  },
): MapPinHandle {
  const canUseAdvanced =
    Boolean(GOOGLE_MAPS_MAP_ID) &&
    Boolean(map.get("mapId")) &&
    typeof google.maps.marker?.AdvancedMarkerElement === "function";

  if (canUseAdvanced) {
    try {
      const marker = new google.maps.marker.AdvancedMarkerElement({
        position: { lat: opts.lat, lng: opts.lng },
        title: opts.title,
        content: opts.content,
        anchorLeft: "-50%",
        anchorTop: "-50%",
        zIndex: opts.zIndex,
      });
      marker.addEventListener("gmp-click", opts.onClick);
      return {
        attach: (m) => {
          try {
            marker.map = m;
          } catch {
            // Ignore Google Maps AdvancedMarkerElement detach crash during unmount/auth failure
          }
        },
      };
    } catch {
      // Fall back to OverlayView pin if AdvancedMarkerElement fails at runtime
    }
  }

  return createOverlayPin(opts);
}

function createGoogleMarker(
  map: google.maps.Map,
  building: Building,
  selected: boolean,
  done: boolean,
  onSelect: (id: string) => void,
  selectedPanelCount?: number,
): MapPinHandle {
  // Position the selected pill above the roof's northernmost edge so it never covers small roofs or drag handles.
  let lat = building.lat;
  const lng = building.lng;
  if (selected && building.polygon && building.polygon.length >= 3) {
    let maxLat = -Infinity;
    for (const [pLat] of building.polygon) {
      if (pLat > maxLat) maxLat = pLat;
    }
    if (Number.isFinite(maxLat)) lat = maxLat;
  }
  return createPinHandle(map, {
    lat,
    lng,
    title: building.name,
    content: markerContent(building, selected, done, selectedPanelCount),
    zIndex: selected ? 1000 : done ? 200 : 100,
    onClick: () => onSelect(building.id),
  });
}

interface OverlayGeometrySnapshot {
  buildings: Building[];
  selectedId: string | null;
  is3d: boolean;
  showFlux: boolean;
  showFocus: boolean;
  showMask: boolean;
  showPanels: boolean;
  fluxIntensity: number;
  panelPolygons?: [number, number][][] | undefined;
}

function toLocalEnu(
  lat: number,
  lng: number,
  anchorLat: number,
  anchorLng: number,
): [number, number] {
  const mLat = 111320;
  const mLng = 111320 * Math.cos((anchorLat * Math.PI) / 180);
  return [(lng - anchorLng) * mLng, (lat - anchorLat) * mLat];
}

function fromLocalEnu(
  x: number,
  y: number,
  anchorLat: number,
  anchorLng: number,
): google.maps.LatLngLiteral {
  const mLat = 111320;
  const mLng = 111320 * Math.cos((anchorLat * Math.PI) / 180);
  return {
    lat: anchorLat + y / mLat,
    lng: anchorLng + x / mLng,
  };
}

/** Sutherland-Hodgman polygon clip against axis-aligned square [-halfM, +halfM]. */
function clipPolygonToSquare(poly: [number, number][], halfM: number): [number, number][] {
  if (poly.length < 3) return [];
  const edges: Array<{
    inside: (p: [number, number]) => boolean;
    intersect: (a: [number, number], b: [number, number]) => [number, number];
  }> = [
    {
      inside: (p) => p[0] >= -halfM,
      intersect: ([ax, ay], [bx, by]) => {
        const t = (-halfM - ax) / (bx - ax || 1e-9);
        return [-halfM, ay + t * (by - ay)];
      },
    },
    {
      inside: (p) => p[0] <= halfM,
      intersect: ([ax, ay], [bx, by]) => {
        const t = (halfM - ax) / (bx - ax || 1e-9);
        return [halfM, ay + t * (by - ay)];
      },
    },
    {
      inside: (p) => p[1] >= -halfM,
      intersect: ([ax, ay], [bx, by]) => {
        const t = (-halfM - ay) / (by - ay || 1e-9);
        return [ax + t * (bx - ax), -halfM];
      },
    },
    {
      inside: (p) => p[1] <= halfM,
      intersect: ([ax, ay], [bx, by]) => {
        const t = (halfM - ay) / (by - ay || 1e-9);
        return [ax + t * (bx - ax), halfM];
      },
    },
  ];

  let out = poly;
  for (const edge of edges) {
    if (out.length === 0) break;
    const input = out;
    out = [];
    let s = input[input.length - 1]!;
    for (const e of input) {
      if (edge.inside(e)) {
        if (!edge.inside(s)) out.push(edge.intersect(s, e));
        out.push(e);
      } else if (edge.inside(s)) {
        out.push(edge.intersect(s, e));
      }
      s = e;
    }
  }
  return out;
}

function pushColoredVert(buf: number[], x: number, y: number, z: number, c: Rgba) {
  buf.push(x, y, z, c[0], c[1], c[2], c[3]);
}

function pushColoredQuad(
  buf: number[],
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  z: number,
  c: Rgba,
) {
  pushColoredVert(buf, p0[0], p0[1], z, c);
  pushColoredVert(buf, p1[0], p1[1], z, c);
  pushColoredVert(buf, p2[0], p2[1], z, c);
  pushColoredVert(buf, p0[0], p0[1], z, c);
  pushColoredVert(buf, p2[0], p2[1], z, c);
  pushColoredVert(buf, p3[0], p3[1], z, c);
}

function pushColoredLine(
  buf: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  c: Rgba,
) {
  pushColoredVert(buf, ax, ay, az, c);
  pushColoredVert(buf, bx, by, bz, c);
}

/** Keep roof geometry on one side of a horizontal line (y <= maxY, local metres). */
function clipPolygonBelowY(poly: [number, number][], maxY: number): [number, number][] {
  const out: [number, number][] = [];
  if (poly.length < 3) return out;
  let s = poly[poly.length - 1]!;
  for (const e of poly) {
    const eIn = e[1] <= maxY;
    const sIn = s[1] <= maxY;
    if (eIn !== sIn) {
      const t = (maxY - s[1]) / (e[1] - s[1] || 1e-9);
      out.push([s[0] + t * (e[0] - s[0]), maxY]);
    }
    if (eIn) out.push(e);
    s = e;
  }
  return out;
}

/**
 * Sun exposure 0..1 across a roof. It rises evenly from the north edge to the south edge,
 * so it blends smoothly whatever the roof outline is.
 */
function solarFluxFactor(
  _x: number,
  y: number,
  minY: number,
  maxY: number,
  _minX: number,
  _maxX: number,
  intensity: number,
): number {
  const spanY = Math.max(2, maxY - minY);
  const southT = Math.max(0, Math.min(1, 1 - (y - minY) / spanY));
  return (0.2 + 0.8 * southT) * (0.45 + 0.55 * intensity);
}

// Roof colouring across the whole map: the lime accent, stronger on better roofs.
const ROOF_HEX = "#d4f57a";
const FLUX_RGB: [number, number, number] = [0.83, 0.96, 0.48];

/** Fill strength 0.35..0.85 for a roof, from its suitability score (60% and below is weakest). */
function roofFillOpacity(suitability: number): number {
  const t = Math.max(0, Math.min(1, (suitability - 60) / 35));
  return 0.35 + 0.5 * t;
}

const SHADE_RGBA: Rgba = [0.05, 0.07, 0.07, 0.6];
const SUN_ALPHA = 0.78;

/** Shaded roof is a dark veil, and it turns lime as sun exposure rises. */
function solarFluxVertexColor(
  x: number,
  y: number,
  minY: number,
  maxY: number,
  minX: number,
  maxX: number,
  intensity: number,
  _isSelected: boolean,
): Rgba {
  const f = solarFluxFactor(x, y, minY, maxY, minX, maxX, intensity);
  const mix = (a: number, b: number) => a + (b - a) * f;
  return [
    mix(SHADE_RGBA[0], FLUX_RGB[0]),
    mix(SHADE_RGBA[1], FLUX_RGB[1]),
    mix(SHADE_RGBA[2], FLUX_RGB[2]),
    mix(SHADE_RGBA[3], SUN_ALPHA),
  ];
}

function appendExtrudedRoofBuilding(
  fillBuf: number[],
  lineBuf: number[],
  xy: [number, number][],
  roofZ: number,
  wallColor: Rgba,
  edgeColor: Rgba,
  intensity: number,
  isSelected: boolean,
  is3d: boolean,
  drawFlux: boolean,
  flatRoof: Rgba | null = null,
) {
  if (xy.length < 3) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of xy) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // Subtle 3D building mass walls anchored at ground z=0 up to roofZ
  if (is3d && roofZ > 0.4) {
    for (let i = 0; i < xy.length; i += 1) {
      const a = xy[i]!;
      const b = xy[(i + 1) % xy.length]!;
      // Light each wall by the way it faces (sun from the south-west) so the block reads as solid.
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey) || 1;
      const facing = Math.abs((ey / len) * -0.6 + (-ex / len) * -0.8);
      const k = 0.7 + 0.9 * facing;
      const lit: Rgba = [wallColor[0] * k, wallColor[1] * k, wallColor[2] * k, wallColor[3]];
      const base: Rgba = [lit[0] * 0.6, lit[1] * 0.6, lit[2] * 0.6, lit[3]];
      pushColoredVert(fillBuf, a[0], a[1], 0.05, base);
      pushColoredVert(fillBuf, b[0], b[1], 0.05, base);
      pushColoredVert(fillBuf, b[0], b[1], roofZ, lit);

      pushColoredVert(fillBuf, a[0], a[1], 0.05, base);
      pushColoredVert(fillBuf, b[0], b[1], roofZ, lit);
      pushColoredVert(fillBuf, a[0], a[1], roofZ, lit);
    }
  }

  if (flatRoof && !drawFlux) {
    for (const idx of triangulatePolygonXY(xy)) {
      const p = xy[idx];
      if (p) pushColoredVert(fillBuf, p[0], p[1], roofZ + 0.04, flatRoof);
    }
  }

  if (drawFlux) {
    const tris = triangulatePolygonXY(xy);
    for (const idx of tris) {
      const p = xy[idx];
      if (!p) continue;
      const c = solarFluxVertexColor(p[0], p[1], minY, maxY, minX, maxX, intensity, isSelected);
      pushColoredVert(fillBuf, p[0], p[1], roofZ + 0.04, c);
    }
  }

  // Crisp roof structure border on the roof plane
  for (let i = 0; i < xy.length; i += 1) {
    const a = xy[i]!;
    const b = xy[(i + 1) % xy.length]!;
    pushColoredLine(lineBuf, a[0], a[1], roofZ + 0.08, b[0], b[1], roofZ + 0.08, edgeColor);
  }
}

function GoogleMapLayers({
  buildings,
  analyzed,
  selectedId,
  selectedPanelCount,
  is3d,
  heading,
  showFlux,
  showFocus,
  showMask,
  showPanels,
  fluxIntensity,
  panelPolygons,
  onSelect,
  onUpdatePolygon,
  drawMode = false,
  drawPoints,
  editCornersMode = false,
}: Pick<
  Props,
  | "buildings"
  | "analyzed"
  | "selectedId"
  | "selectedPanelCount"
  | "is3d"
  | "heading"
  | "showFlux"
  | "showFocus"
  | "showMask"
  | "showPanels"
  | "fluxIntensity"
  | "panelPolygons"
  | "onSelect"
  | "onUpdatePolygon"
  | "drawMode"
  | "drawPoints"
  | "editCornersMode"
>) {
  const map = useMap();
  const selectRef = useRef(onSelect);
  const updatePolygonRef = useRef(onUpdatePolygon);
  updatePolygonRef.current = onUpdatePolygon;
  const cameraRef = useRef({ is3d, heading });
  const prevSelectedIdRef = useRef<string | null>(null);
  const [webglOverlayActive, setWebglOverlayActive] = useState(false);
  const overlayRef = useRef<google.maps.WebGLOverlayView | null>(null);
  const snapshotRef = useRef<OverlayGeometrySnapshot>({
    buildings,
    selectedId,
    is3d,
    showFlux,
    showFocus,
    showMask,
    showPanels,
    fluxIntensity,
    panelPolygons,
  });

  selectRef.current = onSelect;
  cameraRef.current = { is3d, heading };
  snapshotRef.current = {
    buildings,
    selectedId,
    is3d,
    showFlux,
    showFocus,
    showMask,
    showPanels,
    fluxIntensity,
    panelPolygons,
  };

  // Markers & clustering
  useEffect(() => {
    if (!map) return;
    const markers = buildings
      .filter(
        (building) =>
          building.id === selectedId || analyzed.has(building.id) || !building.isLiveOsm,
      )
      .map((building) => ({
        building,
        selected: building.id === selectedId,
        marker: createGoogleMarker(
          map,
          building,
          building.id === selectedId,
          analyzed.has(building.id),
          (id) => selectRef.current(id),
          building.id === selectedId ? selectedPanelCount : undefined,
        ),
      }));
    const clusterMarkers: MapPinHandle[] = [];

    const updateClusters = () => {
      for (const cluster of clusterMarkers) cluster.attach(null);
      clusterMarkers.length = 0;
      const zoom = map.getZoom() ?? 18;
      const remaining = markers.filter(({ selected }) => !selected);

      while (remaining.length > 0) {
        const seed = remaining.shift();
        if (!seed) continue;
        const seedPoint = worldPoint(seed.building.lat, seed.building.lng, zoom);
        const group = [seed];
        for (let index = remaining.length - 1; index >= 0; index -= 1) {
          const candidate = remaining[index];
          if (!candidate) continue;
          const point = worldPoint(candidate.building.lat, candidate.building.lng, zoom);
          if (Math.hypot(point.x - seedPoint.x, point.y - seedPoint.y) <= 48) {
            group.push(candidate);
            remaining.splice(index, 1);
          }
        }

        if (group.length === 1) {
          group[0]!.marker.attach(map);
          continue;
        }

        for (const item of group) item.marker.attach(null);
        const lat = group.reduce((sum, item) => sum + item.building.lat, 0) / group.length;
        const lng = group.reduce((sum, item) => sum + item.building.lng, 0) / group.length;
        const content = document.createElement("div");
        content.className = "sr-cluster-icon";
        content.innerHTML = `<span>${group.length}</span>`;
        const cluster = createPinHandle(map, {
          lat,
          lng,
          content,
          zIndex: 900,
          title: `${group.length} buildings`,
          onClick: () => {
            map.moveCamera({
              center: { lat, lng },
              zoom: Math.min(18, (map.getZoom() ?? 14) + 2),
              tilt: cameraRef.current.is3d ? 45 : 0,
              heading: cameraRef.current.heading,
            });
          },
        });
        cluster.attach(map);
        clusterMarkers.push(cluster);
      }

      for (const item of markers) {
        if (item.selected) item.marker.attach(map);
      }
    };

    updateClusters();
    const zoomListener = map.addListener("zoom_changed", updateClusters);

    return () => {
      zoomListener.remove();
      for (const cluster of clusterMarkers) cluster.attach(null);
      for (const item of markers) item.marker.attach(null);
    };
  }, [map, buildings, analyzed, selectedId, selectedPanelCount]);

  // Camera focus on selected building while preserving 3D tilt & heading
  useEffect(() => {
    if (!map || !selectedId) return;
    if (prevSelectedIdRef.current === selectedId) return;
    const selected = buildings.find((b) => b.id === selectedId);
    if (!selected) return;
    prevSelectedIdRef.current = selectedId;
    map.moveCamera({
      center: { lat: selected.lat, lng: selected.lng },
      zoom: zoomForFootprint(selected.footprint),
      tilt: cameraRef.current.is3d ? 45 : 0,
      heading: cameraRef.current.heading,
    });
  }, [map, buildings, selectedId]);

  // Attach WebGLOverlayView ONLY when the active map rendering type is VECTOR
  useEffect(() => {
    if (!map || typeof google.maps.WebGLOverlayView !== "function") return;
    let overlay: google.maps.WebGLOverlayView | null = null;
    let program: WebGLProgram | null = null;
    let vbo: WebGLBuffer | null = null;
    let aPosLoc = -1;
    let aColorLoc = -1;
    let uMvpLoc: WebGLUniformLocation | null = null;

    const compileShader = (gl: WebGLRenderingContext, type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const detachOverlay = () => {
      if (overlay) {
        try {
          overlay.setMap(null);
        } catch {
          // Ignore teardown error if map context already lost
        }
        overlay = null;
      }
      overlayRef.current = null;
      program = null;
      vbo = null;
      setWebglOverlayActive(false);
    };

    const attachOverlay = () => {
      if (overlay || !isVectorMap(map)) return;
      try {
        const instance = new google.maps.WebGLOverlayView();
        overlay = instance;
        overlayRef.current = instance;

        instance.onContextRestored = ({ gl }) => {
          const vs = compileShader(
            gl,
            gl.VERTEX_SHADER,
            `uniform mat4 u_mvp;
             attribute vec3 a_pos;
             attribute vec4 a_color;
             varying vec4 v_color;
             void main() {
               v_color = a_color;
               gl_Position = u_mvp * vec4(a_pos, 1.0);
             }`,
          );
          const fs = compileShader(
            gl,
            gl.FRAGMENT_SHADER,
            `precision mediump float;
             varying vec4 v_color;
             void main() { gl_FragColor = v_color; }`,
          );
          if (!vs || !fs) return;
          const prog = gl.createProgram();
          if (!prog) return;
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
          program = prog;
          aPosLoc = gl.getAttribLocation(prog, "a_pos");
          aColorLoc = gl.getAttribLocation(prog, "a_color");
          uMvpLoc = gl.getUniformLocation(prog, "u_mvp");
          vbo = gl.createBuffer();
          setWebglOverlayActive(true);
        };

        instance.onContextLost = () => {
          program = null;
          vbo = null;
          setWebglOverlayActive(false);
        };

        instance.onDraw = ({ gl, transformer }) => {
          if (!program || !vbo || aPosLoc < 0 || aColorLoc < 0 || !uMvpLoc) return;
          const snap = snapshotRef.current;
          const sel =
            snap.buildings.find((b) => b.id === snap.selectedId) ?? snap.buildings[0] ?? null;
          if (!sel) return;

          const mvp = transformer.fromLatLngAltitude({
            lat: sel.lat,
            lng: sel.lng,
            altitude: 0,
          });

          const STRIDE = 7 * 4;
          gl.useProgram(program);
          gl.uniformMatrix4fv(uMvpLoc, false, mvp);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.disable(gl.DEPTH_TEST);
          gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
          gl.enableVertexAttribArray(aPosLoc);
          gl.enableVertexAttribArray(aColorLoc);
          gl.vertexAttribPointer(aPosLoc, 3, gl.FLOAT, false, STRIDE, 0);
          gl.vertexAttribPointer(aColorLoc, 4, gl.FLOAT, false, STRIDE, 3 * 4);

          const flushBuffer = (verts: number[], mode: number) => {
            if (verts.length === 0) return;
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
            gl.drawArrays(mode, 0, verts.length / 7);
          };

          const halfBox = focusHalfBoxMeters(sel.footprint);
          const triVerts: number[] = [];
          const lineVerts: number[] = [];

          if (snap.showFocus) {
            const outer = 3200;
            const blueDim: Rgba = [0.03, 0.04, 0.04, 0.62];
            pushColoredQuad(
              triVerts,
              [-outer, halfBox],
              [outer, halfBox],
              [outer, outer],
              [-outer, outer],
              0.04,
              blueDim,
            );
            pushColoredQuad(
              triVerts,
              [-outer, -outer],
              [outer, -outer],
              [outer, -halfBox],
              [-outer, -halfBox],
              0.04,
              blueDim,
            );
            pushColoredQuad(
              triVerts,
              [-outer, -halfBox],
              [-halfBox, -halfBox],
              [-halfBox, halfBox],
              [-outer, halfBox],
              0.04,
              blueDim,
            );
            pushColoredQuad(
              triVerts,
              [halfBox, -halfBox],
              [outer, -halfBox],
              [outer, halfBox],
              [halfBox, halfBox],
              0.04,
              blueDim,
            );

            const frameOuter: Rgba = [1, 1, 1, 0.5];
            const drawRect = (h: number, z: number, c: Rgba) => {
              pushColoredLine(lineVerts, -h, -h, z, h, -h, z, c);
              pushColoredLine(lineVerts, h, -h, z, h, h, z, c);
              pushColoredLine(lineVerts, h, h, z, -h, h, z, c);
              pushColoredLine(lineVerts, -h, h, z, -h, -h, z, c);
            };
            drawRect(halfBox, 0.8, frameOuter);
          }

          const selectedRoofHeight = (b: Building) => {
            if (!snap.is3d) return 0.3;
            return Math.min(60, Math.max(3, estimatedHeightFor(b)));
          };

          const orderedBuildings = [
            ...snap.buildings.filter((b) => b.id !== snap.selectedId),
            ...(snap.buildings.find((b) => b.id === snap.selectedId)
              ? [snap.buildings.find((b) => b.id === snap.selectedId)!]
              : []),
          ];

          for (const b of orderedBuildings) {
            const isSel = b.id === snap.selectedId;
            if (!isSel && !snap.showFlux) continue;

            const outline = footprintPolygon(b);
            if (outline.length < 3) continue;

            const xy = outline.map(([lat, lng]) => toLocalEnu(lat, lng, sel.lat, sel.lng));

            const roofZ = selectedRoofHeight(b);

            if (snap.is3d) {
              const hShadow = Math.min(26, estimatedHeightFor(b)) * 0.16;
              const shadowXy: [number, number][] = xy.map(([x, y]) => [
                x + hShadow * 0.75,
                y - hShadow * 0.75,
              ]);
              const sTris = triangulatePolygonXY(shadowXy);
              for (const idx of sTris) {
                const p = shadowXy[idx];
                if (p) pushColoredVert(triVerts, p[0], p[1], 0.06, [0, 0, 0, 0.3]);
              }
            }

            const wallColor: Rgba = isSel ? [0.16, 0.18, 0.18, 0.9] : [0.12, 0.13, 0.13, 0.7];
            const edgeColor: Rgba = [FLUX_RGB[0], FLUX_RGB[1], FLUX_RGB[2], isSel ? 0.95 : 0.7];
            const flatRoof: Rgba | null =
              snap.showFlux && !isSel
                ? [FLUX_RGB[0], FLUX_RGB[1], FLUX_RGB[2], roofFillOpacity(b.suitability)]
                : null;

            appendExtrudedRoofBuilding(
              triVerts,
              lineVerts,
              xy,
              roofZ,
              wallColor,
              edgeColor,
              snap.fluxIntensity,
              isSel,
              snap.is3d,
              snap.showFlux && isSel,
              flatRoof,
            );

            if (isSel && snap.showMask) {
              for (let i = 0; i < xy.length; i += 1) {
                const a = xy[i]!;
                const bPt = xy[(i + 1) % xy.length]!;
                pushColoredLine(
                  lineVerts,
                  a[0],
                  a[1],
                  roofZ + 0.18,
                  bPt[0],
                  bPt[1],
                  roofZ + 0.18,
                  [0.83, 0.96, 0.42, 0.98],
                );
              }
            }
          }

          if (snap.showPanels && snap.panelPolygons && snap.panelPolygons.length > 0) {
            const zPanel = selectedRoofHeight(sel) + (snap.is3d ? 0.35 : 0.25);
            const panelFill: Rgba = [0.04, 0.06, 0.08, 0.94];
            const panelBorder: Rgba = [0.83, 0.96, 0.48, 0.9];
            for (const quad of snap.panelPolygons) {
              if (quad.length < 4) continue;
              const p0 = toLocalEnu(quad[0]![0], quad[0]![1], sel.lat, sel.lng);
              const p1 = toLocalEnu(quad[1]![0], quad[1]![1], sel.lat, sel.lng);
              const p2 = toLocalEnu(quad[2]![0], quad[2]![1], sel.lat, sel.lng);
              const p3 = toLocalEnu(quad[3]![0], quad[3]![1], sel.lat, sel.lng);
              pushColoredQuad(triVerts, p0, p1, p2, p3, zPanel, panelFill);
              pushColoredLine(
                lineVerts,
                p0[0],
                p0[1],
                zPanel + 0.05,
                p1[0],
                p1[1],
                zPanel + 0.05,
                panelBorder,
              );
              pushColoredLine(
                lineVerts,
                p1[0],
                p1[1],
                zPanel + 0.05,
                p2[0],
                p2[1],
                zPanel + 0.05,
                panelBorder,
              );
              pushColoredLine(
                lineVerts,
                p2[0],
                p2[1],
                zPanel + 0.05,
                p3[0],
                p3[1],
                zPanel + 0.05,
                panelBorder,
              );
              pushColoredLine(
                lineVerts,
                p3[0],
                p3[1],
                zPanel + 0.05,
                p0[0],
                p0[1],
                zPanel + 0.05,
                panelBorder,
              );
            }
          }

          flushBuffer(triVerts, gl.TRIANGLES);
          flushBuffer(lineVerts, gl.LINES);
        };

        instance.setMap(map);
      } catch {
        detachOverlay();
      }
    };

    const syncRenderingMode = () => {
      if (isVectorMap(map)) {
        attachOverlay();
      } else {
        detachOverlay();
      }
    };

    syncRenderingMode();
    const renderListener = map.addListener("renderingtype_changed", syncRenderingMode);

    return () => {
      renderListener.remove();
      detachOverlay();
    };
  }, [map]);

  useEffect(() => {
    overlayRef.current?.requestRedraw();
  }, [
    buildings,
    selectedId,
    is3d,
    showFlux,
    showFocus,
    showMask,
    showPanels,
    fluxIntensity,
    panelPolygons,
  ]);

  // Native Google Polygons & Polylines when map is Raster (e.g. clean Satellite imagery)
  useEffect(() => {
    if (!map || webglOverlayActive) return;
    const mvcOverlays: Array<google.maps.Polygon | google.maps.Polyline> = [];
    const cleanupTimers: Array<() => void> = [];
    const selected = buildings.find((b) => b.id === selectedId) ?? buildings[0] ?? null;
    if (!selected) return;

    const halfBox = focusHalfBoxMeters(selected.footprint);

    // 1. Geographic Cool-Blue Spotlight Veil (outer cover with inner focus square hole)
    if (showFocus) {
      const mLat = 111320;
      const mLng = 111320 * Math.cos((selected.lat * Math.PI) / 180);
      const dLat = halfBox / mLat;
      const dLng = halfBox / mLng;
      const outerSpan = 0.22;

      const outerRing: google.maps.LatLngLiteral[] = [
        { lat: selected.lat + outerSpan, lng: selected.lng - outerSpan },
        { lat: selected.lat + outerSpan, lng: selected.lng + outerSpan },
        { lat: selected.lat - outerSpan, lng: selected.lng + outerSpan },
        { lat: selected.lat - outerSpan, lng: selected.lng - outerSpan },
      ];
      // Opposite winding creates crisp rectangular cutout window centered on the building
      const innerHole: google.maps.LatLngLiteral[] = [
        { lat: selected.lat + dLat, lng: selected.lng - dLng },
        { lat: selected.lat - dLat, lng: selected.lng - dLng },
        { lat: selected.lat - dLat, lng: selected.lng + dLng },
        { lat: selected.lat + dLat, lng: selected.lng + dLng },
      ];

      mvcOverlays.push(
        new google.maps.Polygon({
          paths: [outerRing, innerHole],
          clickable: false,
          strokeWeight: 0,
          fillColor: "#0e1111",
          fillOpacity: 0.62,
          zIndex: 4,
          map,
        }),
      );

      mvcOverlays.push(
        new google.maps.Polyline({
          path: [...innerHole, innerHole[0]!],
          clickable: false,
          strokeColor: "#ffffff",
          strokeOpacity: 0.5,
          strokeWeight: 1.2,
          zIndex: 25,
          map,
        }),
      );
    }

    // 2. Roofs and the sun map, clipped to the focus square
    const FLUX_STEPS = 12;
    const fluxLayerPaths: google.maps.LatLngLiteral[][][] = Array.from(
      { length: FLUX_STEPS },
      () => [],
    );

    for (const b of buildings) {
      const isSel = b.id === selected.id;
      if (!isSel && !showFlux) continue;

      const outline = footprintPolygon(b);
      if (outline.length < 3) continue;

      const xy = outline.map(([lat, lng]) => toLocalEnu(lat, lng, selected.lat, selected.lng));

      if (is3d) {
        const hShadow = Math.min(26, estimatedHeightFor(b)) * 0.22;
        mvcOverlays.push(
          new google.maps.Polygon({
            paths: xy.map(([x, y]) =>
              fromLocalEnu(x + hShadow * 0.85, y - hShadow * 0.85, selected.lat, selected.lng),
            ),
            clickable: false,
            strokeWeight: 0,
            fillColor: "#000000",
            fillOpacity: 0.3,
            zIndex: 7,
            map,
          }),
        );
      }

      const geoRing = xy.map(([x, y]) => fromLocalEnu(x, y, selected.lat, selected.lng));

      if (showFlux) {
        // Every roof is filled lime (stronger = better roof); the chosen one gets the sun map.
        const basePoly = new google.maps.Polygon({
          paths: geoRing,
          clickable: !drawMode,
          strokeColor: ROOF_HEX,
          strokeOpacity: isSel ? 0.95 : 0.8,
          strokeWeight: isSel ? 1.6 : 1,
          fillColor: isSel ? "#0e1111" : ROOF_HEX,
          fillOpacity: isSel ? 0.55 : roofFillOpacity(b.suitability),
          zIndex: isSel ? 16 : 9,
          map,
        });
        basePoly.addListener("click", () => selectRef.current(b.id));
        mvcOverlays.push(basePoly);
        if (!isSel) continue;

        // Stack thin lime layers that each reach a little less far north: the tint builds
        // up evenly towards the sunnier south edge, with no visible facets.
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [, y] of xy) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        for (let k = 0; k < FLUX_STEPS; k += 1) {
          const cut = minY + (maxY - minY) * (1 - (k + 0.5) / FLUX_STEPS);
          const part = clipPolygonBelowY(xy, cut);
          if (part.length < 3) continue;
          fluxLayerPaths[k]!.push(
            part.map(([x, y]) => fromLocalEnu(x, y, selected.lat, selected.lng)),
          );
        }
      }

      if (isSel && (showMask || !showFlux || b.id.startsWith("pin-") || editCornersMode)) {
        const isEditableCustom =
          !drawMode &&
          (b.id.startsWith("pin-") || editCornersMode) &&
          Boolean(updatePolygonRef.current);
        const maskPoly = new google.maps.Polygon({
          paths: geoRing,
          clickable: !drawMode,
          editable: isEditableCustom,
          draggable: isEditableCustom,
          strokeColor: "#d4f56a",
          strokeOpacity: showMask || isEditableCustom ? 1 : 0.72,
          strokeWeight: isEditableCustom ? 2.6 : showMask ? 2.5 : 1.5,
          fillColor: "#d4f56a",
          fillOpacity: isEditableCustom ? 0.16 : showMask ? (showFlux ? 0.06 : 0.16) : 0.04,
          zIndex: isEditableCustom ? 30 : 20,
          map,
        });
        if (isEditableCustom) {
          let isDragging = false;
          let syncTimer: number | null = null;
          const flushPoly = () => {
            if (syncTimer !== null) {
              window.clearTimeout(syncTimer);
              syncTimer = null;
            }
            const path = maskPoly.getPath();
            const pts: [number, number][] = [];
            for (let i = 0; i < path.getLength(); i += 1) {
              const p = path.getAt(i);
              pts.push([p.lat(), p.lng()]);
            }
            if (pts.length >= 3) {
              updatePolygonRef.current?.(b.id, pts);
            }
          };
          const scheduleSync = () => {
            if (isDragging) return;
            if (syncTimer !== null) window.clearTimeout(syncTimer);
            syncTimer = window.setTimeout(flushPoly, 120);
          };
          const polyPath = maskPoly.getPath();
          polyPath.addListener("set_at", scheduleSync);
          polyPath.addListener("insert_at", scheduleSync);
          polyPath.addListener("remove_at", scheduleSync);
          maskPoly.addListener("dragstart", () => {
            isDragging = true;
            if (syncTimer !== null) {
              window.clearTimeout(syncTimer);
              syncTimer = null;
            }
          });
          maskPoly.addListener("dragend", () => {
            isDragging = false;
            flushPoly();
          });
          cleanupTimers.push(() => {
            if (syncTimer !== null) {
              window.clearTimeout(syncTimer);
              syncTimer = null;
            }
          });
        } else {
          maskPoly.addListener("click", () => selectRef.current(b.id));
        }
        mvcOverlays.push(maskPoly);
      }
    }

    const fluxStepOpacity = (0.07 + 0.06 * fluxIntensity) * (12 / FLUX_STEPS);
    for (const paths of fluxLayerPaths) {
      if (paths.length === 0) continue;
      mvcOverlays.push(
        new google.maps.Polygon({
          paths,
          clickable: false,
          strokeWeight: 0,
          fillColor: ROOF_HEX,
          fillOpacity: fluxStepOpacity,
          zIndex: 13,
          map,
        }),
      );
    }

    if (showPanels && panelPolygons && panelPolygons.length > 0) {
      mvcOverlays.push(
        new google.maps.Polygon({
          paths: panelPolygons.map((ring) => ring.map(([lat, lng]) => ({ lat, lng }))),
          clickable: false,
          strokeColor: "#d4f57a",
          strokeOpacity: 0.9,
          strokeWeight: 1,
          fillColor: "#0b1114",
          fillOpacity: 0.92,
          zIndex: 28,
          map,
        }),
      );
    }

    return () => {
      for (const cancel of cleanupTimers) cancel();
      for (const item of mvcOverlays) {
        try {
          item.setMap(null);
        } catch {
          // Ignore teardown error when Google Maps unmounts early
        }
      }
    };
  }, [
    map,
    webglOverlayActive,
    buildings,
    selectedId,
    is3d,
    showFlux,
    showFocus,
    showMask,
    showPanels,
    fluxIntensity,
    panelPolygons,
    drawMode,
    editCornersMode,
  ]);

  // Dedicated lightweight overlay for click-to-draw exact roof shape
  useEffect(() => {
    if (!map) return;
    map.setOptions({ draggableCursor: drawMode ? "crosshair" : null });
    if (!drawMode || !drawPoints || drawPoints.length === 0) return;

    const overlays: Array<{ setMap: (m: google.maps.Map | null) => void }> = [];
    const latLngPath = drawPoints.map(([lat, lng]) => ({ lat, lng }));

    if (latLngPath.length >= 3) {
      overlays.push(
        new google.maps.Polygon({
          paths: latLngPath,
          clickable: false,
          strokeColor: "#d4f56a",
          strokeOpacity: 1,
          strokeWeight: 2.5,
          fillColor: "#d4f56a",
          fillOpacity: 0.22,
          zIndex: 45,
          map,
        }),
      );
    } else if (latLngPath.length === 2) {
      overlays.push(
        new google.maps.Polyline({
          path: latLngPath,
          clickable: false,
          strokeColor: "#d4f56a",
          strokeOpacity: 1,
          strokeWeight: 2.5,
          zIndex: 45,
          map,
        }),
      );
    }

    drawPoints.forEach(([lat, lng], idx) => {
      overlays.push(
        new google.maps.Circle({
          center: { lat, lng },
          radius: idx === 0 ? 1.6 : 1.2,
          clickable: false,
          strokeColor: "#0c0d0c",
          strokeWeight: 1.5,
          fillColor: idx === 0 ? "#ffffff" : "#d4f56a",
          fillOpacity: 1,
          zIndex: 46,
          map,
        }),
      );
    });

    return () => {
      for (const o of overlays) o.setMap(null);
    };
  }, [map, drawMode, drawPoints]);

  return null;
}

export default function MapView({
  buildings,
  analyzed,
  selectedId,
  selectedPanelCount,
  mapType,
  is3d,
  heading,
  showFlux,
  showFocus,
  showMask,
  showPanels,
  fluxIntensity,
  missingKeyLabel,
  loadErrorLabel,
  refererErrorLabel,
  loadingMapLabel,
  loadingSlowLabel,
  retryLabel,
  hasApiKey,
  onSelect,
  onMapClick,
  onUpdatePolygon,
  onReady,
  panelPolygons,
  colorScheme = "dark",
  drawMode = false,
  drawPoints,
  editCornersMode = false,
}: Props) {
  const isLight = colorScheme === "light";
  const status = useApiLoadingStatus();
  const [authError, setAuthError] = useState<"auth" | "referer" | null>(null);
  const [tilesReady, setTilesReady] = useState(false);
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    const previousAuthFailure = win.gm_authFailure;
    const originalError = console.error;
    win.gm_authFailure = () => {
      setAuthError((current) => current ?? "auth");
      previousAuthFailure?.();
    };
    console.error = (...args: unknown[]) => {
      originalError.apply(console, args);
      const message = args
        .map((arg) => {
          try {
            return String(arg);
          } catch {
            return "";
          }
        })
        .join(" ");
      if (message.includes("RefererNotAllowedMapError")) setAuthError("referer");
    };
    return () => {
      if (previousAuthFailure) {
        win.gm_authFailure = previousAuthFailure;
      } else {
        delete win.gm_authFailure;
      }
      console.error = originalError;
    };
  }, []);

  const hasMapFailure =
    authError !== null ||
    status === APILoadingStatus.AUTH_FAILURE ||
    status === APILoadingStatus.FAILED;

  useEffect(() => {
    if (!hasApiKey || hasMapFailure || tilesReady) return;
    const timeoutId = window.setTimeout(() => {
      setLoadTimedOut(true);
    }, 12_000);
    return () => window.clearTimeout(timeoutId);
  }, [hasApiKey, hasMapFailure, tilesReady, retryCount]);

  useEffect(() => {
    if (status === APILoadingStatus.LOADED && tilesReady) {
      setLoadTimedOut(false);
    }
  }, [status, tilesReady]);

  const handleRetry = () => {
    if (hasMapFailure && typeof window !== "undefined") {
      window.location.reload();
      return;
    }
    setAuthError(null);
    setLoadTimedOut(false);
    setTilesReady(false);
    setRetryCount((c) => c + 1);
  };

  if (!hasApiKey) {
    return (
      <div
        className={
          isLight
            ? "grid h-full w-full place-items-center bg-[#f3f6f4] p-6 text-center"
            : "grid h-full w-full place-items-center bg-background p-6 text-center"
        }
      >
        <p
          className={
            isLight
              ? "max-w-md rounded-2xl border border-amber-200 bg-white px-4 py-3 text-sm text-amber-800 shadow-sm"
              : "glass max-w-md rounded-2xl px-4 py-3 text-sm text-warning"
          }
        >
          {missingKeyLabel}
        </p>
      </div>
    );
  }

  if (hasMapFailure) {
    const originPattern = typeof window !== "undefined" ? `${window.location.origin}/*` : "";
    return (
      <div
        className={
          isLight
            ? "grid h-full w-full place-items-center bg-[#eef3ef] p-6 text-center"
            : "grid h-full w-full place-items-center bg-background p-6 text-center"
        }
      >
        <div
          className={
            isLight
              ? "max-w-md space-y-3 rounded-2xl border border-neutral-200 bg-white px-5 py-4 text-sm text-neutral-700 shadow-sm"
              : "glass max-w-md space-y-3 rounded-2xl px-5 py-4 text-sm text-destructive"
          }
        >
          <p className={isLight ? "font-medium text-neutral-800" : undefined}>
            {authError === "referer" ? refererErrorLabel : loadErrorLabel}
          </p>
          {authError === "referer" && originPattern && (
            <code
              className={
                isLight
                  ? "block select-all break-all rounded-lg bg-[#f4fbe6] px-3 py-1.5 text-xs text-[#365314]"
                  : "block select-all break-all rounded-lg bg-background/80 px-3 py-1.5 text-xs text-foreground"
              }
            >
              {originPattern}
            </code>
          )}
          <button
            type="button"
            onClick={handleRetry}
            className={
              isLight
                ? "inline-flex h-9 items-center gap-1.5 rounded-full bg-[#4d7c0f] px-4 text-xs font-semibold text-white hover:bg-[#3f6212]"
                : "inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground hover:opacity-90"
            }
          >
            <RotateCcw className="size-3.5" />
            {retryLabel}
          </button>
        </div>
      </div>
    );
  }

  const showLoadingOverlay =
    !tilesReady &&
    (status === APILoadingStatus.LOADING || status === APILoadingStatus.NOT_LOADED || !tilesReady);

  return (
    <div
      className={
        isLight
          ? "relative h-full w-full bg-[#eef3ef] text-neutral-900 isolation-isolate"
          : "sr-google-map relative h-full w-full"
      }
      aria-label="3D Building solar map"
    >
      <GoogleMap
        key={`${retryCount}-${colorScheme}`}
        {...(GOOGLE_MAPS_MAP_ID ? { mapId: GOOGLE_MAPS_MAP_ID } : {})}
        internalUsageAttributionIds={["gmp_mcp_codeassist_v1_aistudio"]}
        defaultCenter={THANE_CENTER}
        defaultZoom={19}
        defaultTilt={45}
        defaultHeading={25}
        maxZoom={21}
        mapTypeId={mapType}
        colorScheme={isLight ? ColorScheme.LIGHT : ColorScheme.DARK}
        backgroundColor={isLight ? "#eef3ef" : "#0b0b0b"}
        gestureHandling="greedy"
        disableDefaultUI={true}
        style={{ width: "100%", height: "100%" }}
      >
        <MapBridge
          is3d={is3d}
          heading={heading}
          onReady={onReady}
          onMapClick={onMapClick}
          onTilesLoaded={() => {
            setTilesReady(true);
            setLoadTimedOut(false);
          }}
        />
        <GoogleMapLayers
          buildings={buildings}
          analyzed={analyzed}
          selectedId={selectedId}
          selectedPanelCount={selectedPanelCount}
          is3d={is3d}
          heading={heading}
          showFlux={showFlux}
          showFocus={showFocus}
          showMask={showMask}
          showPanels={showPanels}
          fluxIntensity={fluxIntensity}
          panelPolygons={panelPolygons}
          onSelect={onSelect}
          drawMode={drawMode}
          drawPoints={drawPoints}
          editCornersMode={editCornersMode}
          {...(onUpdatePolygon ? { onUpdatePolygon } : {})}
        />
      </GoogleMap>

      {showLoadingOverlay && (
        <div
          role="status"
          aria-live="polite"
          className={
            isLight
              ? "pointer-events-auto absolute inset-0 z-10 grid place-items-center bg-[#eef3ef]/95 p-6 text-center backdrop-blur-sm"
              : "pointer-events-auto absolute inset-0 z-10 grid place-items-center bg-[#090b0c]/95 p-6 text-center backdrop-blur-sm"
          }
        >
          <div
            className={
              isLight
                ? "flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-neutral-200 bg-white px-6 py-5 shadow-sm"
                : "glass flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-[#d4f56a]/30 px-6 py-5"
            }
          >
            <div
              className={
                isLight
                  ? "grid size-12 place-items-center rounded-full bg-[#365314] shadow-sm"
                  : undefined
              }
            >
              <BrandLogo className={isLight ? "h-6 w-auto" : "h-9 w-auto"} />
            </div>
            <div
              className={
                isLight
                  ? "flex items-center gap-2 text-sm font-semibold text-neutral-800"
                  : "flex items-center gap-2 text-sm font-semibold text-foreground"
              }
            >
              <Loader2
                className={
                  isLight
                    ? "size-4 animate-spin text-[#4d7c0f]"
                    : "size-4 animate-spin text-[#d4f56a]"
                }
              />
              <span>{loadingMapLabel}</span>
            </div>
            {loadTimedOut && (
              <div className="space-y-2.5 pt-1">
                <p
                  className={
                    isLight
                      ? "text-xs leading-relaxed text-amber-700"
                      : "text-xs leading-relaxed text-warning"
                  }
                >
                  {loadingSlowLabel}
                </p>
                <button
                  type="button"
                  onClick={handleRetry}
                  className={
                    isLight
                      ? "inline-flex h-9 items-center gap-1.5 rounded-full bg-[#4d7c0f] px-4 text-xs font-semibold text-white hover:bg-[#3f6212]"
                      : "inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground hover:opacity-90"
                  }
                >
                  <RotateCcw className="size-3.5" />
                  {retryLabel}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
