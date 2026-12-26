import type {
  BallRecord,
  InningsSummaryDto,
  MatchSnapshot,
  Scorecard,
} from "../types";
import { getBallPill } from "../utils/ballStyle";
import { WinPredictorCard } from "./WinPredictorCard";
import { OverByOverStrip } from "./OverByOverStrip";
import { MiniScorecardCard } from "./MiniScorecardCard";

export function FeedTab(props: {
  snapshot: MatchSnapshot | null;
  scorecard: Scorecard | null;
  balls: BallRecord[];
  latestSummary: InningsSummaryDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const { snapshot, scorecard, balls, latestSummary, loading, error, onRetry } =
    props;

  if (loading && !scorecard) {
    return (
      <div className="space-y-3" aria-label="Loading live feed">
        <div className="h-20 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-20 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-40 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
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

  const match = snapshot?.match ?? null;
  const currentCycleBalls = match
    ? balls.filter((b) => b.cycle === match.cycle)
    : balls;
  const currentInningsBalls = match
    ? currentCycleBalls.filter((b) => b.innings === match.currentInnings)
    : balls;

  const reverseFeed = [...balls].reverse();

  return (
    <div className="space-y-4">
      {/* Section 1: Match Win Predictor Bar */}
      {match && (
        <WinPredictorCard match={match} balls={currentCycleBalls} />
      )}

      {/* Section 2: CREX-Style Over-by-Over Recent Deliveries Strip */}
      {match && (
        <OverByOverStrip
          balls={currentInningsBalls}
          innings={match.currentInnings}
          currentBowler={scorecard?.currentBowler ?? null}
        />
      )}

      {/* Section 3: Crease-Only Mini Scorecard */}
      {match && (
        <MiniScorecardCard
          match={match}
          balls={currentCycleBalls}
          squads={snapshot?.squads}
        />
      )}

      {/* Section 4: Innings Wrap Card (directly below Mini Scorecard) */}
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

      {/* Section 5: Live Commentary (kept intact for Task 4) */}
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
