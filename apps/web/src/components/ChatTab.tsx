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
          setError(
            `Slow down — wait ${err.retryAfterSeconds ?? 5}s (5 msgs / 10s limit).`,
          );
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
    <section aria-label="Live fan chat" className="kb-card flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
          Moderated Fan Chat
        </h2>
        <span className="text-[10px] font-medium text-[#64748B]">
          5 msgs / 10s limit
        </span>
      </div>

      <div className="max-h-96 space-y-2.5 overflow-y-auto bg-[#F8FAFC]/50 p-4">
        {messages.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#64748B]">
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
                    ? "ml-6 border border-[#2563A8]/30 bg-[#EFF6FF]"
                    : "mr-6 border border-[#E5E7EB] bg-white"
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-bold text-[#2563A8]">
                    {msg.userName}
                  </span>
                  <span className="text-[10px] tabular-nums text-[#64748B]">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {/* Strictly plain text — never dangerouslySetInnerHTML */}
                <p className="mt-0.5 break-words text-[#0F172A]">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-2 border-t border-[#E5E7EB] bg-white p-3"
      >
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-[#B93A46]"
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
            className="min-w-0 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B] focus:border-[#2563A8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563A8]/25 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={
              sending || !isOnline || cooldown > 0 || (Boolean(user) && !text.trim())
            }
            className="shrink-0 rounded-xl bg-[#2563A8] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1E4E8C] focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cooldown > 0
              ? `${cooldown}s`
              : sending
                ? "..."
                : user
                  ? "Send"
                  : "Sign in"}
          </button>
        </div>
      </form>
    </section>
  );
}
