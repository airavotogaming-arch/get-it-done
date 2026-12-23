import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  Leaf,
  Maximize2,
  MessageSquareText,
  PiggyBank,
  Sparkles,
  Sun,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { fmt, fmtInrCompact, type Lang } from "@/lib/i18n";
import { footprintPolygon, type Building, type Result, type RoofPanelFit } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { BuildingPhotoDialog } from "./Part2Tools";

type PlacePhotoItem = {
  photoUri: string;
  authorAttributions?: { displayName: string; uri?: string }[];
};

const photoCache = new Map<string, PlacePhotoItem[]>();

interface MapRoofPopupCardProps {
  building: Building;
  result: Result;
  panelFit?: RoofPanelFit | null | undefined;
  lang: Lang;
  onClose: () => void;
  onOpenInfo: () => void;
  onOpenChat: () => void;
}

export function MapRoofPopupCard({
  building,
  result,
  panelFit,
  lang,
  onClose,
  onOpenInfo,
  onOpenChat,
}: MapRoofPopupCardProps) {
  const { t } = useSolar();
  const [photos, setPhotos] = useState<PlacePhotoItem[]>(() => photoCache.get(building.id) ?? []);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setPhotoIdx(0);
    setImgFailed(false);
    const cached = photoCache.get(building.id);
    if (cached) {
      setPhotos(cached);
      return;
    }
    setPhotos([]);

    let cancelled = false;
    fetch("/api/place-photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: building.name,
        locality: building.locality,
        lat: building.lat,
        lng: building.lng,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { status?: string; photos?: PlacePhotoItem[] } | null) => {
        if (cancelled) return;
        const list =
          data?.status === "ready" && Array.isArray(data.photos) ? data.photos.slice(0, 6) : [];
        photoCache.set(building.id, list);
        setPhotos(list);
      })
      .catch(() => {
        if (!cancelled) {
          photoCache.set(building.id, []);
          setPhotos([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [building.id, building.name, building.locality, building.lat, building.lng]);

  const activePhoto = !imgFailed && photos.length > 0 ? photos[photoIdx % photos.length] : null;
  const maxPanels = Math.max(1, result.maxPanels);
  const panelPct = Math.max(0, Math.min(100, (result.panels / maxPanels) * 100));
  const ringR = 29;
  const ringC = 2 * Math.PI * ringR;

  const monthlyValues = result.monthly;
  const maxMonthVal = Math.max(1, ...monthlyValues);
  const peakMonthIdx = monthlyValues.indexOf(Math.max(...monthlyValues));
  const monthLabels = t.months;

  // Compact roof outline SVG for crisp visual fallback when Places API has no photo
  const roofSvgPath = useMemo(() => {
    const poly = footprintPolygon(building);
    if (poly.length < 3) return null;
    const lats = poly.map(([la]) => la);
    const lngs = poly.map(([, ln]) => ln);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const w = Math.max(1e-6, maxLng - minLng);
    const h = Math.max(1e-6, maxLat - minLat);
    const pad = 16;
    const boxW = 320 - pad * 2;
    const boxH = 128 - pad * 2;
    const scale = Math.min(boxW / w, boxH / h);
    const ox = (320 - w * scale) / 2;
    const oy = (128 - h * scale) / 2;
    return poly
      .map(([la, ln], idx) => {
        const x = ox + (ln - minLng) * scale;
        const y = oy + (maxLat - la) * scale;
        return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ")
      .concat(" Z");
  }, [building]);

  return (
    <div
      role="dialog"
      aria-label={building.name}
      className="sr-scrollbar pointer-events-auto flex max-h-[calc(100dvh-108px)] w-full max-w-[368px] flex-col overflow-y-auto rounded-2xl border border-[#d4f56a]/30 bg-[#0e100e]/95 text-neutral-100 shadow-[0_24px_60px_rgba(0,0,0,0.7)] backdrop-blur-xl animate-in fade-in zoom-in-95 duration-200"
    >
      {/* Top Hero: Real Photo or Crisp Rooftop Solar Blueprint */}
      <div className="relative h-32 w-full shrink-0 overflow-hidden bg-[#121611]">
        {activePhoto ? (
          <img
            src={activePhoto.photoUri}
            alt={building.name}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_50%_35%,rgba(212,245,106,0.16),transparent_68%),linear-gradient(135deg,#0d100c_0%,#151b13_100%)]">
            <div
              aria-hidden="true"
              className="absolute inset-0 opacity-25 [background-image:linear-gradient(to_right,rgba(212,245,106,0.18)_1px,transparent_1px),linear-gradient(to_bottom,rgba(212,245,106,0.18)_1px,transparent_1px)] [background-size:20px_20px]"
            />
            {roofSvgPath ? (
              <svg viewBox="0 0 320 128" aria-hidden="true" className="relative h-full w-full">
                <defs>
                  <pattern
                    id={`sr-solar-grid-${building.id.replace(/[^a-zA-Z0-9]/g, "")}`}
                    width="10"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform={`rotate(${panelFit?.roofAxisDeg ?? 18})`}
                  >
                    <rect
                      x="0.7"
                      y="0.7"
                      width="8.6"
                      height="4.6"
                      rx="0.6"
                      fill="#182015"
                      stroke="#d4f56a"
                      strokeOpacity="0.65"
                      strokeWidth="0.65"
                    />
                  </pattern>
                </defs>
                <path
                  d={roofSvgPath}
                  fill={`url(#sr-solar-grid-${building.id.replace(/[^a-zA-Z0-9]/g, "")})`}
                  stroke="#d4f56a"
                  strokeWidth="2"
                />
              </svg>
            ) : (
              <Sun className="size-10 text-[#d4f56a]/50" />
            )}
          </div>
        )}

        {/* Top gradient scrim + close + photo pager */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#0e100e] via-[#0e100e]/30 to-black/35"
        />

        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-[#d4f56a]/40 bg-[#0c0d0c]/85 px-2 py-0.5 text-[10px] font-bold text-[#d4f56a] backdrop-blur">
            <Zap className="size-3" />
            {result.systemKw.toFixed(1)} kW
          </span>
          <span className="rounded-full border border-white/15 bg-[#0c0d0c]/80 px-2 py-0.5 text-[10px] font-semibold text-neutral-200 backdrop-blur">
            {t[building.type]}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          title={t.popupClose}
          aria-label={t.popupClose}
          className="absolute right-2.5 top-2.5 grid size-7 place-items-center rounded-full border border-white/15 bg-[#0c0d0c]/85 text-neutral-200 backdrop-blur transition-colors hover:border-[#d4f56a]/60 hover:text-[#d4f56a]"
        >
          <X className="size-3.5" />
        </button>

        {activePhoto && photos.length > 1 && (
          <div className="absolute bottom-11 right-2.5 flex items-center gap-1">
            <button
              type="button"
              aria-label={t.previous}
              onClick={() => setPhotoIdx((i) => (i - 1 + photos.length) % photos.length)}
              className="grid size-6 place-items-center rounded-full border border-white/20 bg-black/65 text-white hover:border-[#d4f56a] hover:text-[#d4f56a]"
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={t.next}
              onClick={() => setPhotoIdx((i) => (i + 1) % photos.length)}
              className="grid size-6 place-items-center rounded-full border border-white/20 bg-black/65 text-white hover:border-[#d4f56a] hover:text-[#d4f56a]"
            >
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        )}

        <div className="absolute inset-x-3 bottom-2">
          <h3 className="truncate text-sm font-bold leading-tight text-white">{building.name}</h3>
          <p className="mt-0.5 truncate text-[11px] text-neutral-300">
            {lang === "mr" ? building.localityMr : building.locality}
            {building.osmId ? ` · OSM #${building.osmId}` : ""}
          </p>
        </div>
      </div>

      {/* Body: Solar Panel Circle Graph + Electricity Bar Graph + Key Metrics */}
      <div className="space-y-2.5 p-3">
        <div className="grid grid-cols-[112px_1fr] gap-2.5">
          {/* Circular Solar Panel Graph */}
          <div className="flex flex-col items-center justify-between rounded-xl border border-white/[0.08] bg-[#141614] p-2 text-center">
            <span className="text-[10px] font-semibold text-neutral-400">{t.popupPanelsFit}</span>
            <div className="relative my-1 grid size-[72px] place-items-center">
              <svg width={72} height={72} className="-rotate-90">
                <circle
                  cx={36}
                  cy={36}
                  r={ringR}
                  fill="none"
                  strokeWidth={6}
                  className="stroke-white/10"
                />
                <circle
                  cx={36}
                  cy={36}
                  r={ringR}
                  fill="none"
                  strokeWidth={6}
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringC * (1 - panelPct / 100)}
                  className="stroke-[#d4f56a] transition-[stroke-dashoffset] duration-700 ease-out"
                />
              </svg>
              <div className="absolute flex flex-col items-center leading-none">
                <span className="text-xs font-extrabold tabular-nums text-white">
                  {Math.round(panelPct)}%
                </span>
                <LayoutGrid className="mt-0.5 size-3 text-[#d4f56a]" />
              </div>
            </div>
            <span className="text-[11px] font-bold tabular-nums text-white">
              {fmt(result.panels)}
              <span className="font-normal text-neutral-500">/{fmt(result.maxPanels)}</span>
            </span>
          </div>

          {/* Electricity Generation Mini Bar Graph */}
          <div className="flex min-w-0 flex-col justify-between rounded-xl border border-white/[0.08] bg-[#141614] p-2.5">
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0">
                <span className="block truncate text-[10px] font-semibold text-neutral-400">
                  {t.popupMonthlyGen}
                </span>
                <span className="block text-xs font-extrabold tabular-nums text-[#d4f56a]">
                  {fmt(result.yearlyKwh)} {t.unitsUnit}
                </span>
              </div>
              <span className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 text-[9px] font-semibold text-neutral-300 tabular-nums">
                {fmt(result.dailyKwh, 1)}/d
              </span>
            </div>

            <div className="mt-2 flex h-[54px] items-end gap-[3px]" aria-label={t.popupMonthlyGen}>
              {monthlyValues.map((val, idx) => {
                const pct = Math.max(10, Math.round((val / maxMonthVal) * 100));
                const isPeak = idx === peakMonthIdx;
                return (
                  <div
                    key={idx}
                    title={`${monthLabels[idx] ?? idx + 1}: ${fmt(val)} ${t.unitsUnit}`}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                  >
                    <div
                      className={cn(
                        "w-full rounded-t-[3px] transition-all",
                        isPeak
                          ? "bg-[#d4f56a] shadow-[0_0_8px_rgba(212,245,106,0.45)]"
                          : "bg-white/25 hover:bg-[#d4f56a]/60",
                      )}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                );
              })}
            </div>

            <div className="mt-1 flex items-center justify-between text-[9px] text-neutral-500">
              <span>{monthLabels[0]}</span>
              <span className="font-semibold text-[#d4f56a]">
                {t.popupPeakMonth}: {monthLabels[peakMonthIdx]}
              </span>
              <span>{monthLabels[11]}</span>
            </div>
          </div>
        </div>

        {/* Key Info Cards */}
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="rounded-xl border border-[#d4f56a]/30 bg-[#d4f56a]/[0.08] px-2.5 py-2">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-300">
              <Wallet className="size-3 shrink-0 text-[#d4f56a]" />
              {t.estMonthlySavings}
            </span>
            <b className="mt-0.5 block text-xs font-extrabold tabular-nums text-[#d4f56a]">
              {fmtInrCompact(result.monthlySavings, lang)}
              {t.perMonthSuffix}
            </b>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-2.5 py-2">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-400">
              <Wallet className="size-3 shrink-0 text-neutral-500" />
              {t.estRemainingBill}
            </span>
            <b className="mt-0.5 block text-xs font-bold tabular-nums text-white">
              {fmtInrCompact(result.remainingMonthlyBill, lang)}
              {t.perMonthSuffix}
            </b>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-2.5 py-1.5">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-400">
              <PiggyBank className="size-3 shrink-0 text-neutral-500" />
              {t.netCost}
            </span>
            <b className="tabular-nums text-white">{fmtInrCompact(result.netCost, lang)}</b>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-2.5 py-1.5">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-400">
              <Clock className="size-3 shrink-0 text-neutral-500" />
              {t.payback}
            </span>
            <b className="tabular-nums text-white">
              {result.payback > 0 ? `${fmt(result.payback, 1)} ${t.years}` : "—"}
            </b>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-2.5 py-1.5">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-400">
              <Maximize2 className="size-3 shrink-0 text-neutral-500" />
              {t.insightRoofArea}
            </span>
            <b className="tabular-nums text-white">
              {fmt(result.usableArea)} / {fmt(result.totalRoofArea)} m²
            </b>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#141614] px-2.5 py-1.5">
            <span className="flex items-center gap-1 truncate text-[10px] text-neutral-400">
              <Leaf className="size-3 shrink-0 text-[#d4f56a]" />
              {t.insightCo2}
            </span>
            <b className="tabular-nums text-white">{fmt(result.co2)}</b>
          </div>
        </div>

        {/* Action Row */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={onOpenChat}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#d4f56a] px-3 text-[11px] font-bold text-[#0a0b0a] transition-colors hover:bg-[#bef264]"
          >
            <Sparkles className="size-3.5" />
            {t.popupAskAi}
          </button>
          <button
            type="button"
            onClick={onOpenInfo}
            className="inline-flex h-8 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 text-[11px] font-semibold text-neutral-200 transition-colors hover:border-[#d4f56a]/45 hover:text-[#d4f56a]"
          >
            <MessageSquareText className="size-3.5" />
            {t.popupOpenInfo}
          </button>
          <BuildingPhotoDialog
            building={building}
            result={result}
            title={t.photos}
            details={t.photoDetails}
            close={t.footer}
            previous={t.previous}
            next={t.next}
            loadingLabel={t.photoLoading}
            streetViewUnavailableLabel={t.photoStreetViewUnavailable}
            placePhotosLabel={t.photoViewPlace}
            streetViewLabel={t.photoViewStreet}
            satelliteLabel={t.photoViewSatellite}
            fallbackButtonLabel={t.photoOpenStreetViewFallback}
            placesPermissionDeniedLabel={t.photoPlacesPermissionDenied}
            placesEmptyLabel={t.photoPlacesEmpty}
            openGoogleMapsLabel={t.photoOpenGoogleMaps}
            byAuthorLabel={t.photoByAuthor}
            footprintLabel={t.photoFootprintLabel}
            usableRoofLabel={t.photoUsableRoofLabel}
            capacityPanelsLabel={t.photoCapacityPanelsLabel}
            annualOutputLabel={t.photoAnnualOutputLabel}
            confidenceSuffixLabel={t.confidenceSuffix}
            confidenceLabels={{
              High: t.confidenceHigh,
              Medium: t.confidenceMedium,
              Low: t.confidenceLow,
            }}
            buttonClassName="h-8 rounded-full border-white/[0.12] bg-white/[0.04] px-2.5 text-[11px] text-neutral-200 hover:border-[#d4f56a]/45 hover:text-[#d4f56a]"
          />
          <Link
            to="/buildings/$id"
            params={{ id: building.id }}
            title={t.viewDetails}
            aria-label={t.viewDetails}
            className="grid size-8 shrink-0 place-items-center rounded-full border border-white/[0.12] bg-white/[0.04] text-[#d4f56a] transition-colors hover:border-[#d4f56a]/55 hover:bg-[#d4f56a]/15"
          >
            <ArrowUpRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
