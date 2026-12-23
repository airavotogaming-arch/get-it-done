import { useMemo, useState } from "react";
import {
  Calculator,
  ExternalLink,
  Landmark,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { fmt, fmtInrCompact } from "@/lib/i18n";
import {
  PM_SURYA_GHAR_PORTAL_URL,
  ROI_DEFAULTS,
  calcSolarRoi,
  type Building,
  type Result,
  type RoiMode,
  type SolarConfig,
} from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";

interface RoiCalculatorCardProps {
  building: Building;
  result: Result;
  cfg: SolarConfig;
  onAskAi: (prompt: string) => void;
  className?: string | undefined;
}

export function RoiCalculatorCard({
  building,
  result,
  cfg,
  onAskAi,
  className,
}: RoiCalculatorCardProps) {
  const { lang, t } = useSolar();
  const [mode, setMode] = useState<RoiMode>("cash");
  const [downPaymentPct, setDownPaymentPct] = useState<number>(ROI_DEFAULTS.downPaymentPct);
  const [interestRatePct, setInterestRatePct] = useState<number>(ROI_DEFAULTS.interestRatePct);
  const [tenureYears, setTenureYears] = useState<number>(ROI_DEFAULTS.tenureYears);
  const [tariffEscalationPct, setTariffEscalationPct] = useState<number>(
    Math.round(cfg.tariffEscalationPerYear * 1000) / 10,
  );

  const roi = useMemo(
    () =>
      calcSolarRoi(
        result,
        {
          mode,
          downPaymentPct,
          interestRatePct,
          tenureYears,
          tariffEscalationPct,
        },
        cfg,
      ),
    [result, mode, downPaymentPct, interestRatePct, tenureYears, tariffEscalationPct, cfg],
  );

  const eligibilityNote =
    building.type === "commercial"
      ? t.pmGuideCommercialNote
      : building.type === "society"
        ? t.pmGuideSocietyNote
        : t.pmGuideResidentialNote;

  const explainPrompt = t.roiExplainPrompt
    .replace("{roi}", roi.totalRoiPct.toFixed(0))
    .replace("{annual}", roi.annualizedRoiPct.toFixed(1))
    .replace("{year}", roi.breakEvenYear > 0 ? String(roi.breakEvenYear) : "—")
    .replace("{emi}", fmt(roi.monthlyEmi));

  return (
    <div className={cn("space-y-3", className)}>
      {/* Interactive ROI Calculator */}
      <section className="space-y-3 rounded-xl border border-[#d4f56a]/25 bg-[#141614] p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Calculator className="size-4 shrink-0 text-[#d4f56a]" />
              <span>{t.roiTitle}</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-neutral-400">{t.roiSubtitle}</p>
          </div>
          <span className="shrink-0 rounded-md border border-[#d4f56a]/35 bg-[#d4f56a]/15 px-2 py-0.5 text-[11px] font-bold text-[#d4f56a] tabular-nums">
            {Math.round(roi.totalRoiPct)}%
          </span>
        </div>

        {/* Cash vs Solar Loan Switch */}
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0d0e0d] p-1 text-xs font-semibold">
          {(["cash", "loan"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "rounded-md py-1.5 transition-colors",
                mode === m
                  ? "bg-[#d4f56a] text-[#0c0d0c]"
                  : "text-neutral-400 hover:text-neutral-100",
              )}
            >
              {m === "cash" ? t.roiModeCash : t.roiModeLoan}
            </button>
          ))}
        </div>

        {/* Controls */}
        <div className="space-y-2.5">
          {mode === "loan" && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <RoiSlider
                  label={t.roiDownPayment}
                  value={`${downPaymentPct}%`}
                  min={0}
                  max={80}
                  step={5}
                  sliderValue={downPaymentPct}
                  onChange={setDownPaymentPct}
                />
                <RoiSlider
                  label={t.roiInterestRate}
                  value={`${interestRatePct.toFixed(1)}%`}
                  min={0}
                  max={16}
                  step={0.5}
                  sliderValue={interestRatePct}
                  onChange={setInterestRatePct}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <RoiSlider
                  label={t.roiTenure}
                  value={`${tenureYears} ${t.roiYearsUnit}`}
                  min={1}
                  max={10}
                  step={1}
                  sliderValue={tenureYears}
                  onChange={setTenureYears}
                />
                <RoiSlider
                  label={t.roiTariffInflation}
                  value={`${tariffEscalationPct.toFixed(1)}%`}
                  min={0}
                  max={8}
                  step={0.5}
                  sliderValue={tariffEscalationPct}
                  onChange={setTariffEscalationPct}
                />
              </div>
            </>
          )}
          {mode === "cash" && (
            <RoiSlider
              label={t.roiTariffInflation}
              value={`${tariffEscalationPct.toFixed(1)}%`}
              min={0}
              max={8}
              step={0.5}
              sliderValue={tariffEscalationPct}
              onChange={setTariffEscalationPct}
            />
          )}
        </div>

        {/* Key ROI KPI Grid */}
        <div className="grid grid-cols-2 gap-2">
          <RoiKpi label={t.roiTotalRoi} value={`${fmt(roi.totalRoiPct, 0)}%`} accent />
          <RoiKpi
            label={t.roiAnnualizedRoi}
            value={`${fmt(roi.annualizedRoiPct, 1)}%${t.perYearSuffix}`}
            accent
          />
          <RoiKpi label={t.roiUpfrontCash} value={fmtInrCompact(roi.upfrontCash, lang)} />
          <RoiKpi label={t.roiNetProfit25} value={fmtInrCompact(roi.netProfit25Yr, lang)} />

          {roi.mode === "loan" && (
            <>
              <RoiKpi
                label={t.roiMonthlyEmi}
                value={`${fmtInrCompact(roi.monthlyEmi, lang)}${t.perMonthSuffix}`}
              />
              <RoiKpi label={t.roiTotalInterest} value={fmtInrCompact(roi.totalInterest, lang)} />
              <RoiKpi
                label={t.roiCashflowLoan}
                value={`${roi.monthlyCashflowDuringLoan >= 0 ? "+" : ""}${fmtInrCompact(roi.monthlyCashflowDuringLoan, lang)}${t.perMonthSuffix}`}
              />
              <RoiKpi
                label={t.roiCashflowAfter}
                value={`+${fmtInrCompact(roi.monthlyCashflowAfterLoan, lang)}${t.perMonthSuffix}`}
              />
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0d0e0d] px-2.5 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-neutral-400">
            <TrendingUp className="size-3.5 text-[#d4f56a]" />
            <span>{t.roiBreakEven}</span>
          </span>
          <span className="font-bold text-white tabular-nums">
            {roi.breakEvenYear > 0 ? `${t.roiYearLabel} ${roi.breakEvenYear}` : "—"}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onAskAi(explainPrompt)}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[#d4f56a]/40 bg-[#d4f56a]/15 px-3 text-xs font-semibold text-[#d4f56a] transition-colors hover:bg-[#d4f56a]/25"
        >
          <Sparkles className="size-3.5" />
          <span>{t.roiExplainBtn}</span>
        </button>
      </section>

      {/* Official PM Surya Ghar Government Portal Guide */}
      <section className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#141614] p-3">
        <div className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#d4f56a]/15 text-[#d4f56a]">
            <Landmark className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-white">{t.pmGuideTitle}</h3>
            <p className="mt-0.5 text-[11px] text-neutral-400">{t.pmGuideSubtitle}</p>
          </div>
        </div>

        <p className="rounded-lg border border-[#d4f56a]/25 bg-[#d4f56a]/[0.07] px-2.5 py-2 text-[11px] leading-snug text-neutral-200">
          {eligibilityNote}
        </p>

        <ol className="space-y-1.5 text-[11px] leading-snug text-neutral-300">
          {t.pmGuideSteps.map((stepText, idx) => (
            <li key={stepText} className="flex items-start gap-2">
              <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-[#d4f56a]/15 text-[10px] font-bold text-[#d4f56a] tabular-nums">
                {idx + 1}
              </span>
              <span>{stepText}</span>
            </li>
          ))}
        </ol>

        <div className="rounded-lg border border-white/[0.07] bg-[#0d0e0d] px-2.5 py-2 text-[11px]">
          <div className="font-semibold text-neutral-200">{t.pmGuideDocsTitle}</div>
          <p className="mt-0.5 leading-snug text-neutral-400">{t.pmGuideDocs}</p>
        </div>

        <div className="flex items-start gap-1.5 text-[10px] leading-snug text-amber-300/90">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
          <span>{t.pmGuideWarning}</span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <a
            href={PM_SURYA_GHAR_PORTAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#d4f56a] px-3 text-xs font-bold text-[#0c0d0c] transition-colors hover:bg-[#c5ea54]"
          >
            <span>{t.pmGuideOpenPortal}</span>
            <ExternalLink className="size-3.5 shrink-0" />
          </a>
          <button
            type="button"
            onClick={() => onAskAi(t.aiPromptApply)}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0d0e0d] px-3 text-xs font-semibold text-neutral-100 transition-colors hover:border-[#d4f56a]/45 hover:text-[#d4f56a]"
          >
            <Sparkles className="size-3.5 shrink-0 text-[#d4f56a]" />
            <span>{t.pmGuideAskAi}</span>
          </button>
        </div>
      </section>
    </div>
  );
}

function RoiSlider({
  label,
  value,
  min,
  max,
  step,
  sliderValue,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step: number;
  sliderValue: number;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px]">
        <span className="truncate text-neutral-400">{label}</span>
        <span className="shrink-0 font-bold text-[#d4f56a] tabular-nums">{value}</span>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={[sliderValue]}
        onValueChange={([v]) => onChange(v ?? sliderValue)}
      />
    </div>
  );
}

function RoiKpi({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2",
        accent ? "border-[#d4f56a]/30 bg-[#d4f56a]/[0.08]" : "border-white/[0.07] bg-[#0d0e0d]",
      )}
    >
      <div className="truncate text-[10px] text-neutral-400">{label}</div>
      <div
        className={cn(
          "mt-0.5 text-xs font-bold tabular-nums",
          accent ? "text-[#d4f56a]" : "text-white",
        )}
      >
        {value}
      </div>
    </div>
  );
}
