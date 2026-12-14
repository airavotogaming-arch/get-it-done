import { useEffect, useRef, useState } from "react";
import {
  APILoadingStatus,
  ColorScheme,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import { estimatedHeightFor, footprintPolygon, type Building } from "@/lib/solar";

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
}

interface Props {
  buildings: Building[];
  analyzed: Set<string>;
  selectedId: string | null;
  mapType: "hybrid" | "roadmap";
  is3d: boolean;
  heading: number;
  showFlux: boolean;
  showMask: boolean;
  showPanels: boolean;
  fluxIntensity: number;
  missingKeyLabel: string;
  loadErrorLabel: string;
  refererErrorLabel: string;
  hasApiKey: boolean;
  onSelect: (id: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onReady: (controller: MapController) => void;
  panelPolygons?: [number, number][][] | undefined;
}

interface CallbackProps {
  is3d: boolean;
  heading: number;
  onMapClick: ((lat: number, lng: number) => void) | undefined;
  onReady: (controller: MapController) => void;
}

function zoomForFootprint(footprintM2: number): number {
  if (footprintM2 >= 8000) return 18;
  if (footprintM2 >= 1800) return 18.6;
  if (footprintM2 >= 500) return 19.2;
  return 19.8;
}

function MapBridge({ is3d, heading, onReady, onMapClick }: CallbackProps) {
  const map = useMap();
  const readyRef = useRef(onReady);
  const clickRef = useRef(onMapClick);
  const cameraRef = useRef({ is3d, heading });
  readyRef.current = onReady;
  clickRef.current = onMapClick;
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
    });

    const clickListener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      const point = event.latLng;
      if (point) clickRef.current?.(point.lat(), point.lng());
    });
    return () => clickListener.remove();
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

