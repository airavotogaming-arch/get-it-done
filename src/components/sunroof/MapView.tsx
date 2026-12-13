import { useEffect, useRef } from "react";
import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { maplibreGL } from "@maplibre/maplibre-gl-leaflet";
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { footprintPolygon, type Building } from "@/lib/solar";

setWorkerUrl(workerUrl);

export const THANE_CENTER = { lat: 19.212, lng: 72.971 };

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

const iconSvg = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/></svg>`;

export default function MapView({
  buildings,
  analyzed,
  selectedId,
  onSelect,
  onMapClick,
  onReady,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerGroupRef = useRef<MarkerClusterGroup | null>(null);
  const polygonRef = useRef<L.Polygon | null>(null);
  const callbacksRef = useRef({ onSelect, onMapClick, onReady });
  callbacksRef.current = { onSelect, onMapClick, onReady };

  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, {
      center: THANE_CENTER,
      zoom: 14,
      maxZoom: 20,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: true,
    });
    mapRef.current = map;

    L.control.attribution({ position: "bottomright", prefix: false }).addTo(map);
    maplibreGL({
      style: "https://tiles.openfreemap.org/styles/dark",
      attributionControl: false,
    }).addTo(map);
    map.attributionControl?.addAttribution(
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://openfreemap.org/">OpenFreeMap</a>',
    );
    map.on("click", (event: L.LeafletMouseEvent) => {
      callbacksRef.current.onMapClick?.(event.latlng.lat, event.latlng.lng);
    });

    const markerGroup = new MarkerClusterGroup({
      maxClusterRadius: 48,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      iconCreateFunction: (cluster) =>
        L.divIcon({
          className: "sr-cluster-icon",
          html: `<span>${cluster.getChildCount()}</span>`,
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        }),
    });
    // MarkerCluster v2's FeatureGroup declaration differs from @types/leaflet's Layer;
    // at runtime it is a normal Leaflet layer and can be attached directly.
    map.addLayer(markerGroup as unknown as L.Layer);
    markerGroupRef.current = markerGroup;

    callbacksRef.current.onReady({
      flyTo: (lat, lng, zoom) => map.flyTo([lat, lng], zoom ?? map.getZoom(), { duration: 0.8 }),
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      getBounds: () => {
        const bounds = map.getBounds();
        return {
          south: bounds.getSouth(),
          west: bounds.getWest(),
          north: bounds.getNorth(),
          east: bounds.getEast(),
        };
      },
    });

    const resizeObserver = new ResizeObserver(() => map.invalidateSize());
    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      markerGroup.clearLayers();
      map.remove();
      mapRef.current = null;
      markerGroupRef.current = null;
      polygonRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = markerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    for (const building of buildings) {
      const selected = building.id === selectedId;
      const done = analyzed.has(building.id);
      if (!(selected || done || !building.isLiveOsm)) continue;
      const size = selected ? 48 : 36;
      const icon = L.divIcon({
        className: "sr-marker-host",
        html: `<span class="sr-marker${done ? " sr-marker-done" : ""}${selected ? " sr-marker-selected" : ""}" style="--progress:${done ? Math.max(0, Math.min(100, building.suitability)) * 3.6 : 0}deg">${iconSvg(selected ? "#141414" : "#f2f2f2")}</span>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([building.lat, building.lng], { icon, title: building.name });
      marker.on("click", () => callbacksRef.current.onSelect(building.id));
      if (selected) {
        marker.bindTooltip(`${building.footprint.toFixed(1)} m² roof`, {
          permanent: true,
          direction: "bottom",
          offset: [0, 18],
          className: "sr-roof-tooltip",
        });
      }
      group.addLayer(marker);
    }

    polygonRef.current?.remove();
    polygonRef.current = null;
    const selected = buildings.find((building) => building.id === selectedId);
    const outline = selected ? footprintPolygon(selected) : [];
    if (selected && outline.length >= 3) {
      const polygon = L.polygon(outline, {
        color: "#d4f56a",
        weight: 2,
        opacity: 1,
        fillColor: "#d4f56a",
        fillOpacity: 0.15,
        interactive: true,
      });
      polygon.on("click", () => callbacksRef.current.onSelect(selected.id));
      polygon.addTo(map);
      polygonRef.current = polygon;
      map.flyToBounds(polygon.getBounds(), { padding: [44, 44], duration: 0.9, maxZoom: 19 });
    }
  }, [buildings, analyzed, selectedId]);

  return (
    <div ref={containerRef} className="sr-leaflet-map h-full w-full" aria-label="Building map" />
  );
}
