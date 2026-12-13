import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Check, FileDown, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageShell } from "@/components/sunroof/PageShell";
import { fmt } from "@/lib/i18n";
import { calc } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/reports")({
  head: () => ({
    meta: [
      { title: "Solar Reports & Exports — SunRoof Thane" },
      {
        name: "description",
        content: "Select Thane properties and export multi-building PDF or CSV solar assessments.",
      },
    ],
  }),
  component: ReportsPage,
});

function ReportsPage() {
  const { t, lang, cfg, buildings, analyzed, inputsFor, downloadPdf, downloadCsv } = useSolar();
  const [selectedIds, setSelectedIds] = useState<string[]>(() => Array.from(analyzed));

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const rows = useMemo(
    () =>
      buildings.map((b) => ({
        b,
        res: calc(b, inputsFor(b), cfg),
        included: selectedSet.has(b.id),
      })),
    [buildings, inputsFor, cfg, selectedSet],
  );

  const totals = useMemo(() => {
    const chosen = rows.filter((r) => r.included);
    return {
      count: chosen.length,
      kw: chosen.reduce((s, r) => s + r.res.systemKw, 0),
      mwh: chosen.reduce((s, r) => s + r.res.yearlyKwh, 0) / 1000,
      savings: chosen.reduce((s, r) => s + r.res.annualSavings, 0),
      co2: chosen.reduce((s, r) => s + r.res.co2, 0),
    };
  }, [rows]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <PageShell
      title={t.reportsTitle}
      subtitle={t.reportsSubtitle}
      action={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={totals.count === 0}
            onClick={() => downloadCsv(selectedIds)}
            className="whitespace-nowrap"
          >
            <FileSpreadsheet className="size-4" />
            <span className="hidden sm:inline">{t.exportCsv}</span>
          </Button>
          <Button
            size="sm"
            disabled={totals.count === 0}
            onClick={() => void downloadPdf(selectedIds)}
            className="whitespace-nowrap"
          >
            <FileDown className="size-4" />
            <span className="hidden sm:inline">{t.pdf}</span>
          </Button>
        </div>
      }
    >
      {/* Combined totals */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label={t.totalCapacity} value={`${fmt(totals.kw, 1)} kW`} />
        <SummaryCard label={t.totalAnnualYield} value={`${fmt(totals.mwh, 1)} MWh`} />
        <SummaryCard label={t.totalAnnualSavings} value={`₹${fmt(totals.savings)}`} />
        <SummaryCard label={t.totalCo2Avoided} value={`${fmt(totals.co2)} ${t.kgYear}`} />
      </div>

      {/* Selection toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5">
        <div className="text-sm">
          <strong className="tabular-nums text-primary">{totals.count}</strong>{" "}
          <span className="text-muted-foreground">{t.selectedCount}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedIds(buildings.map((b) => b.id))}
          >
            {t.selectAll}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelectedIds(Array.from(analyzed))}>
            {t.selectAnalyzed}
          </Button>
        </div>
      </div>

      {/* Report preview table */}
      {totals.count === 0 && (
        <div className="mb-4 rounded-xl border border-border bg-card p-4 text-sm text-warning">
          {t.noBuildingsSelected}
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2.5 pr-4 font-medium">{t.status}</th>
                <th className="py-2.5 pr-4 font-medium">{t.building}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.systemSize}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.perYear}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.netCost}</th>
                <th className="py-2.5 pr-4 text-right font-medium">{t.annualSavings}</th>
                <th className="py-2.5 text-right font-medium">{t.payback}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ b, res, included }) => (
                <tr
                  key={b.id}
                  onClick={() => toggleId(b.id)}
                  className={cn(
                    "cursor-pointer border-b border-border/60 last:border-b-0 transition-colors hover:bg-accent/50",
                    !included && "opacity-55",
                  )}
                >
                  <td className="py-3 pr-4">
                    <button
                      type="button"
                      aria-pressed={included}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleId(b.id);
                      }}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium",
                        included
                          ? "border-primary/40 bg-primary/15 text-primary"
                          : "border-border bg-background text-muted-foreground",
                      )}
                    >
                      {included && <Check className="size-3" />}
                      {included ? t.includeInReport : t.excludeFromReport}
                    </button>
                  </td>
                  <td className="py-3 pr-4">
                    <Link
                      to="/buildings/$id"
                      params={{ id: b.id }}
                      onClick={(e) => e.stopPropagation()}
                      className="font-semibold text-foreground hover:text-primary"
                    >
                      {b.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {lang === "mr" ? b.localityMr : b.locality} · {t[b.type]}
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-right tabular-nums">{fmt(res.systemKw, 1)} kW</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{fmt(res.yearlyKwh)}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">₹{fmt(res.netCost)}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">₹{fmt(res.annualSavings)}</td>
                  <td className="py-3 text-right tabular-nums">
                    {fmt(res.payback, 1)} {t.years}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </PageShell>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums">{value}</div>
    </div>
  );
}
