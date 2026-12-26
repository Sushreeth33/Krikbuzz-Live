import type { AuthUser, MatchSnapshot, SocketStatus } from "../types";
import { getTeamMonogramClass, getTeamShortCode } from "../utils/ballStyle";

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
  liveAnnouncement: string;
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
    liveAnnouncement,
  } = props;

  const statusConfig: Record<
    SocketStatus,
    { label: string; dot: string; cls: string }
  > = {
    connected: {
      label: "LIVE",
      dot: "bg-[#DC2626] animate-pulse",
      cls: "border-red-200 bg-red-50 text-[#DC2626]",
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
      dot: "bg-[#DC2626]",
      cls: "border-red-200 bg-red-50 text-[#DC2626]",
    },
  };

  const badge = statusConfig[isOnline ? socketStatus : "offline"];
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

  let statusLine = "";
  if (match && sc) {
    if (sc.isComplete && sc.target !== null) {
      if (sc.totalRuns >= sc.target) {
        statusLine = `${battingCode} won by ${Math.max(1, 10 - sc.wickets)} wickets`;
      } else {
        const margin = Math.max(0, sc.target - 1 - sc.totalRuns);
        statusLine = `${teamACode} won by ${margin} run${margin === 1 ? "" : "s"}`;
      }
    } else if (sc.target !== null) {
      const rrr = sc.requiredRunRate !== null ? ` · RRR ${sc.requiredRunRate.toFixed(2)}` : "";
      statusLine = `${battingCode} need ${sc.runsNeeded ?? 0} runs in ${ballsRemaining} ball${ballsRemaining === 1 ? "" : "s"} · CRR ${sc.runRate.toFixed(2)}${rrr}`;
    } else {
      statusLine = `1st Innings · CRR ${sc.runRate.toFixed(2)}`;
    }
  }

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
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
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
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 border-t border-white/15 px-4 py-1.5 sm:hidden">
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

      {/* Hero Score Card */}
      <div className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto max-w-3xl px-4 py-4">
          {sc && match ? (
            <div className="space-y-2.5">
              {/* Fixture Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold ${getTeamMonogramClass("a")}`}
                  >
                    {teamACode}
                  </span>
                  <span className="truncate">{match.teamA}</span>
                  <span className="text-xs font-medium text-[#64748B]">vs</span>
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold ${getTeamMonogramClass("b")}`}
                  >
                    {teamBCode}
                  </span>
                  <span className="truncate">{match.teamB}</span>
                </div>

                <span className="shrink-0 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#64748B] tabular-nums">
                  T5 · {match.maxOvers} Overs · Cycle #{match.cycle}
                </span>
              </div>

              {/* Primary Score Row with Unmistakable Batting Indicator */}
              <div className="flex flex-col gap-1">
                {isSecondInnings && (
                  <div className="flex items-center gap-2 text-xs font-medium text-[#64748B] tabular-nums">
                    <span className="font-semibold text-slate-600">
                      {teamACode}
                    </span>
                    {snapshot?.firstInningsScore ? (
                      <span>
                        {snapshot.firstInningsScore.totalRuns}/
                        {snapshot.firstInningsScore.wickets} (
                        {snapshot.firstInningsScore.overs} ov)
                      </span>
                    ) : sc.target !== null ? (
                      <span>
                        {sc.target - 1} ({match.maxOvers}.0 ov)
                      </span>
                    ) : null}
                  </div>
                )}

                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="text-lg font-extrabold tracking-tight text-[#0F172A]">
                    {battingCode}
                  </span>
                  <span className="text-3xl font-extrabold tracking-tight text-[#0F172A] tabular-nums sm:text-4xl">
                    {sc.totalRuns}/{sc.wickets}
                  </span>
                  <span className="text-sm font-semibold text-[#64748B] tabular-nums sm:text-base">
                    ({sc.overs} ov)
                  </span>
                </div>
              </div>

              {/* Status Line */}
              <p className="text-xs font-semibold text-[#1D4ED8] tabular-nums sm:text-sm">
                {statusLine}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="h-5 w-2/3 animate-pulse rounded bg-slate-200" />
              <div className="h-10 w-1/2 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
