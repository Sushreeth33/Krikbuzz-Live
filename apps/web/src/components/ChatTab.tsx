import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../api";
import type { AuthUser, ChatMessageRecord } from "../types";

export function ChatTab(props: {
  messages: ChatMessageRecord[];
  user: AuthUser | null;
  isOnline: boolean;
  onRequireAuth: () => void;
  onSend: (text: string) => Promise<void>;
}) {
  const { messages, user, isOnline, onRequireAuth, onSend } = props;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sending || cooldown > 0 || !isOnline) return;

    setSending(true);
    setError(null);
    try {
      await onSend(trimmed);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setCooldown(err.retryAfterSeconds ?? 5);
          setError(`Slow down — wait ${err.retryAfterSeconds ?? 5}s (5 msgs / 10s limit).`);
        } else if (err.status === 422) {
          setError(err.message || "Blocked by community moderation.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Failed to send message.");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Moderated Fan Chat
        </h2>
        <span className="text-[10px] text-slate-500">5 msgs / 10s limit</span>
      </div>

      <div className="max-h-96 space-y-2.5 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No messages yet. Start the banter!
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={`rounded-xl px-3 py-2 text-sm ${
                  isMine
                    ? "ml-6 border border-emerald-500/30 bg-emerald-500/10"
                    : "mr-6 border border-slate-800 bg-slate-950/80"
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-300">
                    {msg.userName}
                  </span>
                  <span className="text-[10px] tabular-nums text-slate-500">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {/* Strictly plain text — never dangerouslySetInnerHTML */}
                <p className="mt-0.5 break-words text-slate-100">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-2 border-t border-slate-800 p-3"
      >
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200"
          >
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            maxLength={400}
            value={text}
            disabled={!isOnline || cooldown > 0}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              !isOnline
                ? "Offline — chat paused"
                : user
                  ? "Cheer your team..."
                  : "Sign in to chat..."
            }
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !isOnline || cooldown > 0 || (Boolean(user) && !text.trim())}
            className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cooldown > 0 ? `${cooldown}s` : sending ? "..." : user ? "Send" : "Sign in"}
          </button>
        </div>
      </form>
    </section>
  );
}
