import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Geometric vector emblem matching the user's rooftop solar + location pin logo:
 * crisp white gable roof & horizontal eave, 2x3 electric lime-to-green solar array,
 * and centered lime map pin over a base ripple ring.
 */
export function BrandLogo({
  className,
  showWordmark = false,
  label,
}: {
  className?: string;
  showWordmark?: boolean;
  label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const panelGradId = `sr-panel-${uid}`;
  const pinGradId = `sr-pin-${uid}`;

  const svg = (
    <svg
      viewBox="0 0 164 112"
      fill="none"
      aria-hidden={showWordmark || !label ? true : undefined}
      role={label && !showWordmark ? "img" : undefined}
      aria-label={label && !showWordmark ? label : undefined}
      className={cn("shrink-0 overflow-visible", className)}
    >
      <defs>
        <linearGradient
          id={panelGradId}
          x1="76"
          y1="18"
          x2="148"
          y2="56"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#e2fb52" />
          <stop offset="45%" stopColor="#a3e635" />
          <stop offset="100%" stopColor="#2eb825" />
        </linearGradient>
        <linearGradient
          id={pinGradId}
          x1="54"
          y1="40"
          x2="82"
          y2="84"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#e4fc58" />
          <stop offset="55%" stopColor="#9ce62b" />
          <stop offset="100%" stopColor="#58c718" />
        </linearGradient>
      </defs>

      {/* Base ripple ring under the location pin */}
      <path
        d="M52 79.2 C38 80.7 31 84.1 31 87.8 C31 93.2 47.6 97 68 97 C88.4 97 105 93.2 105 87.8 C105 84.1 98 80.7 84 79.2 C93.5 80.9 98.5 83.4 98.5 86.1 C98.5 89.8 84.9 92.6 68 92.6 C51.1 92.6 37.5 89.8 37.5 86.1 C37.5 83.4 42.5 80.9 52 79.2 Z"
        fill="#f7f9f8"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.7"
      />

      {/* Crisp white gable house roof outline extending to right eave */}
      <path
        d="M21 89 L21 56 Q21 52.5 23.8 50.2 L65.2 17.6 Q68 15.4 70.8 17.8 L113.5 54.4 Q115.6 56.2 118.4 56.2 L147 56.2"
        stroke="#ffffff"
        strokeWidth="10.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Clean flat bottom cut on left vertical wall */}
      <rect x="15.75" y="83" width="10.5" height="6.5" rx="0.5" fill="#ffffff" />

      {/* 2x3 tilted solar panel grid along the top-right roof slope */}
      <g fill={`url(#${panelGradId})`}>
        {/* Row 1 (top) */}
        <path d="M77.5 16.5 L94.5 16.5 Q96 16.5 97 17.5 L103 22.8 Q103.8 23.5 102.6 23.5 L85.5 23.5 Q84 23.5 83 22.5 L77 17.2 Q76.4 16.5 77.5 16.5 Z" />
        <path d="M98.5 16.5 L115.5 16.5 Q117 16.5 118 17.5 L124 22.8 Q124.8 23.5 123.6 23.5 L106.5 23.5 Q105 23.5 104 22.5 L98 17.2 Q97.4 16.5 98.5 16.5 Z" />
        {/* Row 2 (middle) */}
        <path d="M87.8 26 L105.4 26 Q106.9 26 107.9 27 L114.2 32.6 Q115 33.4 113.7 33.4 L96 33.4 Q94.5 33.4 93.5 32.4 L87.2 26.8 Q86.6 26 87.8 26 Z" />
        <path d="M109.2 26 L126.8 26 Q128.3 26 129.3 27 L135.6 32.6 Q136.4 33.4 135.1 33.4 L117.4 33.4 Q115.9 33.4 114.9 32.4 L108.6 26.8 Q108 26 109.2 26 Z" />
        {/* Row 3 (bottom) */}
        <path d="M98.4 35.8 L116.6 35.8 Q118.1 35.8 119.1 36.8 L125.6 42.6 Q126.4 43.4 125.1 43.4 L106.9 43.4 Q105.4 43.4 104.4 42.4 L97.9 36.6 Q97.3 35.8 98.4 35.8 Z" />
        <path d="M120.2 35.8 L138.4 35.8 Q139.9 35.8 140.9 36.8 L147.4 42.6 Q148.2 43.4 146.9 43.4 L128.7 43.4 Q127.2 43.4 126.2 42.4 L119.7 36.6 Q119.1 35.8 120.2 35.8 Z" />
      </g>

      {/* Map location pin centered inside roof */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M68 41 C57.2 41 48.5 49.6 48.5 60.2 C48.5 72.1 62.9 82.8 66.8 85.6 Q68 86.5 69.2 85.6 C73.1 82.8 87.5 72.1 87.5 60.2 C87.5 49.6 78.8 41 68 41 Z M68 51.8 C63.4 51.8 59.7 55.5 59.7 60.1 C59.7 64.7 63.4 68.4 68 68.4 C72.6 68.4 76.3 64.7 76.3 60.1 C76.3 55.5 72.6 51.8 68 51.8 Z"
        fill={`url(#${pinGradId})`}
      />
    </svg>
  );

  if (!showWordmark) return svg;

  return (
    <span className="inline-flex items-center gap-2.5">
      {svg}
      {label && (
        <span className="whitespace-nowrap font-bold tracking-tight text-foreground">{label}</span>
      )}
    </span>
  );
}
