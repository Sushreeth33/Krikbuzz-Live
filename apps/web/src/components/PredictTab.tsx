import { useState } from "react";
import { ApiError } from "../api";
import type {
  AuthUser,
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionDto,
  PredictionWindow,
} from "../types";

const BUCKETS: readonly { value: PredictionBucket; label: string; hint: string }[] = [
  { value: "0-5", label: "0–5 runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 runs", hint: "Par over" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

export function PredictTab(props: {
  openWindow: PredictionWindow | null;
  maxOvers: number;
  user: AuthUser | null;
  isOnline: boolean;
  myPredictions: PredictionDto[];
  leaderboard: LeaderboardEntryDto[];
  viewerRank: LeaderboardEntryDto | null;
  loading: boolean;
  onRequireAuth: () => void;
  onSubmitPrediction: (body: {
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }) => Promise<void>;
}) {
  const {
    openWindow,
    maxOvers,
    user,
    isOnline,
    myPredictions,
    leaderboard,
    viewerRank,
    loading,
    onRequireAuth,
    onSubmitPrediction,
  } = props;

  const [selectedOver, setSelectedOver] = useState<number>(openWindow?.over ?? 1);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const activeOver =
    openWindow && selectedOver >= openWindow.over && selectedOver <= maxOvers
      ? selectedOver
      : openWindow?.over ?? 1;

  const selectableOvers = openWindow
    ? Array.from(
        { length: Math.max(0, maxOvers - openWindow.over + 1) },
        (_, i) => openWindow.over + i,
      )
    : [];

  const handlePick = async (bucket: PredictionBucket) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!openWindow || !isOnline) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitPrediction({
        innings: openWindow.innings,
        over: activeOver,
        bucket,
      });
      setFeedback({
        kind: "ok",
        text: `Locked ${bucket} runs for Innings ${openWindow.innings}, Over ${activeOver}!`,
      });
    } catch (err) {
      setFeedback({
        kind: "err",
        text:
          err instanceof ApiError
            ? err.message
            : "Could not submit prediction.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="kb-card p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A]">
              Predict Next Over
            </h2>
            <p className="text-xs text-[#64748B]">
              Exact = <strong className="text-[#1D4ED8]">10 pts</strong> ·
              Adjacent = <strong className="text-amber-700">3 pts</strong> ·
              Opposite = 0 pts
            </p>
          </div>
          {openWindow && (
            <span className="shrink-0 rounded-full border border-[#1D4ED8]/30 bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-bold text-[#1D4ED8] tabular-nums">
              C{openWindow.cycle} · Inn {openWindow.innings}
            </span>
          )}
        </div>

        {openWindow && selectableOvers.length > 0 && (
          <div
            className="mt-3 flex flex-wrap gap-1.5"
            role="group"
            aria-label="Choose over"
          >
            {selectableOvers.map((ov) => (
              <button
                key={ov}
                type="button"
                onClick={() => setSelectedOver(ov)}
                aria-pressed={activeOver === ov}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold tabular-nums transition focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] ${
                  activeOver === ov
                    ? "bg-[#1D4ED8] text-white"
                    : "border border-[#E5E7EB] bg-[#F3F4F6] text-[#0F172A] hover:border-[#1D4ED8]/50"
                }`}
              >
                Over {ov}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2">
          {BUCKETS.map((b) => (
            <button
              key={b.value}
              type="button"
              disabled={submitting || !isOnline || !openWindow}
              onClick={() => void handlePick(b.value)}
              className="flex flex-col items-center rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-3 transition hover:border-[#1D4ED8] hover:bg-[#EFF6FF] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="text-sm font-bold text-[#0F172A] tabular-nums">
                {b.label}
              </span>
              <span className="mt-0.5 text-[10px] text-[#64748B]">
                {b.hint}
              </span>
            </button>
          ))}
        </div>

        {!user && (
          <p className="mt-2.5 text-center text-xs text-[#64748B]">
            <button
              type="button"
              onClick={onRequireAuth}
              className="font-bold text-[#1D4ED8] underline underline-offset-2 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            >
              Sign in
            </button>{" "}
            to lock in predictions and climb the leaderboard.
          </p>
        )}

        {feedback && (
          <p
            role="status"
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.kind === "ok"
                ? "border-[#1D4ED8]/30 bg-[#EFF6FF] text-[#1E40AF]"
                : "border-red-200 bg-red-50 text-[#DC2626]"
            }`}
          >
            {feedback.text}
          </p>
        )}
      </section>

      {/* Personal Picks */}
      {user && (
        <section className="kb-card p-4">
          <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Your Picks
          </h2>
          {myPredictions.length === 0 ? (
            <p className="text-xs text-[#64748B]">
              No predictions submitted yet. Pick an over above!
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {myPredictions.slice(0, 8).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2"
                >
                  <span className="text-[#0F172A] tabular-nums">
                    C{p.cycle} · Inn {p.innings} · Over {p.overNumber}{" "}
                    <span className="ml-1 rounded bg-white px-1.5 py-0.5 font-bold text-[#0F172A] ring-1 ring-[#E5E7EB]">
                      {p.bucket}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums">
                    {p.isVoid ? (
                      <span className="text-[#64748B]">Void</span>
                    ) : p.pointsAwarded === null ? (
                      <span className="text-amber-700">Pending</span>
                    ) : (
                      <span
                        className={
                          p.pointsAwarded === 10
                            ? "text-[#1D4ED8]"
                            : p.pointsAwarded === 3
                              ? "text-amber-700"
                              : "text-[#64748B]"
                        }
                      >
                        +{p.pointsAwarded} pts
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Cumulative Leaderboard */}
      <section className="kb-card p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Leaderboard (Cumulative)
          </h2>
          {viewerRank && (
            <span className="text-xs font-bold text-[#1D4ED8] tabular-nums">
              You: #{viewerRank.rank} ({viewerRank.totalPoints} pts)
            </span>
          )}
        </div>

        {loading ? (
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
        ) : leaderboard.length === 0 ? (
          <p className="text-xs text-[#64748B]">
            No scored predictions yet. Be the first on the board!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-[#E5E7EB] text-[11px] uppercase text-[#64748B]">
                <tr>
                  <th className="pb-1.5 font-semibold">#</th>
                  <th className="pb-1.5 font-semibold">Fan</th>
                  <th className="pb-1.5 text-right font-semibold">Exact</th>
                  <th className="pb-1.5 text-right font-semibold">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]/70">
                {leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? "bg-[#EFF6FF]" : undefined}
                    >
                      <td className="py-2 pr-2 font-bold text-[#64748B]">
                        {entry.rank}
                      </td>
                      <td className="py-2 pr-2 font-semibold text-[#0F172A]">
                        {entry.userName}
                        {isMe ? " (You)" : ""}
                      </td>
                      <td className="py-2 text-right text-[#64748B]">
                        {entry.exactCount}
                      </td>
                      <td className="py-2 text-right font-bold text-[#1D4ED8]">
                        {entry.totalPoints}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
