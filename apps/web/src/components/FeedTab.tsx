import { useState } from "react";
import type { BallRecord, InningsSummaryDto, Scorecard } from "../types";

function ballBadge(ball: BallRecord): { label: string; cls: string } {
  if (ball.isWicket) {
    return {
      label: "W",
      cls: "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40",
    };
  }
  if (ball.extraType === "wide") {
    return {
      label: `${ball.extras}Wd`,
      cls: "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40",
    };
  }
  if (ball.extraType === "noball") {
    return {
      label: `${ball.runsBat + ball.extras}Nb`,
      cls: "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40",
    };
  }
  if (ball.extraType === "bye") {
    return {
      label: `${ball.extras}B`,
      cls: "bg-slate-700 text-slate-200",
    };
  }
  if (ball.extraType === "legbye") {
    return {
      label: `${ball.extras}Lb`,
      cls: "bg-slate-700 text-slate-200",
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: "6",
      cls: "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40",
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: "4",
      cls: "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40",
    };
  }
  return {
    label: String(ball.runsBat),
    cls: "bg-slate-800 text-slate-200 ring-1 ring-slate-700",
  };
}

export function FeedTab(props: {
  scorecard: Scorecard | null;
  balls: BallRecord[];
  latestSummary: InningsSummaryDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const { scorecard, balls, latestSummary, loading, error, onRetry } = props;
  const [showScorecard, setShowScorecard] = useState(true);

  if (loading && !scorecard) {
    return (
      <div className="space-y-3" aria-label="Loading live feed">
        <div className="h-14 animate-pulse rounded-2xl bg-slate-900" />
        <div className="h-36 animate-pulse rounded-2xl bg-slate-900" />
        <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (error && !scorecard) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-center">
        <p className="text-sm font-medium text-rose-200">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-300"
        >
          Retry
        </button>
      </div>
    );
  }

  const recentStrip = [...balls].slice(-8);
  const reverseFeed = [...balls].reverse();

  return (
    <div className="space-y-4">
      {/* Current Over / Recent Balls Strip */}
      <section
        aria-label="Recent deliveries"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Recent Deliveries
          </h2>
          {scorecard?.currentBowler && (
            <span className="text-xs text-slate-400">
              Bowling:{" "}
              <span className="font-semibold text-slate-200">
                {scorecard.currentBowler}
              </span>
            </span>
          )}
        </div>

        {recentStrip.length === 0 ? (
          <p className="text-xs text-slate-500">
            Waiting for the first ball to be bowled...
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {recentStrip.map((b) => {
              const badge = ballBadge(b);
              return (
                <span
                  key={b.seq}
                  title={`Over ${b.overNumber - 1}.${b.ballInOver} · #${b.seq}`}
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ${badge.cls}`}
                >
                  {badge.label}
                </span>
              );
            })}
          </div>
        )}
      </section>

      {/* AI Innings Summary Card */}
      {latestSummary && (
        <section
          aria-label="Innings summary"
          className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/50 to-slate-900 p-4"
        >
          <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">
            Innings {latestSummary.innings} Wrap · Cycle {latestSummary.cycle}
          </p>
          <h2 className="mt-1 text-sm font-bold text-white">
            {latestSummary.headline}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            {latestSummary.summary}
          </p>
          {latestSummary.highlights.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-xs text-slate-200">
              {latestSummary.highlights.map((item, idx) => (
                <li key={idx} className="flex gap-2">
                  <span className="text-emerald-400">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Batting & Bowling Scorecard */}
      {scorecard && (scorecard.batters.length > 0 || scorecard.bowlers.length > 0) && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70">
          <button
            type="button"
            onClick={() => setShowScorecard((v) => !v)}
            aria-expanded={showScorecard}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-300 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-400"
          >
            <span>Batting &amp; Bowling Scorecard</span>
            <span className="text-slate-500">{showScorecard ? "Hide" : "Show"}</span>
          </button>

          {showScorecard && (
            <div className="space-y-4 border-t border-slate-800 p-3.5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="pb-1.5 font-medium">Batter</th>
                      <th className="pb-1.5 text-right font-medium">R</th>
                      <th className="pb-1.5 text-right font-medium">B</th>
                      <th className="pb-1.5 text-right font-medium">4s</th>
                      <th className="pb-1.5 text-right font-medium">6s</th>
                      <th className="pb-1.5 text-right font-medium">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {scorecard.batters.map((bat) => {
                      const onStrike = scorecard.currentStriker === bat.name && !bat.isOut;
                      return (
                        <tr key={bat.name}>
                          <td className="py-1.5 pr-2">
                            <span
                              className={`font-medium ${bat.isOut ? "text-slate-400" : "text-slate-100"}`}
                            >
                              {bat.name}
                              {onStrike ? " *" : ""}
                            </span>
                            {bat.isOut && (
                              <span className="ml-1.5 text-[10px] text-rose-400">
                                {bat.dismissal}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 text-right font-bold text-white">
                            {bat.runs}
                          </td>
                          <td className="py-1.5 text-right text-slate-400">
                            {bat.ballsFaced}
                          </td>
                          <td className="py-1.5 text-right text-slate-400">
                            {bat.fours}
                          </td>
                          <td className="py-1.5 text-right text-slate-400">
                            {bat.sixes}
                          </td>
                          <td className="py-1.5 text-right text-slate-400">
                            {bat.strikeRate}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto border-t border-slate-800 pt-3">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="pb-1.5 font-medium">Bowler</th>
                      <th className="pb-1.5 text-right font-medium">O</th>
                      <th className="pb-1.5 text-right font-medium">R</th>
                      <th className="pb-1.5 text-right font-medium">W</th>
                      <th className="pb-1.5 text-right font-medium">Eco</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {scorecard.bowlers.map((bowl) => (
                      <tr key={bowl.name}>
                        <td className="py-1.5 pr-2 font-medium text-slate-100">
                          {bowl.name}
                        </td>
                        <td className="py-1.5 text-right text-slate-400">
                          {bowl.overs}
                        </td>
                        <td className="py-1.5 text-right text-slate-300">
                          {bowl.runsConceded}
                        </td>
                        <td className="py-1.5 text-right font-bold text-emerald-400">
                          {bowl.wickets}
                        </td>
                        <td className="py-1.5 text-right text-slate-400">
                          {bowl.economy}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Ball-by-Ball Commentary Feed */}
      <section aria-label="Ball by ball commentary" className="space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Live Commentary
        </h2>

        {reverseFeed.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-center text-sm text-slate-400">
            No balls bowled yet in this match.
          </div>
        ) : (
          reverseFeed.map((b) => {
            const badge = ballBadge(b);
            return (
              <article
                key={b.seq}
                className="flex gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3.5"
              >
                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  <span className="text-[10px] tabular-nums text-slate-500">
                    {b.overNumber - 1}.{b.ballInOver}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[11px] font-medium text-slate-400">
                      {b.bowler} to {b.striker}
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                        b.commentarySource === "ai"
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {b.commentarySource === "ai" ? "AI" : "Live"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-snug text-slate-100">
                    {b.commentary}
                  </p>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
