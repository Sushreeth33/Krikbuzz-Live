export type VoiceLocale = "en-IN" | "hi-IN" | "te-IN";

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

export interface SpeechRecognitionResultEventLike {
  readonly resultIndex?: number;
  readonly results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

export interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

export interface SpeechWindowLike {
  SpeechRecognition?: SpeechRecognitionConstructorLike;
  webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

export function getVoiceLocale(lang?: string | null): VoiceLocale {
  if (lang === "hi" || lang === "hi-IN") return "hi-IN";
  if (lang === "te" || lang === "te-IN") return "te-IN";
  return "en-IN";
}

export function getActiveVoiceLocale(): VoiceLocale {
  if (typeof window === "undefined") return "en-IN";
  try {
    return getVoiceLocale(window.localStorage.getItem("krikbuzz:commentary-lang"));
  } catch {
    return "en-IN";
  }
}

export function getSpeechRecognitionCtor(
  win?: SpeechWindowLike,
): SpeechRecognitionConstructorLike | null {
  const target: SpeechWindowLike | undefined =
    win ?? (typeof window !== "undefined" ? (window as SpeechWindowLike) : undefined);
  if (!target) return null;
  return target.SpeechRecognition ?? target.webkitSpeechRecognition ?? null;
}

export function getVoiceErrorMessage(errorCode: string): string {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission denied. Allow mic access in your browser to use voice queries.";
    case "no-speech":
      return "No speech detected. Tap the mic and try speaking again.";
    case "audio-capture":
      return "No microphone found. Check your audio input device.";
    case "network":
      return "Voice recognition needs an active network connection.";
    default:
      return "Voice input stopped. You can type your question below.";
  }
}

export interface VoiceRecognizerController {
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function createVoiceRecognizer(options: {
  lang: VoiceLocale;
  onInterim: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (errorCode: string, message: string) => void;
  onEnd: () => void;
  win?: SpeechWindowLike;
}): VoiceRecognizerController | null {
  const Ctor = getSpeechRecognitionCtor(options.win);
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = options.lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finalSubmitted = false;

  rec.onresult = (event) => {
    let interimText = "";
    let finalText = "";
    const startIdx = event.resultIndex ?? 0;

    for (let i = startIdx; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result?.[0]?.transcript ?? "";
      if (!text) continue;
      if (result?.isFinal) {
        finalText += text;
      } else {
        interimText += text;
      }
    }

    const combinedInterim = (finalText + interimText).trim();
    if (combinedInterim) {
      options.onInterim(combinedInterim);
    }

    const trimmedFinal = finalText.trim();
    if (trimmedFinal && !finalSubmitted) {
      finalSubmitted = true;
      try {
        rec.stop();
      } catch {
        // Ignore stop error if recognition already ended.
      }
      options.onFinal(trimmedFinal);
    }
  };

  rec.onerror = (event) => {
    const code = event.error || "unknown";
    if (code === "aborted") return;
    options.onError(code, getVoiceErrorMessage(code));
  };

  rec.onend = () => {
    options.onEnd();
  };

  return {
    start: () => rec.start(),
    stop: () => {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors when inactive.
      }
    },
    abort: () => {
      try {
        rec.abort();
      } catch {
        // Ignore abort errors when inactive.
      }
    },
  };
}
