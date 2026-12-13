import { useEffect, useRef, useState } from "react";
import {
  APILoadingStatus,
  ColorScheme,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import { footprintPolygon, type Building } from "@/lib/solar";

export const THANE_CENTER: google.maps.LatLngLiteral = { lat: 19.212, lng: 72.971 };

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
  missingKeyLabel: string;
  loadErrorLabel: string;
  refererErrorLabel: string;
  hasApiKey: boolean;
  onSelect: (id: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onReady: (controller: MapController) => void;
}

interface CallbackProps {
  onMapClick: ((lat: number, lng: number) => void) | undefined;
  onReady: (controller: MapController) => void;
}

function MapBridge({ onReady, onMapClick }: CallbackProps) {
  const map = useMap();
  const readyRef = useRef(onReady);
  const clickRef = useRef(onMapClick);
  readyRef.current = onReady;
  clickRef.current = onMapClick;

  useEffect(() => {
    if (!map) return;
    readyRef.current({
      flyTo: (lat, lng, zoom) => {
        map.panTo({ lat, lng });
        if (zoom !== undefined) map.setZoom(zoom);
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
    label.textContent = `${building.footprint.toFixed(1)} m² roof`;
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
  onSelect,
}: Pick<Props, "buildings" | "analyzed" | "selectedId" | "onSelect">) {
  const map = useMap();
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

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
      const zoom = map.getZoom() ?? 14;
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
          const bounds = new google.maps.LatLngBounds();
          group.forEach((item) =>
            bounds.extend({ lat: item.building.lat, lng: item.building.lng }),
          );
          map.fitBounds(bounds, 56);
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

    let polygon: google.maps.Polygon | null = null;
    const selected = buildings.find((building) => building.id === selectedId);
    const outline = selected ? footprintPolygon(selected) : [];
    if (selected && outline.length >= 3) {
      const paths = outline.map(([lat, lng]) => ({ lat, lng }));
      polygon = new google.maps.Polygon({
        paths,
        clickable: true,
        strokeColor: "#d4f56a",
        strokeOpacity: 1,
        strokeWeight: 2,
        fillColor: "#d4f56a",
        fillOpacity: 0.15,
        zIndex: 20,
      });
      polygon.setMap(map);
      polygon.addListener("click", () => selectRef.current(selected.id));
      const bounds = new google.maps.LatLngBounds();
      paths.forEach((point) => bounds.extend(point));
      map.fitBounds(bounds, 44);
    }

    return () => {
      zoomListener.remove();
      for (const cluster of clusterMarkers) cluster.map = null;
      for (const item of markers) item.marker.map = null;
      polygon?.setMap(null);
    };
  }, [map, buildings, analyzed, selectedId]);

  return null;
}

export default function MapView({
  buildings,
  analyzed,
  selectedId,
  mapType,
  missingKeyLabel,
  loadErrorLabel,
  refererErrorLabel,
  hasApiKey,
  onSelect,
  onMapClick,
  onReady,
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
    <div className="sr-google-map h-full w-full" aria-label="Building map">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={THANE_CENTER}
        defaultZoom={14}
        maxZoom={21}
        mapTypeId={mapType}
        colorScheme={ColorScheme.DARK}
        backgroundColor="#0b0b0b"
        gestureHandling="greedy"
        disableDefaultUI={true}
        style={{ width: "100%", height: "100%" }}
      >
        <MapBridge onReady={onReady} onMapClick={onMapClick} />
        <GoogleMapLayers
          buildings={buildings}
          analyzed={analyzed}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      </GoogleMap>
    </div>
  );
}
