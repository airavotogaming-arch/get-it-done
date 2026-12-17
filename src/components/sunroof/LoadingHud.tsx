import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Cpu, Radio, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmt, fmtInrCompact, type Lang, type Strings } from "@/lib/i18n";
import type { Building } from "@/lib/solar";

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

interface RadarDot {
  x: number;
  y: number;
  angle: number;
  normR: number;
  baseAlpha: number;
  isNode: boolean;
}

function buildRadarDots(size: number): RadarDot[] {
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.45;
  const step = 7;
  const dots: RadarDot[] = [];

  const nodeTargets = [
    { a: -2.25, r: 0.68 },
    { a: -0.62, r: 0.56 },
    { a: 0.88, r: 0.72 },
    { a: 2.38, r: 0.61 },
  ];

  for (let py = step; py < size; py += step) {
    for (let px = step; px < size; px += step) {
      const dx = px - cx;
      const dy = py - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 38 || dist > outerR) continue;

      const u = dx / outerR;
      const v = dy / outerR;

      // Multi-octave topographic / rooftop cluster silhouette across the radar disc
      const n1 = Math.sin(u * 4.4 + 0.6) * Math.cos(v * 3.8 - 0.4);
      const n2 = Math.sin((u + v) * 6.5 - 1.1) * Math.cos((u - v) * 5.2 + 0.7);
      const ridge = n1 * 0.62 + n2 * 0.38;
      if (ridge < -0.14) continue;

      const normR = dist / outerR;
      const edgeFade = Math.max(0, 1 - Math.pow(normR, 2.2));
      const baseAlpha = Math.min(0.46, (0.12 + (ridge + 0.14) * 0.38) * edgeFade);
      if (baseAlpha < 0.04) continue;

      const angle = Math.atan2(dy, dx);
      dots.push({
        x: px,
        y: py,
        angle,
        normR,
        baseAlpha,
        isNode: false,
      });
    }
  }

  for (const nt of nodeTargets) {
    dots.push({
      x: cx + Math.cos(nt.a) * outerR * nt.r,
      y: cy + Math.sin(nt.a) * outerR * nt.r,
      angle: nt.a,
      normR: nt.r,
      baseAlpha: 0.65,
      isNode: true,
    });
  }

  return dots;
}

function positiveAngleDiff(beam: number, target: number): number {
  const twoPi = Math.PI * 2;
  return (((beam - target) % twoPi) + twoPi) % twoPi;
}

