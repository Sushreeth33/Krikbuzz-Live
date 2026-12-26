import {
  computeFullInningsScorecards,
  type AnalyticsBallInput,
} from "@krikbuzz/shared";
import type { MatchRecord, MatchSquads } from "../types";

export function MiniScorecardCard(props: {
  match: MatchRecord;
  balls: readonly AnalyticsBallInput[];
  squads?: MatchSquads;
}) {
  const { match, balls, squads } = props;

  const { firstInnings, secondInnings } = computeFullInningsScorecards(
    balls,
    squads,
    match.teamA,
    match.teamB,
    {
      maxOvers: match.maxOvers,
      firstInningsTarget: match.currentInnings === 2 ? match.target : null,
    },
  );

  const active = match.currentInnings === 2 ? secondInnings : firstInnings;
  if (!active || (active.batters.length === 0 && active.bowlers.length === 0)) {
    return null;
  }

  // Crease-only: show ONLY the 2 batters currently at the crease.
  const creaseBatters = active.batters.filter((b) => b.isOnCrease).slice(0, 2);
  const currentBowler =
    active.bowlers.find((bw) => bw.isCurrentBowler) ??
    active.bowlers[active.bowlers.length - 1] ??
    null;

  const currentPartnership =
    active.partnerships.find((p) => p.isUnbroken) ?? null;
  const lastWicket =
    active.fallOfWickets.length > 0
      ? active.fallOfWickets[active.fallOfWickets.length - 1]!
      : null;

  return (
    <section aria-label="At the crease" className="kb-card overflow-hidden">
      <div className="space-y-3 p-3.5">
        {/* Crease Batters */}
        {creaseBatters.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-[#E5E7EB] text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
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
                {creaseBatters.map((bat) => (
                  <tr
                    key={bat.name}
                    className={bat.isStriker ? "bg-[#EFF6FF]" : undefined}
                  >
                    <td className="py-2 pr-2 font-semibold text-[#0F172A]">
                      {bat.name}
                      {bat.isStriker && (
                        <span className="ml-0.5 font-extrabold text-[#1D4ED8]">
                          *
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right font-extrabold text-[#0F172A]">
                      {bat.runs}
                    </td>
                    <td className="py-2 text-right text-[#64748B]">
                      {bat.balls}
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
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Current Bowler */}
        {currentBowler && (
          <div className="overflow-x-auto border-t border-[#E5E7EB] pt-2.5">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-[#E5E7EB] text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="pb-1.5 font-semibold">Bowler</th>
                  <th className="pb-1.5 text-right font-semibold">O</th>
                  <th className="pb-1.5 text-right font-semibold">M</th>
                  <th className="pb-1.5 text-right font-semibold">R</th>
                  <th className="pb-1.5 text-right font-semibold">W</th>
                  <th className="pb-1.5 text-right font-semibold">ECO</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-2 pr-2 font-semibold text-[#0F172A]">
                    {currentBowler.name}
                  </td>
                  <td className="py-2 text-right text-[#64748B]">
                    {currentBowler.overs}
                  </td>
                  <td className="py-2 text-right text-[#64748B]">
                    {currentBowler.maidens}
                  </td>
                  <td className="py-2 text-right text-[#0F172A]">
                    {currentBowler.runs}
                  </td>
                  <td className="py-2 text-right font-extrabold text-[#1D4ED8]">
                    {currentBowler.wickets}
                  </td>
                  <td className="py-2 text-right text-[#64748B]">
                    {currentBowler.economy}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Compact Partnership & Last Wicket Footer */}
      {(currentPartnership || lastWicket) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#F8FAFC] px-3.5 py-2 text-[11px] tabular-nums">
          {currentPartnership ? (
            <span className="text-[#64748B]">
              Partnership:{" "}
              <strong className="text-[#0F172A]">
                {currentPartnership.runs} ({currentPartnership.balls})
              </strong>
            </span>
          ) : (
            <span />
          )}

          {lastWicket && (
            <span className="text-[#64748B]">
              Last Wkt:{" "}
              <strong className="text-[#DC2626]">
                {lastWicket.batterName}
              </strong>{" "}
              ({lastWicket.score}/{lastWicket.wicketNumber}, {lastWicket.over})
            </span>
          )}
        </div>
      )}
    </section>
  );
}
