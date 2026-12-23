import { Mic, MicOff } from "lucide-react";
import type { Strings } from "@/lib/i18n";
import type { SpeechErrorCode } from "@/lib/use-speech-recognition";
import { cn } from "@/lib/utils";

export function speechErrorMessage(code: SpeechErrorCode, t: Strings): string {
  switch (code) {
    case "unsupported":
      return t.voiceUnsupported;
    case "not-allowed":
      return t.voiceDenied;
    case "no-speech":
      return t.voiceNoSpeech;
    case "audio-capture":
      return t.voiceNoMic;
    case "network":
      return t.voiceNetworkError;
    default:
      return t.voiceError;
  }
}

interface VoiceMicButtonProps {
  listening: boolean;
  supported: boolean;
  disabled?: boolean | undefined;
  t: Strings;
  onClick: () => void;
  className?: string | undefined;
  /** Render a sharp square border style to match the onboarding search input. */
  sharp?: boolean | undefined;
}

export function VoiceMicButton({
  listening,
  supported,
  disabled = false,
  t,
  onClick,
  className,
  sharp = false,
}: VoiceMicButtonProps) {
  const label = !supported ? t.voiceUnsupported : listening ? t.voiceStop : t.voiceStart;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !supported}
      aria-label={label}
      aria-pressed={listening}
      title={label}
      className={cn(
        "relative grid size-8 shrink-0 place-items-center border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a] disabled:cursor-not-allowed disabled:opacity-40",
        sharp ? "rounded-none" : "rounded-full",
        listening
          ? "border-[#d4f56a] bg-[#d4f56a] text-[#0c0d0c] shadow-[0_0_14px_rgba(212,245,106,0.45)]"
          : "border-white/[0.1] bg-white/[0.04] text-neutral-300 hover:border-[#d4f56a]/45 hover:text-[#d4f56a]",
        className,
      )}
    >
      {listening && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -inset-0.5 animate-ping border border-[#d4f56a]/60",
            sharp ? "rounded-none" : "rounded-full",
          )}
        />
      )}
      {listening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
    </button>
  );
}
