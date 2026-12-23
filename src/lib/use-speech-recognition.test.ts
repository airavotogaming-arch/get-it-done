import { describe, expect, it } from "vitest";
import {
  mapSpeechError,
  mergeSpeechTranscript,
  speechLocaleForLang,
} from "./use-speech-recognition";

describe("speech recognition helpers", () => {
  it("maps app languages to Indian speech recognition locales", () => {
    expect(speechLocaleForLang("en")).toBe("en-IN");
    expect(speechLocaleForLang("mr")).toBe("mr-IN");
  });

  it("merges existing input prefix and spoken transcript cleanly", () => {
    expect(mergeSpeechTranscript("", "Viviana Mall Thane")).toBe("Viviana Mall Thane");
    expect(mergeSpeechTranscript("Show savings for", "Korum Mall")).toBe(
      "Show savings for Korum Mall",
    );
    expect(mergeSpeechTranscript("  ", "  solar panels  ")).toBe("solar panels");
    expect(mergeSpeechTranscript("Hello", "world again", 11)).toBe("Hello world");
  });

  it("normalizes browser speech error codes", () => {
    expect(mapSpeechError("not-allowed")).toBe("not-allowed");
    expect(mapSpeechError("service-not-allowed")).toBe("not-allowed");
    expect(mapSpeechError("no-speech")).toBe("no-speech");
    expect(mapSpeechError("audio-capture")).toBe("audio-capture");
    expect(mapSpeechError("network")).toBe("network");
    expect(mapSpeechError("unknown")).toBe("failed");
  });
});
