import { useEffect, useRef, useState } from "react";
import {
  computeFullInningsScorecards,
  type InningsScorecard,
} from "@krikbuzz/shared";
import type { BallRecord, MatchSnapshot } from "../types";
import { getTeamShortCode } from "../utils/ballStyle";

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function ScorecardTab(props: {
  snapshot: MatchSnapshot | null;
  balls: BallRecord[];
  loading: boolean;
}) {
  const { snapshot, balls, loading } = props;
  const match = snapshot?.match ?? null;

  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    match?.currentInnings ?? 1,
  );
  const lastCycleRef = useRef<number | null>(null);
  const initializedRef = useRef<boolean>(false);

  // Default to active innings on initial open and on cycle rollover,
  // while preserving manual selection across live 2.5s ticks.
  useEffect(() => {
    if (!match) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      lastCycleRef.current = match.cycle;
      setSelectedInnings(match.currentInnings);
      return;
    }
    if (lastCycleRef.current !== match.cycle) {
      lastCycleRef.current = match.cycle;
      setSelectedInnings(match.currentInnings);
    }
  }, [match?.cycle, match?.currentInnings]);

  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <div className="h-14 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-64 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-44 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
      </div>
    );
  }

  if (!match) {
    return (
      <div className="kb-card p-6 text-center text-sm text-[#64748B]">
        Scorecard data is not available yet.
      </div>
    );
  }

  const cycleBalls = balls.filter((b) => b.cycle === match.cycle);
  const { firstInnings, secondInnings } = computeFullInningsScorecards(
    cycleBalls,
    snapshot?.squads,
    match.teamA,
    match.teamB,
    {
      maxOvers: match.maxOvers,
      firstInningsTarget: match.currentInnings === 2 ? match.target : null,
    },
  );

  const codeA = getTeamShortCode(match.teamA);
  const codeB = getTeamShortCode(match.teamB);

  const firstLabel = firstInnings
    ? `${firstInnings.totalRuns}/${firstInnings.wickets} (${firstInnings.overs})`
    : snapshot?.firstInningsScore
      ? `${snapshot.firstInningsScore.totalRuns}/${snapshot.firstInningsScore.wickets} (${snapshot.firstInningsScore.overs})`
      : "Yet to bat";

  const secondLabel = secondInnings
    ? `${secondInnings.totalRuns}/${secondInnings.wickets} (${secondInnings.overs})`
    : "Yet to bat";

  const activeCard: InningsScorecard | null =
    selectedInnings === 1 ? firstInnings : secondInnings;

  const maxPartnershipRuns = activeCard
    ? Math.max(1, ...activeCard.partnerships.map((p) => p.runs))
    : 1;

  return (
    <div className="space-y-4">
      {/* Innings Switcher Bar */}
      <div
        role="tablist"
        aria-label="Select innings"
        className="kb-card grid grid-cols-2 gap-1.5 p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedInnings === 1}
          onClick={() => setSelectedInnings(1)}
          className={`flex flex-col items-center rounded-xl px-3 py-2 text-center transition focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] ${
            selectedInnings === 1
              ? "bg-[#0F294A] text-white shadow-xs"
              : "bg-transparent text-[#0F172A] hover:bg-[#F3F4F6]"
          }`}
        >
          <span className="text-[11px] font-bold uppercase tracking-wider opacity-85">
            {codeA} · 1st Inn
          </span>
          <span className="mt-0.5 text-xs font-extrabold tabular-nums">
            {firstLabel}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={selectedInnings === 2}
          onClick={() => setSelectedInnings(2)}
          className={`flex flex-col items-center rounded-xl px-3 py-2 text-center transition focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] ${
            selectedInnings === 2
              ? "bg-[#0F294A] text-white shadow-xs"
              : "bg-transparent text-[#0F172A] hover:bg-[#F3F4F6]"
          }`}
        >
          <span className="text-[11px] font-bold uppercase tracking-wider opacity-85">
            {codeB} · 2nd Inn
          </span>
          <span className="mt-0.5 text-xs font-extrabold tabular-nums">
            {secondLabel}
          </span>
        </button>
      </div>

      {/* Empty / Yet to Bat State */}
      {!activeCard ? (
        <section className="kb-card px-6 py-12 text-center">
          <p className="text-base font-bold text-[#0F172A]">Yet to bat</p>
          <p className="mt-1 text-sm text-[#64748B]">
            {selectedInnings === 2 ? match.teamB : match.teamA} have not started
            their innings yet.
          </p>
        </section>
      ) : (
        <>
          {/* Full Batting Card */}
          <section aria-label="Batting scorecard" className="kb-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                {activeCard.battingTeam} Batting
              </h2>
              <span className="text-xs font-semibold text-[#64748B] tabular-nums">
                {activeCard.overs} ov · CRR {activeCard.runRate.toFixed(2)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-[#E5E7EB] bg-white text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Batter</th>
                    <th className="px-2 py-2.5 text-right font-bold">R</th>
                    <th className="px-2 py-2.5 text-right font-bold">B</th>
                    <th className="px-2 py-2.5 text-right font-bold">4s</th>
                    <th className="px-2 py-2.5 text-right font-bold">6s</th>
                    <th className="px-4 py-2.5 text-right font-bold">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeCard.batters.map((bat) => (
                    <tr
                      key={bat.name}
                      className={bat.isOnCrease ? "bg-[#EFF6FF]" : undefined}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[#0F172A]">
                          {bat.name}
                          {bat.isStriker && (
                            <span className="ml-0.5 font-extrabold text-[#1D4ED8]">
                              *
                            </span>
                          )}
                        </div>
                        <div
                          className={`mt-0.5 text-[11px] ${
                            bat.isOut
                              ? "text-[#64748B]"
                              : "font-medium text-[#1D4ED8]"
                          }`}
                        >
                          {bat.dismissalText}
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right font-extrabold text-[#0F172A]">
                        {bat.runs}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#64748B]">
                        {bat.balls}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#64748B]">
                        {bat.fours}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#64748B]">
                        {bat.sixes}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#64748B]">
                        {bat.strikeRate}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-[#E5E7EB]">
                  <tr className="bg-white text-xs">
                    <td className="px-4 py-2.5 font-semibold text-[#0F172A]">
                      Extras
                    </td>
                    <td
                      colSpan={5}
                      className="px-4 py-2.5 text-right text-[#64748B]"
                    >
                      <strong className="font-bold text-[#0F172A]">
                        {activeCard.extras.total}
                      </strong>{" "}
                      (b {activeCard.extras.byes}, lb {activeCard.extras.legByes},
                      w {activeCard.extras.wides}, nb {activeCard.extras.noBalls})
                    </td>
                  </tr>
                  <tr className="border-t border-[#E5E7EB] bg-[#F1F5F9]">
                    <td className="px-4 py-3 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                      Total
                    </td>
                    <td
                      colSpan={5}
                      className="px-4 py-3 text-right text-sm font-extrabold text-[#0F172A]"
                    >
                      {activeCard.totalRuns}/{activeCard.wickets}{" "}
                      <span className="text-xs font-semibold text-[#64748B]">
                        ({activeCard.overs} ov · CRR{" "}
                        {activeCard.runRate.toFixed(2)})
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {activeCard.didNotBat.length > 0 && (
              <div className="border-t border-[#E5E7EB] bg-white px-4 py-3">
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Did Not Bat
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeCard.didNotBat.map((name) => (
                    <span
                      key={name}
                      className="rounded-full border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-medium text-[#0F172A]"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Full Bowling Card */}
          <section aria-label="Bowling scorecard" className="kb-card overflow-hidden">
            <div className="border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                {activeCard.bowlingTeam} Bowling
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-[#E5E7EB] bg-white text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Bowler</th>
                    <th className="px-2 py-2.5 text-right font-bold">O</th>
                    <th className="px-2 py-2.5 text-right font-bold">M</th>
                    <th className="px-2 py-2.5 text-right font-bold">R</th>
                    <th className="px-2 py-2.5 text-right font-bold">W</th>
                    <th className="px-4 py-2.5 text-right font-bold">ECO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeCard.bowlers.map((bw) => (
                    <tr
                      key={bw.name}
                      className={bw.isCurrentBowler ? "bg-[#EFF6FF]/60" : undefined}
                    >
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A]">
                        <span className="inline-flex items-center gap-1.5">
                          {bw.isCurrentBowler && (
                            <span
                              title="Current bowler"
                              className="h-2 w-2 rounded-full bg-[#1D4ED8]"
                            />
                          )}
                          {bw.name}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#64748B]">
                        {bw.overs}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#64748B]">
                        {bw.maidens}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[#0F172A]">
                        {bw.runs}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right text-slate-900 ${
                          bw.wickets >= 1 ? "font-bold" : "font-normal"
                        }`}
                      >
                        {bw.wickets}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#64748B]">
                        {bw.economy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Fall of Wickets Card */}
          <section aria-label="Fall of wickets" className="kb-card overflow-hidden">
            <div className="border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                Fall of Wickets
              </h2>
            </div>

            {activeCard.fallOfWickets.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-[#64748B]">
                No wickets fallen yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-[#E5E7EB] bg-white text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">Batter</th>
                      <th className="px-4 py-2.5 text-right font-bold">Score</th>
                      <th className="px-4 py-2.5 text-right font-bold">Over</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeCard.fallOfWickets.map((fw) => (
                      <tr key={fw.wicketNumber}>
                        <td className="px-4 py-2.5 font-semibold text-[#0F172A]">
                          {fw.batterName}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                          {fw.score}-{fw.wicketNumber}
                        </td>
                        <td className="px-4 py-2.5 text-right text-[#64748B]">
                          {fw.over}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Partnerships Card — Classic 3-Column Split-Bar Layout */}
          <section aria-label="Partnerships" className="kb-card overflow-hidden">
            <div className="border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                Partnership
              </h2>
            </div>

            <div className="grid grid-cols-3 border-b border-[#E5E7EB] bg-white px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              <span>Batter 1</span>
              <span className="text-center">Total</span>
              <span className="text-right">Batter 2</span>
            </div>

            <div className="divide-y divide-slate-100">
              {activeCard.partnerships.map((p) => {
                const barWidthPct = Math.min(
                  100,
                  Math.max(8, Math.round((p.runs / maxPartnershipRuns) * 100)),
                );
                const batSum = p.batter1Runs + p.batter2Runs;
                const leftSharePct =
                  batSum > 0 ? Math.round((p.batter1Runs / batSum) * 100) : 50;
                const rightSharePct = 100 - leftSharePct;
                const showCurrentPill = p.isUnbroken && !activeCard.isComplete;

                return (
                  <div
                    key={p.wicketNumber}
                    className="grid grid-cols-3 items-center gap-2 px-4 py-3"
                  >
                    {/* Left Column: Batter 1 */}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#0F172A]">
                        {p.batter1}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums">
                        <strong className="font-bold text-slate-900">
                          {p.batter1Runs}
                        </strong>{" "}
                        <span className="text-[#64748B]">
                          ({p.batter1Balls})
                        </span>
                      </p>
                    </div>

                    {/* Center Column: Total + Centered Split Horizontal Bar */}
                    <div className="flex flex-col items-center gap-1">
                      <div className="flex flex-wrap items-center justify-center gap-1 text-xs tabular-nums">
                        <span className="font-extrabold text-amber-700">
                          {p.runs}
                          {p.isUnbroken ? "*" : ""}
                        </span>
                        <span className="text-[#64748B]">({p.balls})</span>
                        {showCurrentPill && (
                          <span className="rounded-full bg-[#EFF6FF] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#1D4ED8] ring-1 ring-[#1D4ED8]/25">
                            Current
                          </span>
                        )}
                      </div>

                      {p.runs > 0 && (
                        <div
                          className="flex h-2 justify-center overflow-hidden rounded-full bg-slate-100"
                          style={{ width: `${barWidthPct}%` }}
                          aria-label={`${p.batter1} ${p.batter1Runs}, ${p.batter2} ${p.batter2Runs}`}
                        >
                          <div
                            className="h-full bg-[#1D4ED8] transition-all duration-500"
                            style={{ width: `${leftSharePct}%` }}
                          />
                          <div
                            className="h-full bg-[#991B1B] transition-all duration-500"
                            style={{ width: `${rightSharePct}%` }}
                          />
                        </div>
                      )}

                      <span className="text-[10px] font-medium text-[#64748B]">
                        {formatOrdinal(p.wicketNumber)} Wkt
                      </span>
                    </div>

                    {/* Right Column: Batter 2 */}
                    <div className="min-w-0 text-right">
                      <p className="truncate text-xs font-semibold text-[#0F172A]">
                        {p.batter2}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums">
                        <strong className="font-bold text-slate-900">
                          {p.batter2Runs}
                        </strong>{" "}
                        <span className="text-[#64748B]">
                          ({p.batter2Balls})
                        </span>
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
