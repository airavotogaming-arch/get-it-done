import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "./i18n";

export type SpeechErrorCode =
  "unsupported" | "not-allowed" | "no-speech" | "audio-capture" | "network" | "failed";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

export function speechLocaleForLang(lang: Lang): "en-IN" | "mr-IN" {
  return lang === "mr" ? "mr-IN" : "en-IN";
}

export function mergeSpeechTranscript(prefix: string, spoken: string, maxLength?: number): string {
  const cleanPrefix = prefix.trim();
  const cleanSpoken = spoken.trim();
  const joined =
    cleanPrefix && cleanSpoken ? `${cleanPrefix} ${cleanSpoken}` : cleanSpoken || cleanPrefix;
  if (typeof maxLength === "number" && maxLength > 0 && joined.length > maxLength) {
    return joined.slice(0, maxLength);
  }
  return joined;
}

export function mapSpeechError(code: string): SpeechErrorCode {
  if (code === "not-allowed" || code === "service-not-allowed") return "not-allowed";
  if (code === "no-speech") return "no-speech";
  if (code === "audio-capture") return "audio-capture";
  if (code === "network") return "network";
  return "failed";
}

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface UseSpeechRecognitionOptions {
  lang: Lang;
  maxLength?: number;
  onTranscript: (text: string, isFinal: boolean) => void;
}

export interface UseSpeechRecognitionResult {
  supported: boolean;
  listening: boolean;
  error: SpeechErrorCode | null;
  clearError: () => void;
  start: (existingText?: string) => void;
  stop: () => void;
  toggle: (existingText?: string) => void;
}

/** Browser Web Speech API hook for natural voice input in English (en-IN) and Marathi (mr-IN). */
export function useSpeechRecognition({
  lang,
  maxLength,
  onTranscript,
}: UseSpeechRecognitionOptions): UseSpeechRecognitionResult {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<SpeechErrorCode | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const prefixRef = useRef("");
  const onTranscriptRef = useRef(onTranscript);
  const maxLengthRef = useRef(maxLength);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    maxLengthRef.current = maxLength;
  }, [maxLength]);

  useEffect(() => {
    setSupported(getSpeechRecognitionCtor() !== null);
  }, []);

  const stop = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      setListening(false);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // Ignore teardown errors when recognition already stopped
        }
      }
    };
  }, []);

  const start = useCallback(
    (existingText = "") => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setSupported(false);
        setError("unsupported");
        return;
      }

      // Stop any prior session cleanly before creating a new recognizer.
      if (recognitionRef.current) {
        const prev = recognitionRef.current;
        recognitionRef.current = null;
        prev.onresult = null;
        prev.onerror = null;
        prev.onend = null;
        try {
          prev.abort();
        } catch {
          // Ignore abort failure
        }
      }

      const rec = new Ctor();
      rec.lang = speechLocaleForLang(lang);
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      prefixRef.current = existingText;

      rec.onresult = (event) => {
        let finalText = "";
        let interimText = "";
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const alt = result?.[0]?.transcript ?? "";
          if (!alt) continue;
          if (result?.isFinal) finalText += alt;
          else interimText += alt;
        }
        const combined = mergeSpeechTranscript(
          prefixRef.current,
          `${finalText} ${interimText}`,
          maxLengthRef.current,
        );
        const isFinal = interimText.length === 0 && finalText.length > 0;
        if (combined) {
          onTranscriptRef.current(combined, isFinal);
        }
      };

      rec.onerror = (event) => {
        if (event.error === "aborted") return;
        setError(mapSpeechError(event.error));
        setListening(false);
      };

      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
        }
        setListening(false);
      };

      recognitionRef.current = rec;
      setError(null);
      try {
        rec.start();
        setListening(true);
      } catch {
        recognitionRef.current = null;
        setListening(false);
        setError("failed");
      }
    },
    [lang],
  );

  const toggle = useCallback(
    (existingText = "") => {
      if (listening) stop();
      else start(existingText);
    },
    [listening, start, stop],
  );

  return { supported, listening, error, clearError, start, stop, toggle };
}
