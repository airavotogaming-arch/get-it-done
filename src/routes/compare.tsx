import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageShell } from "@/components/sunroof/PageShell";
import { fmt } from "@/lib/i18n";
import { calc } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/compare")({
  head: () => ({
    meta: [
      { title: "Compare Buildings — SunRoof Thane" },
      {
        name: "description",
        content:
          "Side-by-side solar output, cost, subsidy, and payback comparison across Thane buildings.",
      },
    ],
  }),
  component: ComparePage,
});

function ComparePage() {
  const { t, lang, cfg, buildings, inputsFor, selectedId } = useSolar();
  const [slotIds, setSlotIds] = useState<[string, string, string]>(() => [
    buildings[0]?.id ?? "",
    buildings[1]?.id ?? "",
    buildings[6]?.id ?? buildings[2]?.id ?? "",
  ]);
  const [sortKey, setSortKey] = useState<"systemKw" | "yearlyKwh" | "annualSavings" | "payback">(
    "yearlyKwh",
  );

  const slotEntries = useMemo(
    () =>
      slotIds.map((id) => {
        const b = buildings.find((x) => x.id === id) ?? buildings[0]!;
        return { b, res: calc(b, inputsFor(b), cfg) };
      }),
    [slotIds, buildings, inputsFor, cfg],
  );

  const maxYield = Math.max(...slotEntries.map((e) => e.res.yearlyKwh), 1);

  const matrix = useMemo(() => {
    const rows = buildings.map((b) => ({ b, res: calc(b, inputsFor(b), cfg) }));
    rows.sort((a, z) =>
      sortKey === "payback" ? a.res.payback - z.res.payback : z.res[sortKey] - a.res[sortKey],
    );
    return rows;
  }, [buildings, inputsFor, cfg, sortKey]);

  const setSlot = (index: 0 | 1 | 2, id: string) => {
    setSlotIds((prev) => {
      const next: [string, string, string] = [...prev] as [string, string, string];
      next[index] = id;
      return next;
    });
  };

  const slotLabels = [t.compareSlotA, t.compareSlotB, t.compareSlotC] as const;

  return (
    <PageShell
      title={t.compareTitle}
      subtitle={t.compareSubtitle}
      action={
        <Button asChild variant="outline" size="sm" className="whitespace-nowrap">
          <Link to="/">
            <MapPin className="size-4" />
            {t.openMap}
          </Link>
        </Button>
      }
    >
      {/* Side-by-side 3-slot selector */}
      <div className="mb-8 grid gap-4 lg:grid-cols-3">
        {slotEntries.map(({ b, res }, idx) => (
          <section key={`${idx}-${b.id}`} className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{slotLabels[idx]}</span>
              <Link
                to="/buildings/$id"
                params={{ id: b.id }}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {t.viewDetails}
                <ArrowUpRight className="size-3.5" />
              </Link>
            </div>

            <select
              value={b.id}
              aria-label={slotLabels[idx]}
              onChange={(e) => setSlot(idx as 0 | 1 | 2, e.target.value)}
              className="mb-4 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-semibold text-foreground outline-none focus:ring-2 focus:ring-ring"
            >
              {buildings.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name} ({lang === "mr" ? opt.localityMr : opt.locality})
                </option>
              ))}
            </select>

            <div className="mb-4 text-xs text-muted-foreground">
              {lang === "mr" ? b.localityMr : b.locality} · {t[b.type]} · {b.suitability}%{" "}
              {t.suitability.toLowerCase()}
            </div>

            {/* Relative output bar */}
            <div className="mb-4">
              <div className="mb-1.5 flex items-baseline justify-between text-xs">
                <span className="text-muted-foreground">{t.yearlyGeneration}</span>
                <span className="font-bold tabular-nums text-primary">
                  {fmt(res.yearlyKwh)} kWh
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${Math.round((res.yearlyKwh / maxYield) * 100)}%` }}
                />
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 text-xs">
              <div>
                <dt className="text-muted-foreground">{t.systemSize}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums">
                  {fmt(res.systemKw, 1)} kW ({res.panels})
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.annualSavings}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums">₹{fmt(res.annualSavings)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.netCost}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums">₹{fmt(res.netCost)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.payback}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums">
                  {fmt(res.payback, 1)} {t.years}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.net25}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums text-primary">
                  ₹{fmt(res.cumulative[25] ?? 0)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.co2}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums">
                  {fmt(res.co2)} {t.kgYear}
                </dd>
              </div>
            </dl>
          </section>
        ))}
      </div>

      {/* Full matrix */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold">{t.fullMatrix}</h2>
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
            {(
              [
                { key: "yearlyKwh", label: t.sortYield },
                { key: "systemKw", label: t.systemSize },
                { key: "annualSavings", label: t.annualSavings },
                { key: "payback", label: t.payback },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setSortKey(opt.key)}
                aria-pressed={sortKey === opt.key}
                className={cn(
                  "h-8 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors",
                  sortKey === opt.key
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2.5 pr-4 font-medium">{t.building}</th>
                <th className="py-2.5 pr-4 font-medium">{t.type}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.suitability}</th>
                <th className="py-2.5 pr-4 text-right font-medium">kW</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.perYear}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.netCost}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.annualSavings}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.payback}</th>
                <th className="py-2.5 text-right font-medium">{t.net25}</th>
              </tr>
            </thead>
            <tbody>
              {matrix.map(({ b, res }) => (
                <tr
                  key={b.id}
                  className={cn(
                    "border-b border-border/60 last:border-b-0 hover:bg-accent/50",
                    b.id === selectedId && "bg-accent/30",
                  )}
                >
                  <td className="py-3 pr-4">
                    <Link
                      to="/buildings/$id"
                      params={{ id: b.id }}
                      className="font-semibold text-foreground hover:text-primary"
                    >
                      {b.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {lang === "mr" ? b.localityMr : b.locality}
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-xs text-muted-foreground">{t[b.type]}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{b.suitability}%</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{fmt(res.systemKw, 1)}</td>
                  <td className="py-3 pr-4 text-right font-medium tabular-nums">
                    {fmt(res.yearlyKwh)}
                  </td>
                  <td className="py-3 pr-4 text-right tabular-nums">₹{fmt(res.netCost)}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">₹{fmt(res.annualSavings)}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">
                    {fmt(res.payback, 1)} {t.years}
                  </td>
                  <td className="py-3 text-right font-semibold tabular-nums text-primary">
                    ₹{fmt(res.cumulative[25] ?? 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </PageShell>
  );
}
