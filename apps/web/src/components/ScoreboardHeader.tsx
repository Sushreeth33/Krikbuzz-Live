import type { AuthUser, BallRecord, MatchSnapshot, SocketStatus } from "../types";
import { getBallPill, getTeamMonogramClass, getTeamShortCode } from "../utils/ballStyle";

function getHeroTileStyle(ball: BallRecord | null): {
  label: string;
  className: string;
} {
  if (!ball) {
    return {
      label: "T5",
      className:
        "border-[#E5E7EB] bg-[#F8FAFC] text-[#0F294A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-slate-100",
    };
  }
  const pill = getBallPill(ball);
  if (ball.isWicket) {
    return {
      label: pill.label,
      className:
        "border-rose-200 bg-[#FFF1F2] text-[#B93A46] dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-300",
    };
  }
  if (ball.extraType === "wide" || ball.extraType === "noball") {
    return {
      label: pill.label,
      className:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-300",
    };
  }
  if (ball.extraType === "bye" || ball.extraType === "legbye") {
    return {
      label: pill.label,
      className:
        "border-slate-200 bg-[#F1F5F9] text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-slate-100",
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: "6",
      className:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-950/55 dark:text-emerald-300",
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: "4",
      className:
        "border-blue-200 bg-[#EFF6FF] text-[#1E4E8C] dark:border-sky-500/40 dark:bg-sky-950/55 dark:text-sky-300",
    };
  }
  return {
    label: pill.label,
    className:
      "border-slate-200 bg-[#F1F5F9] text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-slate-100",
  };
}