function markerContent(building: Building, selected: boolean, done: boolean) {
  const container = document.createElement("div");
  container.className = "sr-google-marker-content";
  const marker = document.createElement("span");
  marker.className = `sr-marker${done ? " sr-marker-done" : ""}${selected ? " sr-marker-selected" : ""}`;
  marker.style.setProperty(
    "--progress",
    `${done ? Math.max(0, Math.min(100, building.suitability)) * 3.6 : 0}deg`,
  );
  marker.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${selected ? "#141414" : "#f2f2f2"}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></svg>`;
  container.append(marker);

  if (selected) {
    const label = document.createElement("span");
    label.className = "sr-roof-label";
    label.textContent = `${building.footprint.toFixed(0)} m² roof`;
    container.append(label);
  }
  return container;
}

function createGoogleMarker(
  building: Building,
  selected: boolean,
  done: boolean,
  onSelect: (id: string) => void,
) {
  const marker = new google.maps.marker.AdvancedMarkerElement({
    position: { lat: building.lat, lng: building.lng },
    title: building.name,
    content: markerContent(building, selected, done),
    anchorLeft: "-50%",
    anchorTop: "-50%",
    zIndex: selected ? 1000 : done ? 200 : 100,
  });
  marker.addEventListener("gmp-click", () => onSelect(building.id));
  return marker;
}

function GoogleMapLayers({
  buildings,
  analyzed,
  selectedId,
  is3d,
  heading,
  showFlux,
  showMask,
  fluxIntensity,
  onSelect,
}: Pick<
  Props,
  | "buildings"
  | "analyzed"
  | "selectedId"
  | "is3d"
  | "heading"
  | "showFlux"
  | "showMask"
  | "fluxIntensity"
  | "onSelect"
>) {
  const map = useMap();
  const selectRef = useRef(onSelect);
  const cameraRef = useRef({ is3d, heading });
  const prevSelectedIdRef = useRef<string | null>(null);
  selectRef.current = onSelect;
  cameraRef.current = { is3d, heading };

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
          building,
          building.id === selectedId,
          analyzed.has(building.id),
          (id) => selectRef.current(id),
        ),
      }));
    const clusterMarkers: google.maps.marker.AdvancedMarkerElement[] = [];

    const updateClusters = () => {
      for (const cluster of clusterMarkers) cluster.map = null;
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
          group[0]!.marker.map = map;
          continue;
        }

        for (const item of group) item.marker.map = null;
        const lat = group.reduce((sum, item) => sum + item.building.lat, 0) / group.length;
        const lng = group.reduce((sum, item) => sum + item.building.lng, 0) / group.length;
        const content = document.createElement("div");
        content.className = "sr-cluster-icon";
        content.innerHTML = `<span>${group.length}</span>`;
        const cluster = new google.maps.marker.AdvancedMarkerElement({
          position: { lat, lng },
          content,
          anchorLeft: "-50%",
          anchorTop: "-50%",
          zIndex: 900,
          title: `${group.length} buildings`,
        });
        cluster.addEventListener("gmp-click", () => {
          map.moveCamera({
            center: { lat, lng },
            zoom: Math.min(18, (map.getZoom() ?? 14) + 2),
            tilt: cameraRef.current.is3d ? 45 : 0,
            heading: cameraRef.current.heading,
          });
        });
        cluster.map = map;
        clusterMarkers.push(cluster);
      }

      for (const item of markers) {
        if (item.selected) item.marker.map = map;
      }
    };

    updateClusters();
    const zoomListener = map.addListener("zoom_changed", updateClusters);

    return () => {
      zoomListener.remove();
      for (const cluster of clusterMarkers) cluster.map = null;
      for (const item of markers) item.marker.map = null;
    };
  }, [map, buildings, analyzed, selectedId]);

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

  // Roof Mask + Solar Flux Heatmap + 3D Drop-Shadow Polygons
  useEffect(() => {
    if (!map) return;
    const overlays: google.maps.Polygon[] = [];
    const selected = buildings.find((b) => b.id === selectedId);

    // Subtle flux / footprint tint on nearby buildings when Flux layer is active
    if (showFlux) {
      for (const b of buildings) {
        if (b.id === selectedId) continue;
        const ring = footprintPolygon(b);
        if (ring.length < 3) continue;
        const poly = new google.maps.Polygon({
          paths: ring.map(([lat, lng]) => ({ lat, lng })),
          clickable: true,
          strokeColor: "#f59e0b",
          strokeOpacity: 0.45,
          strokeWeight: 1,
          fillColor: fluxIntensity > 0.65 ? "#facc15" : "#f97316",
          fillOpacity: 0.2 + fluxIntensity * 0.25,
          zIndex: 8,
          map,
        });
        poly.addListener("click", () => selectRef.current(b.id));
        overlays.push(poly);
      }
    }

    if (selected) {
      const outline = footprintPolygon(selected);
      if (outline.length >= 3) {
        const paths = outline.map(([lat, lng]) => ({ lat, lng }));

        // 3D depth shadow offset proportional to building height when 3D view is on
        if (is3d) {
          const heightM = Math.min(45, estimatedHeightFor(selected));
          const shadowLat = -heightM * 0.0000032;
          const shadowLng = heightM * 0.0000032;
          const shadow = new google.maps.Polygon({
            paths: outline.map(([lat, lng]) => ({
              lat: lat + shadowLat,
              lng: lng + shadowLng,
            })),
            clickable: false,
            strokeWeight: 0,
            fillColor: "#000000",
            fillOpacity: 0.42,
            zIndex: 12,
            map,
          });
          overlays.push(shadow);
        }

        // Solar Flux heatmap glow on the selected roof
        if (showFlux) {
          const fluxColor =
            fluxIntensity >= 0.72 ? "#fde047" : fluxIntensity >= 0.45 ? "#f59e0b" : "#ea580c";
          const fluxPoly = new google.maps.Polygon({
            paths,
            clickable: true,
            strokeColor: fluxColor,
            strokeOpacity: 0.85,
            strokeWeight: 1.5,
            fillColor: fluxColor,
            fillOpacity: 0.26 + fluxIntensity * 0.34,
            zIndex: 18,
            map,
          });
          fluxPoly.addListener("click", () => selectRef.current(selected.id));
          overlays.push(fluxPoly);
        }

        // Crisp lime roof mask outline
        if (showMask || !showFlux) {
          const maskPoly = new google.maps.Polygon({
            paths,
            clickable: true,
            strokeColor: "#d4f56a",
            strokeOpacity: showMask ? 1 : 0.7,
            strokeWeight: showMask ? 2.5 : 1.5,
            fillColor: "#d4f56a",
            fillOpacity: showMask ? (showFlux ? 0.06 : 0.16) : 0.04,
            zIndex: 20,
            map,
          });
          maskPoly.addListener("click", () => selectRef.current(selected.id));
          overlays.push(maskPoly);
        }
      }
    }

    return () => {
      for (const poly of overlays) poly.setMap(null);
    };
  }, [map, buildings, selectedId, is3d, showFlux, showMask, fluxIntensity]);

  return null;
}

function PanelPolygonsLayer({
  panelPolygons,
  showPanels,
}: {
  panelPolygons?: [number, number][][] | undefined;
  showPanels: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || !showPanels || !panelPolygons || panelPolygons.length === 0) return;
    const polys = panelPolygons.map(
      (ring) =>
        new google.maps.Polygon({
          paths: ring.map(([lat, lng]) => ({ lat, lng })),
          clickable: false,
          strokeColor: "#d4f56a",
          strokeOpacity: 0.9,
          strokeWeight: 1,
          fillColor: "#0f2e4d",
          fillOpacity: 0.84,
          zIndex: 28,
          map,
        }),
    );
    return () => {
      for (const p of polys) p.setMap(null);
    };
  }, [map, panelPolygons, showPanels]);

  return null;
}

export default function MapView({
  buildings,
  analyzed,
  selectedId,
  mapType,
  is3d,
  heading,
  showFlux,
  showMask,
  showPanels,
  fluxIntensity,
  missingKeyLabel,
  loadErrorLabel,
  refererErrorLabel,
  hasApiKey,
  onSelect,
  onMapClick,
  onReady,
  panelPolygons,
}: Props) {
  const status = useApiLoadingStatus();
  const [authError, setAuthError] = useState<"auth" | "referer" | null>(null);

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
      const message = args.map((arg) => String(arg)).join(" ");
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

  if (!hasApiKey) {
    return (
      <div className="grid h-full w-full place-items-center bg-background p-6 text-center">
        <p className="glass max-w-md rounded-2xl px-4 py-3 text-sm text-warning">
          {missingKeyLabel}
        </p>
      </div>
    );
  }

  if (
    authError !== null ||
    status === APILoadingStatus.AUTH_FAILURE ||
    status === APILoadingStatus.FAILED
  ) {
    const originPattern = typeof window !== "undefined" ? `${window.location.origin}/*` : "";
    return (
      <div className="grid h-full w-full place-items-center bg-background p-6 text-center">
        <div className="glass max-w-md rounded-2xl px-5 py-4 text-sm text-destructive">
          <p>{authError === "referer" ? refererErrorLabel : loadErrorLabel}</p>
          {authError === "referer" && originPattern && (
            <code className="mt-2 block select-all break-all rounded-lg bg-background/80 px-3 py-1.5 text-xs text-foreground">
              {originPattern}
            </code>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="sr-google-map h-full w-full" aria-label="3D Building solar map">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={THANE_CENTER}
        defaultZoom={18.8}
        defaultTilt={45}
        defaultHeading={25}
        maxZoom={21}
        mapTypeId={mapType}
        colorScheme={ColorScheme.DARK}
        backgroundColor="#0b0b0b"
        gestureHandling="greedy"
        disableDefaultUI={true}
        style={{ width: "100%", height: "100%" }}
      >
        <MapBridge is3d={is3d} heading={heading} onReady={onReady} onMapClick={onMapClick} />
        <GoogleMapLayers
          buildings={buildings}
          analyzed={analyzed}
          selectedId={selectedId}
          is3d={is3d}
          heading={heading}
          showFlux={showFlux}
          showMask={showMask}
          fluxIntensity={fluxIntensity}
          onSelect={onSelect}
        />
        <PanelPolygonsLayer panelPolygons={panelPolygons} showPanels={showPanels} />
      </GoogleMap>
    </div>
  );
}
