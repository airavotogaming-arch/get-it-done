import { useEffect, useMemo, useRef, useState } from "react";
import {
  APILoadingStatus,
  AdvancedMarker,
  ColorScheme,
  Map as GoogleMap,
  Polygon,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import { Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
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

function MapBridge({ onReady }: { onReady: (controller: MapController) => void }) {
  const map = useMap();
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    if (!map) return;
    readyRef.current({
      flyTo: (lat, lng, zoom) => {
        map.panTo({ lat, lng });
        if (zoom !== undefined) {
          map.setZoom(zoom);
        }
      },
      zoomIn: () => {
        const z = map.getZoom();
        if (typeof z === "number") map.setZoom(z + 1);
      },
      zoomOut: () => {
        const z = map.getZoom();
        if (typeof z === "number") map.setZoom(z - 1);
      },
      getBounds: () => {
        const b = map.getBounds();
        if (!b) return null;
        const ne = b.getNorthEast();
        const sw = b.getSouthWest();
        return {
          south: sw.lat(),
          west: sw.lng(),
          north: ne.lat(),
          east: ne.lng(),
        };
      },
    });
  }, [map]);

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
    const win = window as unknown as { gm_authFailure?: (() => void) | undefined };
    const prevAuthFailure = win.gm_authFailure;
    const origError = console.error;

    win.gm_authFailure = () => {
      setAuthError((cur) => cur ?? "auth");
      prevAuthFailure?.();
    };
    console.error = (...args: unknown[]) => {
      origError.apply(console, args);
      const msg = args.map((a) => String(a)).join(" ");
      if (msg.includes("RefererNotAllowedMapError")) {
        setAuthError("referer");
      }
    };

    return () => {
      win.gm_authFailure = prevAuthFailure;
      console.error = origError;
    };
  }, []);

  const polygonItems = useMemo(
    () =>
      buildings.map((b) => ({
        building: b,
        paths: footprintPolygon(b).map(([lat, lng]) => ({ lat, lng })),
      })),
    [buildings],
  );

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
    <div className="h-full w-full">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={THANE_CENTER}
        defaultZoom={14}
        maxZoom={21}
        mapTypeId={mapType}
        colorScheme={ColorScheme.DARK}
        backgroundColor="#0d1112"
        gestureHandling="greedy"
        disableDefaultUI={true}
        internalUsageAttributionIds={["gmp_mcp_codeassist_v1_aistudio"]}
        style={{ width: "100%", height: "100%" }}
        onClick={(ev) => {
          if (ev.detail.latLng) {
            onMapClick?.(ev.detail.latLng.lat, ev.detail.latLng.lng);
          }
        }}
      >
        <MapBridge onReady={onReady} />

        {polygonItems.map(({ building: b, paths }) => {
          const sel = b.id === selectedId;
          const done = analyzed.has(b.id);
          return (
            <Polygon
              key={`poly-${b.id}`}
              paths={paths}
              clickable={true}
              zIndex={sel ? 20 : done ? 10 : 5}
              strokeColor={sel ? "#bef264" : done ? "#a3e635" : "#94a3b8"}
              strokeOpacity={sel ? 0.98 : done ? 0.85 : 0.75}
              strokeWeight={sel ? 2.5 : 1.5}
              fillColor={sel ? "#bef264" : done ? "#a3e635" : "#94a3b8"}
              fillOpacity={sel ? 0.42 : done ? 0.28 : 0.22}
              onClick={(ev) => {
                ev.stop();
                onSelect(b.id);
              }}
            />
          );
        })}

        {buildings.map((b) => {
          const sel = b.id === selectedId;
          const done = analyzed.has(b.id);
          if (!(sel || done || !b.isLiveOsm)) return null;
          return (
            <AdvancedMarker
              key={`marker-${b.id}`}
              position={{ lat: b.lat, lng: b.lng }}
              title={b.name}
              zIndex={sel ? 1000 : done ? 200 : 100}
              onClick={() => onSelect(b.id)}
            >
              <div
                className={cn("sr-marker", done && "sr-marker-done", sel && "sr-marker-selected")}
              >
                <Building2 className="size-4" />
              </div>
              {sel && (
                <div className="mt-1 whitespace-nowrap rounded-full border border-primary/40 bg-background/90 px-2 py-0.5 text-[10px] font-semibold text-primary shadow-lg">
                  {b.footprint.toFixed(1)} m² roof
                </div>
              )}
            </AdvancedMarker>
          );
        })}
      </GoogleMap>
    </div>
  );
}
