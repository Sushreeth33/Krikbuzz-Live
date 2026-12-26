import type { ReactNode } from "react";
import { computeMatchLeaders } from "@krikbuzz/shared";
import type { AskResponseDto, BallRecord, MatchSnapshot } from "../types";
import { getTeamShortCode } from "../utils/ballStyle";
import { AskTab } from "./AskTab";

function LeaderCard(props: {
  title: string;
  subtitle?: string;
  emptyText: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  const { title, subtitle, emptyText, isEmpty, children } = props;
  return (
    <section className="kb-card overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-2.5">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#0F172A]">
          {title}
        </h3>
        {subtitle && (
          <span className="text-[10px] font-medium text-[#64748B]">
            {subtitle}
          </span>
        )}
      </div>
      {isEmpty ? (
        <p className="px-4 py-6 text-center text-xs text-[#64748B]">
          {emptyText}
        </p>
      ) : (
        <div className="divide-y divide-slate-100">{children}</div>
      )}
    </section>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold tabular-nums ${
        rank === 1
          ? "bg-[#2563A8] text-white"
          : "bg-slate-100 text-[#64748B]"
      }`}
    >
      {rank}
    </span>
  );
}

export function StatsTab(props: {
  snapshot: MatchSnapshot | null;
  balls: BallRecord[];
  isOnline: boolean;
  onAsk: (question: string) => Promise<AskResponseDto>;
}) {
  const { snapshot, balls, isOnline, onAsk } = props;
  const match = snapshot?.match ?? null;

  const cycleBalls = match
    ? balls.filter((b) => b.cycle === match.cycle)
    : [];

  const leaders = match
    ? computeMatchLeaders(cycleBalls, match.teamA, match.teamB)
    : null;

  const mostRuns = leaders?.mostRuns.slice(0, 3) ?? [];
  const mostWickets = (leaders?.mostWickets ?? [])
    .filter((bw) => bw.wickets > 0)
    .slice(0, 3);
  const highestStrikeRate = leaders?.highestStrikeRate.slice(0, 3) ?? [];
  const mostBoundaries = leaders?.mostBoundaries.slice(0, 3) ?? [];

  return (
    <div className="space-y-5">
      {/* Section 1: Clean 2×2 Match Leaders Grid (Top 3 per card) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
            Match Leaders {match ? `· Cycle #${match.cycle}` : ""}
          </h2>
          <span className="text-[11px] text-[#64748B]">
            Top 3 · Both innings
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Most Runs */}
          <LeaderCard
            title="Most Runs"
            emptyText="Waiting for first ball"
            isEmpty={mostRuns.length === 0}
          >
            {mostRuns.map((bat, idx) => (
              <div
                key={`${bat.team}:${bat.name}`}
                className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs ${
                  idx === 0 ? "bg-[#EFF6FF]/70" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <RankBadge rank={idx + 1} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#0F172A]">
                      {bat.name}
                    </p>
                    <p className="text-[10px] font-medium text-[#64748B] tabular-nums">
                      {getTeamShortCode(bat.team)} · {bat.fours}x4 / {bat.sixes}x6
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-extrabold text-[#0F172A]">
                    {bat.runs}{" "}
                    <span className="font-normal text-[#64748B]">
                      ({bat.balls})
                    </span>
                  </p>
                  <p className="text-[10px] text-[#64748B]">SR {bat.strikeRate}</p>
                </div>
              </div>
            ))}
          </LeaderCard>

          {/* Most Wickets */}
          <LeaderCard
            title="Most Wickets"
            emptyText="No wickets taken yet"
            isEmpty={mostWickets.length === 0}
          >
            {mostWickets.map((bw, idx) => (
              <div
                key={`${bw.team}:${bw.name}`}
                className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs ${
                  idx === 0 ? "bg-[#EFF6FF]/70" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <RankBadge rank={idx + 1} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#0F172A]">
                      {bw.name}
                    </p>
                    <p className="text-[10px] font-medium text-[#64748B] tabular-nums">
                      {getTeamShortCode(bw.team)} · {bw.overs} ov
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-extrabold text-[#0F172A]">
                    {bw.wickets}/{bw.runs}
                  </p>
                  <p className="text-[10px] text-[#64748B]">
                    ECON {bw.economy}
                  </p>
                </div>
              </div>
            ))}
          </LeaderCard>

          {/* Highest Strike Rate */}
          <LeaderCard
            title="Highest Strike Rate"
            subtitle="Min 3 balls"
            emptyText="Waiting for first ball"
            isEmpty={highestStrikeRate.length === 0}
          >
            {highestStrikeRate.map((bat, idx) => (
              <div
                key={`${bat.team}:${bat.name}`}
                className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs ${
                  idx === 0 ? "bg-[#EFF6FF]/70" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <RankBadge rank={idx + 1} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#0F172A]">
                      {bat.name}
                    </p>
                    <p className="text-[10px] font-medium text-[#64748B] tabular-nums">
                      {getTeamShortCode(bat.team)} · {bat.runs} ({bat.balls})
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-extrabold text-[#0F172A] tabular-nums">
                  SR {bat.strikeRate}
                </span>
              </div>
            ))}
          </LeaderCard>

          {/* Most Boundaries */}
          <LeaderCard
            title="Most Boundaries"
            subtitle="4s + 6s"
            emptyText="No boundaries hit yet"
            isEmpty={mostBoundaries.length === 0}
          >
            {mostBoundaries.map((bat, idx) => (
              <div
                key={`${bat.team}:${bat.name}`}
                className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs ${
                  idx === 0 ? "bg-[#EFF6FF]/70" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <RankBadge rank={idx + 1} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#0F172A]">
                      {bat.name}
                    </p>
                    <p className="text-[10px] font-medium text-[#64748B]">
                      {getTeamShortCode(bat.team)}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-extrabold text-[#0F172A]">
                    {bat.fours + bat.sixes}{" "}
                    <span className="text-[11px] font-normal text-[#64748B]">
                      total
                    </span>
                  </p>
                  <p className="text-[10px] text-[#64748B]">
                    {bat.fours} fours · {bat.sixes} sixes
                  </p>
                </div>
              </div>
            ))}
          </LeaderCard>
        </div>
      </div>

      {/* Section 2: Ask the Match (AI + Voice en-IN) preserved untouched */}
      <AskTab isOnline={isOnline} onAsk={onAsk} />
    </div>
  );
}
