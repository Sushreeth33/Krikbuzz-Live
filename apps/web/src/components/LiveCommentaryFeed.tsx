import { useState } from "react";
import {
  computeFullInningsScorecards,
  formatLocalizedCommentary,
  getLocalizedCommentaryLabels,
  groupBallsByOver,
  localizeDismissalText,
  localizePlayerName,
  type CommentaryLang,
  type GroupedOverBall,
  type GroupedOverSummary,
} from "@krikbuzz/shared";
import type { BallRecord, MatchRecord, MatchSquads } from "../types";
import { getBallPill, getTeamShortCode } from "../utils/ballStyle";

type CommentaryFilter = "all" | "wickets" | "fours" | "sixes" | "overs";

const FILTER_CHIPS: readonly { id: CommentaryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "wickets", label: "Wickets" },
  { id: "fours", label: "4s" },
  { id: "sixes", label: "6s" },
  { id: "overs", label: "Overs" },
];

const LANG_OPTIONS: readonly { id: CommentaryLang; label: string; aria: string }[] = [
  { id: "en", label: "EN", aria: "English commentary" },
  { id: "hi", label: "हिं", aria: "Hindi commentary" },
  { id: "te", label: "తె", aria: "Telugu commentary" },
];

const LANG_STORAGE_KEY = "krikbuzz:commentary-lang";

function loadInitialLang(): CommentaryLang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "hi" || saved === "te" || saved === "en") return saved;
  } catch {
    // Ignore storage errors.
  }
  return "en";
}

function pillClassForGroupedBall(ball: GroupedOverBall): string {
  const sizeCls = ball.label.length >= 3 ? " whitespace-nowrap text-[10px]!" : "";
  if (ball.isWicket) return "kb-ball kb-ball-wicket";
  if (ball.extraType === "wide" || ball.extraType === "noball") {
    return `kb-ball kb-ball-extra${sizeCls}`;
  }
  if (ball.extraType === "bye" || ball.extraType === "legbye") {
    return `kb-ball kb-ball-run${sizeCls}`;
  }
  if (ball.runsBat === 6) return "kb-ball kb-ball-six";
  if (ball.runsBat === 4) return "kb-ball kb-ball-four";
  if (ball.runsBat === 0) return "kb-ball kb-ball-dot";
  return "kb-ball kb-ball-run";
}

function getMomentRowClasses(ball: BallRecord): string {
  if (ball.isWicket) {
    return "border-l-[3px] border-l-[#C2414B] bg-[#FFF1F2]/45";
  }
  if (ball.runsBat === 6) {
    return "border-l-[3px] border-l-[#0D8A6F]";
  }
  if (ball.runsBat === 4) {
    return "border-l-[3px] border-l-[#3B6EB5]";
  }
  return "border-l-[3px] border-l-transparent";
}

