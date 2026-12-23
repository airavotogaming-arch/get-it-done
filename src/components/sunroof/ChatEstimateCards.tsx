import type { SolarChatCard } from "@/lib/chat-tools";
import type { Strings } from "@/lib/i18n";
import { fmt } from "@/lib/i18n";
import type { Building, Result } from "@/lib/solar";
import { Icon3d, type Icon3dName } from "./Icon3d";

export function ChatEstimateCards({
  cards,
  building,
  result,
  t,
}: {
  cards: SolarChatCard[];
  building: Building;
  result: Result;
  t: Strings;
}) {
  const money = (n: number) => `₹${fmt(n)}`;
  const details: Record<
    SolarChatCard,
    { title: string; icon: Icon3dName; values: [string, string][] }
  > = {
    savings: {
      title: t.savings,
      icon: "wallet",
      values: [
        [t.monthlySavings, money(result.monthlySavings)],
        [t.annualSavings, money(result.annualSavings)],
        [t.payback, `${fmt(result.payback, 1)} ${t.years}`],
      ],
    },
    roof: {
      title: t.panelTabInfo,
      icon: "roofArea",
      values: [
        [t.footprintArea, `${fmt(result.totalRoofArea)} m²`],
        [t.usableArea, `${fmt(result.usableArea)} m²`],
      ],
    },
    panels: {
      title: t.aiCardSizing,
      icon: "panel",
      values: [
        [t.panels, fmt(result.panels)],
        [t.systemSize, `${fmt(result.systemKw, 1)} kW`],
        [t.solarPotential, `${fmt(result.yearlyKwh)} ${t.perYear}`],
      ],
    },
  };
  return (
    <div className="space-y-2" data-testid="chat-estimate-cards">
      {cards.map((key) => {
        const card = details[key];
        return (
          <section key={key} className="rounded-2xl border border-primary/25 bg-card p-3">
            <div className="flex items-center gap-2">
              <Icon3d name={card.icon} className="size-12" />
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-foreground">{card.title}</h4>
                <p className="truncate text-xs text-muted-foreground">{building.name}</p>
              </div>
            </div>
            <dl className="mt-2 space-y-2">
              {card.values.map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 text-xs">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="shrink-0 font-semibold tabular-nums text-primary">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-[10px] text-muted-foreground">{t.aiEstimateCard}</p>
          </section>
        );
      })}
    </div>
  );
}
