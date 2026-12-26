import { useState } from "react";
import type { BallRecord, InningsSummaryDto, Scorecard } from "../types";
import { getBallPill } from "../utils/ballStyle";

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
        <div className="h-16 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-40 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-24 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
      </div>
    );
  }

  if (error && !scorecard) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
        <p className="text-sm font-medium text-[#DC2626]">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-400"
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
      <section aria-label="Recent deliveries" className="kb-card p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Recent Deliveries
          </h2>
          {scorecard?.currentBowler && (
            <span className="text-xs text-[#64748B]">
              Bowling:{" "}
              <span className="font-semibold text-[#0F172A]">
                {scorecard.currentBowler}
              </span>
            </span>
          )}
        </div>

        {recentStrip.length === 0 ? (
          <p className="text-xs text-[#64748B]">
            Waiting for the first ball to be bowled...
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {recentStrip.map((b) => {
              const badge = getBallPill(b);
              return (
                <span
                  key={b.seq}
                  title={`Over ${b.overNumber - 1}.${b.ballInOver} · #${b.seq}`}
                  className={badge.cls}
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
          className="rounded-2xl border border-[#1D4ED8]/25 bg-[#EFF6FF] p-4"
        >
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#1D4ED8]">
            Innings {latestSummary.innings} Wrap · Cycle {latestSummary.cycle}
          </p>
          <h2 className="mt-1 text-sm font-bold text-[#0F172A]">
            {latestSummary.headline}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-700">
            {latestSummary.summary}
          </p>
          {latestSummary.highlights.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-xs text-slate-800">
              {latestSummary.highlights.map((item, idx) => (
                <li key={idx} className="flex gap-2">
                  <span className="font-bold text-[#1D4ED8]">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Batting & Bowling Scorecard */}
      {scorecard && (scorecard.batters.length > 0 || scorecard.bowlers.length > 0) && (
        <section className="kb-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowScorecard((v) => !v)}
            aria-expanded={showScorecard}
            className="flex w-full items-center justify-between bg-[#F8FAFC] px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#1D4ED8]"
          >
            <span>Batting &amp; Bowling</span>
            <span className="text-[#1D4ED8]">
              {showScorecard ? "Hide" : "Show"}
            </span>
          </button>

          {showScorecard && (
            <div className="space-y-4 border-t border-[#E5E7EB] p-3.5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-[#E5E7EB] text-[11px] uppercase text-[#64748B]">
                    <tr>
                      <th className="pb-1.5 font-semibold">Batter</th>
                      <th className="pb-1.5 text-right font-semibold">R</th>
                      <th className="pb-1.5 text-right font-semibold">B</th>
                      <th className="pb-1.5 text-right font-semibold">4s</th>
                      <th className="pb-1.5 text-right font-semibold">6s</th>
                      <th className="pb-1.5 text-right font-semibold">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]/70">
                    {scorecard.batters.map((bat) => {
                      const onStrike =
                        scorecard.currentStriker === bat.name && !bat.isOut;
                      return (
                        <tr key={bat.name}>
                          <td className="py-2 pr-2">
                            <span
                              className={`font-semibold ${bat.isOut ? "text-[#64748B]" : "text-[#0F172A]"}`}
                            >
                              {bat.name}
                              {onStrike ? " *" : ""}
                            </span>
                            {bat.isOut && (
                              <span className="ml-1.5 text-[10px] font-medium text-[#DC2626]">
                                {bat.dismissal}
                              </span>
                            )}
                          </td>
                          <td className="py-2 text-right font-bold text-[#0F172A]">
                            {bat.runs}
                          </td>
                          <td className="py-2 text-right text-[#64748B]">
                            {bat.ballsFaced}
                          </td>
                          <td className="py-2 text-right text-[#64748B]">
                            {bat.fours}
                          </td>
                          <td className="py-2 text-right text-[#64748B]">
                            {bat.sixes}
                          </td>
                          <td className="py-2 text-right text-[#64748B]">
                            {bat.strikeRate}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto border-t border-[#E5E7EB] pt-3">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-[#E5E7EB] text-[11px] uppercase text-[#64748B]">
                    <tr>
                      <th className="pb-1.5 font-semibold">Bowler</th>
                      <th className="pb-1.5 text-right font-semibold">O</th>
                      <th className="pb-1.5 text-right font-semibold">R</th>
                      <th className="pb-1.5 text-right font-semibold">W</th>
                      <th className="pb-1.5 text-right font-semibold">Eco</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]/70">
                    {scorecard.bowlers.map((bowl) => (
                      <tr key={bowl.name}>
                        <td className="py-2 pr-2 font-semibold text-[#0F172A]">
                          {bowl.name}
                        </td>
                        <td className="py-2 text-right text-[#64748B]">
                          {bowl.overs}
                        </td>
                        <td className="py-2 text-right text-[#0F172A]">
                          {bowl.runsConceded}
                        </td>
                        <td className="py-2 text-right font-bold text-[#1D4ED8]">
                          {bowl.wickets}
                        </td>
                        <td className="py-2 text-right text-[#64748B]">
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
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
          Live Commentary
        </h2>

        {reverseFeed.length === 0 ? (
          <div className="kb-card p-6 text-center text-sm text-[#64748B]">
            No balls bowled yet in this match.
          </div>
        ) : (
          reverseFeed.map((b) => {
            const badge = getBallPill(b);
            return (
              <article key={b.seq} className="kb-card flex gap-3 p-3.5">
                <div className="flex flex-col items-center gap-1">
                  <span className={badge.cls}>{badge.label}</span>
                  <span className="text-[10px] font-semibold tabular-nums text-[#64748B]">
                    {b.overNumber - 1}.{b.ballInOver}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[11px] font-semibold text-[#64748B]">
                      {b.bowler} to {b.striker}
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                        b.commentarySource === "ai"
                          ? "bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#1D4ED8]/30"
                          : "bg-slate-100 text-[#64748B]"
                      }`}
                    >
                      {b.commentarySource === "ai" ? "AI" : "Live"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-snug text-[#0F172A]">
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
