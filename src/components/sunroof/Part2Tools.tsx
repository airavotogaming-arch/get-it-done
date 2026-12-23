import { useEffect, useMemo, useRef, useState } from "react";
import { ColorScheme, Map as GoogleMap, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import {
  ArrowRight,
  Calculator,
  Check,
  ExternalLink,
  HelpCircle,
  Image as ImageIcon,
  Loader2,
  Mail,
  Phone,
  Send,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fetchBillCalculatorAnalysis, type BillCalculatorAiResult } from "@/lib/ai";
import { fmt, fmtInrCompact, type Lang } from "@/lib/i18n";
import {
  MAX_MONTHLY_BILL_INR,
  MIN_SIZABLE_BILL_INR,
  footprintPolygon,
  fitPanelsOnRoof,
  buildingConfidence,
  estimateBillScenario,
  panelLayoutFor,
  sanitizeMonthlyBill,
  type Building,
  type DsmElevationGrid,
  type Inputs,
  type Result,
  type SiteSolarCalibration,
  type SolarConfig,
} from "@/lib/solar";
import { submitInstallerLead } from "@/lib/leads";

type Props = {
  building: Building;
  result: Result;
  title: string;
  details: string;
  close: string;
  previous: string;
  next: string;
  loadingLabel: string;
  streetViewUnavailableLabel: string;
  placePhotosLabel?: string | undefined;
  streetViewLabel?: string | undefined;
  satelliteLabel?: string | undefined;
  fallbackButtonLabel?: string | undefined;
  placesPermissionDeniedLabel?: string | undefined;
  placesEmptyLabel?: string | undefined;
  openGoogleMapsLabel?: string | undefined;
  byAuthorLabel?: string | undefined;
  footprintLabel?: string | undefined;
  usableRoofLabel?: string | undefined;
  capacityPanelsLabel?: string | undefined;
  annualOutputLabel?: string | undefined;
  confidenceSuffixLabel?: string | undefined;
  confidenceLabels?: { High: string; Medium: string; Low: string } | undefined;
  buttonClassName?: string | undefined;
};

function bearingDegrees(fromLat: number, fromLng: number, toLat: number, toLng: number): number {
  const toRad = Math.PI / 180;
  const lat1 = fromLat * toRad;
  const lat2 = toLat * toRad;
  const dLng = (toLng - fromLng) * toRad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function StreetViewPanoramaLayer({
  lat,
  lng,
  onStatus,
}: {
  lat: number;
  lng: number;
  onStatus: (status: "loading" | "ready" | "unavailable") => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    const panorama = map.getStreetView();
    onStatus("loading");

    new google.maps.StreetViewService()
      .getPanorama({
        location: { lat, lng },
        radius: 400,
        preference: google.maps.StreetViewPreference.NEAREST,
        source: google.maps.StreetViewSource.OUTDOOR,
      })
      .then(({ data }) => {
        if (cancelled) return;
        const panoId = data.location?.pano;
        if (!panoId) {
          onStatus("unavailable");
          return;
        }
        const panoLoc = data.location?.latLng;
        const heading = panoLoc ? bearingDegrees(panoLoc.lat(), panoLoc.lng(), lat, lng) : 0;
        panorama.setPano(panoId);
        panorama.setPov({ heading, pitch: 12 });
        panorama.setZoom(0);
        panorama.setVisible(true);
        onStatus("ready");
      })
      .catch(() => {
        if (!cancelled) onStatus("unavailable");
      });

    return () => {
      cancelled = true;
      panorama.setVisible(false);
    };
  }, [map, lat, lng, onStatus]);

  return null;
}

function SatelliteRoofOverlayLayer({
  building,
  panelsCount,
  usablePercent,
}: {
  building: Building;
  panelsCount: number;
  usablePercent: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    const outline = footprintPolygon(building);
    const roofPoly =
      outline.length >= 3
        ? new google.maps.Polygon({
            paths: outline.map(([lat, lng]) => ({ lat, lng })),
            clickable: false,
            strokeColor: "#d4f56a",
            strokeOpacity: 1,
            strokeWeight: 2,
            fillColor: "#d4f56a",
            fillOpacity: 0.14,
            zIndex: 10,
            map,
          })
        : null;

    const fit = fitPanelsOnRoof(building, panelsCount, usablePercent);
    const panelPolys = fit.panels.map(
      (ring) =>
        new google.maps.Polygon({
          paths: ring.map(([lat, lng]) => ({ lat, lng })),
          clickable: false,
          strokeColor: "#d4f56a",
          strokeOpacity: 0.95,
          strokeWeight: 1,
          fillColor: "#0b1114",
          fillOpacity: 0.85,
          zIndex: 20,
          map,
        }),
    );

    const targetZoom =
      building.footprint >= 8000
        ? 18
        : building.footprint >= 1800
          ? 18.8
          : building.footprint >= 500
            ? 19.4
            : 20;
    map.moveCamera({
      center: { lat: building.lat, lng: building.lng },
      zoom: targetZoom,
      tilt: 45,
      heading: 25,
    });

    return () => {
      roofPoly?.setMap(null);
      for (const p of panelPolys) p.setMap(null);
    };
  }, [map, building, panelsCount, usablePercent]);

  return null;
}

