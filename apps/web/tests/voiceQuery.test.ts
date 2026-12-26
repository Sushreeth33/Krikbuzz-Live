import { describe, expect, it, vi } from "vitest";
import {
  createVoiceRecognizer,
  getSpeechRecognitionCtor,
  getVoiceErrorMessage,
  getVoiceLocale,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionInstanceLike,
  type SpeechRecognitionResultEventLike,
} from "../src/utils/voiceQuery";

class MockSpeechRecognition implements SpeechRecognitionInstanceLike {
  static latest: MockSpeechRecognition | null = null;
  lang = "";
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    MockSpeechRecognition.latest = this;
  }

  start() {
    this.started = true;
  }

  stop() {
    this.stopped = true;
  }

  abort() {
    this.aborted = true;
  }
}

describe("voiceQuery helper", () => {
  it("falls back gracefully when SpeechRecognition is undefined", () => {
    expect(getSpeechRecognitionCtor({})).toBeNull();
    const controller = createVoiceRecognizer({
      lang: "en-IN",
      win: {},
      onInterim: vi.fn(),
      onFinal: vi.fn(),
      onError: vi.fn(),
      onEnd: vi.fn(),
    });
    expect(controller).toBeNull();
  });

  it("maps commentary language codes to matching Indian speech locales", () => {
    expect(getVoiceLocale("en")).toBe("en-IN");
    expect(getVoiceLocale("hi")).toBe("hi-IN");
    expect(getVoiceLocale("te")).toBe("te-IN");
    expect(getVoiceLocale(null)).toBe("en-IN");
  });

  it("handles start/stop, interim transcript streaming, and final auto-submission", () => {
    MockSpeechRecognition.latest = null;
    const onInterim = vi.fn();
    const onFinal = vi.fn();
    const onError = vi.fn();
    const onEnd = vi.fn();

    const controller = createVoiceRecognizer({
      lang: "hi-IN",
      win: { webkitSpeechRecognition: MockSpeechRecognition },
      onInterim,
      onFinal,
      onError,
      onEnd,
    });

    expect(controller).not.toBeNull();
    const rec = MockSpeechRecognition.latest!;
    expect(rec.lang).toBe("hi-IN");
    expect(rec.interimResults).toBe(true);
    expect(rec.continuous).toBe(false);

    controller!.start();
    expect(rec.started).toBe(true);

    // Interim transcript streams live without triggering final submit
    rec.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: false, length: 1, 0: { transcript: "who is top" } },
      },
    });
    expect(onInterim).toHaveBeenCalledWith("who is top");
    expect(onFinal).not.toHaveBeenCalled();

    // Final transcript stops recognition and triggers auto-submit callback
    rec.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: "who is top scorer" } },
      },
    });
    expect(rec.stopped).toBe(true);
    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith("who is top scorer");

    controller!.abort();
    expect(rec.aborted).toBe(true);
  });

  it("returns friendly inline error messages for not-allowed and no-speech", () => {
    expect(getVoiceErrorMessage("not-allowed")).toMatch(/permission denied/i);
    expect(getVoiceErrorMessage("no-speech")).toMatch(/no speech detected/i);
  });
});
