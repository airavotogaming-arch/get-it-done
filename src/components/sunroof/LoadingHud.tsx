import { useEffect, useState } from "react";
import { Compass, Cpu, Radio, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Building } from "@/lib/solar";
import type { Strings } from "@/lib/i18n";

export type FlightPhase = "ascend" | "transit" | "lock";

interface AerialMapHudProps {
  active: boolean;
  phase: FlightPhase | null;
  scanning?: boolean;
  target: Building | null;
  t: Strings;
  lang: "en" | "mr";
}

export function AerialMapHud({
  active,
  phase,
  scanning = false,
  target,
  t,
  lang,
}: AerialMapHudProps) {
  if (!active && !scanning) return null;

  const effectivePhase: FlightPhase = phase ?? (scanning ? "transit" : "lock");
  const headline = scanning
    ? t.hudScanning
    : effectivePhase === "lock"
      ? t.hudLocking
      : t.hudRelocating;

  const stages: Array<{ id: FlightPhase; label: string }> = [
    { id: "ascend", label: t.hudAscend },
    { id: "transit", label: t.hudTransit },
    { id: "lock", label: t.hudLock },
  ];
  const activeIdx = stages.findIndex((s) => s.id === effectivePhase);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden transition-opacity duration-300"
    >
      {/* Subtle GTA-style tactical vignette & radar grid */}
      <div className="sr-tactical-grid absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_22%,rgba(7,10,12,0.58)_100%)]" />

      {/* Horizontal laser scan sweep */}
      <div className="sr-scanline absolute inset-x-0 top-0 h-14" />

      {/* Center Reticle + Corner Target Lock Brackets */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <div
          className={cn(
            "relative grid size-36 place-items-center transition-transform duration-300 sm:size-44",
            effectivePhase === "ascend"
              ? "scale-110"
              : effectivePhase === "lock"
                ? "scale-95"
                : "scale-100",
          )}
        >
          <span className="sr-sonar-ring absolute inset-4 rounded-full border border-primary/50" />
          <span className="sr-radar-sweep absolute inset-2 rounded-full border border-primary/25" />

          {/* Four Tactical Brackets */}
          <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-md border-l-2 border-t-2 border-primary" />
          <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-md border-r-2 border-t-2 border-primary" />
          <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-md border-b-2 border-l-2 border-primary" />
          <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-md border-b-2 border-r-2 border-primary" />

          {/* Center Crosshair Dot */}
          <span className="grid size-8 place-items-center rounded-full border border-primary/40 bg-background/60 backdrop-blur-sm">
            <Compass className="size-4 animate-pulse text-primary" />
          </span>
        </div>
      </div>

      {/* Top-Center Sleek Telemetry Pill */}
      <div className="absolute left-1/2 top-16 -translate-x-1/2 sm:top-20">
        <div className="glass sr-ai-shimmer flex items-center gap-3 rounded-2xl border-primary/40 px-4 py-2 shadow-2xl">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
            <Radio className="size-4 animate-pulse" />
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-bold tracking-wider text-primary uppercase">
              <span className="size-1.5 rounded-full bg-primary" />
              <span>{headline}</span>
            </div>
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <span className="max-w-[180px] truncate">
                {target ? target.name : t.osmLoadingArea}
              </span>
              {target && (
                <span className="hidden text-[10px] text-muted-foreground tabular-nums sm:inline">
                  {target.lat.toFixed(4)}°N, {target.lng.toFixed(4)}°E ·{" "}
                  {lang === "mr" ? target.localityMr : target.locality}
                </span>
              )}
            </div>
          </div>

          {/* 3-Step GTA Aerial Phase Strip */}
          <div className="hidden items-center gap-1 border-l border-border pl-3 sm:flex">
            {stages.map((stage, idx) => (
              <span
                key={stage.id}
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase transition-all",
                  idx === activeIdx
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : idx < activeIdx
                      ? "bg-primary/20 text-primary"
                      : "bg-accent/60 text-muted-foreground",
                )}
              >
                {stage.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AiThinkingWave({ label, className }: { label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="sr-ai-wave" aria-hidden="true">
        <span className="sr-ai-wave-bar" />
        <span className="sr-ai-wave-bar" />
        <span className="sr-ai-wave-bar" />
        <span className="sr-ai-wave-bar" />
      </span>
      {label && <span className="text-[11px] font-medium text-primary/90">{label}</span>}
    </span>
  );
}

export function AiThinkingCard({
  stages,
  title,
  className,
}: {
  stages: readonly string[];
  title?: string;
  className?: string;
}) {
  const [stageIdx, setStageIdx] = useState(0);

  useEffect(() => {
    if (stages.length <= 1) return;
    const timer = setInterval(() => {
      setStageIdx((cur) => (cur + 1) % stages.length);
    }, 950);
    return () => clearInterval(timer);
  }, [stages.length]);

  const currentStage = stages[stageIdx] ?? stages[0] ?? "";

  return (
    <div className={cn("sr-ai-shimmer space-y-1.5 rounded-lg bg-background/40 p-2", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
          <Cpu className="size-3.5 animate-pulse text-primary" />
          <span>{title ?? currentStage}</span>
        </span>
        <AiThinkingWave />
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-primary/90">
        <Sparkles className="size-3 shrink-0" />
        <span className="truncate">{currentStage}</span>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-full bg-primary/15">
        <div className="sr-ai-shimmer h-full w-2/3 rounded-full bg-primary/70" />
      </div>
    </div>
  );
}
