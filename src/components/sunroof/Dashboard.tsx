import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import {
  BarChart3, Building2, Check, FileDown, FileText, GitCompareArrows, LayoutDashboard, Leaf, Map as MapIcon,
  Maximize, Minus, PiggyBank, Plus, Search, Settings, SlidersHorizontal, Sun, TrendingUp, TreePine, Wallet, Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { STRINGS, fmt, type Lang, type Strings } from "@/lib/i18n";
import {
  BUILDINGS, DEFAULT_CONFIG, calc, defaultInputs, type Building, type BuildingType, type Inputs, type SolarConfig,
} from "@/lib/solar";
import MapView from "./MapView";
import { CountUp, Glass, Ring } from "./bits";
import { MonthlyBars, SavingsArea } from "./charts";

const TYPES: BuildingType[] = ["residential", "commercial", "society"];
const CONFIG_FIELDS: { key: keyof SolarConfig; label: keyof Strings; step: number }[] = [
  { key: "tariffResidential", label: "cfgTariffResidential", step: 0.5 },
  { key: "tariffCommercial", label: "cfgTariffCommercial", step: 0.5 },
  { key: "tariffSociety", label: "cfgTariffSociety", step: 0.5 },
  { key: "irradianceKwhPerKw", label: "cfgIrradiance", step: 50 },
  { key: "performanceRatio", label: "cfgPerformance", step: 0.01 },
  { key: "gridFactor", label: "cfgGrid", step: 0.01 },
  { key: "costPerKw", label: "cfgCost", step: 1000 },
  { key: "subsidyCap", label: "cfgSubsidyCap", step: 1000 },
];

export default function Dashboard() {
  const [lang, setLang] = useState<Lang>("en");
  const t = STRINGS[lang];
  const [cfg, setCfg] = useState<SolarConfig>(DEFAULT_CONFIG);
  const [types, setTypes] = useState<Set<BuildingType>>(new Set(TYPES));
  const [selectedId, setSelectedId] = useState<string | null>("ghodbunder");
  const [analyzed, setAnalyzed] = useState<Set<string>>(new Set(["ghodbunder", "wagle"]));
  const [inputs, setInputs] = useState<Record<string, Inputs>>({});
  const [view, setView] = useState<"dashboard" | "map">("dashboard");
  const [dialog, setDialog] = useState<"compare" | "settings" | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const map = useRef<L.Map | null>(null);

  const inputsFor = useCallback((b: Building) => inputs[b.id] ?? defaultInputs(b, cfg), [inputs, cfg]);
  const visible = useMemo(() => BUILDINGS.filter((b) => types.has(b.type)), [types]);
  const selected = BUILDINGS.find((b) => b.id === selectedId) ?? null;
  const inp = selected ? inputsFor(selected) : null;
  const res = useMemo(() => (selected && inp ? calc(selected, inp, cfg) : null), [selected, inp, cfg]);

  const avgKwh = useMemo(
    () => BUILDINGS.reduce((s, b) => s + calc(b, defaultInputs(b, cfg), cfg).yearlyKwh, 0) / BUILDINGS.length,
    [cfg],
  );
  const totalMwh = useMemo(
    () => BUILDINGS.filter((b) => analyzed.has(b.id)).reduce((s, b) => s + calc(b, inputsFor(b), cfg).yearlyKwh, 0) / 1000,
    [analyzed, inputsFor, cfg],
  );
  const vsAvg = res ? Math.round((res.yearlyKwh / avgKwh - 1) * 100) : 0;

  const select = useCallback((id: string) => {
    const b = BUILDINGS.find((x) => x.id === id);
    if (!b) return;
    setSelectedId(id);
    setView("dashboard");
    map.current?.flyTo([b.lat, b.lng], 18, { duration: 1.1 });
  }, []);

  const analyze = () => {
    const target = selected ?? visible.find((b) => !analyzed.has(b.id)) ?? visible[0];
    if (!target) return;
    if (!selected) select(target.id);
    setAnalyzed((s) => new Set(s).add(target.id));
  };

  const patch = (p: Partial<Inputs>) => {
    if (!selected || !inp) return;
    setInputs((s) => ({ ...s, [selected.id]: { ...inp, ...p } }));
  };

  const toggleType = (ty: BuildingType) =>
    setTypes((s) => {
      const n = new Set(s);
      if (n.has(ty)) n.delete(ty);
      else n.add(ty);
      return n.size ? n : s;
    });

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BUILDINGS;
    return BUILDINGS.filter((b) => `${b.name} ${b.locality} ${b.localityMr} ${b.address}`.toLowerCase().includes(q));
  }, [query]);

  const downloadPdf = async () => {
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF();
    let y = 20;
    const line = (text: string, size = 11, gap = 7) => {
      doc.setFontSize(size);
      doc.text(text, 16, y);
      y += gap;
    };
    line("SunRoof Thane - Rooftop Solar Report", 18, 10);
    line(`Thane total (analysed roofs): ${fmt(totalMwh, 1)} MWh/year`, 11, 12);
    BUILDINGS.filter((b) => analyzed.has(b.id) || b.id === selectedId).forEach((b) => {
      const r = calc(b, inputsFor(b), cfg);
      if (y > 235) {
        doc.addPage();
        y = 20;
      }
      line(`${b.name} (${b.locality})`, 13, 7);
      line(b.address, 9, 6);
      line(`Roof suitability: ${b.suitability}%   Usable roof area: ${fmt(r.usableArea)} m2`);
      line(`System size: ${fmt(r.systemKw, 1)} kW   Panels: ${r.panels}`);
      line(`Yearly generation: ${fmt(r.yearlyKwh)} kWh`);
      line(`Annual savings: Rs ${fmt(r.annualSavings)}   Payback: ${fmt(r.payback, 1)} years`);
      line(`Net cost: Rs ${fmt(r.netCost)} (subsidy Rs ${fmt(r.subsidy)})`);
      line(`CO2 avoided: ${fmt(r.co2)} kg/year   Trees equivalent: ${fmt(r.trees)}`, 11, 12);
    });
    line(`Assumptions: ${cfg.irradianceKwhPerKw} kWh/kW/year, performance ratio ${cfg.performanceRatio},`, 9, 5);
    line(`grid factor ${cfg.gridFactor} kg CO2/kWh. Verify against latest official values.`, 9, 8);
    line("Estimates only. A site survey is needed for installation.", 10);
    doc.save("sunroof-thane-report.pdf");
  };

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const nav = [
    { id: "dashboard", icon: LayoutDashboard, label: t.dashboard, active: view === "dashboard", run: () => setView("dashboard") },
    { id: "map", icon: MapIcon, label: t.map, active: view === "map", run: () => setView("map") },
    { id: "reports", icon: FileText, label: t.reports, active: false, run: () => void downloadPdf() },
    { id: "compare", icon: GitCompareArrows, label: t.compare, active: dialog === "compare", run: () => setDialog("compare") },
    { id: "settings", icon: Settings, label: t.settings, active: dialog === "settings", run: () => setDialog("settings") },
  ];

  const monthLabels = t.months;
  const breakLabel = res ? `${t.breakEven}: ${t.year} ${res.breakEvenYear}` : "";

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sidebar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-border bg-sidebar px-2 lg:inset-x-auto lg:inset-y-0 lg:left-0 lg:h-auto lg:w-16 lg:flex-col lg:justify-start lg:gap-2 lg:border-r lg:border-t-0 lg:px-0 lg:py-4">
        <div className="hidden size-10 place-items-center rounded-xl bg-primary text-primary-foreground lg:mb-6 lg:grid">
          <Sun className="size-5" />
        </div>
        {nav.map((n) => (
          <button
            key={n.id} onClick={n.run} title={n.label} aria-label={n.label}
            className={cn(
              "grid size-10 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              n.active && "bg-accent text-primary",
            )}
          >
            <n.icon className="size-5" />
          </button>
        ))}
        <div className="hidden size-9 place-items-center rounded-full bg-accent text-xs font-bold lg:mt-auto lg:grid">ST</div>
      </nav>

      {/* Map */}
      <div className="relative isolate z-0 h-[48vh] lg:fixed lg:inset-y-0 lg:left-16 lg:right-0 lg:h-auto">
        <MapView
          buildings={visible} analyzed={analyzed} selectedId={selectedId} onSelect={select}
          onReady={(m) => (map.current = m)}
        />
        <div className="absolute bottom-6 right-3 z-[1100] flex flex-col gap-2 lg:bottom-4 lg:right-4">
          {[
            { icon: Maximize, label: t.fullscreen, run: fullscreen },
            { icon: Plus, label: t.zoomIn, run: () => map.current?.zoomIn() },
            { icon: Minus, label: t.zoomOut, run: () => map.current?.zoomOut() },
          ].map((c) => (
            <button
              key={c.label} onClick={c.run} title={c.label} aria-label={c.label}
              className="glass grid size-11 place-items-center rounded-xl transition-colors hover:text-primary"
            >
              <c.icon className="size-4" />
            </button>
          ))}
        </div>
      </div>

      {/* Floating UI */}
      <div className="relative z-10 flex flex-col gap-3 p-3 pb-20 lg:pointer-events-none lg:fixed lg:inset-y-0 lg:left-16 lg:right-0 lg:p-4">
        {/* Top bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 lg:max-w-sm">
            <div className="glass pointer-events-auto flex h-11 items-center gap-2 rounded-full px-4">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={query} placeholder={t.search} aria-label={t.search}
                onChange={(e) => setQuery(e.target.value)}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            {searchOpen && (
              <div className="glass pointer-events-auto absolute inset-x-0 top-12 z-20 max-h-72 overflow-y-auto rounded-2xl p-1.5">
                {matches.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t.noResults}</p>}
                {matches.map((b) => (
                  <button
                    key={b.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setTypes((s) => new Set(s).add(b.type));
                      select(b.id);
                      setQuery("");
                      setSearchOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                  >
                    <Building2 className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{lang === "mr" ? b.localityMr : b.locality}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <Button variant="hero" size="pill" onClick={analyze} className="pointer-events-auto">
            {selected && analyzed.has(selected.id) ? <Check /> : <Sun />}
            {selected && analyzed.has(selected.id) ? t.analyzed : t.analyze}
          </Button>

          <div className="glass pointer-events-auto flex h-11 items-center gap-1 rounded-full p-1">
            {TYPES.map((ty) => (
              <button
                key={ty} onClick={() => toggleType(ty)} aria-pressed={types.has(ty)}
                className={cn(
                  "h-9 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors",
                  types.has(ty) && "bg-accent text-primary",
                )}
              >
                {t[ty]}
              </button>
            ))}
          </div>

          <div className="glass pointer-events-auto flex h-11 items-center gap-1 rounded-full p-1">
            {(["en", "mr"] as const).map((l) => (
              <button
                key={l} onClick={() => setLang(l)} aria-pressed={lang === l}
                className={cn(
                  "h-9 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors",
                  lang === l && "bg-primary text-primary-foreground",
                )}
              >
                {l === "en" ? "English" : "मराठी"}
              </button>
            ))}
          </div>

          <div className="pointer-events-auto flex w-full items-center gap-2 lg:ml-auto lg:w-auto">
            <div className="glass flex h-11 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm">
              <span className="size-2 animate-pulse rounded-full bg-primary" />
              <span className="text-muted-foreground">{t.total}:</span>
              <span className="font-bold text-primary"><CountUp value={totalMwh} digits={1} /></span>
              <span className="text-muted-foreground">{t.potential}</span>
            </div>
            <Button variant="glass" size="pill" onClick={() => void downloadPdf()} title={t.pdf} aria-label={t.pdf}>
              <FileDown />
              <span className="hidden 2xl:inline">{t.pdf}</span>
            </Button>
          </div>
        </div>

        {/* Columns */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className={cn("no-scrollbar flex flex-col gap-3 lg:max-h-full lg:w-[350px] lg:overflow-y-auto", view === "map" && "lg:hidden")}>
            {res && selected ? (
              <>
                <Glass>
                  <CardTitle icon={Sun} title={t.solarPotential} />
                  <div className="mt-3 flex items-end gap-2">
                    <span className="text-4xl font-extrabold tracking-tight"><CountUp value={res.yearlyKwh} /></span>
                    <span className="pb-1 text-sm text-muted-foreground">{t.perYear}</span>
                  </div>
                  <span className={cn("mt-2 inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold", vsAvg >= 0 ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning")}>
                    {vsAvg >= 0 ? "+" : ""}{vsAvg}% {t.vsAvg}
                  </span>
                  <div className="mt-3 h-28"><MonthlyBars values={res.monthly} labels={monthLabels} /></div>
                </Glass>

                <Glass>
                  <CardTitle icon={PiggyBank} title={t.savings} />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Stat icon={Wallet} label={t.annualSavings} value={<>₹<CountUp value={res.annualSavings} /></>} />
                    <Stat icon={Clock} label={t.payback} value={<><CountUp value={res.payback} digits={1} /> <small>{t.years}</small></>} />
                    <Stat icon={Leaf} label={t.co2} value={<><CountUp value={res.co2} /> <small>{t.kgYear}</small></>} />
                    <Stat icon={TreePine} label={t.trees} value={<><CountUp value={res.trees} /> <small>{t.treesUnit}</small></>} />
                  </div>
                </Glass>

                <Glass>
                  <CardTitle icon={TrendingUp} title={t.savings25} />
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-xs text-muted-foreground">{t.net25}</span>
                    <span className="text-lg font-bold text-primary">₹<CountUp value={res.cumulative[25] ?? 0} /></span>
                  </div>
                  <div className="h-36"><SavingsArea values={res.cumulative} breakEven={res.breakEvenYear} label={breakLabel} /></div>
                </Glass>
              </>
            ) : (
              <Glass><p className="text-sm text-muted-foreground">{t.pick}</p></Glass>
            )}
          </div>

          {res && selected && inp && (
            <div className="no-scrollbar order-first flex flex-col gap-3 lg:order-none lg:mr-16 lg:max-h-full lg:w-[340px] lg:overflow-y-auto">
              <Glass key={selected.id} className="animate-in fade-in slide-in-from-bottom-2 duration-500">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Building2 className="size-4 shrink-0 text-primary" />
                      <h2 className="truncate text-base font-bold">{selected.name}</h2>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{selected.address}</p>
                    <span className="mt-2 inline-flex rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t[selected.type]}</span>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Ring pct={selected.suitability} />
                    <span className="text-center text-[10px] text-muted-foreground">{t.suitability}</span>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Mini label={t.usableArea} value={<><CountUp value={res.usableArea} /> m²</>} />
                  <Mini label={t.systemSize} value={<><CountUp value={res.systemKw} digits={1} /> kW</>} />
                  <Mini label={t.panels} value={<CountUp value={res.panels} />} />
                </div>
              </Glass>

              <Glass>
                <CardTitle icon={SlidersHorizontal} title={t.controls} />
                <div className="mt-4 flex flex-col gap-5">
                  <Control label={t.bill} value={`₹${fmt(inp.bill)}`}>
                    <Slider min={500} max={Math.max(selected.bill * 2, 10000)} step={selected.bill > 20000 ? 1000 : 100} value={[inp.bill]} onValueChange={([v]) => patch({ bill: v ?? inp.bill })} />
                  </Control>
                  <Control label={t.panelCount} value={String(res.panels)}>
                    <Slider min={1} max={res.maxPanels} step={1} value={[res.panels]} onValueChange={([v]) => patch({ panels: v ?? null })} />
                  </Control>
                  <Control label={t.roofPct} value={`${inp.roofPct}%`}>
                    <Slider min={10} max={90} step={5} value={[inp.roofPct]} onValueChange={([v]) => patch({ roofPct: v ?? inp.roofPct, panels: null })} />
                  </Control>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      {t.subsidy}
                      <span className="ml-2 text-xs text-muted-foreground">−₹{fmt(res.subsidy)}</span>
                    </span>
                    <Switch checked={inp.subsidy} onCheckedChange={(v) => patch({ subsidy: v })} />
                  </label>
                  <div className="flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-xs">
                    <BarChart3 className={cn("size-4", res.billCover > 1 ? "text-warning" : "text-primary")} />
                    <span className="font-bold"><CountUp value={res.billCover * 100} />%</span>
                    <span className="text-muted-foreground">{t.billCover}</span>
                  </div>
                </div>
              </Glass>
            </div>
          )}
        </div>

        <p className="text-center text-[11px] text-muted-foreground lg:self-center lg:rounded-full lg:bg-background/70 lg:px-3 lg:py-1 lg:backdrop-blur">
          {t.footer}
        </p>
      </div>

      {/* Compare */}
      <Dialog open={dialog === "compare"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t.compareTitle}</DialogTitle>
            <DialogDescription>{t.footer}</DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">{t.building}</th>
                  <th className="py-2 pr-3 text-right font-medium">kW</th>
                  <th className="py-2 pr-3 text-right font-medium">{t.perYear}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t.annualSavings}</th>
                  <th className="py-2 text-right font-medium">{t.payback}</th>
                </tr>
              </thead>
              <tbody>
                {BUILDINGS.map((b) => {
                  const r = calc(b, inputsFor(b), cfg);
                  return (
                    <tr
                      key={b.id}
                      onClick={() => { setDialog(null); setTypes((s) => new Set(s).add(b.type)); select(b.id); }}
                      className={cn("cursor-pointer border-t border-border hover:bg-accent", b.id === selectedId && "text-primary")}
                    >
                      <td className="py-2 pr-3">
                        <div className="font-medium">{b.name}</div>
                        <div className="text-xs text-muted-foreground">{lang === "mr" ? b.localityMr : b.locality}</div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt(r.systemKw, 1)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt(r.yearlyKwh)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">₹{fmt(r.annualSavings)}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(r.payback, 1)} {t.years}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Settings */}
      <Dialog open={dialog === "settings"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.settingsTitle}</DialogTitle>
            <DialogDescription className="text-warning">{t.settingsNote}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {CONFIG_FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                {t[f.label] as string}
                <Input
                  type="number" step={f.step} min={0} value={cfg[f.key] as number}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0) setCfg((c) => ({ ...c, [f.key]: v }));
                  }}
                  className="text-foreground"
                />
              </label>
            ))}
          </div>
          <Button variant="glass" onClick={() => setCfg(DEFAULT_CONFIG)} className="justify-self-start">{t.reset}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CardTitle({ icon: Icon, title }: { icon: typeof Sun; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="grid size-7 place-items-center rounded-lg bg-accent text-primary"><Icon className="size-4" /></span>
      <h3 className="text-sm font-semibold">{title}</h3>
    </div>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Sun; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card/60 p-3">
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </div>
      <div className="mt-2 text-xl font-bold tracking-tight [&_small]:text-xs [&_small]:font-medium [&_small]:text-muted-foreground">{value}</div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-accent px-2.5 py-2">
      <div className="text-[10px] leading-tight text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-bold">{value}</div>
    </div>
  );
}

function Control({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-bold tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}
