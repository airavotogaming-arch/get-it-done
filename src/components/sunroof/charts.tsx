import { useEffect, useRef } from "react";
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type Plugin,
} from "chart.js";
import { fmt } from "@/lib/i18n";

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Filler,
  Tooltip,
);

function token(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
const alpha = (color: string, a: number) => color.replace(/\)\s*$/, ` / ${a})`);

function baseOptions() {
  const muted = token("--muted-foreground");
  return {
    responsive: true,
    maintainAspectRatio: false,
    font: { family: "Plus Jakarta Sans" },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: token("--card"),
        borderColor: token("--border"),
        borderWidth: 1,
        titleColor: muted,
        bodyColor: token("--foreground"),
        displayColors: false,
        padding: 10,
        cornerRadius: 10,
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: { color: muted, font: { size: 10 }, maxRotation: 0, autoSkipPadding: 8 },
      },
      y: {
        display: true,
        grid: { color: token("--border") },
        border: { display: false },
        ticks: {
          color: muted,
          font: { size: 9 },
          maxTicksLimit: 4,
          callback: (value: string | number) => fmt(Number(value)),
        },
      },
    },
  } as const;
}

export function MonthlyBars({ values, labels }: { values: number[]; labels: string[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart<"bar"> | null>(null);

  useEffect(() => {
    if (!canvas.current) return;
    chart.current = new Chart(canvas.current, {
      type: "bar",
      data: {
        labels: [],
        datasets: [{ data: [], borderRadius: 4, borderSkipped: false, barPercentage: 0.55 }],
      },
      options: {
        ...baseOptions(),
        animation: { duration: 900, easing: "easeOutQuart" },
        plugins: {
          ...baseOptions().plugins,
          tooltip: {
            ...baseOptions().plugins.tooltip,
            callbacks: { label: (c) => `${fmt(Number(c.parsed.y))} kWh` },
          },
        },
      },
    });
    return () => chart.current?.destroy();
  }, []);

  useEffect(() => {
    const c = chart.current;
    const ds = c?.data.datasets[0];
    if (!c || !ds) return;
    const peak = values.indexOf(Math.max(...values));
    c.data.labels = labels;
    ds.data = values;
    ds.backgroundColor = values.map((_, i) =>
      i === peak ? token("--primary") : alpha(token("--foreground"), 0.22),
    );
    c.update();
  }, [values, labels]);

  return <canvas ref={canvas} />;
}

export function SavingsArea({
  values,
  breakEven,
  label,
}: {
  values: number[];
  breakEven: number;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart<"line"> | null>(null);
  const meta = useRef({ breakEven, label });
  meta.current = { breakEven, label };

  useEffect(() => {
    if (!canvas.current) return;
    const primary = token("--primary");
    // Tooltip bubble above the break-even year.
    const bubble: Plugin<"line"> = {
      id: "breakEvenBubble",
      afterDatasetsDraw(c) {
        const { breakEven: be, label: text } = meta.current;
        const pt = c.getDatasetMeta(0).data[be];
        if (!be || !pt) return;
        const ctx = c.ctx;
        ctx.save();
        ctx.font = "600 11px 'Plus Jakarta Sans', sans-serif";
        const w = ctx.measureText(text).width + 16;
        const x = Math.min(Math.max(pt.x - w / 2, 2), c.width - w - 2);
        const y = Math.max(pt.y - 34, 2);
        ctx.fillStyle = token("--foreground");
        ctx.beginPath();
        ctx.roundRect(x, y, w, 22, 11);
        ctx.fill();
        ctx.fillStyle = token("--background");
        ctx.textBaseline = "middle";
        ctx.fillText(text, x + 8, y + 11.5);
        ctx.restore();
      },
    };
    chart.current = new Chart(canvas.current, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            data: [],
            borderColor: primary,
            borderWidth: 2,
            tension: 0.4,
            fill: true,
            pointBackgroundColor: primary,
            pointBorderColor: token("--foreground"),
            pointBorderWidth: 2,
            backgroundColor: (c) => {
              const area = c.chart.chartArea;
              if (!area) return "transparent";
              const g = c.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
              g.addColorStop(0, alpha(primary, 0.35));
              g.addColorStop(1, alpha(primary, 0));
              return g;
            },
          },
        ],
      },
      options: {
        ...baseOptions(),
        layout: { padding: { top: 36, right: 6 } },
        animation: { duration: 1100, easing: "easeOutQuart" },
        interaction: { mode: "index", intersect: false },
        plugins: {
          ...baseOptions().plugins,
          tooltip: {
            ...baseOptions().plugins.tooltip,
            callbacks: { label: (c) => `₹${fmt(Number(c.parsed.y))}` },
          },
        },
      },
      plugins: [bubble],
    });
    return () => chart.current?.destroy();
  }, []);

  useEffect(() => {
    const c = chart.current;
    const ds = c?.data.datasets[0];
    if (!c || !ds) return;
    c.data.labels = values.map((_, i) => String(i));
    ds.data = values;
    ds.pointRadius = values.map((_, i) => (i === breakEven && breakEven > 0 ? 5 : 0));
    c.update();
  }, [values, breakEven, label]);

  return <canvas ref={canvas} />;
}
