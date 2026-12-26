import { useState } from "react";
import type { MatchSnapshot, SquadPlayer } from "../types";
import { getTeamMonogramClass, getTeamShortCode } from "../utils/ballStyle";

export function MatchInfoTab(props: {
  snapshot: MatchSnapshot | null;
  loading: boolean;
}) {
  const { snapshot, loading } = props;
  const [selectedTeam, setSelectedTeam] = useState<"a" | "b">("a");

  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <div className="h-44 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-64 animate-pulse rounded-2xl border border-[#E5E7EB] bg-white" />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="kb-card p-6 text-center text-sm text-[#64748B]">
        Match information is not available yet.
      </div>
    );
  }

  const { match, scorecard, toss, venue, pitchNote, squads, bench } = snapshot;
  const benchA = bench?.teamA ?? squads?.benchA ?? [];
  const benchB = bench?.teamB ?? squads?.benchB ?? [];

  const activePlayers = new Set<string>();
  if (scorecard.currentStriker) activePlayers.add(scorecard.currentStriker);
  if (scorecard.currentNonStriker) activePlayers.add(scorecard.currentNonStriker);
  if (scorecard.currentBowler) activePlayers.add(scorecard.currentBowler);

  const renderSquadList = (
    players: SquadPlayer[] | undefined,
    benchPlayers: SquadPlayer[],
    teamName: string,
    side: "a" | "b",
  ) => (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <span
          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-extrabold ${getTeamMonogramClass(side)}`}
        >
          {getTeamShortCode(teamName)}
        </span>
        <h3 className="text-sm font-bold text-[#0F172A]">{teamName}</h3>
      </div>

      {!players || players.length === 0 ? (
        <p className="text-xs text-[#64748B]">Playing XI not published yet.</p>
      ) : (
        <ul className="divide-y divide-[#E5E7EB]">
          {players.map((player, idx) => {
            const isActive = activePlayers.has(player.name);
            const badges: string[] = [];
            if (player.isCaptain) badges.push("C");
            if (player.isKeeper) badges.push("WK");

            return (
              <li
                key={player.name}
                className="flex items-center justify-between gap-2 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="w-4 text-right text-xs font-medium text-[#64748B] tabular-nums">
                    {idx + 1}
                  </span>
                  <div className="flex min-w-0 items-center gap-1.5">
                    {isActive && (
                      <span
                        title="Currently at crease / bowling"
                        aria-label="Currently active"
                        className="h-2 w-2 shrink-0 rounded-full bg-emerald-600"
                      />
                    )}
                    <span className="truncate text-sm font-medium text-[#0F172A]">
                      {player.name}
                    </span>
                    {badges.length > 0 && (
                      <span className="shrink-0 rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-bold text-[#2563A8]">
                        ({badges.join(", ")})
                      </span>
                    )}
                  </div>
                </div>

                <span className="shrink-0 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 text-[11px] font-medium text-[#64748B]">
                  {player.role}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {benchPlayers.length > 0 && (
        <div className="mt-4 border-t border-dashed border-[#CBD5E1] pt-3">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Bench
          </p>
          <ul className="divide-y divide-slate-100">
            {benchPlayers.map((player) => (
              <li
                key={player.name}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-slate-600">
                    {player.name}
                  </span>
                  {player.isKeeper && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#64748B]">
                      (WK)
                    </span>
                  )}
                </div>
                <span className="shrink-0 rounded-full border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-0.5 text-[10px] font-medium text-[#64748B]">
                  {player.role}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  const detailsRows = [
    { label: "Match", value: `${match.teamA} vs ${match.teamB}` },
    { label: "Format", value: `5-Over Rapid T5 (${match.maxOvers} overs/innings)` },
    { label: "Cycle", value: `Cycle #${match.cycle}` },
    {
      label: "Status",
      value:
        match.status === "live"
          ? `Live · Innings ${match.currentInnings}/2`
          : "Completed",
    },
    {
      label: "Toss",
      value: toss ?? `${match.teamA} won the toss and elected to bat first`,
    },
    {
      label: "Venue",
      value: venue ?? "Wankhede Stadium, Mumbai",
    },
    {
      label: "Pitch",
      value:
        pitchNote ?? "True bounce and fast outfield; favors strokeplay.",
    },
  ];

  return (
    <div className="space-y-4">
      {/* Match Details Card */}
      <section className="kb-card overflow-hidden">
        <div className="border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Match Details
          </h2>
        </div>
        <dl className="divide-y divide-[#E5E7EB]">
          {detailsRows.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3 sm:gap-4"
            >
              <dt className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                {row.label}
              </dt>
              <dd className="text-sm font-medium text-[#0F172A] sm:col-span-2">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Playing XI Card */}
      <section className="kb-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Playing XI
          </h2>
          <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            <span>At crease / bowling</span>
          </div>
        </div>

        {/* Mobile team toggle */}
        <div className="border-b border-[#E5E7EB] p-3 md:hidden">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F3F4F6] p-1">
            <button
              type="button"
              onClick={() => setSelectedTeam("a")}
              aria-pressed={selectedTeam === "a"}
              className={`rounded-lg py-1.5 text-xs font-bold transition ${
                selectedTeam === "a"
                  ? "bg-white text-[#1D4ED8] shadow-xs"
                  : "text-[#64748B]"
              }`}
            >
              {getTeamShortCode(match.teamA)} · {match.teamA.split(" ")[0]}
            </button>
            <button
              type="button"
              onClick={() => setSelectedTeam("b")}
              aria-pressed={selectedTeam === "b"}
              className={`rounded-lg py-1.5 text-xs font-bold transition ${
                selectedTeam === "b"
                  ? "bg-white text-[#1D4ED8] shadow-xs"
                  : "text-[#64748B]"
              }`}
            >
              {getTeamShortCode(match.teamB)} · {match.teamB.split(" ")[0]}
            </button>
          </div>
        </div>

        <div className="p-4">
          {/* Mobile: active toggle team */}
          <div className="md:hidden">
            {selectedTeam === "a"
              ? renderSquadList(squads?.teamA, benchA, match.teamA, "a")
              : renderSquadList(squads?.teamB, benchB, match.teamB, "b")}
          </div>

          {/* Desktop: side-by-side */}
          <div className="hidden gap-6 md:grid md:grid-cols-2">
            {renderSquadList(squads?.teamA, benchA, match.teamA, "a")}
            {renderSquadList(squads?.teamB, benchB, match.teamB, "b")}
          </div>
        </div>
      </section>

      {/* Match Rules Strip */}
      <footer className="kb-card px-4 py-3 text-center text-xs font-semibold text-[#64748B]">
        5 Overs/Innings · 2.5s Live Feed · Per-Over Prediction Windows
      </footer>
    </div>
  );
}
