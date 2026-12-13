import { useMemo } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, FileDown, MapPin, RotateCcw, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { PageShell } from "@/components/sunroof/PageShell";
import { CountUp, Ring } from "@/components/sunroof/bits";
import { MonthlyBars, SavingsArea } from "@/components/sunroof/charts";
import { fmt } from "@/lib/i18n";
import { BUILDINGS, calc, defaultInputs } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";

export const Route = createFileRoute("/buildings/$id")({
  head: ({ params }) => {
    const building = BUILDINGS.find((b) => b.id === params.id);
    return {
      meta: [
        {
          title: building
            ? `${building.name} — SunRoof Thane`
            : "Building Assessment — SunRoof Thane",
        },
        {
          name: "description",
          content: building
            ? `Rooftop solar potential, monthly output, subsidy, and 25-year savings for ${building.name}, ${building.locality}.`
            : "Rooftop solar assessment details.",
        },
      ],
    };
  },
  component: BuildingDetailPage,
});

function BuildingDetailPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const {
    t,
    lang,
    cfg,
    buildings,
    analyzed,
    toggleAnalyzed,
    inputsFor,
    patchInputs,
    setSelectedId,
    downloadPdf,
  } = useSolar();

  const building = buildings.find((b) => b.id === id);

  const inp = building ? inputsFor(building) : null;
  const res = useMemo(
    () => (building && inp ? calc(building, inp, cfg) : null),
    [building, inp, cfg],
  );

  if (!building || !inp || !res) {
    return (
      <PageShell
        title={t.notFoundTitle}
        subtitle={t.notFoundDesc}
        breadcrumb={{ label: t.buildingsNav, to: "/buildings" }}
      >
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <Button asChild>
            <Link to="/buildings">
              <ArrowLeft className="size-4" />
              {t.backToBuildings}
            </Link>
          </Button>
        </div>
      </PageShell>
    );
  }

  const isAnalyzed = analyzed.has(building.id);
  const milestoneYears = Array.from(
    new Set([1, 3, 5, 10, 15, 20, 25, ...(res.breakEvenYear > 0 ? [res.breakEvenYear] : [])]),
  ).sort((a, b) => a - b);

  const openOnMap = () => {
    setSelectedId(building.id);
    void navigate({ to: "/" });
  };

  const resetBuilding = () => {
    patchInputs(building.id, defaultInputs(building, cfg));
  };

  return (
    <PageShell
      title={building.name}
      subtitle={building.address}
      breadcrumb={{ label: t.buildingsNav, to: "/buildings" }}
      action={
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={openOnMap} className="whitespace-nowrap">
            <MapPin className="size-4" />
            {t.openMap}
          </Button>
          <Button
            size="sm"
            onClick={() => void downloadPdf([building.id])}
            className="whitespace-nowrap"
          >
            <FileDown className="size-4" />
            <span className="hidden sm:inline">{t.pdf}</span>
          </Button>
        </div>
      }
    >
      {/* Metadata & status bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{lang === "mr" ? building.localityMr : building.locality}</span>
          <span aria-hidden="true">·</span>
          <span>{t[building.type]}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {t.footprintArea}: {fmt(building.footprint)} m²
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {t.tariffLabel}: ₹{fmt(res.tariff, 1)}/kWh
          </span>
          {building.osmId && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">OSM #{building.osmId}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-4">
          <Button
            variant={isAnalyzed ? "secondary" : "default"}
            size="sm"
            onClick={() => toggleAnalyzed(building.id)}
            className="whitespace-nowrap"
          >
            {isAnalyzed ? <Check className="size-4 text-primary" /> : <Sun className="size-4" />}
            {isAnalyzed ? t.analyzed : t.markAnalyzed}
          </Button>
          <div className="flex items-center gap-2.5">
            <Ring pct={building.suitability} size={52} />
            <span className="text-xs text-muted-foreground">{t.suitability}</span>
          </div>
        </div>
      </div>

      {/* Primary KPI strip */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label={t.systemSize}
          value={
            <>
              <CountUp value={res.systemKw} digits={1} /> kW
            </>
          }
          detail={`${res.panels} ${t.panels} · ${fmt(res.usableArea)} m²`}
        />
        <MetricCard
          label={t.yearlyGeneration}
          value={
            <>
              <CountUp value={res.yearlyKwh} /> kWh
            </>
          }
          detail={`${fmt(res.billCover * 100)}% ${t.billCover}`}
        />
        <MetricCard
          label={t.annualSavings}
          value={
            <>
              ₹<CountUp value={res.annualSavings} />
            </>
          }
          detail={`${t.payback}: ${fmt(res.payback, 1)} ${t.years}`}
        />
        <MetricCard
          label={t.netCost}
          value={
            <>
              ₹<CountUp value={res.netCost} />
            </>
          }
          detail={`${t.subsidyAmount}: ₹${fmt(res.subsidy)}`}
        />
      </div>

      {/* Interactive controls + charts */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-border bg-card p-5 lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold">{t.controls}</h2>
            <button
              type="button"
              onClick={resetBuilding}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
              {t.reset}
            </button>
          </div>

          <div className="mt-5 flex flex-col gap-6">
            <div>
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{t.bill}</span>
                <span className="font-bold tabular-nums">₹{fmt(inp.bill)}</span>
              </div>
              <Slider
                min={500}
                max={Math.max(building.bill * 2, 10000)}
                step={building.bill > 20000 ? 1000 : 100}
                value={[inp.bill]}
                onValueChange={([v]) => patchInputs(building.id, { bill: v ?? inp.bill })}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{t.panelCount}</span>
                <span className="font-bold tabular-nums">{res.panels}</span>
              </div>
              <Slider
                min={1}
                max={res.maxPanels}
                step={1}
                value={[res.panels]}
                onValueChange={([v]) => patchInputs(building.id, { panels: v ?? null })}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{t.roofPct}</span>
                <span className="font-bold tabular-nums">{inp.roofPct}%</span>
              </div>
              <Slider
                min={10}
                max={90}
                step={5}
                value={[inp.roofPct]}
                onValueChange={([v]) =>
                  patchInputs(building.id, { roofPct: v ?? inp.roofPct, panels: null })
                }
              />
            </div>

            <label className="flex items-center justify-between gap-3 border-t border-border pt-4 text-sm">
              <span>
                {t.subsidy}
                <span className="ml-2 text-xs tabular-nums text-muted-foreground">
                  −₹{fmt(res.subsidy)}
                </span>
              </span>
              <Switch
                checked={inp.subsidy}
                onCheckedChange={(v) => patchInputs(building.id, { subsidy: v })}
              />
            </label>

            <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-xs">
              <div>
                <div className="text-muted-foreground">{t.grossCost}</div>
                <div className="mt-1 font-bold tabular-nums">₹{fmt(res.grossCost)}</div>
              </div>
              <div>
                <div className="text-muted-foreground">{t.co2}</div>
                <div className="mt-1 font-bold tabular-nums">
                  {fmt(res.co2)} {t.kgYear}
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="grid gap-6 lg:col-span-8">
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 className="text-base font-bold">{t.monthlyGeneration}</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {fmt(res.yearlyKwh)} {t.perYear}
              </span>
            </div>
            <div className="h-48">
              <MonthlyBars values={res.monthly} labels={t.months} />
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-5">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h2 className="text-base font-bold">{t.savings25}</h2>
              <span className="text-sm font-bold tabular-nums text-primary">
                {t.net25}: ₹{fmt(res.cumulative[25] ?? 0)}
              </span>
            </div>
            <div className="h-48">
              <SavingsArea
                values={res.cumulative}
                breakEven={res.breakEvenYear}
                label={`${t.breakEven}: ${t.year} ${res.breakEvenYear}`}
              />
            </div>
          </section>
        </div>
      </div>

      {/* 25-year milestone table */}
      <section className="mt-6 rounded-xl border border-border bg-card p-5">
        <h2 className="mb-4 text-base font-bold">{t.cashflowSchedule}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2.5 pr-4 font-medium">{t.year}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.yearlyGeneration}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.annualSavings}</th>
                <th className="py-2.5 text-right font-medium">{t.cumulativeSavings}</th>
              </tr>
            </thead>
            <tbody>
              {milestoneYears.map((yr) => {
                const factor = Math.pow(1 - cfg.degradationPerYear, yr - 1);
                const yrKwh = res.yearlyKwh * factor;
                const yrSavings = res.annualSavings * factor;
                const netPos = res.cumulative[yr] ?? 0;
                const isBreakEven = yr === res.breakEvenYear;
                return (
                  <tr
                    key={yr}
                    className="border-b border-border/60 last:border-b-0 hover:bg-accent/50"
                  >
                    <td className="py-2.5 pr-4 font-medium tabular-nums">
                      {t.year} {yr}
                      {isBreakEven && (
                        <span className="ml-2 text-xs font-semibold text-primary">
                          · {t.breakEven}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-right tabular-nums">{fmt(yrKwh)} kWh</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums">₹{fmt(yrSavings)}</td>
                    <td
                      className={
                        netPos >= 0
                          ? "py-2.5 text-right font-semibold tabular-nums text-primary"
                          : "py-2.5 text-right tabular-nums text-muted-foreground"
                      }
                    >
                      {netPos >= 0 ? `₹${fmt(netPos)}` : `−₹${fmt(Math.abs(netPos))}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </PageShell>
  );
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: React.ReactNode;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums">{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}
