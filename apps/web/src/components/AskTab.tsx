import { useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api";
import type { AskResponseDto } from "../types";

const QUICK_CHIPS = [
  "Who is the top scorer?",
  "Best bowler figures?",
  "What is the run rate?",
  "How many sixes?",
  "Last wicket?",
  "Current partnership?",
] as const;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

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
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const nextIdRef = useRef(1);

  const speechSupported = getSpeechRecognitionCtor() !== null;

  const submitQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || busy || !isOnline) return;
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
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (transcript) {
        setQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <section aria-label="Stats and Ask the Match" className="kb-card space-y-4 p-4">
      <div>
        <h2 className="text-sm font-bold text-[#0F172A]">Ask the Match</h2>
        <p className="text-xs text-[#64748B]">
          Zero-hallucination Q&amp;A: every stat is computed live from the
          scorecard (18 supported intents).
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
            className="rounded-full border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1 text-[11px] font-semibold text-[#0F172A] transition hover:border-[#1D4ED8] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex gap-2">
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the current match
          </label>
          <input
            id="ask-input"
            type="text"
            maxLength={300}
            value={question}
            disabled={!isOnline}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              !isOnline
                ? "Offline — reconnect to ask live stats"
                : "Ask about runs, wickets, overs, extras..."
            }
            className="min-w-0 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 disabled:opacity-50"
          />

          {/* Bonus 3: Voice Ask (en-IN) — hidden automatically when unsupported */}
          {speechSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              disabled={!isOnline}
              aria-label={listening ? "Stop voice input" : "Voice Ask (en-IN)"}
              title={listening ? "Stop listening" : "Speak question (en-IN)"}
              className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] ${
                listening
                  ? "border-[#DC2626] bg-red-50 text-[#DC2626]"
                  : "border-[#E5E7EB] bg-[#F8FAFC] text-[#0F172A] hover:border-[#1D4ED8]"
              }`}
            >
              {listening ? "Stop" : "Mic"}
            </button>
          )}

          <button
            type="submit"
            disabled={busy || !isOnline || !question.trim()}
            className="shrink-0 rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1E40AF] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
          >
            {busy ? "..." : "Ask"}
          </button>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-[#DC2626]"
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
          {history.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#1D4ED8]">
                  {item.question}
                </p>
                <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#64748B] ring-1 ring-[#E5E7EB]">
                  {item.result.intent}
                </span>
              </div>
              <p className="mt-1 text-sm text-[#0F172A]">{item.result.answer}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
