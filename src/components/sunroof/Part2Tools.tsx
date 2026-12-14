import { useEffect, useState } from "react";
import { Map as GoogleMap, useMap } from "@vis.gl/react-google-maps";
import {
  Calculator,
  HelpCircle,
  Image as ImageIcon,
  Mail,
  Phone,
  Send,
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
import {
  footprintPolygon,
  fitPanelsOnRoof,
  buildingConfidence,
  emiFor,
  panelLayoutFor,
  type Building,
  type Result,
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
  streetViewLabel?: string | undefined;
  satelliteLabel?: string | undefined;
  fallbackButtonLabel?: string | undefined;
  buttonClassName?: string | undefined;
};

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
        source: google.maps.StreetViewSource.OUTDOOR,
      })
      .then(({ data }) => {
        if (cancelled) return;
        const panoId = data.location?.pano;
        if (!panoId) {
          onStatus("unavailable");
          return;
        }
        panorama.setPano(panoId);
        panorama.setPov({ heading: 0, pitch: 5 });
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
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: building.lat, lng: building.lng }}
        defaultZoom={mode === "satellite" ? 20 : 17}
        maxZoom={21}
        mapTypeId={mode === "satellite" ? "hybrid" : "roadmap"}
        backgroundColor="#0b0b0b"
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
  streetViewLabel = "Street View",
  satelliteLabel = "Satellite roof",
  fallbackButtonLabel = "Switch to Satellite roof view",
  buttonClassName,
}: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={buttonClassName}
        onClick={() => {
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
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={index === 0 ? "default" : "outline"}
              onClick={() => setIndex(0)}
            >
              {streetViewLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={index === 1 ? "default" : "outline"}
              onClick={() => setIndex(1)}
            >
              {satelliteLabel}
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">
              {result.confidence} confidence
            </span>
          </div>
          <BuildingPhotoPreview
            building={building}
            result={result}
            mode={index === 0 ? "street" : "satellite"}
            loadingLabel={loadingLabel}
            streetViewUnavailableLabel={streetViewUnavailableLabel}
            fallbackButtonLabel={fallbackButtonLabel}
            onSwitchToSatellite={() => setIndex(1)}
          />
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card/60 p-3 text-xs sm:grid-cols-4">
            <div>
              <span className="block text-muted-foreground">Footprint</span>
              <b className="tabular-nums">
                {Math.round(result.totalRoofArea).toLocaleString("en-IN")} m²
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">Usable roof</span>
              <b className="tabular-nums">
                {Math.round(result.usableArea).toLocaleString("en-IN")} m²
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">Capacity / Panels</span>
              <b className="tabular-nums">
                {result.systemKw.toFixed(1)} kW ({result.panels})
              </b>
            </div>
            <div>
              <span className="block text-muted-foreground">Annual output</span>
              <b className="tabular-nums text-primary">
                {Math.round(result.yearlyKwh).toLocaleString("en-IN")} kWh
              </b>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 1) % 2)}>
              {previous}
            </Button>
            <span className="truncate text-xs text-muted-foreground">{building.address}</span>
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 1) % 2)}>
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
  };
  className?: string | undefined;
}) {
  const confidence = buildingConfidence(building);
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
            {confidence}
          </b>
        </div>
      </div>
    </div>
  );
}

export function PanelLayoutPreview({
  count,
  label,
  className,
}: {
  count: number;
  label: string;
  className?: string | undefined;
}) {
  const layout = panelLayoutFor(count);
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2 text-sm font-semibold">
        <span>{label}</span>
        <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          {count} panels · {layout.rows} × {layout.columns}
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

export function EmiCalculator({
  principal,
  savings,
  title,
  rateLabel,
  monthsLabel,
  emiLabel,
  compareLabel,
  className,
}: {
  principal: number;
  savings: number;
  title: string;
  rateLabel: string;
  monthsLabel: string;
  emiLabel: string;
  compareLabel: string;
  className?: string | undefined;
}) {
  const [rate, setRate] = useState(8.5);
  const [months, setMonths] = useState(60);
  const emi = emiFor(principal, rate, months);
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <div className="mb-3 flex items-center gap-2 font-semibold">
        <Calculator className="size-4 text-primary" />
        {title}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">
          {rateLabel}
          <Input
            type="number"
            min="0"
            max="30"
            step="0.1"
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
          />
        </label>
        <label className="text-xs text-muted-foreground">
          {monthsLabel}
          <Input
            type="number"
            min="1"
            max="240"
            step="1"
            value={months}
            onChange={(e) => setMonths(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-accent p-3">
          <span className="block text-xs text-muted-foreground">{emiLabel}</span>
          <b className="tabular-nums">₹{Math.round(emi).toLocaleString("en-IN")}/mo</b>
        </div>
        <div className={cn("rounded-lg p-3", emi <= savings ? "bg-primary/15" : "bg-warning/15")}>
          <span className="block text-xs text-muted-foreground">{compareLabel}</span>
          <b className="tabular-nums">₹{Math.round(savings).toLocaleString("en-IN")}/mo</b>
        </div>
      </div>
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
          setStatus("Please check your details and try again.");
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