function EndOfOverCard(props: {
  over: GroupedOverSummary;
  battingCode: string;
  lang: CommentaryLang;
}) {
  const { over, battingCode, lang } = props;
  const labels = getLocalizedCommentaryLabels(lang);

  return (
    <div className="border-l-[3px] border-l-[#0F294A] bg-[#EFF6FF] px-4 py-3">
      {/* Top row: END OF OVER X · Y runs (· Z wkt) | Running score */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
        <div className="flex flex-wrap items-center gap-1.5 font-bold text-[#0F294A]">
          <span className="uppercase tracking-wider">
            {labels.endOfOver(over.overNumber)}
          </span>
          <span className="text-slate-400">·</span>
          <span>
            {over.runsInOver} {labels.runsLabel(over.runsInOver)}
          </span>
          {over.wicketsInOver > 0 && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-[#B93A46]">
                {over.wicketsInOver} {labels.wicketsLabel(over.wicketsInOver)}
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
            className={`${pillClassForGroupedBall(b)} h-7! min-w-7! px-1.5!`}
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
                {localizePlayerName(bat.name, lang)}
                {bat.isStriker ? "*" : ""}
              </strong>{" "}
              {bat.runs} ({bat.balls})
            </span>
          ))}
        </div>

        <span>
          {labels.bowlerLabel}{" "}
          <strong className="font-semibold text-[#0F172A]">
            {localizePlayerName(over.bowlerName, lang)}
          </strong>{" "}
          <span className="font-medium text-[#64748B] tabular-nums">
            ({over.bowlerFigures.formatted})
          </span>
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
  squads?: MatchSquads;
  inningsComplete: boolean;
}) {
  const { match, balls, squads, inningsComplete } = props;
  const [filter, setFilter] = useState<CommentaryFilter>("all");
  const [lang, setLang] = useState<CommentaryLang>(loadInitialLang);

  const handleSelectLang = (next: CommentaryLang) => {
    setLang(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  };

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

  // Compute authentic wicket summary details directly from shared analytics.
  const wicketCardBySeq = new Map<
    number,
    {
      batterName: string;
      dismissalText: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      strikeRate: number;
      fowScore: number;
      fowWicket: number;
      fowOver: string;
    }
  >();

  if (match && scopedBalls.length > 0) {
    const scorecards = computeFullInningsScorecards(
      scopedBalls,
      squads,
      match.teamA,
      match.teamB,
      {
        maxOvers: match.maxOvers,
        firstInningsTarget: match.currentInnings === 2 ? match.target : null,
      },
    );
    const activeSc =
      currentInnings === 2 ? scorecards.secondInnings : scorecards.firstInnings;

    if (activeSc) {
      const batterByName = new Map(activeSc.batters.map((bt) => [bt.name, bt]));
      const wicketBallsAsc = [...scopedBalls]
        .filter((b) => b.isWicket)
        .sort((a, b) => a.seq - b.seq);

      wicketBallsAsc.forEach((wb, idx) => {
        const outName = wb.playerOut ?? wb.striker;
        const batterStat = batterByName.get(outName);
        const fow = activeSc.fallOfWickets[idx];
        wicketCardBySeq.set(wb.seq, {
          batterName: outName,
          dismissalText: batterStat?.dismissalText ?? wb.wicketType ?? "out",
          runs: batterStat?.runs ?? 0,
          balls: batterStat?.balls ?? 0,
          fours: batterStat?.fours ?? 0,
          sixes: batterStat?.sixes ?? 0,
          strikeRate: batterStat?.strikeRate ?? 0,
          fowScore: fow?.score ?? activeSc.totalRuns,
          fowWicket: fow?.wicketNumber ?? idx + 1,
          fowOver: fow?.over ?? `${wb.overNumber - 1}.${wb.ballInOver}`,
        });
      });
    }
  }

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

  if (filter === "overs") {
    const completedOversDesc = [...groupedOvers]
      .filter((over) => {
        const isEndingPartial =
          inningsComplete && over.overNumber === latestOverNumber;
        return over.isComplete || isEndingPartial;
      })
      .sort((a, b) => b.overNumber - a.overNumber);

    for (const over of completedOversDesc) {
      entries.push({
        kind: "eoo",
        key: `eoo-${currentCycle}-${currentInnings}-${over.overNumber}`,
        over,
      });
    }
  } else {
    for (const ball of reverseBalls) {
      if (filter === "all") {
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
      } else if (filter === "wickets" && ball.isWicket) {
        entries.push({
          kind: "ball",
          key: `ball-${currentCycle}-${currentInnings}-${ball.seq}`,
          ball,
        });
      } else if (filter === "fours" && !ball.isWicket && ball.runsBat === 4) {
        entries.push({
          kind: "ball",
          key: `ball-${currentCycle}-${currentInnings}-${ball.seq}`,
          ball,
        });
      } else if (filter === "sixes" && !ball.isWicket && ball.runsBat === 6) {
        entries.push({
          kind: "ball",
          key: `ball-${currentCycle}-${currentInnings}-${ball.seq}`,
          ball,
        });
      }
    }
  }

  const emptyMessageByFilter: Record<CommentaryFilter, string> = {
    all: "Waiting for the first delivery of this innings...",
    wickets: "No wickets in this innings yet.",
    fours: "No fours in this innings yet.",
    sixes: "No sixes in this innings yet.",
    overs: "No completed overs in this innings yet.",
  };

  return (
    <section aria-label="Live commentary" className="kb-card overflow-hidden">
      <div className="space-y-2.5 border-b border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
            Live Commentary
          </h2>

          {/* Compact Multi-Language Switcher (EN | हिं | తె) */}
          <div
            role="group"
            aria-label="Commentary language"
            className="inline-flex rounded-full border border-[#E5E7EB] bg-white p-0.5"
          >
            {LANG_OPTIONS.map((opt) => {
              const active = lang === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-label={opt.aria}
                  aria-pressed={active}
                  onClick={() => handleSelectLang(opt.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] ${
                    active
                      ? "bg-[#0F294A] text-white"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Commentary Filter Chips */}
        <div
          role="group"
          aria-label="Filter commentary"
          className="kb-no-scrollbar flex items-center gap-1.5 overflow-x-auto"
        >
          {FILTER_CHIPS.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(chip.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] ${
                  active
                    ? "border-[#0F294A] bg-[#0F294A] text-white"
                    : "border-[#E5E7EB] bg-white text-[#64748B] hover:border-[#2563A8]/40 hover:text-[#0F172A]"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-[#64748B]">
          {emptyMessageByFilter[filter]}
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
                  lang={lang}
                />
              );
            }

            const b = entry.ball;
            const badge = getBallPill(b);
            const labels = getLocalizedCommentaryLabels(lang);
            const wicketInfo = b.isWicket ? wicketCardBySeq.get(b.seq) : undefined;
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

                {/* Right body: Bowler to Batter, commentary text, optional AI badge & wicket card */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#0F172A]">
                      {localizePlayerName(b.bowler, lang)}{" "}
                      <span className="font-normal text-[#64748B]">
                        {labels.toLabel}
                      </span>{" "}
                      {localizePlayerName(b.striker, lang)}
                    </p>
                    {b.commentarySource === "ai" && (
                      <span className="shrink-0 rounded-full bg-[#EFF6FF] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#2563A8] ring-1 ring-[#2563A8]/25">
                        AI
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">
                    {formatLocalizedCommentary(b, lang)}
                  </p>

                  {wicketInfo && (
                    <div className="mt-2.5 rounded-xl border border-rose-200 bg-[#FFF1F2]/75 px-3 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="rounded bg-[#C2414B] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-white">
                            {labels.wicketPill}
                          </span>
                          <span className="font-bold text-[#0F172A]">
                            {localizePlayerName(wicketInfo.batterName, lang)}
                          </span>
                          <span className="text-[11px] text-[#64748B]">
                            {localizeDismissalText(wicketInfo.dismissalText, lang)}
                          </span>
                        </div>
                        <span className="text-[11px] font-bold text-[#0F172A] tabular-nums">
                          {wicketInfo.fowScore}/{wicketInfo.fowWicket} ·{" "}
                          {wicketInfo.fowOver} ov
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#64748B] tabular-nums">
                        <span>
                          <strong className="font-extrabold text-[#0F172A]">
                            {wicketInfo.runs}
                          </strong>{" "}
                          ({wicketInfo.balls})
                        </span>
                        <span>4s: {wicketInfo.fours}</span>
                        <span>6s: {wicketInfo.sixes}</span>
                        <span>SR: {wicketInfo.strikeRate}</span>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
