import type {
  BallRecord,
  InningsSummaryDto,
  MatchSnapshot,
  Scorecard,
} from "../types";
import { WinPredictorCard } from "./WinPredictorCard";
import { OverByOverStrip } from "./OverByOverStrip";
import { MiniScorecardCard } from "./MiniScorecardCard";
import { LiveCommentaryFeed } from "./LiveCommentaryFeed";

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

      {/* Section 5: Live Commentary Feed & End-of-Over Summary Cards */}
      <LiveCommentaryFeed
        match={match}
        balls={balls}
        inningsComplete={Boolean(scorecard?.isComplete)}
      />
    </div>
  );
}
