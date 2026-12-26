import {
  groupBallsByOver,
  type GroupedOverBall,
  type GroupedOverSummary,
} from "@krikbuzz/shared";
import type { BallRecord, MatchRecord } from "../types";
import { getBallPill, getTeamShortCode } from "../utils/ballStyle";

function pillClassForGroupedBall(ball: GroupedOverBall): string {
  if (ball.isWicket) return "kb-ball kb-ball-wicket";
  if (ball.extraType !== null) return "kb-ball kb-ball-extra";
  if (ball.runsBat === 6) return "kb-ball kb-ball-six";
  if (ball.runsBat === 4) return "kb-ball kb-ball-four";
  if (ball.runsBat === 0) return "kb-ball kb-ball-dot";
  return "kb-ball kb-ball-run";
}

function getMomentRowClasses(ball: BallRecord): string {
  if (ball.isWicket) {
    return "border-l-[3px] border-l-[#DC2626] bg-red-50/50";
  }
  if (ball.runsBat === 6) {
    return "border-l-[3px] border-l-[#009270]";
  }
  if (ball.runsBat === 4) {
    return "border-l-[3px] border-l-[#2563EB]";
  }
  return "border-l-[3px] border-l-transparent";
}

function EndOfOverCard(props: {
  over: GroupedOverSummary;
  battingCode: string;
}) {
  const { over, battingCode } = props;
  return (
    <div className="border-l-[3px] border-l-[#0F294A] bg-[#EFF6FF] px-4 py-3">
      {/* Top row: END OF OVER X · Y runs (· Z wkt) | Running score */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
        <div className="flex flex-wrap items-center gap-1.5 font-bold text-[#0F294A]">
          <span className="uppercase tracking-wider">
            End of Over {over.overNumber}
          </span>
          <span className="text-slate-400">·</span>
          <span>
            {over.runsInOver} run{over.runsInOver === 1 ? "" : "s"}
          </span>
          {over.wicketsInOver > 0 && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-[#DC2626]">
                {over.wicketsInOver} wkt{over.wicketsInOver === 1 ? "" : "s"}
              </span>
            </>
          )}
        </div>

        <span className="text-sm font-extrabold text-[#0F294A]">
          {battingCode} {over.scoreAtEnd.runs}/{over.scoreAtEnd.wickets}
        </span>
      </div>

      {/* Middle row: over's ball-by-ball pills */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {over.balls.map((b, bi) => (
          <span
            key={b.seq ?? `eoo-ball-${over.overNumber}-${bi}`}
            title={`Over ${over.overNumber - 1}.${b.ballInOver}`}
            className={`${pillClassForGroupedBall(b)} h-7! min-w-7! px-1.5! text-[11px]!`}
          >
            {b.label}
          </span>
        ))}
      </div>

      {/* Bottom row: active batters at end of over | bowler */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {over.battersAtEnd.map((bat) => (
            <span key={bat.name}>
              <strong className="font-semibold text-[#0F172A]">
                {bat.name}
                {bat.isStriker ? "*" : ""}
              </strong>{" "}
              {bat.runs} ({bat.balls})
            </span>
          ))}
        </div>

        <span>
          Bowler:{" "}
          <strong className="font-semibold text-[#0F172A]">
            {over.bowlerName}
          </strong>
        </span>
      </div>
    </div>
  );
}

type FeedEntry =
  | { kind: "eoo"; key: string; over: GroupedOverSummary }
  | { kind: "ball"; key: string; ball: BallRecord };

export function LiveCommentaryFeed(props: {
  match: MatchRecord | null;
  balls: BallRecord[];
  inningsComplete: boolean;
}) {
  const { match, balls, inningsComplete } = props;

  const currentInnings: 1 | 2 = match?.currentInnings ?? 1;
  const currentCycle = match?.cycle ?? 1;
  const battingCode = match
    ? getTeamShortCode(currentInnings === 2 ? match.teamB : match.teamA)
    : "TEAM";

  const scopedBalls = match
    ? balls.filter(
        (b) => b.cycle === match.cycle && b.innings === match.currentInnings,
      )
    : balls;

  const groupedOvers = groupBallsByOver(scopedBalls, currentInnings);
  const latestOverNumber =
    groupedOvers.length > 0
      ? groupedOvers[groupedOvers.length - 1]!.overNumber
      : 0;

  // Build map from final ball seq of each completed (or innings-ending partial) over
  // to its GroupedOverSummary so we inject the End-of-Over card directly above it.
  const eooByFinalBallSeq = new Map<number, GroupedOverSummary>();
  for (const over of groupedOvers) {
    const isEndingPartial =
      inningsComplete && over.overNumber === latestOverNumber;
    if (!over.isComplete && !isEndingPartial) continue;
    const lastGroupedBall = over.balls[over.balls.length - 1];
    if (lastGroupedBall && lastGroupedBall.seq !== null) {
      eooByFinalBallSeq.set(lastGroupedBall.seq, over);
    }
  }

  const reverseBalls = [...scopedBalls].sort((a, b) => b.seq - a.seq);
  const entries: FeedEntry[] = [];
  for (const ball of reverseBalls) {
    const eoo = eooByFinalBallSeq.get(ball.seq);
    if (eoo) {
      entries.push({
        kind: "eoo",
        key: `eoo-${currentCycle}-${currentInnings}-${eoo.overNumber}`,
        over: eoo,
      });
    }
    entries.push({
      kind: "ball",
      key: `ball-${currentCycle}-${currentInnings}-${ball.seq}`,
      ball,
    });
  }

  return (
    <section aria-label="Live commentary" className="kb-card overflow-hidden">
      <div className="border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
          Live Commentary
        </h2>
      </div>

      {entries.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-[#64748B]">
          Waiting for the first delivery of this innings...
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {entries.map((entry) => {
            if (entry.kind === "eoo") {
              return (
                <EndOfOverCard
                  key={entry.key}
                  over={entry.over}
                  battingCode={battingCode}
                />
              );
            }

            const b = entry.ball;
            const badge = getBallPill(b);
            return (
              <article
                key={entry.key}
                className={`flex gap-3 px-4 py-3.5 transition-colors ${getMomentRowClasses(b)}`}
              >
                {/* Left rail: Over stamp + ball pill */}
                <div className="flex w-10 shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span className="text-[11px] font-bold tabular-nums text-[#64748B]">
                    {b.overNumber - 1}.{b.ballInOver}
                  </span>
                  <span className={badge.cls}>{badge.label}</span>
                </div>

                {/* Right body: Bowler to Batter, commentary text, optional AI badge */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#0F172A]">
                      {b.bowler} to {b.striker}
                    </p>
                    {b.commentarySource === "ai" && (
                      <span className="shrink-0 rounded-full bg-[#EFF6FF] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#1D4ED8] ring-1 ring-[#1D4ED8]/25">
                        AI
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">
                    {b.commentary}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