export function AiRadarTransition({
  building,
  monthlyBillInr,
  lang,
  t,
  fading = false,
  done = false,
  onSkip,
}: {
  building: Building;
  monthlyBillInr: number;
  lang: Lang;
  t: Strings;
  fading?: boolean;
  done?: boolean;
  onSkip: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageIdx, setStageIdx] = useState(0);
  const stages = t.aiRadarStages;
  const canvasLogicalSize = 328;
  const dots = useMemo(() => buildRadarDots(canvasLogicalSize), []);

  useEffect(() => {
    setStageIdx(0);
    if (stages.length <= 1) return;
    const timer = window.setInterval(() => {
      setStageIdx((cur) => (cur + 1) % stages.length);
    }, 720);
    return () => window.clearInterval(timer);
  }, [building.id, stages.length]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = canvasLogicalSize;
    canvas.width = size * dpr;
    canvas.height = size * dpr;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = size * 0.45;
    const innerR = 34;
    const trailSpan = Math.PI * 0.42; // ~75deg clockwise trailing wake
    const speedRadPerSec = (Math.PI * 2) / 4.4;
    const startAngle = -Math.PI / 2;
    let rafId = 0;
    let t0 = performance.now();

    const drawFrame = (now: number) => {
      const elapsedSec = reduceMotion ? 0 : (now - t0) / 1000;
      const beamAngle = startAngle + elapsedSec * speedRadPerSec;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      // Soft ambient lime aura near upper-center of the radar disc
      const ambient = ctx.createRadialGradient(cx, cy, innerR * 0.5, cx, cy, outerR);
      ambient.addColorStop(0, "rgba(212, 245, 106, 0.08)");
      ambient.addColorStop(0.55, "rgba(212, 245, 106, 0.025)");
      ambient.addColorStop(1, "rgba(8, 9, 9, 0)");
      ctx.fillStyle = ambient;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fill();

      // Dotted urban/topography field illuminated by the passing lime laser wake
      for (let i = 0; i < dots.length; i++) {
        const dot = dots[i]!;
        const diff = positiveAngleDiff(beamAngle, dot.angle);
        const wake = diff < trailSpan ? 1 - diff / trailSpan : 0;
        const wakeBoost = wake * wake;

        if (dot.isNode) {
          const alpha = Math.min(1, 0.32 + wakeBoost * 0.68);
          ctx.fillStyle = `rgba(212, 245, 106, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dot.x, dot.y, 2.3 + wakeBoost * 1.1, 0, Math.PI * 2);
          ctx.fill();

          if (wakeBoost > 0.08) {
            ctx.strokeStyle = `rgba(212, 245, 106, ${(wakeBoost * 0.48).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(dot.x, dot.y, 4 + (1 - wake) * 9, 0, Math.PI * 2);
            ctx.stroke();
          }
          continue;
        }

        const limeMix = wakeBoost;
        const r = Math.round(145 + (212 - 145) * limeMix);
        const g = Math.round(155 + (245 - 155) * limeMix);
        const b = Math.round(148 + (106 - 148) * limeMix);
        const alpha = Math.min(0.92, dot.baseAlpha + wakeBoost * 0.56);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, 1.35 + wakeBoost * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }

      // Concentric crisp 1px circular radar rings
      const rings = [0.43, 0.71, 1.0];
      for (let i = 0; i < rings.length; i++) {
        const ringR = outerR * rings[i]!;
        ctx.strokeStyle = i === 2 ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.065)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Conical rotating sweep wedge trailing counter-clockwise behind leading laser line
      const wedgeSlices = 22;
      for (let s = 0; s < wedgeSlices; s++) {
        const t0Slice = s / wedgeSlices;
        const t1Slice = (s + 1) / wedgeSlices;
        const aEnd = beamAngle - t0Slice * trailSpan;
        const aStart = beamAngle - t1Slice * trailSpan;
        const sliceAlpha = Math.pow(1 - t0Slice, 1.8) * 0.16;
        const radialGrad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
        radialGrad.addColorStop(0, `rgba(212, 245, 106, ${(sliceAlpha * 1.15).toFixed(3)})`);
        radialGrad.addColorStop(0.75, `rgba(212, 245, 106, ${(sliceAlpha * 0.65).toFixed(3)})`);
        radialGrad.addColorStop(1, "rgba(212, 245, 106, 0)");

        ctx.fillStyle = radialGrad;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(aStart) * innerR, cy + Math.sin(aStart) * innerR);
        ctx.arc(cx, cy, outerR, aStart, aEnd);
        ctx.arc(cx, cy, innerR, aEnd, aStart, true);
        ctx.closePath();
        ctx.fill();
      }

      // Crisp leading electric-lime laser ray
      const rayEndX = cx + Math.cos(beamAngle) * outerR;
      const rayEndY = cy + Math.sin(beamAngle) * outerR;
      const rayStartX = cx + Math.cos(beamAngle) * innerR;
      const rayStartY = cy + Math.sin(beamAngle) * innerR;
      const rayGrad = ctx.createLinearGradient(rayStartX, rayStartY, rayEndX, rayEndY);
      rayGrad.addColorStop(0, "rgba(212, 245, 106, 0.95)");
      rayGrad.addColorStop(0.65, "rgba(212, 245, 106, 0.72)");
      rayGrad.addColorStop(1, "rgba(212, 245, 106, 0.06)");

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 1.6;
      ctx.shadowColor = "rgba(212, 245, 106, 0.65)";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(rayStartX, rayStartY);
      ctx.lineTo(rayEndX, rayEndY);
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.restore();
      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    t0 = performance.now();
    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [dots]);

  const currentStage = stages[stageIdx] ?? stages[0] ?? "";
  const headline = (done ? t.aiRadarDoneHeadline : t.aiRadarHeadline).replace(
    "{name}",
    building.name,
  );
  const subtitle = done
    ? t.aiRadarDoneSubtitle
    : t.aiRadarSubtitle
        .replace("{area}", fmt(building.footprint))
        .replace("{bill}", fmtInrCompact(monthlyBillInr, lang));

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={headline}
      className={cn(
        "fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#080909]/96 px-6 backdrop-blur-md transition-opacity duration-500",
        fading ? "pointer-events-none opacity-0" : "opacity-100",
      )}
    >
      {/* Subtle bottom/center radial vignette glow matching obsidian dark UI */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(212,245,106,0.065),transparent_56%)]"
      />

      <div className="relative flex w-full max-w-lg flex-col items-center">
        {/* Circular Radar Disc + Center Geometric Groq AI Emblem */}
        <div className="relative grid size-[296px] place-items-center sm:size-[328px]">
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className={cn(
              "size-full select-none transition-opacity duration-500",
              done && "opacity-25",
            )}
          />

          {/* Success: raised 3D tick badge once the analysis has finished */}
          {done && (
            <div className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 [perspective:600px]">
              <div className="sr-tick-pop relative grid size-28 place-items-center rounded-full bg-[radial-gradient(circle_at_32%_24%,#f4ffc4_0%,#d4f56a_42%,#9dbb3f_100%)] shadow-[0_8px_0_#6f8a26,0_26px_48px_rgba(212,245,106,0.34),inset_0_3px_0_rgba(255,255,255,0.65),inset_0_-10px_18px_rgba(60,80,10,0.35)] sm:size-32">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-5 top-2.5 h-9 rounded-full bg-gradient-to-b from-white/55 to-transparent blur-[2px]"
                />
                <svg
                  viewBox="0 0 48 48"
                  fill="none"
                  aria-hidden="true"
                  className="relative size-16 drop-shadow-[0_2px_0_rgba(255,255,255,0.45)] sm:size-[72px]"
                >
                  <path
                    className="sr-tick-draw"
                    d="M12 25.5 L21 34 L37 15.5"
                    stroke="#0b0d0a"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pathLength={1}
                  />
                </svg>
              </div>
            </div>
          )}

          {/* Centered Dark Hub with Geometric 6-Petal Electric Lime AI Star */}
          <div
            className={cn(
              "absolute left-1/2 top-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-[#101211] shadow-[0_0_30px_rgba(212,245,106,0.16),inset_0_1px_0_rgba(255,255,255,0.09)]",
              done && "hidden",
            )}
          >
            <svg
              viewBox="0 0 36 36"
              fill="none"
              aria-hidden="true"
              className="size-8 text-[#d4f56a]"
            >
              {[0, 60, 120, 180, 240, 300].map((deg) => (
                <path
                  key={deg}
                  d="M18 4.2 L20.1 13.6 L18 15.8 L15.9 13.6 Z"
                  fill="currentColor"
                  transform={`rotate(${deg} 18 18)`}
                />
              ))}
            </svg>
          </div>
        </div>

        {/* Sleek Dark Glass Live Status Capsule */}
        <div className="-mt-6 relative z-10 inline-flex max-w-full items-center gap-2.5 rounded-full border border-white/14 bg-[#111312]/95 px-4 py-2 shadow-[0_14px_34px_rgba(0,0,0,0.85)]">
          {done ? (
            <span
              aria-hidden="true"
              className="grid size-4 shrink-0 place-items-center rounded-full bg-[#d4f56a] text-[#0b0d0a]"
            >
              <svg viewBox="0 0 12 12" fill="none" className="size-2.5">
                <path
                  d="M2.5 6.4 L5 8.8 L9.5 3.6"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="size-4 shrink-0 rounded-full border-[1.75px] border-white/12 border-t-[#d4f56a] animate-spin motion-reduce:animate-none"
            />
          )}
          <span
            className={cn(
              "truncate text-xs font-medium sm:text-sm",
              done ? "text-[#d4f56a]" : "text-neutral-100",
            )}
          >
            {done ? t.aiRadarDoneStatus : currentStage}
          </span>
        </div>

        {/* Centered Headline + Two-Line Description */}
        <h2 className="mt-5 max-w-md text-center text-xl font-bold tracking-tight text-white sm:text-2xl">
          {headline}
        </h2>
        <p className="mt-2 max-w-md text-center text-xs leading-relaxed text-neutral-400 tabular-nums sm:text-sm">
          {subtitle}
        </p>

        {/* Quiet User Escape Control */}
        <button
          type="button"
          onClick={onSkip}
          className={cn(
            "mt-6 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs font-medium text-neutral-400 transition-colors hover:border-[#d4f56a]/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]",
            done && "invisible",
          )}
        >
          {t.aiRadarSkip}
        </button>
      </div>
    </div>
  );
}
