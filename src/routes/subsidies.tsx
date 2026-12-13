import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { PageShell } from "@/components/sunroof/PageShell";
import { MonthlyBars } from "@/components/sunroof/charts";
import { fmt } from "@/lib/i18n";
import { subsidyFor, tariffFor, type BuildingType } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/subsidies")({
  head: () => ({
    meta: [
      { title: "Subsidies & Methodology — SunRoof Thane" },
      {
        name: "description",
        content:
          "Explore PM Surya Ghar subsidy slabs, MSEDCL tariffs, and Thane solar calculation rules.",
      },
    ],
  }),
  component: SubsidiesPage,
});

function SubsidiesPage() {
  const { t, cfg } = useSolar();
  const [category, setCategory] = useState<BuildingType>("residential");
  const [kw, setKw] = useState(3);

  const estimate = useMemo(() => {
    const gross = kw * cfg.costPerKw;
    const subsidy = subsidyFor(category, kw, cfg);
    const net = Math.max(0, gross - subsidy);
    const yearlyKwh = kw * cfg.irradianceKwhPerKw * cfg.performanceRatio;
    const tariff = tariffFor(category, cfg);
    const annualSavings = yearlyKwh * tariff;
    const payback = annualSavings > 0 ? net / annualSavings : 0;
    return { gross, subsidy, net, yearlyKwh, tariff, annualSavings, payback };
  }, [category, kw, cfg]);

  const seasonalKwh = useMemo(
    () => cfg.monthlyShare.map((share) => share * cfg.irradianceKwhPerKw * cfg.performanceRatio),
    [cfg],
  );

  const interpolate = (tpl: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v), tpl);

  return (
    <PageShell
      title={t.subsidiesTitle}
      subtitle={t.subsidiesSubtitle}
      action={
        <Button asChild variant="outline" size="sm" className="whitespace-nowrap">
          <Link to="/settings">
            <Settings className="size-4" />
            {t.settings}
          </Link>
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Interactive subsidy & output calculator */}
        <section className="rounded-xl border border-border bg-card p-5 lg:col-span-6">
          <h2 className="text-base font-bold">{t.quickEstimator}</h2>

          <div className="mt-5 flex flex-col gap-5">
            <div>
              <div className="mb-2 text-xs text-muted-foreground">{t.buildingCategory}</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-background p-1">
                {(["residential", "society", "commercial"] as const).map((ty) => (
                  <button
                    key={ty}
                    type="button"
                    onClick={() => setCategory(ty)}
                    aria-pressed={category === ty}
                    className={cn(
                      "h-9 whitespace-nowrap rounded-md px-2 text-xs font-semibold transition-colors",
                      category === ty
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t[ty]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{t.proposedSize}</span>
                <span className="font-bold tabular-nums">{fmt(kw, 1)} kW</span>
              </div>
              <Slider
                min={1}
                max={category === "residential" ? 15 : 100}
                step={category === "residential" ? 0.5 : 5}
                value={[kw]}
                onValueChange={([v]) => setKw(v ?? kw)}
              />
            </div>

            <dl className="grid grid-cols-2 gap-4 border-t border-border pt-4">
              <div>
                <dt className="text-xs text-muted-foreground">{t.estimatedSubsidy}</dt>
                <dd className="mt-1 text-xl font-extrabold tabular-nums text-primary">
                  ₹{fmt(estimate.subsidy)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t.estimatedNetCost}</dt>
                <dd className="mt-1 text-xl font-extrabold tabular-nums">₹{fmt(estimate.net)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t.estimatedYearlyOutput}</dt>
                <dd className="mt-1 text-base font-bold tabular-nums">
                  {fmt(estimate.yearlyKwh)} kWh
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t.estimatedPayback}</dt>
                <dd className="mt-1 text-base font-bold tabular-nums">
                  {fmt(estimate.payback, 1)} {t.years}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Active subsidy & tariff rules */}
        <section className="rounded-xl border border-border bg-card p-5 lg:col-span-6">
          <h2 className="text-base font-bold">{t.slabRulesTitle}</h2>
          <div className="mt-4 divide-y divide-border text-sm">
            <div className="py-3 first:pt-0">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{t.residential}</span>
                <span className="tabular-nums text-muted-foreground">
                  ₹{fmt(cfg.tariffResidential, 1)}/kWh
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {interpolate(t.residentialRule, {
                  first: fmt(cfg.subsidyFirst2Kw),
                  third: fmt(cfg.subsidyThirdKw),
                  cap: fmt(cfg.subsidyCap),
                })}
              </p>
            </div>

            <div className="py-3">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{t.society}</span>
                <span className="tabular-nums text-muted-foreground">
                  ₹{fmt(cfg.tariffSociety, 1)}/kWh
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {interpolate(t.societyRule, {
                  perKw: fmt(cfg.subsidySocietyPerKw),
                  maxKw: fmt(cfg.subsidySocietyMaxKw),
                })}
              </p>
            </div>

            <div className="py-3 last:pb-0">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{t.commercial}</span>
                <span className="tabular-nums text-muted-foreground">
                  ₹{fmt(cfg.tariffCommercial, 1)}/kWh
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {interpolate(t.commercialRule, {
                  tariff: fmt(cfg.tariffCommercial, 1),
                })}
              </p>
            </div>
          </div>
        </section>

        {/* Seasonality & methodology */}
        <section className="rounded-xl border border-border bg-card p-5 lg:col-span-12">
          <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="text-base font-bold">{t.seasonalityTitle}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{t.seasonalityDesc}</p>
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">
              1 kW → {fmt(cfg.irradianceKwhPerKw * cfg.performanceRatio)} {t.perYear}
            </span>
          </div>

          <div className="h-48">
            <MonthlyBars values={seasonalKwh} labels={t.months} />
          </div>

          <div className="mt-6 grid gap-3 border-t border-border pt-4 text-xs text-muted-foreground md:grid-cols-3">
            <div className="rounded-lg bg-background p-3 font-mono">{t.formulaArea}</div>
            <div className="rounded-lg bg-background p-3 font-mono">
              {interpolate(t.formulaPower, {
                areaPerKw: fmt(cfg.areaPerKw),
                panelWatt: fmt(cfg.panelWatt),
              })}
            </div>
            <div className="rounded-lg bg-background p-3 font-mono">
              {interpolate(t.formulaYield, {
                irradiance: fmt(cfg.irradianceKwhPerKw),
                pr: String(cfg.performanceRatio),
              })}
            </div>
          </div>
        </section>
      </div>
    </PageShell>
  );
}