function BuildingPhotoPreview({
  building,
  result,
  mode,
  loadingLabel,
  streetViewUnavailableLabel,
  fallbackButtonLabel,
  onSwitchToSatellite,
}: {
  building: Building;
  result: Result;
  mode: "street" | "satellite";
  loadingLabel: string;
  streetViewUnavailableLabel: string;
  fallbackButtonLabel: string;
  onSwitchToSatellite: () => void;
}) {
  const [streetViewStatus, setStreetViewStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-muted">
      <GoogleMap
        internalUsageAttributionIds={["gmp_mcp_codeassist_v1_aistudio"]}
        defaultCenter={{ lat: building.lat, lng: building.lng }}
        defaultZoom={mode === "satellite" ? 20 : 17}
        maxZoom={21}
        mapTypeId={mode === "satellite" ? "hybrid" : "roadmap"}
        colorScheme={ColorScheme.DARK}
        backgroundColor="#090e1a"
        gestureHandling="greedy"
        disableDefaultUI={true}
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        zoomControl={true}
        keyboardShortcuts={false}
        style={{ width: "100%", height: "100%" }}
      >
        {mode === "street" ? (
          <StreetViewPanoramaLayer
            lat={building.lat}
            lng={building.lng}
            onStatus={setStreetViewStatus}
          />
        ) : (
          <SatelliteRoofOverlayLayer
            building={building}
            panelsCount={result.panels}
            usablePercent={result.usablePercent}
          />
        )}
      </GoogleMap>
      {mode === "street" && streetViewStatus !== "ready" && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0b0b0b]/85 px-4 text-center text-sm text-muted-foreground">
          <p>{streetViewStatus === "loading" ? loadingLabel : streetViewUnavailableLabel}</p>
          {streetViewStatus === "unavailable" && (
            <Button type="button" size="sm" variant="secondary" onClick={onSwitchToSatellite}>
              {fallbackButtonLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

type PlacePhotoItem = {
  photoUri: string;
  authorAttributions: { displayName: string; uri?: string }[];
};

let clientPlacesPhotosBlocked = false;

function PlacePhotosGallery({
  building,
  open,
  loadingLabel,
  permissionDeniedLabel,
  emptyLabel,
  openGoogleMapsLabel,
  byAuthorLabel,
  streetViewLabel,
  satelliteLabel,
  onSwitchToStreetView,
  onSwitchToSatellite,
  onAutoFallbackToStreetView,
}: {
  building: Building;
  open: boolean;
  loadingLabel: string;
  permissionDeniedLabel: string;
  emptyLabel: string;
  openGoogleMapsLabel: string;
  byAuthorLabel: string;
  streetViewLabel: string;
  satelliteLabel: string;
  onSwitchToStreetView: () => void;
  onSwitchToSatellite: () => void;
  onAutoFallbackToStreetView?: () => void;
}) {
  const placesLib = useMapsLibrary("places");
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "permission_denied">(
    "loading",
  );
  const [photos, setPhotos] = useState<PlacePhotoItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [googleMapsUri, setGoogleMapsUri] = useState<string | null>(null);
  const attemptedKeyRef = useRef<string>("");
  const autoFallbackRef = useRef(onAutoFallbackToStreetView);
  autoFallbackRef.current = onAutoFallbackToStreetView;

  const buildingId = building.id;
  const buildingName = building.name;
  const locality = building.locality;
  const lat = building.lat;
  const lng = building.lng;
  const hasPlacesLib = Boolean(placesLib?.Place?.searchByText);

  useEffect(() => {
    if (!open) {
      attemptedKeyRef.current = "";
      setPhotos([]);
      setActiveIdx(0);
      setGoogleMapsUri(null);
      setStatus("loading");
      return;
    }

    const requestKey = `${buildingId}:${hasPlacesLib ? "js" : "rest"}`;
    if (attemptedKeyRef.current === requestKey) return;
    attemptedKeyRef.current = requestKey;

    let cancelled = false;
    setStatus("loading");
    setActiveIdx(0);

    const loadPlacePhotos = async () => {
      // 1. Prefer modern Places JS SDK Place.searchByText when Places library is loaded & allowed
      if (!clientPlacesPhotosBlocked && placesLib?.Place?.searchByText) {
        try {
          const { places } = await placesLib.Place.searchByText({
            textQuery: `${buildingName}, ${locality}, Thane`,
            fields: ["id", "displayName", "photos", "googleMapsURI"],
            locationBias: { center: { lat, lng }, radius: 1500 },
            maxResultCount: 1,
          });
          if (cancelled) return;
          const place = places?.[0];
          if (place) {
            if (place.googleMapsURI) setGoogleMapsUri(place.googleMapsURI);
            const items: PlacePhotoItem[] = (place.photos ?? []).slice(0, 8).map((p) => ({
              photoUri: p.getURI({ maxWidth: 960, maxHeight: 720 }),
              authorAttributions: (p.authorAttributions ?? [])
                .filter((a) => Boolean(a.displayName))
                .map((a) => {
                  const href = a.uri
                    ? a.uri.startsWith("//")
                      ? `https:${a.uri}`
                      : a.uri
                    : undefined;
                  return href
                    ? { displayName: a.displayName, uri: href }
                    : { displayName: a.displayName };
                }),
            }));
            if (items.length > 0) {
              setPhotos(items);
              setStatus("ready");
              return;
            }
          }
        } catch {
          // Fall through once to free server proxy if client key or referrer blocks Places JS
          clientPlacesPhotosBlocked = true;
        }
      }

      // 2. Single server-side fallback to Places API (New) REST (no auto-retry on 403/429/400)
      try {
        const res = await fetch("/api/place-photos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: buildingName, locality, lat, lng }),
        });
        if (cancelled) return;
        const data = (await res.json()) as {
          status?: "ready" | "empty" | "permission_denied" | "error";
          googleMapsUri?: string;
          photos?: PlacePhotoItem[];
        };
        if (data.googleMapsUri) setGoogleMapsUri(data.googleMapsUri);
        if (data.status === "ready" && data.photos && data.photos.length > 0) {
          setPhotos(data.photos);
          setStatus("ready");
        } else if (data.status === "permission_denied") {
          setStatus("permission_denied");
          autoFallbackRef.current?.();
        } else {
          setStatus("empty");
          autoFallbackRef.current?.();
        }
      } catch {
        if (!cancelled) {
          setStatus("empty");
          autoFallbackRef.current?.();
        }
      }
    };

    void loadPlacePhotos();

    return () => {
      cancelled = true;
    };
  }, [open, hasPlacesLib, placesLib, buildingId, buildingName, locality, lat, lng]);

  const mapsFallbackUrl =
    googleMapsUri ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${buildingName}, ${locality}, Thane`,
    )}`;

  const activePhoto = photos[activeIdx] ?? photos[0];
  const attribution = activePhoto?.authorAttributions?.[0];

  if (status === "loading") {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-border bg-muted text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin text-primary" />
        <span>{loadingLabel}</span>
      </div>
    );
  }

  if (status === "ready" && activePhoto) {
    return (
      <div className="space-y-2">
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-black">
          <img
            src={activePhoto.photoUri}
            alt={building.name}
            className="h-full w-full object-cover"
          />
          {photos.length > 1 && (
            <div className="absolute right-2 top-2 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur">
              {activeIdx + 1} / {photos.length}
            </div>
          )}
          {attribution && (
            <div className="absolute bottom-2 left-2 rounded-md bg-black/70 px-2 py-1 text-[11px] text-white/90 backdrop-blur">
              {byAuthorLabel}{" "}
              {attribution.uri ? (
                <a
                  href={attribution.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline hover:text-primary"
                >
                  {attribution.displayName}
                </a>
              ) : (
                <span className="font-semibold">{attribution.displayName}</span>
              )}
            </div>
          )}
          <a
            href={mapsFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-1 text-[11px] font-semibold text-primary backdrop-blur hover:bg-black/90"
          >
            {openGoogleMapsLabel}
            <ExternalLink className="size-3" />
          </a>
        </div>
        {photos.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {photos.map((p, idx) => (
              <button
                key={`${p.photoUri}-${idx}`}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={cn(
                  "h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-all",
                  idx === activeIdx
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-transparent opacity-70 hover:opacity-100",
                )}
              >
                <img
                  src={p.photoUri}
                  alt={`${building.name} ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-xl border border-border bg-[#0b0b0b]/90 px-5 text-center">
      <ImageIcon className="size-7 text-primary/80" />
      <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
        {status === "permission_denied" ? permissionDeniedLabel : emptyLabel}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <a
          href={mapsFallbackUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground hover:opacity-90"
        >
          {openGoogleMapsLabel}
          <ExternalLink className="size-3.5" />
        </a>
        <Button type="button" size="sm" variant="secondary" onClick={onSwitchToStreetView}>
          {streetViewLabel}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onSwitchToSatellite}>
          {satelliteLabel}
        </Button>
      </div>
    </div>
  );
}

export function BuildingPhotoDialog({
  building,
  result,
  title,
  details,
  close,
  previous,
  next,
  loadingLabel,
  streetViewUnavailableLabel,
  placePhotosLabel = "Place photos",
  streetViewLabel = "Street View",
  satelliteLabel = "Satellite roof",
  fallbackButtonLabel = "Switch to Satellite roof view",
  placesPermissionDeniedLabel = "Google Places API (New) is not enabled on the current Google Maps API key yet. Enable 'Places API (New)' in Google Cloud Console or open Google Maps below.",
  placesEmptyLabel = "No Place photos were found on Google Maps for this building.",
  openGoogleMapsLabel = "Open Photos on Google Maps",
  byAuthorLabel = "Photo by",
  footprintLabel = "Footprint",
  usableRoofLabel = "Usable roof",
  capacityPanelsLabel = "Capacity / Panels",
  annualOutputLabel = "Annual output",
  confidenceSuffixLabel = "confidence",
  confidenceLabels,
  buttonClassName,
}: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const didAutoFallbackRef = useRef(false);
  const confidenceText = confidenceLabels?.[result.confidence] ?? result.confidence;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={buttonClassName}
        onClick={() => {
          didAutoFallbackRef.current = false;
          setIndex(0);
          setOpen(true);
        }}
      >
        <ImageIcon className="size-4 text-primary" />
        {title}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{building.name}</DialogTitle>
            <DialogDescription>{details}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={index === 0 ? "default" : "outline"}
              onClick={() => setIndex(0)}
            >
              {placePhotosLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={index === 1 ? "default" : "outline"}
              onClick={() => setIndex(1)}
            >
              {streetViewLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={index === 2 ? "default" : "outline"}
              onClick={() => setIndex(2)}
            >
              {satelliteLabel}
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">
              {confidenceText} {confidenceSuffixLabel}
            </span>
          </div>
          {index === 0 ? (
            <PlacePhotosGallery
              building={building}
              open={open}
              loadingLabel={loadingLabel}
              permissionDeniedLabel={placesPermissionDeniedLabel}
              emptyLabel={placesEmptyLabel}
              openGoogleMapsLabel={openGoogleMapsLabel}
              byAuthorLabel={byAuthorLabel}
              streetViewLabel={streetViewLabel}
              satelliteLabel={satelliteLabel}
              onSwitchToStreetView={() => setIndex(1)}
              onSwitchToSatellite={() => setIndex(2)}
              onAutoFallbackToStreetView={() => {
                if (didAutoFallbackRef.current) return;
                didAutoFallbackRef.current = true;
                setIndex(1);
              }}
            />
          ) : (
            <BuildingPhotoPreview
              building={building}
              result={result}
              mode={index === 1 ? "street" : "satellite"}
              loadingLabel={loadingLabel}
              streetViewUnavailableLabel={streetViewUnavailableLabel}
              fallbackButtonLabel={fallbackButtonLabel}
              onSwitchToSatellite={() => setIndex(2)}
            />
          )}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card/60 p-3 text-xs sm:grid-cols-4">
            <div>
              <span className="block text-muted-foreground">{footprintLabel}</span>
              <b className="tabular-nums">
                {Math.round(result.totalRoofArea).toLocaleString("en-IN")} m²
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">{usableRoofLabel}</span>
              <b className="tabular-nums">
                {Math.round(result.usableArea).toLocaleString("en-IN")} m²
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">{capacityPanelsLabel}</span>
              <b className="tabular-nums">
                {result.systemKw.toFixed(1)} kW ({result.panels})
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">{annualOutputLabel}</span>
              <b className="tabular-nums text-primary">
                {Math.round(result.yearlyKwh).toLocaleString("en-IN")} kWh
              </b>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 2) % 3)}>
              {previous}
            </Button>
            <span className="truncate text-xs text-muted-foreground">{building.address}</span>
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 1) % 3)}>
              {next}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {close}
            {building.osmId ? ` · OSM #${building.osmId}` : ""}
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function BuildingDetailsCard({
  building,
  result,
  labels,
  className,
}: {
  building: Building;
  result: Result;
  labels: {
    details: string;
    floors: string;
    height: string;
    roof: string;
    confidence: string;
    shading: string;
    dataQuality: string;
    osm: string;
    confidenceLevels?: { High: string; Medium: string; Low: string } | undefined;
  };
  className?: string | undefined;
}) {
  const confidence = buildingConfidence(building);
  const confidenceLabel = labels.confidenceLevels?.[confidence] ?? confidence;
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4 text-sm", className)}>
      <h3 className="mb-3 text-sm font-semibold">{labels.details}</h3>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{labels.floors}</span>
          <b className="whitespace-nowrap text-foreground tabular-nums">{building.levels ?? "—"}</b>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{labels.height}</span>
          <b className="whitespace-nowrap text-foreground tabular-nums">
            {result.estimatedHeightM.toFixed(1)} m
          </b>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{labels.roof}</span>
          <b className="whitespace-nowrap text-foreground">{result.roofType}</b>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{labels.osm}</span>
          <b className="whitespace-nowrap text-foreground tabular-nums">{building.osmId ?? "—"}</b>
        </div>
        <TooltipProvider>
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-muted-foreground">{labels.shading}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={labels.dataQuality}
                  className="inline-flex shrink-0 items-center text-primary"
                >
                  <HelpCircle className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{labels.dataQuality}</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{labels.confidence}</span>
          <b
            className={cn(
              "whitespace-nowrap font-semibold",
              confidence === "High"
                ? "text-primary"
                : confidence === "Medium"
                  ? "text-warning"
                  : "text-destructive",
            )}
          >
            {confidenceLabel}
          </b>
        </div>
      </div>
    </div>
  );
}

export function PanelLayoutPreview({
  count,
  label,
  panelsUnit = "panels",
  className,
}: {
  count: number;
  label: string;
  panelsUnit?: string | undefined;
  className?: string | undefined;
}) {
  const layout = panelLayoutFor(count);
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2 text-sm font-semibold">
        <span>{label}</span>
        <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          {count} {panelsUnit} · {layout.rows} × {layout.columns}
        </span>
      </div>
      <div
        className="mx-auto grid max-w-sm gap-1 rounded-lg border-2 border-primary/50 bg-primary/5 p-2"
        style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: layout.rows * layout.columns }, (_, i) => (
          <span
            key={i}
            className={cn(
              "aspect-[1.65] rounded-sm border border-primary/60 bg-primary/30",
              i >= count && "invisible",
            )}
          />
        ))}
      </div>
    </div>
  );
}

export interface AiBillCalculatorLabels {
  title: string;
  subtitle: string;
  currentBillLabel: string;
  billAfterSolar: string;
  monthlySavings: string;
  annualSavings: string;
  recommendedSolar: string;
  netAfterSubsidy: string;
  paybackAnd25Yr: string;
  askAiBtn: string;
  loadingLabel: string;
  applyLabel: string;
  appliedLabel: string;
  aiVerdictTitle: string;
  roofCapNote: string;
  unitsTemplate: string;
  yearsUnit: string;
  panelsUnit: string;
  aiErrorLabel: string;
  perMonthSuffix?: string | undefined;
  perYearSuffix?: string | undefined;
  billMinHint?: string | undefined;
  billCappedNote?: string | undefined;
  retryLabel?: string | undefined;
}

export function AiBillCalculator({
  building,
  inputs,
  cfg,
  calibration,
  lang,
  labels,
  onApplyBill,
  className,
}: {
  building: Building;
  inputs: Inputs;
  cfg: SolarConfig;
  calibration?: SiteSolarCalibration | undefined;
  lang: Lang;
  labels: AiBillCalculatorLabels;
  onApplyBill?: ((billInr: number) => void) | undefined;
  className?: string | undefined;
}) {
  const [billInput, setBillInput] = useState<string>(() => String(Math.round(inputs.bill)));
  const [aiResult, setAiResult] = useState<BillCalculatorAiResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setBillInput(String(Math.round(inputs.bill)));
    setAiResult(null);
    setAiError(null);
    setApplied(false);
  }, [building.id, inputs.bill]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const rawBillNum = billInput.trim() === "" ? NaN : Number(billInput);
  const parsedBill = sanitizeMonthlyBill(billInput);
  const isBillBelowMin = parsedBill < MIN_SIZABLE_BILL_INR;
  const isBillCapped = Number.isFinite(rawBillNum) && rawBillNum > MAX_MONTHLY_BILL_INR;

  const scenario = useMemo(
    () => estimateBillScenario(building, parsedBill, inputs, cfg, calibration),
    [building, parsedBill, inputs, cfg, calibration],
  );

  const presets = useMemo(() => {
    const base =
      building.type === "commercial"
        ? [25000, 75000, 200000]
        : building.type === "society"
          ? [12000, 25000, 50000]
          : [2500, 5000, 9000];
    return Array.from(new Set([Math.round(building.bill), ...base])).slice(0, 4);
  }, [building.bill, building.type]);

  const askAi = async () => {
    if (isBillBelowMin) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAiLoading(true);
    setAiError(null);
    try {
      const data = await fetchBillCalculatorAnalysis(
        {
          buildingName: building.name,
          locality: lang === "mr" ? building.localityMr : building.locality,
          buildingType: building.type,
          currentMonthlyBill: scenario.currentMonthlyBill,
          newMonthlyBill: scenario.newMonthlyBill,
          monthlySavings: scenario.monthlySavings,
          annualSavings: scenario.annualSavings,
          estimatedMonthlyKwh: scenario.estimatedMonthlyKwh,
          billCoverPct: scenario.billCoverPct,
          recommendedPanels: scenario.recommendedPanels,
          maxPanels: scenario.maxPanels,
          systemKw: scenario.systemKw,
          recommendedInverterKw: scenario.recommendedInverterKw,
          yearlyKwh: scenario.yearlyKwh,
          grossCost: scenario.grossCost,
          subsidy: scenario.subsidy,
          netCost: scenario.netCost,
          paybackYears: scenario.paybackYears,
          net25YearSavings: scenario.net25YearSavings,
          tariff: scenario.tariff,
          estimatedSanctionedLoadKw: scenario.estimatedSanctionedLoadKw,
          exceedsSanctionedLoad: scenario.exceedsSanctionedLoad,
          roofCapped: scenario.roofCapped,
          dcrRequired: scenario.dcrRequired,
          lang,
        },
        ctrl.signal,
      );
      setAiResult(data);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setAiError(labels.aiErrorLabel);
      }
    } finally {
      setAiLoading(false);
    }
  };

  const perMonth = labels.perMonthSuffix ?? "/mo";
  const perYear = labels.perYearSuffix ?? "/yr";

  return (
    <div className={cn("rounded-xl border border-border bg-card p-3.5", className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Calculator className="size-4 text-primary" />
          <span>{labels.title}</span>
        </div>
        {onApplyBill &&
          !isBillBelowMin &&
          Math.round(inputs.bill) !== scenario.currentMonthlyBill && (
            <button
              type="button"
              onClick={() => {
                onApplyBill(scenario.currentMonthlyBill);
                setApplied(true);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/25"
            >
              {applied ? <Check className="size-3" /> : null}
              {applied ? labels.appliedLabel : labels.applyLabel}
            </button>
          )}
      </div>
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">{labels.subtitle}</p>

      {/* Current monthly bill input + quick presets */}
      <div className="space-y-2">
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1 text-[11px] text-muted-foreground">
            <span className="mb-1 block">{labels.currentBillLabel}</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-primary">
                ₹
              </span>
              <Input
                type="number"
                min={0}
                max={MAX_MONTHLY_BILL_INR}
                step="any"
                value={billInput}
                onChange={(e) => {
                  setBillInput(e.target.value);
                  setApplied(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void askAi();
                  }
                }}
                className="h-9 pl-6 text-sm font-bold tabular-nums"
              />
            </div>
          </label>
          <Button
            type="button"
            size="sm"
            variant="hero"
            disabled={aiLoading || isBillBelowMin}
            onClick={() => void askAi()}
            className="h-9 shrink-0 px-3 text-xs"
          >
            {aiLoading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            <span>{labels.askAiBtn}</span>
          </Button>
        </div>

        {isBillBelowMin && labels.billMinHint && (
          <p className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
            {labels.billMinHint.replace("{min}", String(MIN_SIZABLE_BILL_INR))}
          </p>
        )}
        {isBillCapped && labels.billCappedNote && (
          <p className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
            {labels.billCappedNote}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
          <div className="flex flex-wrap gap-1">
            {presets.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => {
                  setBillInput(String(amt));
                  setApplied(false);
                }}
                className={cn(
                  "rounded-md border px-2 py-0.5 font-semibold tabular-nums transition-colors",
                  scenario.currentMonthlyBill === amt
                    ? "border-primary/50 bg-primary/20 text-primary"
                    : "border-border bg-background/50 text-muted-foreground hover:text-foreground",
                )}
              >
                {fmtInrCompact(amt, lang)}
              </button>
            ))}
          </div>
          <span className="text-muted-foreground tabular-nums">
            {labels.unitsTemplate
              .replace("{units}", fmt(scenario.estimatedMonthlyKwh))
              .replace("{tariff}", String(scenario.tariff))}
          </span>
        </div>
      </div>

      {/* Before -> After Bill Highlight */}
      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs">
        <div>
          <span className="block text-[10px] text-muted-foreground">{labels.billAfterSolar}</span>
          <div className="mt-0.5 flex items-center gap-1.5 font-bold tabular-nums">
            <span className="text-muted-foreground line-through">
              {fmtInrCompact(scenario.currentMonthlyBill, lang)}
            </span>
            <ArrowRight className="size-3 text-primary" />
            <span className="text-base text-primary">
              {fmtInrCompact(scenario.newMonthlyBill, lang)}
              {perMonth}
            </span>
          </div>
        </div>
        <span className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-extrabold text-primary-foreground tabular-nums">
          {scenario.billCoverPct}%
        </span>
      </div>

      {/* 4 Deterministic Scenario Cards */}
      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-border/70 bg-background/45 p-2.5">
          <span className="block text-[10px] text-muted-foreground">{labels.recommendedSolar}</span>
          <b className="tabular-nums text-foreground">
            {scenario.systemKw} kW · {scenario.recommendedPanels} {labels.panelsUnit}
          </b>
        </div>
        <div className="rounded-lg border border-border/70 bg-background/45 p-2.5">
          <span className="block text-[10px] text-muted-foreground">{labels.monthlySavings}</span>
          <b className="tabular-nums text-primary">
            {fmtInrCompact(scenario.monthlySavings, lang)}
            {perMonth} · {fmtInrCompact(scenario.annualSavings, lang)}
            {perYear}
          </b>
        </div>
        <div className="rounded-lg border border-border/70 bg-background/45 p-2.5">
          <span className="block text-[10px] text-muted-foreground">{labels.netAfterSubsidy}</span>
          <b className="tabular-nums text-foreground">
            {fmtInrCompact(scenario.netCost, lang)}
            {scenario.subsidy > 0 ? (
              <span className="ml-1 text-[10px] font-semibold text-primary">
                ({fmtInrCompact(scenario.subsidy, lang)})
              </span>
            ) : null}
          </b>
        </div>
        <div className="rounded-lg border border-border/70 bg-background/45 p-2.5">
          <span className="block text-[10px] text-muted-foreground">{labels.paybackAnd25Yr}</span>
          <b className="tabular-nums text-foreground">
            {scenario.paybackYears > 0 ? `${scenario.paybackYears} ${labels.yearsUnit}` : "—"} ·{" "}
            {fmtInrCompact(scenario.net25YearSavings, lang)}
          </b>
        </div>
      </div>

      {scenario.roofCapped && (
        <p className="mt-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
          {labels.roofCapNote
            .replace("{maxPanels}", String(scenario.maxPanels))
            .replace("{kw}", String(scenario.systemKw))
            .replace("{pct}", String(scenario.billCoverPct))}
        </p>
      )}

      {/* Groq AI Personalized Explanation */}
      {aiLoading && (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-primary/25 bg-background/60 px-3 py-2.5 text-xs text-primary">
          <Loader2 className="size-3.5 animate-spin" />
          <span>{labels.loadingLabel}</span>
        </div>
      )}

      {aiError && !aiLoading && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
          <span>{aiError}</span>
          <button
            type="button"
            onClick={() => void askAi()}
            className="shrink-0 rounded bg-warning/20 px-2 py-0.5 font-semibold text-foreground hover:bg-warning/30"
          >
            {labels.retryLabel ?? "Retry"}
          </button>
        </div>
      )}

      {aiResult && !aiLoading && (
        <div className="mt-2.5 space-y-1.5 rounded-xl border border-primary/35 bg-primary/10 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-primary">
            <Sparkles className="size-3.5" />
            <span>{aiResult.headline}</span>
          </div>
          <p className="leading-relaxed text-foreground/95">{aiResult.summary}</p>
          <p className="border-t border-primary/20 pt-1.5 text-[11px] font-medium text-primary">
            {aiResult.nextStep}
          </p>
        </div>
      )}
    </div>
  );
}

export function InstallerQuoteForm({
  building,
  title,
  nameLabel,
  phoneLabel,
  emailLabel,
  messageLabel,
  submitLabel,
  successLabel,
  errorLabel = "Please check your details and try again.",
  className,
}: {
  building: Building;
  title: string;
  nameLabel: string;
  phoneLabel: string;
  emailLabel: string;
  messageLabel: string;
  submitLabel: string;
  successLabel: string;
  errorLabel?: string | undefined;
  className?: string | undefined;
}) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", message: "" });
  const [status, setStatus] = useState<string | null>(null);
  const update = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <form
      className={cn("rounded-xl border border-border bg-card p-4", className)}
      onSubmit={async (e) => {
        e.preventDefault();
        setStatus(null);
        try {
          await submitInstallerLead({
            data: { ...form, buildingId: building.id, buildingName: building.name },
          });
          setStatus(successLabel);
          setForm({ name: "", phone: "", email: "", message: "" });
        } catch {
          setStatus(errorLabel);
        }
      }}
    >
      <div className="mb-3 flex items-center gap-2 font-semibold">
        <Send className="size-4 text-primary" />
        {title}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">
          <UserRound className="mr-1 inline size-3" />
          {nameLabel}
          <Input
            required
            minLength={2}
            value={form.name}
            onChange={(e) => update("name", e.target.value)}
          />
        </label>
        <label className="text-xs text-muted-foreground">
          <Phone className="mr-1 inline size-3" />
          {phoneLabel}
          <Input
            required
            pattern="[0-9+() -]{8,}"
            value={form.phone}
            onChange={(e) => update("phone", e.target.value)}
          />
        </label>
        <label className="text-xs text-muted-foreground sm:col-span-2">
          <Mail className="mr-1 inline size-3" />
          {emailLabel}
          <Input
            required
            type="email"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
          />
        </label>
        <label className="text-xs text-muted-foreground sm:col-span-2">
          {messageLabel}
          <Textarea value={form.message} onChange={(e) => update("message", e.target.value)} />
        </label>
      </div>
      <Button type="submit" className="mt-3">
        {submitLabel}
      </Button>
      {status && <p className="mt-2 text-xs text-primary">{status}</p>}
    </form>
  );
}

export function DsmTerrainPreview({
  grid,
  label,
  surfaceM,
  groundM,
  reliefM,
  className,
}: {
  grid: DsmElevationGrid;
  label: string;
  surfaceM?: number | null;
  groundM?: number | null;
  reliefM?: number | null;
  className?: string | undefined;
}) {
  const span = Math.max(1, grid.maxM - grid.minM);
  const isoCells: Array<{
    key: string;
    x: number;
    y: number;
    h: number;
    isCenter: boolean;
    norm: number;
    z: number;
    order: number;
  }> = [];

  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const z = grid.values[r * grid.cols + c] ?? grid.minM;
      const norm = Math.max(0.05, Math.min(1, (z - grid.minM) / span));
      const x = 130 + (c - r) * 11;
      const y = 36 + (c + r) * 5.6;
      const h = 4 + norm * 28;
      isoCells.push({
        key: `${r}-${c}`,
        x,
        y,
        h,
        isCenter: r === grid.centerRow && c === grid.centerCol,
        norm,
        z,
        order: r + c,
      });
    }
  }
  isoCells.sort((a, b) => a.order - b.order);

  return (
    <div className={cn("rounded-xl border border-border bg-background/50 p-2.5", className)}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-foreground">{label}</span>
        <span className="font-bold text-primary tabular-nums">
          {surfaceM != null ? `${surfaceM}m DSM` : `${grid.maxM}m`}
          {reliefM != null && reliefM > 0 ? ` (+${reliefM}m)` : ""}
        </span>
      </div>
      <svg
        viewBox="0 0 260 142"
        className="h-28 w-full overflow-visible"
        role="img"
        aria-label={label}
      >
        {isoCells.map((cell) => {
          const topY = cell.y - cell.h;
          const dx = 9.5;
          const dy = 4.8;
          const fillTop = cell.isCenter
            ? "#d4f56a"
            : cell.norm > 0.65
              ? "#fb923c"
              : cell.norm > 0.35
                ? "#38bdf8"
                : "#334155";
          const fillLeft = cell.isCenter
            ? "#9bc23b"
            : cell.norm > 0.65
              ? "#c2410c"
              : cell.norm > 0.35
                ? "#0369a1"
                : "#1e293b";
          const fillRight = cell.isCenter
            ? "#7c9e2a"
            : cell.norm > 0.65
              ? "#9a3412"
              : cell.norm > 0.35
                ? "#0c4a6e"
                : "#0f172a";
          return (
            <g key={cell.key}>
              {/* Left face */}
              <polygon
                points={`${cell.x - dx},${topY + dy} ${cell.x},${topY + dy * 2} ${cell.x},${cell.y + dy * 2} ${cell.x - dx},${cell.y + dy}`}
                fill={fillLeft}
                fillOpacity={cell.isCenter ? 0.95 : 0.82}
              />
              {/* Right face */}
              <polygon
                points={`${cell.x + dx},${topY + dy} ${cell.x},${topY + dy * 2} ${cell.x},${cell.y + dy * 2} ${cell.x + dx},${cell.y + dy}`}
                fill={fillRight}
                fillOpacity={cell.isCenter ? 0.95 : 0.82}
              />
              {/* Top face */}
              <polygon
                points={`${cell.x},${topY} ${cell.x + dx},${topY + dy} ${cell.x},${topY + dy * 2} ${cell.x - dx},${topY + dy}`}
                fill={fillTop}
                stroke={cell.isCenter ? "#ffffff" : "rgba(15,23,42,0.45)"}
                strokeWidth={cell.isCenter ? 0.9 : 0.35}
              />
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
        <span>
          {grid.rows}×{grid.cols} · {grid.cellSizeM}m COP30 DSM
        </span>
        <span>
          {groundM != null ? `${groundM}m base → ${grid.maxM}m peak` : `${grid.minM}–${grid.maxM}m`}
        </span>
      </div>
    </div>
  );
}
