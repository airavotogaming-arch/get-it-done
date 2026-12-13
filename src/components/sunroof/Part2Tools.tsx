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
      .getPanorama({ location: { lat, lng }, radius: 300 })
      .then(({ data }) => {
        if (cancelled) return;
        const panoId = data.location?.pano;
        if (!panoId) {
          onStatus("unavailable");
          return;
        }
        panorama.setPano(panoId);
        panorama.setPov({ heading: 0, pitch: 0 });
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

function BuildingPhotoPreview({
  building,
  mode,
  loadingLabel,
  streetViewUnavailableLabel,
}: {
  building: Building;
  mode: "street" | "satellite";
  loadingLabel: string;
  streetViewUnavailableLabel: string;
}) {
  const [streetViewStatus, setStreetViewStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-muted">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: building.lat, lng: building.lng }}
        defaultZoom={mode === "satellite" ? 20 : 16}
        maxZoom={21}
        mapTypeId={mode === "satellite" ? "satellite" : "roadmap"}
        backgroundColor="#0b0b0b"
        gestureHandling="greedy"
        disableDefaultUI={true}
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        zoomControl={false}
        keyboardShortcuts={false}
        style={{ width: "100%", height: "100%" }}
      >
        {mode === "street" && (
          <StreetViewPanoramaLayer
            lat={building.lat}
            lng={building.lng}
            onStatus={setStreetViewStatus}
          />
        )}
      </GoogleMap>
      {mode === "street" && streetViewStatus !== "ready" && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[#0b0b0b]/80 px-4 text-center text-sm text-muted-foreground">
          {streetViewStatus === "loading" ? loadingLabel : streetViewUnavailableLabel}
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
}: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setIndex(0);
          setOpen(true);
        }}
      >
        <ImageIcon className="size-4" />
        {title}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{building.name}</DialogTitle>
            <DialogDescription>{details}</DialogDescription>
          </DialogHeader>
          <BuildingPhotoPreview
            building={building}
            mode={index === 0 ? "street" : "satellite"}
            loadingLabel={loadingLabel}
            streetViewUnavailableLabel={streetViewUnavailableLabel}
          />
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 1) % 2)}>
              {previous}
            </Button>
            <span className="text-xs text-muted-foreground">
              {index === 0 ? "Street View" : "Satellite roof"} · {result.confidence} confidence
            </span>
            <Button variant="outline" size="sm" onClick={() => setIndex((index + 1) % 2)}>
              {next}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {close} · {building.address}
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
}) {
  const confidence = buildingConfidence(building);
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-2">
      <h3 className="sm:col-span-2 font-semibold">{labels.details}</h3>
      <span className="text-muted-foreground">
        {labels.floors}: <b className="text-foreground">{building.levels ?? "—"}</b>
      </span>
      <span className="text-muted-foreground">
        {labels.height}: <b className="text-foreground">{result.estimatedHeightM.toFixed(1)} m</b>
      </span>
      <span className="text-muted-foreground">
        {labels.roof}: <b className="text-foreground">{result.roofType}</b>
      </span>
      <span className="text-muted-foreground">
        {labels.osm}: <b className="text-foreground">{building.osmId ?? "—"}</b>
      </span>
      <TooltipProvider>
        <span className="flex items-center gap-1 text-muted-foreground">
          {labels.shading}:{" "}
          <Tooltip>
            <TooltipTrigger asChild>
              <HelpCircle className="size-3.5 text-primary" />
            </TooltipTrigger>
            <TooltipContent>{labels.dataQuality}</TooltipContent>
          </Tooltip>
        </span>
      </TooltipProvider>
      <span
        className={cn(
          "font-semibold",
          confidence === "High"
            ? "text-primary"
            : confidence === "Medium"
              ? "text-warning"
              : "text-destructive",
        )}
      >
        {labels.confidence}: {confidence}
      </span>
    </div>
  );
}

export function PanelLayoutPreview({ count, label }: { count: number; label: string }) {
  const layout = panelLayoutFor(count);
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center justify-between text-sm font-semibold">
        <span>{label}</span>
        <span className="text-xs text-muted-foreground">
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
}: {
  principal: number;
  savings: number;
  title: string;
  rateLabel: string;
  monthsLabel: string;
  emiLabel: string;
  compareLabel: string;
}) {
  const [rate, setRate] = useState(8.5);
  const [months, setMonths] = useState(60);
  const emi = emiFor(principal, rate, months);
  return (
    <div className="rounded-xl border border-border bg-card p-4">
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
          <b>₹{Math.round(emi).toLocaleString("en-IN")}/mo</b>
        </div>
        <div className={cn("rounded-lg p-3", emi <= savings ? "bg-primary/15" : "bg-warning/15")}>
          <span className="block text-xs text-muted-foreground">{compareLabel}</span>
          <b>₹{Math.round(savings).toLocaleString("en-IN")}/mo</b>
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
}: {
  building: Building;
  title: string;
  nameLabel: string;
  phoneLabel: string;
  emailLabel: string;
  messageLabel: string;
  submitLabel: string;
  successLabel: string;
}) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", message: "" });
  const [status, setStatus] = useState<string | null>(null);
  const update = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <form
      className="rounded-xl border border-border bg-card p-4"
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
