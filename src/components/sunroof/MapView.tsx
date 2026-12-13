import { useEffect, useRef } from "react";
import L from "leaflet";
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "@maplibre/maplibre-gl-leaflet";
import { CLUSTERS, footprintPolygon, type Building } from "@/lib/solar";

setWorkerUrl(workerUrl);

export const THANE: [number, number] = [19.2183, 72.9781];

const BUILDING_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V8l7-4 7 4v13M9 21v-5h6v5M9 11h.01M15 11h.01"/></svg>';

interface Props {
  buildings: Building[];
  analyzed: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onReady: (map: L.Map) => void;
}

export default function MapView({ buildings, analyzed, selectedId, onSelect, onReady }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { center: THANE, zoom: 13, zoomControl: false, attributionControl: true, maxZoom: 19 });
    try {
      const gl = (L as unknown as { maplibreGL: (o: { style: string }) => L.Layer }).maplibreGL({
        style: "https://tiles.openfreemap.org/styles/dark",
      });
      gl.addTo(m);
    } catch (e) {
      console.warn("Base map unavailable, showing buildings only", e);
    }
    CLUSTERS.forEach((c) => {
      const size = 34 + Math.min(22, c.count / 2);
      L.marker([c.lat, c.lng], {
        icon: L.divIcon({ className: "", html: `<div class="sr-cluster" style="width:${size}px;height:${size}px">${c.count}</div>`, iconSize: [size, size] }),
      })
        .on("click", () => m.flyTo([c.lat, c.lng], Math.min(m.getZoom() + 2, 17), { duration: 0.8 }))
        .addTo(m);
    });
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    onReady(m);
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    buildings.forEach((b) => {
      const sel = b.id === selectedId;
      const done = analyzed.has(b.id);
      L.polygon(footprintPolygon(b), { className: sel ? "sr-roof sr-roof-selected" : "sr-roof" })
        .on("click", () => select.current(b.id))
        .addTo(g);
      const cls = ["sr-marker", done ? "sr-marker-done" : "", sel ? "sr-marker-selected" : ""].join(" ");
      L.marker([b.lat, b.lng], {
        title: b.name,
        zIndexOffset: sel ? 1000 : 0,
        icon: L.divIcon({ className: "", html: `<div class="${cls}">${BUILDING_SVG}</div>`, iconSize: [40, 40], iconAnchor: [20, 54] }),
      })
        .on("click", () => select.current(b.id))
        .addTo(g);
    });
  }, [buildings, analyzed, selectedId]);

  return <div ref={el} className="h-full w-full" />;
}
