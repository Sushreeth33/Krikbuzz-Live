import type { AuthUser, MatchSnapshot, SocketStatus } from "../types";

export function ScoreboardHeader(props: {
  matchId: string;
  onSelectMatch: (id: string) => void;
  snapshot: MatchSnapshot | null;
  socketStatus: SocketStatus;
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

  const statusConfig: Record<SocketStatus, { label: string; cls: string }> = {
    connected: {
      label: "LIVE",
      cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    },
    connecting: {
      label: "CONNECTING",
      cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    },
    reconnecting: {
      label: "RECONNECTING",
      cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    },
    offline: {
      label: "OFFLINE",
      cls: "border-slate-600 bg-slate-800 text-slate-300",
    },
    error: {
      label: "ERROR",
      cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    },
  };

  const badge = statusConfig[isOnline ? socketStatus : "offline"];
  const sc = snapshot?.scorecard;
  const match = snapshot?.match;
  const battingTeam = match
    ? match.currentInnings === 1
      ? match.teamA
      : match.teamB
    : "Loading...";
  const bowlingTeam = match
    ? match.currentInnings === 1
      ? match.teamB
      : match.teamA
    : "";

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/95 backdrop-blur-md">
      {/* Polite ARIA live region announcing wickets and boundaries only */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {!isOnline && (
        <div
          role="status"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-center text-xs text-amber-200"
        >
          Offline mode — showing last synced scorecard
          {sc ? ` (${sc.overs} ov)` : ""}
          {offlineSavedAt
            ? ` · ${new Date(offlineSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : ""}
          . Predict &amp; Chat disabled.
        </div>
      )}

      <div className="mx-auto max-w-2xl px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-xs font-extrabold text-emerald-400 ring-1 ring-emerald-500/30">
              KB
            </span>
            <h1 className="text-base font-bold tracking-tight text-white">
              Krikbuzz Live
            </h1>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${badge.cls}`}
            >
              {badge.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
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
                title={
                  pushSubscribed
                    ? "Wicket alerts ON (click to disable)"
                    : "Enable wicket alerts"
                }
                className={`rounded-lg border px-2 py-1 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                  pushSubscribed
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600"
                }`}
              >
                {pushSubscribed ? "Alerts On" : "Alerts"}
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={onLogout}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                {user.name.split(" ")[0]}
                {user.role === "admin" ? " · Admin" : ""} ↗
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-300"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {/* Match switcher */}
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex gap-1.5" role="group" aria-label="Select match">
            {(["demo", "sandbox"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectMatch(id)}
                aria-pressed={matchId === id}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                  matchId === id
                    ? "bg-slate-800 text-emerald-300 ring-1 ring-emerald-500/40"
                    : "bg-slate-900/60 text-slate-400 hover:text-slate-200"
                }`}
              >
                {id === "demo" ? "Demo Live" : "Sandbox"}
              </button>
            ))}
          </div>

          {match && (
            <span className="text-[11px] font-medium text-slate-400">
              Cycle {match.cycle} · Inn {match.currentInnings}/2
            </span>
          )}
        </div>

        {/* Live Score Row */}
        {sc && match ? (
          <div className="mt-2.5 flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-400">
                {battingTeam} <span className="text-slate-600">vs</span>{" "}
                {bowlingTeam}
              </p>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-extrabold tabular-nums tracking-tight text-white">
                  {sc.totalRuns}/{sc.wickets}
                </span>
                <span className="text-sm font-semibold tabular-nums text-emerald-400">
                  ({sc.overs} / {match.maxOvers} ov)
                </span>
              </div>
            </div>

            <div className="text-right text-xs tabular-nums">
              <p className="text-slate-300">
                CRR <span className="font-bold text-white">{sc.runRate}</span>
              </p>
              {sc.target !== null ? (
                <>
                  <p className="text-amber-300">
                    Target <span className="font-bold">{sc.target}</span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Need {sc.runsNeeded ?? 0}
                    {sc.requiredRunRate !== null
                      ? ` · RRR ${sc.requiredRunRate}`
                      : ""}
                  </p>
                </>
              ) : (
                <p className="text-[11px] text-slate-400">1st Innings</p>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-3 h-12 animate-pulse rounded-xl bg-slate-900" />
        )}
      </div>
    </header>
  );
}
