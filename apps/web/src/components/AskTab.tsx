import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api";
import type { AskResponseDto } from "../types";
import {
  createVoiceRecognizer,
  getActiveVoiceLocale,
  getSpeechRecognitionCtor,
  getVoiceLocale,
  type VoiceRecognizerController,
} from "../utils/voiceQuery";

const QUICK_CHIPS = [
  "Who is the top scorer?",
  "Best bowler figures?",
  "What is the run rate?",
  "How many sixes?",
  "Last wicket?",
  "Current partnership?",
] as const;

interface QaItem {
  id: number;
  question: string;
  result: AskResponseDto;
}

export function AskTab(props: {
  isOnline: boolean;
  onAsk: (question: string) => Promise<AskResponseDto>;
}) {
  const { isOnline, onAsk } = props;
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const recognizerRef = useRef<VoiceRecognizerController | null>(null);
  const nextIdRef = useRef(1);

  const speechSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  const stopSpeaking = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  };

  // Clean up active voice recognition and speech synthesis on unmount.
  useEffect(() => {
    return () => {
      recognizerRef.current?.abort();
      recognizerRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const submitQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || busy || !isOnline) return;
    stopSpeaking();
    setBusy(true);
    setError(null);
    try {
      const result = await onAsk(q);
      setHistory((prev) => [
        { id: nextIdRef.current++, question: q, result },
        ...prev.slice(0, 11),
      ]);
      setQuestion("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not answer that question right now.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const toggleVoice = () => {
    if (!speechSupported || !isOnline) return;

    if (listening) {
      recognizerRef.current?.stop();
      recognizerRef.current = null;
      setListening(false);
      return;
    }

    stopSpeaking();
    setVoiceNote(null);
    setError(null);

    const locale = getActiveVoiceLocale();
    const controller = createVoiceRecognizer({
      lang: locale,
      onInterim: (text) => {
        setQuestion(text);
      },
      onFinal: (finalText) => {
        setListening(false);
        recognizerRef.current = null;
        setQuestion(finalText);
        void submitQuestion(finalText);
      },
      onError: (_code, message) => {
        setListening(false);
        recognizerRef.current = null;
        setVoiceNote(message);
      },
      onEnd: () => {
        setListening(false);
        recognizerRef.current = null;
      },
    });

    if (!controller) return;

    recognizerRef.current = controller;
    setListening(true);
    try {
      controller.start();
    } catch {
      recognizerRef.current = null;
      setListening(false);
      setVoiceNote("Could not start voice input. Please try again.");
    }
  };

  const toggleReadAloud = (item: QaItem) => {
    if (!ttsSupported) return;

    if (speakingId === item.id) {
      stopSpeaking();
      return;
    }

    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(item.result.answer);
    // Match SpeechSynthesis locale strictly to the returned answer's language
    // (falling back to en-IN whenever the answer itself is English).
    utterance.lang = getVoiceLocale(item.result.language ?? "en");
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(item.id);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <section aria-label="Stats and Ask the Match" className="kb-card space-y-4 p-4">
      <div>
        <h2 className="text-sm font-bold text-[#0F172A]">Ask the Match</h2>
        <p className="text-xs text-[#64748B]">
          Ask anything about this match — instant stats lookup with grounded AI
          analysis.
        </p>
      </div>

      {/* Quick Ask Chips */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={busy || !isOnline}
            onClick={() => void submitQuestion(chip)}
            className="rounded-full border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1 text-[11px] font-semibold text-[#0F172A] transition hover:border-[#2563A8] hover:bg-[#EFF6FF] hover:text-[#2563A8] focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex items-center gap-2">
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the current match
          </label>
          <input
            id="ask-input"
            type="text"
            maxLength={300}
            value={question}
            disabled={!isOnline}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (voiceNote) setVoiceNote(null);
            }}
            placeholder={
              !isOnline
                ? "Offline — reconnect to ask live stats"
                : listening
                  ? "Listening..."
                  : "Ask about runs, wickets, overs, extras..."
            }
            className="min-w-0 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B] focus:border-[#2563A8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563A8]/25 disabled:opacity-50"
          />

          {/* Compact Microphone SVG Button (Web Speech API) */}
          <button
            type="button"
            onClick={toggleVoice}
            disabled={!speechSupported || !isOnline}
            aria-label={
              !speechSupported
                ? "Voice queries require Chrome, Edge, or Safari"
                : listening
                  ? "Stop voice input"
                  : "Ask with voice"
            }
            aria-pressed={listening}
            title={
              !speechSupported
                ? "Voice queries require Chrome, Edge, or Safari"
                : listening
                  ? "Stop listening"
                  : "Ask with voice"
            }
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:cursor-not-allowed disabled:opacity-45 ${
              listening
                ? "animate-pulse border-rose-300 bg-[#FFF1F2] text-[#B93A46] dark:border-rose-500/50 dark:bg-rose-950/60 dark:text-rose-300"
                : "border-[#E5E7EB] bg-[#F8FAFC] text-[#64748B] hover:border-[#2563A8] hover:text-[#2563A8] dark:border-[#334155] dark:bg-[#1E293B] dark:text-slate-300"
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          </button>

          <button
            type="submit"
            disabled={busy || !isOnline || !question.trim()}
            className="shrink-0 rounded-xl bg-[#2563A8] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1E4E8C] focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:opacity-50"
          >
            {busy ? "..." : "Ask"}
          </button>
        </div>

        {voiceNote && (
          <p role="status" className="px-1 text-[11px] font-medium text-[#64748B]">
            {voiceNote}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-[#B93A46]"
          >
            {error}
          </p>
        )}
      </form>

      {history.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F8FAFC] p-4 text-center text-xs text-[#64748B]">
          Tap a quick question above or type your own (out-of-scope questions are
          safely refused).
        </p>
      ) : (
        <div className="space-y-2.5">
          {history.map((item) => {
            const isSpeaking = speakingId === item.id;
            return (
              <article
                key={item.id}
                className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#2563A8]">
                    {item.question}
                  </p>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {ttsSupported && (
                      <button
                        type="button"
                        onClick={() => toggleReadAloud(item)}
                        aria-label={isSpeaking ? "Stop reading" : "Read aloud"}
                        aria-pressed={isSpeaking}
                        title={isSpeaking ? "Stop reading" : "Read aloud"}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] ${
                          isSpeaking
                            ? "border-[#2563A8] bg-[#EFF6FF] text-[#2563A8]"
                            : "border-[#E5E7EB] bg-white text-[#64748B] hover:border-[#2563A8] hover:text-[#2563A8]"
                        }`}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        >
                          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                          {isSpeaking ? (
                            <line x1="22" x2="16" y1="9" y2="15" />
                          ) : (
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                          )}
                        </svg>
                      </button>
                    )}
                    <span className="rounded bg-white px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#64748B] ring-1 ring-[#E5E7EB]">
                      {item.result.intent}
                    </span>
                  </div>
                </div>
                <p className="mt-1 text-sm text-[#0F172A]">{item.result.answer}</p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
