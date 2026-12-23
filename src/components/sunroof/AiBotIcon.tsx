import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type AiBotState = "idle" | "thinking" | "listening" | "excited";

interface AiBotIconProps {
  state?: AiBotState;
  className?: string;
}

/**
 * Real-time animated AI chatbot mascot matching the floating white cat-eared
 * robot with glowing electric-lime visor dots, side fins, and hover ring.
 * Tracks pointer movement inside the visor, blinks occasionally, waves on
 * hover, and animates distinctly when thinking or listening.
 */
export function AiBotIcon({ state = "idle", className }: AiBotIconProps) {
  const uid = useId().replace(/:/g, "");
  const shellId = `sr-bot-shell-${uid}`;
  const rimId = `sr-bot-rim-${uid}`;
  const glowId = `sr-bot-glow-${uid}`;
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const [look, setLook] = useState({ x: 0, y: 0 });
  const [blink, setBlink] = useState(false);

  // Real-time pointer tracking (clamped softly inside the black visor)
  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    let raf = 0;
    let nextX = 0;
    let nextY = 0;

    const flush = () => {
      raf = 0;
      setLook({ x: nextX, y: nextY });
    };

    const handleMove = (e: PointerEvent) => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, dist / 220);
      nextX = (dx / dist) * 5.2 * reach;
      nextY = (dy / dist) * 3.4 * reach;
      if (!raf) raf = window.requestAnimationFrame(flush);
    };

    const handleLeave = () => {
      nextX = 0;
      nextY = 0;
      if (!raf) raf = window.requestAnimationFrame(flush);
    };

    window.addEventListener("pointermove", handleMove, { passive: true });
    document.addEventListener("pointerleave", handleLeave);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerleave", handleLeave);
    };
  }, []);

  // Occasional cute blink while idle
  useEffect(() => {
    if (state !== "idle") {
      setBlink(false);
      return;
    }
    let timeoutId = 0;
    let resetId = 0;
    const schedule = () => {
      const delay = 3200 + Math.random() * 2600;
      timeoutId = window.setTimeout(() => {
        setBlink(true);
        resetId = window.setTimeout(() => {
          setBlink(false);
          schedule();
        }, 160);
      }, delay);
    };
    schedule();
    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(resetId);
    };
  }, [state]);

  const isThinking = state === "thinking";
  const isListening = state === "listening";
  const isExcited = state === "excited";

  return (
    <span
      ref={rootRef}
      aria-hidden="true"
      className={cn(
        "sr-bot-root group relative inline-flex shrink-0 select-none items-center justify-center",
        isThinking && "sr-bot-thinking",
        isListening && "sr-bot-listening",
        isExcited && "sr-bot-excited",
        className,
      )}
    >
      <svg
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="size-full overflow-visible"
      >
        <defs>
          <linearGradient
            id={shellId}
            x1="60"
            y1="6"
            x2="60"
            y2="78"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#f5f6f5" />
            <stop offset="100%" stopColor="#dfe1e1" />
          </linearGradient>
          <linearGradient id={rimId} x1="60" y1="22" x2="60" y2="72" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6c706e" />
            <stop offset="50%" stopColor="#b8bcba" />
            <stop offset="100%" stopColor="#5d615f" />
          </linearGradient>
          <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#c4f74d" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#c4f74d" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Ground glow + electric-lime hover halo ring */}
        <g className="sr-bot-ring">
          <ellipse cx="60" cy="103" rx="30" ry="11" fill={`url(#${glowId})`} />
          <ellipse
            cx="60"
            cy="103"
            rx="22"
            ry="7.5"
            stroke="#b6f02a"
            strokeWidth="2.6"
            fill="none"
          />
        </g>

        {/* Floating body assembly */}
        <g className="sr-bot-body">
          {/* Left floating fin arm */}
          <g className="sr-bot-arm-left">
            <path
              d="M21 43.5C21 37.5 14.5 34.5 11.2 40.2C7.8 46.2 7.5 56.8 9.2 63.4C10.5 68.5 15.6 67.2 18.2 61.5C20.4 56.5 21 49.4 21 43.5Z"
              fill={`url(#${shellId})`}
            />
          </g>

          {/* Right floating fin arm */}
          <g className="sr-bot-arm-right">
            <path
              d="M99 43.5C99 37.5 105.5 34.5 108.8 40.2C112.2 46.2 112.5 56.8 110.8 63.4C109.5 68.5 104.4 67.2 101.8 61.5C99.6 56.5 99 49.4 99 43.5Z"
              fill={`url(#${shellId})`}
            />
          </g>

          {/* Rounded cat-eared white head shell */}
          <path
            d="M36 22C37.5 12 41.5 9.5 46 16.5C50.5 15.2 55.2 14.7 60 14.7C64.8 14.7 69.5 15.2 74 16.5C78.5 9.5 82.5 12 84 22C93 26.5 98 35.8 98 47.5C98 63.8 84 74.5 60 74.5C36 74.5 22 63.8 22 47.5C22 35.8 27 26.5 36 22Z"
            fill={`url(#${shellId})`}
          />

          {/* Metallic inner visor bezel */}
          <rect
            x="29.5"
            y="24.5"
            width="61"
            height="43"
            rx="16.5"
            fill="#060706"
            stroke={`url(#${rimId})`}
            strokeWidth="2.4"
          />

          {/* Subtle top glass reflection */}
          <path
            d="M38 30.5C44.5 27.5 75.5 27.5 82 30.5"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />

          {/* Live pointer-tracking electric-lime visor dots */}
          <g
            style={{
              transform: `translate(${look.x.toFixed(2)}px, ${look.y.toFixed(2)}px)`,
              transition: "transform 110ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {isExcited ? (
              <g>
                <path
                  d="M42.5 46.5C44.8 41.2 50.2 41.2 52.5 46.5"
                  stroke="#d4f56a"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                  fill="none"
                />
                <circle cx="60" cy="48.5" r="3.4" fill="#d4f56a" />
                <path
                  d="M67.5 46.5C69.8 41.2 75.2 41.2 77.5 46.5"
                  stroke="#d4f56a"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                  fill="none"
                />
              </g>
            ) : (
              [
                { cx: 48, delay: "0ms" },
                { cx: 60, delay: "140ms" },
                { cx: 72, delay: "280ms" },
              ].map((dot, idx) => (
                <ellipse
                  key={idx}
                  cx={dot.cx}
                  cy="46.5"
                  rx={blink ? 4.3 : 3.7}
                  ry={blink ? 0.9 : 3.7}
                  fill="#b8f229"
                  className={cn(
                    "sr-bot-dot",
                    isThinking && "sr-bot-dot-wave",
                    isListening && "sr-bot-dot-listen",
                  )}
                  style={{
                    animationDelay: dot.delay,
                    transformOrigin: `${dot.cx}px 46.5px`,
                    transition: "ry 90ms ease, rx 90ms ease",
                  }}
                />
              ))
            )}
          </g>
        </g>
      </svg>
    </span>
  );
}
