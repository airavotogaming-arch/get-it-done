import { useCallback, useEffect, useRef, useState } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { Bookmark, CalendarDays, History, Lock, RefreshCw, Sparkles, Sun, X } from "lucide-react";
import { fetchPeakSunRecord, type PeakSunRecordResult } from "@/lib/ai";
import { fmt, type Lang, type Strings } from "@/lib/i18n";
import type { Building } from "@/lib/solar";
import { cn } from "@/lib/utils";
import { AiThinkingCard, AiThinkingWave } from "./LoadingHud";

interface HeatBookmarkDockProps {
  selected: Building | null;
  onAiSunPctChange: (pct: number) => void;
  t: Strings;
  lang: Lang;
}

export function HeatBookmarkDock({ selected, onAiSunPctChange, t, lang }: HeatBookmarkDockProps) {
  const [open, setOpen] = useState(false);
  const [recordsCache, setRecordsCache] = useState<Record<string, PeakSunRecordResult>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cacheRef = useRef(recordsCache);
  cacheRef.current = recordsCache;

  const cacheKey = selected ? `${selected.id}:${lang}` : "";
  const record = cacheKey ? recordsCache[cacheKey] : undefined;
  const isLoading = Boolean(selected && loadingId === selected.id);

  // Use Groq AI calibrated percentage once fetched; otherwise derive baseline from roof suitability
  const aiSunPct =
    record?.aiSunPct ??
    (selected ? Math.round(Math.max(22, Math.min(95, selected.suitability * 0.92))) : 80);

  const loadRecord = useCallback(
    async (b: Building, force = false) => {
      const key = `${b.id}:${lang}`;
      const cached = cacheRef.current[key];
      if (!force && cached) {
        onAiSunPctChange(cached.aiSunPct);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoadingId(b.id);
      setError(null);
      try {
        const res = await fetchPeakSunRecord(
          {
            buildingId: b.id,
            buildingName: b.name,
            locality: lang === "mr" ? b.localityMr : b.locality,
            lat: b.lat,
            lng: b.lng,
            suitabilityPct: b.suitability,
            levels: Math.max(1, b.levels ?? 3),
            footprintM2: b.footprint,
            lang,
          },
          controller.signal,
        );
        setRecordsCache((prev) => ({ ...prev, [key]: res }));
        onAiSunPctChange(res.aiSunPct);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError(t.aiError);
        }
      } finally {
        setLoadingId((cur) => (cur === b.id ? null : cur));
      }
    },
    [lang, onAiSunPctChange, t.aiError],
  );

  // Automatically research & move the AI Shade-to-Peak-Sun sticker whenever active building/lang changes
  useEffect(() => {
    if (!selected) return;
    const key = `${selected.id}:${lang}`;
    const existing = cacheRef.current[key];
    if (existing) {
      onAiSunPctChange(existing.aiSunPct);
      return;
    }
    onAiSunPctChange(Math.round(Math.max(22, Math.min(95, selected.suitability * 0.92))));
    const timer = setTimeout(() => {
      void loadRecord(selected, false);
    }, 260);
    return () => clearTimeout(timer);
  }, [selected, lang, loadRecord, onAiSunPctChange]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const zone = aiSunPct >= 70 ? "peak" : aiSunPct >= 40 ? "mid" : "shade";
  const zoneLabel =
    zone === "peak" ? t.bookmarkZonePeak : zone === "mid" ? t.bookmarkZoneMid : t.bookmarkZoneShade;

  return (
    <div className="relative flex items-center">
      {/* AI-Controlled Current-Month Live & 1-Year Solar Record Card */}
      {open && selected && (
        <div className="glass sr-card-swap pointer-events-auto absolute bottom-12 left-0 z-30 w-[332px] rounded-2xl border-primary/35 p-3.5 shadow-2xl sm:w-[364px] lg:left-[72px]">
          <div className="flex items-start justify-between gap-2 border-b border-border pb-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-primary uppercase">
                <History className="size-3" />
                <span>{t.bookmarkTitle}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-bold text-foreground">
                <span className="max-w-[140px] truncate">{selected.name}</span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                    zone === "peak"
                      ? "bg-yellow-400/20 text-yellow-300"
                      : zone === "mid"
                        ? "bg-orange-400/20 text-orange-300"
                        : "bg-violet-400/20 text-violet-300",
                  )}
                >
                  {Math.round(aiSunPct)}% · {zoneLabel}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span
                title={t.aiShadeBarHint}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 text-[10px] font-semibold text-primary"
              >
                <Lock className="size-2.5" />
                <span>{t.aiControlledBadge}</span>
              </span>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setOpen(false)}
                className="grid size-6 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-2.5 space-y-2 text-xs">
            {isLoading && !record ? (
              <AiThinkingCard
                stages={[t.bookmarkSearching, ...t.aiThinkingStages.slice(0, 2)]}
                title={t.bookmarkSearchGroq}
              />
            ) : record ? (
              <>
                {/* Current Month Live Record */}
                <div className="rounded-xl border border-yellow-300/20 bg-yellow-400/5 p-2">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-bold tracking-wide text-yellow-300 uppercase">
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="size-3" />
                      {t.recordCurrentMonth} · {record.currentMonthLabel}
                    </span>
                    <span className="tabular-nums text-foreground/80">
                      {record.currentMonthMeanTempC}°C
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.recordAvgDay}
                      </span>
                      <b className="text-yellow-300 tabular-nums">
                        {record.currentMonthAvgKwhM2} kWh/m²
                      </b>
                    </div>
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.recordMtdTotal}
                      </span>
                      <b className="text-orange-300 tabular-nums">
                        {record.currentMonthTotalKwhM2} kWh/m²
                      </b>
                    </div>
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.recordSunnyMonth}
                      </span>
                      <b className="text-foreground tabular-nums">
                        {record.currentMonthSunnyDays}/{record.currentMonthDaysCount}d
                      </b>
                    </div>
                  </div>
                </div>

                {/* 1-Year Rolling Record */}
                <div className="rounded-xl border border-border/80 bg-background/45 p-2">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
                    <span>{t.recordOneYear}</span>
                    <span className="text-foreground/80">{record.peakMonthsLabel}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.recordAnnualTotal}
                      </span>
                      <b className="text-primary tabular-nums">
                        {fmt(record.annualGhiKwhM2)} kWh/m²
                      </b>
                    </div>
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.bookmarkPeakDay}
                      </span>
                      <b className="text-yellow-300 tabular-nums">{record.peakDayKwhM2} kWh/m²</b>
                    </div>
                    <div className="rounded-lg bg-background/60 px-2 py-1">
                      <span className="block text-[9.5px] text-muted-foreground">
                        {t.bookmarkSunnyDays}
                      </span>
                      <b className="text-orange-300 tabular-nums">{record.sunnyDaysCount}/yr</b>
                    </div>
                  </div>
                </div>

                {/* Groq AI Research Synthesis */}
                <div className="rounded-xl border border-primary/25 bg-primary/10 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-bold text-primary">
                      <Sparkles className="size-3 shrink-0" />
                      <span className="truncate">{record.headline}</span>
                    </span>
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => void loadRecord(selected, true)}
                      title={t.bookmarkSearchGroq}
                      className="grid size-5 shrink-0 place-items-center rounded text-primary hover:bg-primary/20 disabled:opacity-50"
                    >
                      <RefreshCw className={cn("size-3", isLoading && "animate-spin")} />
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-foreground/90">
                    {record.recordSummary}
                  </p>
                  {record.currentMonthNote && (
                    <p className="mt-1 text-[10.5px] leading-snug text-yellow-200/90">
                      {record.currentMonthNote}
                    </p>
                  )}
                  <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                    <Sun className="mr-1 inline size-3 text-yellow-300" />
                    {record.tip}
                  </p>
                </div>

                {record.sources.length > 0 && (
                  <div className="truncate text-[10px] text-muted-foreground">
                    {t.bookmarkSources}: {record.sources.join(" · ")}
                  </div>
                )}
              </>
            ) : error ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 p-2.5 text-[11px] text-warning">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void loadRecord(selected, true)}
                  className="shrink-0 font-semibold underline"
                >
                  {t.bookmarkSearchGroq}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Read-Only AI-Controlled Bottom-Left Shade-to-Peak-Sun Indicator */}
      <div
        title={t.aiShadeBarHint}
        className="glass pointer-events-auto flex h-10 items-center gap-2 rounded-full border-primary/25 px-3 text-[10px] font-semibold shadow-xl"
      >
        <span className="select-none text-violet-300">{t.heatLow}</span>

        <SliderPrimitive.Root
          disabled
          min={0}
          max={100}
          step={1}
          value={[Math.round(aiSunPct)]}
          aria-label={t.aiShadeBarHint}
          className="pointer-events-none relative flex h-6 w-24 select-none items-center sm:w-28"
        >
          <SliderPrimitive.Track className="relative h-2 w-full grow overflow-hidden rounded-full bg-gradient-to-r from-violet-600 via-orange-500 to-yellow-300 ring-1 ring-white/15">
            <SliderPrimitive.Range className="absolute h-full bg-transparent" />
          </SliderPrimitive.Track>

          {/* AI-Placed Bookmark Sticker & Indicator Line (non-interactive for user) */}
          <SliderPrimitive.Thumb
            aria-label={t.aiShadeBarHint}
            className="relative flex h-6 w-5 items-center justify-center rounded-md border border-yellow-200/80 bg-background/95 shadow-lg"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-2.5 h-2.5 w-0.5 rounded-full bg-yellow-300"
            />
            <Bookmark
              className={cn(
                "size-3.5 transition-colors",
                zone === "peak"
                  ? "fill-yellow-300 text-yellow-300"
                  : zone === "mid"
                    ? "fill-orange-400 text-orange-400"
                    : "fill-violet-400 text-violet-400",
              )}
            />
          </SliderPrimitive.Thumb>
        </SliderPrimitive.Root>

        <span className="select-none whitespace-nowrap text-yellow-300">{t.heatHigh}</span>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={t.bookmarkTitle}
          className={cn(
            "ml-0.5 inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold tabular-nums transition-colors",
            open
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background/60 text-foreground hover:border-primary/50 hover:text-primary",
          )}
        >
          {isLoading ? (
            <AiThinkingWave label="" className="px-0.5 py-0" />
          ) : (
            <Sparkles className="size-2.5 text-primary" />
          )}
          <span>AI {fmt(Math.round(aiSunPct))}%</span>
        </button>
      </div>
    </div>
  );
}
