import { computeWinProbability, type AnalyticsBallInput } from "@krikbuzz/shared";
import type { MatchRecord } from "../types";
import { getTeamShortCode } from "../utils/ballStyle";

export function WinPredictorCard(props: {
  match: MatchRecord;
  balls: readonly AnalyticsBallInput[];
}) {
  const { match, balls } = props;
  const prob = computeWinProbability(balls, {
    teamA: match.teamA,
    teamB: match.teamB,
    currentInnings: match.currentInnings,
    maxOvers: match.maxOvers,
    target: match.target,
  });

  const codeA = getTeamShortCode(match.teamA);
  const codeB = getTeamShortCode(match.teamB);
  const isDecided = prob.team1Pct === 100 || prob.team2Pct === 100;
  const hasBalls = balls.some((b) => b.innings === match.currentInnings);

  let caption = "";
  if (isDecided) {
    caption = `Result locked · ${prob.favoredTeam}`;
  } else if (!hasBalls) {
    caption = "Even at 0.0 overs";
  } else if (prob.favoredTeam === "even") {
    caption = "All square";
  } else {
    const leadCode = prob.team1Pct > prob.team2Pct ? codeA : codeB;
    const leadPct = Math.max(prob.team1Pct, prob.team2Pct);
    caption = `${leadCode} ahead (${leadPct}%)`;
  }

  return (
    <section aria-label="Win probability" className="kb-card p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
          Win Probability
        </h2>
        <span className="text-[11px] font-semibold text-[#64748B]">
          {caption}
        </span>
      </div>

      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs tabular-nums">
        <div className="flex items-baseline gap-1.5">
          <span className="font-extrabold text-[#1D4ED8]">{codeA}</span>
          <span className="text-sm font-extrabold text-[#0F172A]">
            {prob.team1Pct}%
          </span>
        </div>

        <div className="flex items-baseline gap-1.5">
          <span className="text-sm font-extrabold text-[#0F172A]">
            {prob.team2Pct}%
          </span>
          <span className="font-extrabold text-[#DC2626]">{codeB}</span>
        </div>
      </div>

      <div
        role="img"
        aria-label={`${match.teamA} ${prob.team1Pct} percent, ${match.teamB} ${prob.team2Pct} percent`}
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
      >
        <div
          className="h-full bg-[#1D4ED8] transition-all duration-500 ease-out"
          style={{ width: `${prob.team1Pct}%` }}
        />
        <div
          className="h-full bg-[#DC2626] transition-all duration-500 ease-out"
          style={{ width: `${prob.team2Pct}%` }}
        />
      </div>
    </section>
  );
}