export function ScoreboardHeader(props: {
  matchId: string;
  onSelectMatch: (id: string) => void;
  snapshot: MatchSnapshot | null;
  socketStatus: SocketStatus;
  instanceId: string;
  isOnline: boolean;
  offlineSavedAt: string | null;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  pushSubscribed: boolean;
  pushBusy: boolean;
  pushEnabled: boolean;
  onTogglePush: () => void;
  demoPaused: boolean;
  liveAnnouncement: string;
  latestBall: BallRecord | null;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}) {
  const {
    matchId,
    onSelectMatch,
    snapshot,
    socketStatus,
    instanceId,
    isOnline,
    offlineSavedAt,
    user,
    onOpenAuth,
    onLogout,
    pushSubscribed,
    pushBusy,
    pushEnabled,
    onTogglePush,
    demoPaused,
    liveAnnouncement,
    latestBall,
    theme,
    onToggleTheme,
  } = props;

  const statusConfig: Record<
    SocketStatus,
    { label: string; dot: string; cls: string }
  > = {
    connected: {
      label: "LIVE",
      dot: "bg-[#B93A46] animate-pulse",
      cls: "border-red-200 bg-red-50 text-[#B93A46]",
    },
    connecting: {
      label: "CONNECTING",
      dot: "bg-amber-500 animate-pulse",
      cls: "border-amber-200 bg-amber-50 text-amber-700",
    },
    reconnecting: {
      label: "RECONNECTING",
      dot: "bg-amber-500 animate-pulse",
      cls: "border-amber-200 bg-amber-50 text-amber-700",
    },
    offline: {
      label: "OFFLINE",
      dot: "bg-slate-400",
      cls: "border-slate-200 bg-slate-100 text-slate-600",
    },
    error: {
      label: "ERROR",
      dot: "bg-[#B93A46]",
      cls: "border-red-200 bg-red-50 text-[#B93A46]",
    },
  };

  const badge = demoPaused
    ? {
        label: "PAUSED",
        dot: "bg-amber-500",
        cls: "border-amber-200 bg-amber-50 text-amber-800",
      }
    : statusConfig[isOnline ? socketStatus : "offline"];
  const sc = snapshot?.scorecard;
  const match = snapshot?.match;

  const isSecondInnings = match?.currentInnings === 2;
  const battingTeam = match
    ? isSecondInnings
      ? match.teamB
      : match.teamA
    : "";
  const battingCode = match ? getTeamShortCode(battingTeam) : "";
  const teamACode = match ? getTeamShortCode(match.teamA) : "";
  const teamBCode = match ? getTeamShortCode(match.teamB) : "";

  const ballsRemaining =
    match && sc ? Math.max(0, match.maxOvers * 6 - sc.legalBalls) : 0;

  let inningsLabel = "";
  let statusLine = "";
  if (match && sc) {
    if (sc.isComplete && sc.target !== null) {
      inningsLabel = "Match Complete";
      if (sc.totalRuns >= sc.target) {
        statusLine = `${battingCode} won by ${Math.max(1, 10 - sc.wickets)} wkts`;
      } else if (sc.totalRuns === sc.target - 1) {
        statusLine = "Match tied";
      } else {
        const margin = Math.max(0, sc.target - 1 - sc.totalRuns);
        statusLine = `${teamACode} won by ${margin} run${margin === 1 ? "" : "s"}`;
      }
    } else if (sc.target !== null) {
      inningsLabel = "2nd Innings";
      const rrr =
        sc.requiredRunRate !== null ? ` · RRR ${sc.requiredRunRate.toFixed(2)}` : "";
      statusLine = `${battingCode} need ${sc.runsNeeded ?? 0} off ${ballsRemaining}${rrr}`;
    } else {
      inningsLabel = "1st Innings";
      statusLine = `CRR ${sc.runRate.toFixed(2)}`;
    }
  }

  const heroTile = getHeroTileStyle(latestBall);
  const team1IsBatting = Boolean(match && sc && !isSecondInnings && !sc.isComplete);
  const team2IsBatting = Boolean(match && sc && isSecondInnings && !sc.isComplete);

  return (
    <div className="bg-white">
      {/* Polite ARIA live region announcing wickets and boundaries only */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {!isOnline && (
        <div
          role="status"
          className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-800"
        >
          Offline mode — showing last synced scorecard
          {sc ? ` (${sc.overs} ov)` : ""}
          {offlineSavedAt
            ? ` · ${new Date(offlineSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : ""}
          . Predictions &amp; Chat disabled.
        </div>
      )}

      {/* Compact Top Utility Bar */}
      <div className="border-b border-[#0B1F3A] bg-[#0F294A] text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 lg:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white text-xs font-extrabold text-[#0F294A] shadow-xs">
                KB
              </span>
              <span className="text-sm font-extrabold tracking-tight text-white sm:text-base">
                Krikbuzz Live
              </span>
            </div>

            <div
              className="hidden items-center gap-1 rounded-lg bg-[#163A6B] p-0.5 sm:flex"
              role="group"
              aria-label="Select match"
            >
              {(["demo", "sandbox"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectMatch(id)}
                  aria-pressed={matchId === id}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide transition focus:outline-none focus:ring-2 focus:ring-white/80 ${
                    matchId === id
                      ? "bg-white text-[#0F294A] shadow-xs"
                      : "text-blue-100 hover:bg-white/15"
                  }`}
                >
                  {id === "demo" ? "Demo" : "Sandbox"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${badge.cls}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
              {badge.label}
            </span>

            <span
              title="Connected server instance"
              className="hidden rounded-full bg-[#163A6B] px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-100 sm:inline-block"
            >
              {instanceId}
            </span>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                theme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/35 bg-[#163A6B] text-white transition hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-white/80"
            >
              {theme === "dark" ? (
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2" />
                  <path d="M12 20v2" />
                  <path d="m4.93 4.93 1.41 1.41" />
                  <path d="m17.66 17.66 1.41 1.41" />
                  <path d="M2 12h2" />
                  <path d="M20 12h2" />
                  <path d="m6.34 17.66-1.41 1.41" />
                  <path d="m19.07 4.93-1.41 1.41" />
                </svg>
              ) : (
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              )}
            </button>

            {pushEnabled && (
              <button
                type="button"
                onClick={onTogglePush}
                disabled={pushBusy || !isOnline}
                aria-label={
                  pushSubscribed
                    ? "Disable wicket push alerts"
                    : "Enable wicket push alerts"
                }
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-white/80 ${
                  pushSubscribed
                    ? "border-white bg-white text-[#0F294A]"
                    : "border-white/35 bg-[#163A6B] text-white hover:bg-white/20"
                }`}
              >
                {pushSubscribed ? "Alerts On" : "Alerts"}
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={onLogout}
                className="rounded-lg border border-white/35 bg-[#163A6B] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-white/80"
              >
                {user.name.split(" ")[0]}
                {user.role === "admin" ? " · Admin" : ""}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-[#0F294A] shadow-xs transition hover:bg-[#EFF6FF] focus:outline-none focus:ring-2 focus:ring-white/80"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {/* Mobile Match Switcher Row */}
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 border-t border-white/15 px-4 py-1.5 sm:hidden lg:px-6">
          <div className="flex gap-1" role="group" aria-label="Select match">
            {(["demo", "sandbox"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectMatch(id)}
                aria-pressed={matchId === id}
                className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                  matchId === id
                    ? "bg-white text-[#0F294A]"
                    : "bg-[#163A6B] text-blue-100"
                }`}
              >
                {id === "demo" ? "Demo" : "Sandbox"}
              </button>
            ))}
          </div>
          <span className="font-mono text-[10px] text-blue-100">
            via {instanceId}
          </span>
        </div>
      </div>

      {/* Symmetrical 3-Column Match Hero Banner */}
      <div className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto max-w-6xl px-3 py-2.5 sm:px-4 sm:py-3 lg:px-6 lg:py-3.5">
          {sc && match ? (
            <div className="space-y-1.5 sm:space-y-2">
              {/* Compact Full-Width Top Meta Strip */}
              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-[#64748B] sm:text-[11px]">
                <span className="truncate tabular-nums">
                  T5 · {match.maxOvers} Overs · Cycle #{match.cycle}
                </span>

                {snapshot?.venue && (
                  <span className="truncate text-right text-[#64748B]">
                    {snapshot.venue}
                  </span>
                )}
              </div>

              {/* 3-Column Symmetrical Scoreboard Grid */}
              <div className="grid grid-cols-3 items-start gap-2 sm:gap-4">
                {/* Left Column: Team 1 (Batting First) */}
                {(() => {
                  const matchComplete = Boolean(sc.isComplete && sc.target !== null);
                  const team1Strong = matchComplete || team1IsBatting;
                  const team1NameCls = team1Strong
                    ? "font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    : "font-bold text-[#475569] dark:text-[#94A3B8]";
                  const team1ScoreCls = team1Strong
                    ? "font-extrabold text-[#0F172A] dark:text-[#F8FAFC]"
                    : "font-extrabold text-[#475569] dark:text-[#94A3B8]";
                  return (
                    <div className="min-w-0 py-1 text-left">
                      <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold sm:h-8 sm:w-8 sm:text-xs ${getTeamMonogramClass("a")}`}
                        >
                          {teamACode}
                        </span>
                        <span
                          className={`truncate text-xs sm:hidden ${team1NameCls}`}
                        >
                          {teamACode}
                        </span>
                        <span
                          className={`hidden truncate text-sm sm:inline lg:text-base ${team1NameCls}`}
                        >
                          {match.teamA}
                        </span>
                        {team1IsBatting && (
                          <span
                            aria-label="Currently batting"
                            className="inline-flex shrink-0 items-center justify-center rounded-full border border-[#BFDBFE]/80 bg-[#EFF6FF] px-2 py-1 dark:border-[#38BDF8]/30 dark:bg-[#38BDF8]/15"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB] dark:bg-[#38BDF8]" />
                          </span>
                        )}
                      </div>

                      <div className="mt-1 tabular-nums sm:mt-1.5">
                        {!isSecondInnings ? (
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span
                              className={`whitespace-nowrap text-2xl leading-none tracking-tight sm:text-3xl lg:text-4xl ${team1ScoreCls}`}
                            >
                              {sc.totalRuns}/{sc.wickets}
                            </span>
                            <span className="text-xs font-semibold text-[#64748B] sm:text-sm">
                              ({sc.overs})
                            </span>
                          </div>
                        ) : snapshot?.firstInningsScore ? (
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span
                              className={`whitespace-nowrap text-2xl leading-none tracking-tight sm:text-3xl lg:text-4xl ${team1ScoreCls}`}
                            >
                              {snapshot.firstInningsScore.totalRuns}/
                              {snapshot.firstInningsScore.wickets}
                            </span>
                            <span className="text-xs font-semibold text-[#64748B] sm:text-sm">
                              ({snapshot.firstInningsScore.overs})
                            </span>
                          </div>
                        ) : sc.target !== null ? (
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span
                              className={`whitespace-nowrap text-2xl leading-none tracking-tight sm:text-3xl lg:text-4xl ${team1ScoreCls}`}
                            >
                              {sc.target - 1}
                            </span>
                            <span className="text-xs font-semibold text-[#64748B] sm:text-sm">
                              ({match.maxOvers}.0)
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })()}

                {/* Center Column: Last-Ball Outcome Tile + Match State */}
                <div className="flex min-w-0 flex-col items-center justify-center py-1 text-center">
                  <div
                    aria-label={
                      latestBall ? `Last ball: ${heroTile.label}` : "Match ready"
                    }
                    className={`flex h-11 min-w-[3.25rem] items-center justify-center whitespace-nowrap rounded-2xl border px-3 font-extrabold tracking-tight shadow-xs transition-colors tabular-nums sm:h-12 sm:min-w-[4rem] ${
                      heroTile.label.length >= 4
                        ? "text-xs sm:text-sm"
                        : heroTile.label.length === 3
                          ? "text-sm sm:text-base"
                          : "text-base sm:text-xl"
                    } ${heroTile.className}`}
                  >
                    {heroTile.label}
                  </div>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B] sm:text-[11px]">
                    {inningsLabel}
                  </p>
                  <p className="mt-0.5 max-w-full truncate text-[10px] font-semibold text-[#2563A8] tabular-nums sm:text-xs">
                    {statusLine}
                  </p>
                </div>

                {/* Right Column: Team 2 (Batting Second, Right-Aligned) */}
                {(() => {
                  const matchComplete = Boolean(sc.isComplete && sc.target !== null);
                  const team2Strong = matchComplete || team2IsBatting;
                  const team2NameCls = team2Strong
                    ? "font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    : "font-bold text-[#475569] dark:text-[#94A3B8]";
                  const team2ScoreCls = team2Strong
                    ? "font-extrabold text-[#0F172A] dark:text-[#F8FAFC]"
                    : "font-extrabold text-[#475569] dark:text-[#94A3B8]";
                  return (
                    <div className="min-w-0 py-1 text-right">
                      <div className="flex flex-nowrap items-center justify-end gap-1.5 sm:gap-2">
                        {team2IsBatting && (
                          <span
                            aria-label="Currently batting"
                            className="inline-flex shrink-0 items-center justify-center rounded-full border border-[#BFDBFE]/80 bg-[#EFF6FF] px-2 py-1 dark:border-[#38BDF8]/30 dark:bg-[#38BDF8]/15"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB] dark:bg-[#38BDF8]" />
                          </span>
                        )}
                        <span
                          className={`truncate text-xs sm:hidden ${team2NameCls}`}
                        >
                          {teamBCode}
                        </span>
                        <span
                          className={`hidden truncate text-sm sm:inline lg:text-base ${team2NameCls}`}
                        >
                          {match.teamB}
                        </span>
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold sm:h-8 sm:w-8 sm:text-xs ${getTeamMonogramClass("b")}`}
                        >
                          {teamBCode}
                        </span>
                      </div>

                      <div className="mt-1 tabular-nums sm:mt-1.5">
                        {isSecondInnings ? (
                          <div className="flex flex-wrap items-baseline justify-end gap-x-1.5 gap-y-0.5">
                            <span
                              className={`whitespace-nowrap text-2xl leading-none tracking-tight sm:text-3xl lg:text-4xl ${team2ScoreCls}`}
                            >
                              {sc.totalRuns}/{sc.wickets}
                            </span>
                            <span className="text-xs font-semibold text-[#64748B] sm:text-sm">
                              ({sc.overs})
                            </span>
                          </div>
                        ) : (
                          <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] sm:text-sm">
                            Yet to bat
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 items-center gap-4 py-2">
              <div className="space-y-2">
                <div className="h-5 w-2/3 animate-pulse rounded bg-slate-200" />
                <div className="h-8 w-1/2 animate-pulse rounded bg-slate-200" />
              </div>
              <div className="flex flex-col items-center gap-2">
                <div className="h-12 w-16 animate-pulse rounded-2xl bg-slate-200" />
                <div className="h-3 w-20 animate-pulse rounded bg-slate-100" />
              </div>
              <div className="flex flex-col items-end space-y-2">
                <div className="h-5 w-2/3 animate-pulse rounded bg-slate-200" />
                <div className="h-8 w-1/2 animate-pulse rounded bg-slate-200" />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
