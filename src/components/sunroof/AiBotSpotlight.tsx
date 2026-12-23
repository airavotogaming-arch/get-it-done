import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IndianRupee, Landmark, LayoutGrid, Sparkles, TrendingUp, X } from "lucide-react";
import type { Strings } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { AiBotIcon, type AiBotState } from "./AiBotIcon";

interface AiBotSpotlightProps {
  open: boolean;
  onClose: () => void;
  onAsk: (prompt: string) => void;
  buildingName?: string | undefined;
  t: Strings;
}

/**
 * Centered blurred-backdrop spotlight featuring the interactive floating robot
 * mascot with a playful comic speech bubble, live typewriter text, boop
 * reactions, and one-click solar starter actions.
 */
export function AiBotSpotlight({ open, onClose, onAsk, buildingName, t }: AiBotSpotlightProps) {
  const [lineIdx, setLineIdx] = useState(-1);
  const [typedCount, setTypedCount] = useState(0);
  const [excited, setExcited] = useState(false);
  const [hoveredAction, setHoveredAction] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const excitedTimerRef = useRef<number | null>(null);

  const greetingText = useMemo(() => {
    if (lineIdx >= 0) {
      return t.botBoopLines[lineIdx % t.botBoopLines.length] ?? t.botGreetingGeneral;
    }
    if (buildingName) {
      return t.botGreetingNamed.replace("{name}", buildingName);
    }
    return t.botGreetingGeneral;
  }, [lineIdx, buildingName, t.botBoopLines, t.botGreetingGeneral, t.botGreetingNamed]);

  // Reset intro line every time spotlight opens
  useEffect(() => {
    if (!open) {
      setLineIdx(-1);
      setHoveredAction(false);
      setExcited(false);
      return;
    }
    setLineIdx(-1);
    setExcited(true);
    if (excitedTimerRef.current) window.clearTimeout(excitedTimerRef.current);
    excitedTimerRef.current = window.setTimeout(() => setExcited(false), 1150);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (excitedTimerRef.current) window.clearTimeout(excitedTimerRef.current);
    };
  }, [open, onClose]);

  // Live comic typewriter effect
  useEffect(() => {
    if (!open) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setTypedCount(greetingText.length);
      return;
    }
    setTypedCount(0);
    let idx = 0;
    const id = window.setInterval(() => {
      idx += 2;
      if (idx >= greetingText.length) {
        setTypedCount(greetingText.length);
        window.clearInterval(id);
      } else {
        setTypedCount(idx);
      }
    }, 24);
    return () => window.clearInterval(id);
  }, [open, greetingText, burstKey]);

  const handleBoop = () => {
    setLineIdx((prev) => (prev + 1) % t.botBoopLines.length);
    setBurstKey((k) => k + 1);
    setExcited(true);
    if (excitedTimerRef.current) window.clearTimeout(excitedTimerRef.current);
    excitedTimerRef.current = window.setTimeout(() => setExcited(false), 1100);
  };

  if (!open || typeof document === "undefined") return null;

  const botState: AiBotState = excited ? "excited" : hoveredAction ? "thinking" : "idle";
  const actions = [
    { label: t.botActionSavings, prompt: t.aiPromptPayback, icon: TrendingUp },
    { label: t.botActionSubsidy, prompt: t.aiPromptSubsidy, icon: IndianRupee },
    { label: t.botActionRoof, prompt: t.aiPromptSizing, icon: LayoutGrid },
    { label: t.botActionApply, prompt: t.aiPromptApply, icon: Landmark },
  ];

  const isTyping = typedCount < greetingText.length;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.botOpenTitle}
      onClick={onClose}
      className="sr-spotlight-in fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
    >
      {/* Subtle radial electric-lime aura behind the mascot */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute size-[460px] rounded-full bg-[radial-gradient(circle,rgba(212,245,106,0.20)_0%,rgba(212,245,106,0.06)_42%,transparent_72%)]"
      />

      <button
        type="button"
        onClick={onClose}
        aria-label={t.botClose}
        className="fixed right-5 top-5 z-10 grid size-10 place-items-center rounded-full border border-white/[0.14] bg-[#141614]/90 text-neutral-300 transition-colors hover:border-[#d4f56a]/60 hover:text-[#d4f56a]"
      >
        <X className="size-4" />
      </button>

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex w-full max-w-md flex-col items-center gap-5"
      >
        {/* Playful comic speech bubble pointing down at the bot */}
        <div
          key={`bubble-${burstKey}`}
          className="sr-bubble-pop sr-comic-dots relative w-full rounded-[26px] border-2 border-[#d4f56a] bg-[#101210] px-5 pb-5 pt-4 text-left shadow-[8px_8px_0_rgba(212,245,106,0.22)]"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d4f56a] px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-[#0a0b0a] uppercase">
              <Sparkles className="size-3" />
              {t.botName}
            </span>
            <span className="text-[11px] font-medium text-[#d4f56a]/80">{t.botRoleBadge}</span>
          </div>

          <p className="min-h-[54px] text-[15px] font-semibold leading-snug text-white sm:text-[16px]">
            {greetingText.slice(0, typedCount)}
            {isTyping && (
              <span
                aria-hidden="true"
                className="sr-bot-caret ml-0.5 inline-block h-[1.05em] w-[3px] translate-y-[2px] rounded-full bg-[#d4f56a]"
              />
            )}
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2">
            {actions.map((action) => (
              <button
                key={action.prompt}
                type="button"
                onMouseEnter={() => setHoveredAction(true)}
                onMouseLeave={() => setHoveredAction(false)}
                onClick={() => {
                  onClose();
                  onAsk(action.prompt);
                }}
                className={cn(
                  "group flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#181b18] px-3 py-2.5 text-left text-xs font-semibold text-neutral-100 transition-all",
                  "hover:-translate-y-0.5 hover:border-[#d4f56a] hover:bg-[#d4f56a] hover:text-[#0a0b0a] hover:shadow-[3px_3px_0_rgba(212,245,106,0.35)]",
                )}
              >
                <action.icon className="size-3.5 shrink-0 text-[#d4f56a] transition-colors group-hover:text-[#0a0b0a]" />
                <span className="truncate">{action.label}</span>
              </button>
            ))}
          </div>

          {/* Crisp comic speech bubble tail pointing toward the robot */}
          <div
            aria-hidden="true"
            className="absolute -bottom-[14px] left-1/2 size-6 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-[#d4f56a] bg-[#101210]"
          />
        </div>

        {/* Centered interactive floating robot mascot — click to boop! */}
        <button
          type="button"
          onClick={handleBoop}
          aria-label={t.botOpenTitle}
          className="sr-bot-pop group relative mt-1 cursor-pointer rounded-full p-2 outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
        >
          <AiBotIcon state={botState} className="size-36 sm:size-44" />
        </button>

        <p className="text-center text-[11px] font-medium text-neutral-300/80">{t.botTapHint}</p>
      </div>
    </div>,
    document.body,
  );
}
