import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageShell } from "@/components/sunroof/PageShell";
import { fmt, type Strings } from "@/lib/i18n";
import { DEFAULT_CONFIG, subsidyFor, tariffFor, type SolarConfig } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Solar Assumptions & Settings — SunRoof Thane" },
      {
        name: "description",
        content:
          "Edit electricity tariffs, solar irradiance, performance ratio, and subsidy limits.",
      },
    ],
  }),
  component: SettingsPage,
});

interface FieldDef {
  key: keyof SolarConfig;
  label: keyof Strings;
  step: number;
}

const GROUPS: { titleKey: keyof Strings; fields: FieldDef[] }[] = [
  {
    titleKey: "tariffSection",
    fields: [
      { key: "tariffResidential", label: "cfgTariffResidential", step: 0.5 },
      { key: "tariffCommercial", label: "cfgTariffCommercial", step: 0.5 },
      { key: "tariffSociety", label: "cfgTariffSociety", step: 0.5 },
    ],
  },
  {
    titleKey: "generationSection",
    fields: [
      { key: "irradianceKwhPerKw", label: "cfgIrradiance", step: 50 },
      { key: "performanceRatio", label: "cfgPerformance", step: 0.01 },
      { key: "gridFactor", label: "cfgGrid", step: 0.01 },
      { key: "degradationPerYear", label: "cfgDegradation", step: 0.001 },
    ],
  },
  {
    titleKey: "financialSection",
    fields: [
      { key: "costPerKw", label: "cfgCost", step: 1000 },
      { key: "subsidyCap", label: "cfgSubsidyCap", step: 1000 },
      { key: "areaPerKw", label: "cfgAreaPerKw", step: 0.5 },
      { key: "panelWatt", label: "cfgPanelWatt", step: 10 },
    ],
  },
];

function SettingsPage() {
  const { t, cfg, setCfg, resetCfg, resetAllInputs } = useSolar();

  const samplePreview = useMemo(() => {
    const kw = 3;
    const gross = kw * cfg.costPerKw;
    const subsidy = subsidyFor("residential", kw, cfg);
    const net = Math.max(0, gross - subsidy);
    const yearlyKwh = kw * cfg.irradianceKwhPerKw * cfg.performanceRatio;
    const annualSavings = yearlyKwh * tariffFor("residential", cfg);
    const payback = annualSavings > 0 ? net / annualSavings : 0;
    return { gross, subsidy, net, yearlyKwh, annualSavings, payback };
  }, [cfg]);

  const updateField = (key: keyof SolarConfig, raw: string) => {
    const v = Number(raw);
    if (Number.isFinite(v) && v >= 0) {
      setCfg((prev) => ({ ...prev, [key]: v }));
    }
  };

  return (
    <PageShell
      title={t.settingsTitle}
      subtitle={t.settingsSubtitle}
      action={
        <Button variant="outline" size="sm" onClick={resetCfg} className="whitespace-nowrap">
          <RotateCcw className="size-4" />
          {t.reset}
        </Button>
      }
    >
      <div className="mb-6 rounded-xl border border-border bg-card px-5 py-3 text-xs text-warning">
        {t.settingsNote}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-8">
          {GROUPS.map((group) => (
            <section key={group.titleKey} className="rounded-xl border border-border bg-card p-5">
              <h2 className="mb-4 text-base font-bold">{t[group.titleKey] as string}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {group.fields.map((f) => (
                  <label
                    key={f.key}
                    className="flex flex-col gap-1.5 text-xs text-muted-foreground"
                  >
                    <span>{t[f.label] as string}</span>
                    <Input
                      type="number"
                      step={f.step}
                      min={0}
                      value={cfg[f.key] as number}
                      onChange={(e) => updateField(f.key, e.target.value)}
                      className="tabular-nums text-foreground"
                    />
                    <span className="text-[11px] text-muted-foreground/75">
                      Default: {String(DEFAULT_CONFIG[f.key])}
                    </span>
                  </label>
                ))}
              </div>
            </section>
          ))}
        </div>

        <aside className="flex flex-col gap-6 lg:col-span-4">
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-base font-bold">{t.liveImpactPreview}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t.sampleRoofNote}</p>

            <dl className="mt-5 flex flex-col gap-3 border-t border-border pt-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t.yearlyGeneration}</dt>
                <dd className="font-bold tabular-nums">{fmt(samplePreview.yearlyKwh)} kWh</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t.grossCost}</dt>
                <dd className="font-bold tabular-nums">₹{fmt(samplePreview.gross)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t.subsidyAmount}</dt>
                <dd className="font-bold tabular-nums text-primary">
                  −₹{fmt(samplePreview.subsidy)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t.netCost}</dt>
                <dd className="font-bold tabular-nums">₹{fmt(samplePreview.net)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                <dt className="text-muted-foreground">{t.annualSavings}</dt>
                <dd className="font-bold tabular-nums">₹{fmt(samplePreview.annualSavings)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t.payback}</dt>
                <dd className="font-bold tabular-nums text-primary">
                  {fmt(samplePreview.payback, 1)} {t.years}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-border bg-card p-5">
            <Button variant="outline" onClick={resetAllInputs} className="w-full">
              <RotateCcw className="size-4" />
              {t.resetInputs}
            </Button>
          </section>
        </aside>
      </div>
    </PageShell>
  );
}
