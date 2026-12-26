import type { ReactNode } from "react";
import type {
  BallRecord,
  InningsSummaryDto,
  MatchSnapshot,
  Scorecard,
} from "../types";
import { WinPredictorCard } from "./WinPredictorCard";
import { OverByOverStrip } from "./OverByOverStrip";
import { MiniScorecardCard } from "./MiniScorecardCard";
import { ProjectedScoreCard } from "./ProjectedScoreCard";
import { LiveCommentaryFeed } from "./LiveCommentaryFeed";

export function FeedTab(props: {
  snapshot: MatchSnapshot | null;
  scorecard: Scorecard | null;
  balls: BallRecord[];
  latestSummary: InningsSummaryDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  topControl?: ReactNode;
}) {
  const {
    snapshot,
    scorecard,
    balls,
    latestSummary,
    loading,
    error,
    onRetry,
    topControl,
  } = props;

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
        <p className="text-sm font-medium text-[#B93A46]">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-[#B93A46] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-400"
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

  const overByOverNode = match ? (
    <OverByOverStrip
      balls={currentInningsBalls}
      innings={match.currentInnings}
      currentBowler={scorecard?.currentBowler ?? null}
    />
  ) : null;

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
      {/* Right / Sticky Sidebar on desktop; top section on mobile */}
      <aside className="order-1 space-y-4 lg:sticky lg:top-16 lg:order-2 lg:col-span-5 xl:col-span-4">
        {/* DemoControlBar (+ AdminControls for admins) */}
        {topControl}

        {/* Crease-Only Mini Scorecard */}
        {match && (
          <MiniScorecardCard
            match={match}
            balls={currentCycleBalls}
            squads={snapshot?.squads}
          />
        )}

        {/* Mobile only: Over-by-Over strip sits above Win Probability */}
        {overByOverNode && <div className="lg:hidden">{overByOverNode}</div>}

        {/* Match Win Predictor Bar */}
        {match && (
          <WinPredictorCard match={match} balls={currentCycleBalls} />
        )}

        {/* 1st-Innings Projected Score Strip (hidden in 2nd innings / 0 balls) */}
        {match && (
          <ProjectedScoreCard
            balls={currentCycleBalls}
            totalOvers={match.maxOvers}
          />
        )}
      </aside>

      {/* Left / Main Commentary Column on desktop; below cards on mobile */}
      <div className="order-2 space-y-4 lg:order-1 lg:col-span-7 xl:col-span-8">
        {/* Desktop only: Over-by-Over strip leads the left commentary column */}
        {overByOverNode && (
          <div className="hidden lg:block">{overByOverNode}</div>
        )}

        {/* Innings Wrap Card */}
        {latestSummary && (
          <section
            aria-label="Innings summary"
            className="rounded-2xl border border-[#2563A8]/25 bg-[#EFF6FF] p-4"
          >
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#2563A8]">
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
                    <span className="font-bold text-[#2563A8]">•</span>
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
          squads={snapshot?.squads}
          inningsComplete={Boolean(scorecard?.isComplete)}
        />
      </div>
    </div>
  );
}
