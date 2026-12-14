import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader2, RotateCcw, Send, Sparkles, Sun, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  fetchSolarResearch,
  streamSolarAdvisor,
  type SolarAdvisorContext,
  type SolarResearchResult,
} from "@/lib/ai";
import { fmt } from "@/lib/i18n";
import type { Building, Inputs, Result, RoofPanelFit } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { AiThinkingWave } from "./LoadingHud";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface SolarAdvisorProps {
  building: Building | null;
  inputs: Inputs | null;
  result: Result | null;
  panelFit?: RoofPanelFit | null | undefined;
  variant?: "glass" | "card" | undefined;
  compact?: boolean | undefined;
  onClose?: (() => void) | undefined;
  className?: string | undefined;
}

export function SolarAdvisor({
  building,
  inputs,
  result,
  panelFit,
  variant = "glass",
  compact = false,
  onClose,
  className,
}: SolarAdvisorProps) {
  const { lang, t, researchMap, saveResearch } = useSolar();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const research: SolarResearchResult | undefined = building ? researchMap[building.id] : undefined;

  const context = useMemo<SolarAdvisorContext | undefined>(() => {
    if (!building || !inputs || !result) return undefined;
    return {
      buildingName: building.name,
      locality: lang === "mr" ? building.localityMr : building.locality,
      buildingType: building.type,
      footprintM2: building.footprint,
      suitabilityPct: building.suitability,
      usableAreaM2: result.usableArea,
      usablePct: inputs.roofPct,
      monthlyBillInr: inputs.bill,
      systemKw: result.systemKw,
      panels: result.panels,
      panelWatt: result.panelWatt,
      fittedPanels: panelFit?.fittedCount,
      roofAxisDeg: panelFit?.roofAxisDeg,
      yearlyKwh: result.yearlyKwh,
      dailyKwh: result.dailyKwh,
      perPanelDailyKwh: result.perPanelDailyKwh,
      recommendedInverterKw: result.recommendedInverterKw,
      annualSavingsInr: result.annualSavings,
      grossCostInr: result.grossCost,
      subsidyInr: result.subsidy,
      netCostInr: result.netCost,
      paybackYears: result.payback,
      net25YearInr: result.cumulative[25] ?? 0,
      billCoverPct: result.billCover * 100,
      co2KgPerYear: result.co2,
      tariffInrPerKwh: result.tariff,
      effectiveIrradiance: result.effectiveIrradiance,
      effectivePr: result.effectivePr,
      isCalibrated: result.isCalibrated,
      sunshineHoursPerYear: research?.calibration?.sunshineHoursPerYear,
      meanTempC: research?.calibration?.meanTempC,
      yearLabel: research?.calibration?.yearLabel,
    };
  }, [building, inputs, result, panelFit, lang, research]);

  useEffect(() => {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    setStreaming(false);
  }, [building?.id]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streaming]);

  const prompts = [t.aiPromptPayback, t.aiPromptSubsidy, t.aiPromptSizing, t.aiPromptMonsoon];

  const runPastReportAudit = async () => {
    if (!building || !inputs || !result || auditing) return;
    setAuditing(true);
    setError(null);
    try {
      const data = await fetchSolarResearch({
        buildingName: building.name,
        locality: lang === "mr" ? building.localityMr : building.locality,
        lat: building.lat,
        lng: building.lng,
        buildingType: building.type,
        footprintM2: building.footprint,
        suitabilityPct: building.suitability,
        usableAreaM2: result.usableArea,
        usablePct: inputs.roofPct,
        monthlyBillInr: inputs.bill,
        systemKw: result.systemKw,
        panels: result.panels,
        panelWatt: result.panelWatt,
        fittedPanels: panelFit?.fittedCount ?? result.panels,
        roofAxisDeg: panelFit?.roofAxisDeg ?? 0,
        tariffInrPerKwh: result.tariff,
        subsidyInr: result.subsidy,
        netCostInr: result.netCost,
        lang,
      });
      saveResearch(building.id, data);
      if (data.aiSummary) {
        setMessages((prev) => [
          ...prev,
          {
            id: `audit-${Date.now()}`,
            role: "assistant",
            content: data.aiSummary,
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("AI_NOT_CONFIGURED") ? t.aiNotConfigured : t.aiError);
    } finally {
      setAuditing(false);
    }
  };

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (q.length < 2 || streaming) return;

    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      content: q,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const nextHistory = messages
      .filter((m) => m.content.trim().length > 0)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: "assistant", content: "" }]);
    setDraft("");
    setError(null);
    setStreaming(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamSolarAdvisor(
        {
          question: q,
          lang,
          history: nextHistory,
          ...(context ? { context } : {}),
        },
        (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
          );
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("AI_NOT_CONFIGURED") ? t.aiNotConfigured : t.aiError);
      setMessages((prev) => prev.filter((m) => !(m.id === assistantId && !m.content)));
    } finally {
      setStreaming(false);
    }
  };

  return (
    <section
      aria-label={t.aiAdvisor}
      className={cn(
        variant === "glass"
          ? "glass pointer-events-auto flex flex-col rounded-[18px] p-4"
          : "flex flex-col rounded-xl border border-border bg-card p-5",
        (streaming || auditing) && "sr-ai-shimmer border-primary/40",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
            <Sparkles className="size-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold leading-tight">{t.aiAdvisor}</h3>
            <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
              {building
                ? `${building.name} · ${fmt(result?.systemKw ?? 0, 1)} kW`
                : t.aiAdvisorSubtitle}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setMessages([]);
                setError(null);
              }}
              title={t.aiClear}
              aria-label={t.aiClear}
              className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t.aiClear}
              className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      {/* Past solar archive verification bar */}
      {building && result && (
        <div className="mt-3 rounded-xl border border-border bg-background/50 p-2.5">
          {research?.calibration ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-primary">
                  <CheckCircle2 className="size-3.5" />
                  {t.calibratedBadge}
                </span>
                <button
                  type="button"
                  disabled={auditing}
                  onClick={() => void runPastReportAudit()}
                  className="text-[11px] font-medium text-muted-foreground hover:text-primary"
                >
                  {auditing ? t.auditingRoof : t.aiAuditTitle}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <div className="rounded-lg bg-accent/60 px-2 py-1">
                  <div className="text-[10px] text-muted-foreground">{t.measuredGhi}</div>
                  <div className="font-bold tabular-nums">
                    {fmt(research.calibration.annualGhiKwhM2)} kWh/m²
                  </div>
                </div>
                <div className="rounded-lg bg-accent/60 px-2 py-1">
                  <div className="text-[10px] text-muted-foreground">{t.sunshineHours}</div>
                  <div className="font-bold tabular-nums">
                    {fmt(research.calibration.sunshineHoursPerYear)} h
                  </div>
                </div>
                <div className="rounded-lg bg-accent/60 px-2 py-1">
                  <div className="text-[10px] text-muted-foreground">{t.thermalPr}</div>
                  <div className="font-bold tabular-nums">
                    {research.calibration.tempDeratedPr.toFixed(2)} (
                    {research.calibration.meanTempC}°C)
                  </div>
                </div>
              </div>
              {research.sources.length > 0 && (
                <div className="text-[10px] leading-tight text-muted-foreground">
                  {t.researchSources}: {research.sources.join(" · ")}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={auditing}
              onClick={() => void runPastReportAudit()}
              className={cn(
                "flex w-full items-center justify-center gap-2 rounded-lg bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/25 disabled:opacity-80",
                auditing && "sr-ai-shimmer",
              )}
            >
              {auditing ? (
                <AiThinkingWave label={t.auditingRoof} />
              ) : (
                <>
                  <Sun className="size-3.5" />
                  <span>{t.runAiAudit}</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {messages.length === 0 ? (
        <div className="mt-3 flex flex-col gap-2.5">
          <p className="text-xs leading-relaxed text-muted-foreground">{t.aiEmptyHint}</p>
          <div className="flex flex-wrap gap-1.5">
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={streaming}
                onClick={() => void sendQuestion(prompt)}
                className="rounded-lg border border-border bg-accent/60 px-2.5 py-1.5 text-left text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className={cn(
            "no-scrollbar mt-3 flex flex-col gap-2.5 overflow-y-auto pr-0.5",
            compact ? "max-h-36" : "max-h-64",
          )}
        >
          {messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "rounded-xl px-3 py-2 text-xs leading-relaxed",
                m.role === "user"
                  ? "ml-6 self-end bg-primary/15 text-foreground"
                  : "mr-3 border border-border bg-background/60 text-foreground",
              )}
            >
              {m.content ? (
                <SafeMessageText text={m.content} />
              ) : (
                <AiThinkingWave label={t.aiThinking} />
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          {error}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(draft);
        }}
        className="mt-3 flex items-center gap-2"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t.aiPlaceholder}
          aria-label={t.aiPlaceholder}
          maxLength={600}
          className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-background/70 px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
        />
        <Button
          type="submit"
          size="sm"
          disabled={streaming || draft.trim().length < 2}
          aria-label={t.aiSend}
          className="h-9 shrink-0 rounded-xl px-3"
        >
          {streaming ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          <span className="hidden sm:inline">{t.aiSend}</span>
        </Button>
      </form>
    </section>
  );
}

/** Renders plain text lines and simple **bold** spans safely using React nodes. */
function SafeMessageText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-0.5" />;
        const segments = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={i}>
            {segments.map((seg, j) =>
              seg.startsWith("**") && seg.endsWith("**") && seg.length > 4 ? (
                <strong key={j} className="font-semibold text-foreground">
                  {seg.slice(2, -2)}
                </strong>
              ) : (
                <span key={j}>{seg}</span>
              ),
            )}
          </p>
        );
      })}
    </div>
  );
}
