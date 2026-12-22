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
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Predict Next Over</h2>
            <p className="text-xs text-slate-400">
              Exact = <strong className="text-emerald-300">10 pts</strong> ·
              Adjacent = <strong className="text-amber-300">3 pts</strong> ·
              Opposite = 0 pts
            </p>
          </div>
          {openWindow && (
            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
              C{openWindow.cycle} · Inn {openWindow.innings}
            </span>
          )}
        </div>

        {openWindow && selectableOvers.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Choose over">
            {selectableOvers.map((ov) => (
              <button
                key={ov}
                type="button"
                onClick={() => setSelectedOver(ov)}
                aria-pressed={activeOver === ov}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                  activeOver === ov
                    ? "bg-emerald-500 text-slate-950"
                    : "border border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600"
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
              className="flex flex-col items-center rounded-xl border border-slate-700 bg-slate-950 px-2 py-3 transition hover:border-emerald-500/60 hover:bg-emerald-500/10 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="text-sm font-bold text-white">{b.label}</span>
              <span className="mt-0.5 text-[10px] text-slate-400">{b.hint}</span>
            </button>
          ))}
        </div>

        {!user && (
          <p className="mt-2.5 text-center text-xs text-slate-400">
            <button
              type="button"
              onClick={onRequireAuth}
              className="font-semibold text-emerald-400 underline underline-offset-2 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              Sign in
            </button>{" "}
            to lock in predictions and climb the leaderboard.
          </p>
        )}

        {feedback && (
          <p
            role="status"
            className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${
              feedback.kind === "ok"
                ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border border-rose-500/30 bg-rose-500/10 text-rose-200"
            }`}
          >
            {feedback.text}
          </p>
        )}
      </section>

      {/* Personal Picks */}
      {user && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Your Picks
          </h2>
          {myPredictions.length === 0 ? (
            <p className="text-xs text-slate-500">
              No predictions submitted yet. Pick an over above!
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {myPredictions.slice(0, 8).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2"
                >
                  <span className="text-slate-300">
                    C{p.cycle} · Inn {p.innings} · Over {p.overNumber}{" "}
                    <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 font-semibold text-white">
                      {p.bucket}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums">
                    {p.isVoid ? (
                      <span className="text-slate-500">Void</span>
                    ) : p.pointsAwarded === null ? (
                      <span className="text-amber-300">Pending</span>
                    ) : (
                      <span
                        className={
                          p.pointsAwarded === 10
                            ? "text-emerald-400"
                            : p.pointsAwarded === 3
                              ? "text-amber-300"
                              : "text-slate-400"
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
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Leaderboard (Cumulative)
          </h2>
          {viewerRank && (
            <span className="text-xs font-semibold text-emerald-300">
              You: #{viewerRank.rank} ({viewerRank.totalPoints} pts)
            </span>
          )}
        </div>

        {loading ? (
          <div className="h-24 animate-pulse rounded-xl bg-slate-950" />
        ) : leaderboard.length === 0 ? (
          <p className="text-xs text-slate-500">
            No scored predictions yet. Be the first on the board!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="pb-1.5 font-medium">#</th>
                  <th className="pb-1.5 font-medium">Fan</th>
                  <th className="pb-1.5 text-right font-medium">Exact</th>
                  <th className="pb-1.5 text-right font-medium">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? "bg-emerald-500/10" : undefined}
                    >
                      <td className="py-1.5 pr-2 font-bold text-slate-400">
                        {entry.rank}
                      </td>
                      <td className="py-1.5 pr-2 font-medium text-slate-100">
                        {entry.userName}
                        {isMe ? " (You)" : ""}
                      </td>
                      <td className="py-1.5 text-right text-slate-400">
                        {entry.exactCount}
                      </td>
                      <td className="py-1.5 text-right font-bold text-emerald-400">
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
