import { useEffect } from "react";
import type { MatchSnapshot } from "../types";
import { getTeamShortCode } from "../utils/ballStyle";

const DEFAULT_TITLE = "Krikbuzz Live";

export function formatLiveDocumentTitle(snapshot: MatchSnapshot | null): string {
  if (!snapshot) return DEFAULT_TITLE;

  const { match, scorecard: sc } = snapshot;
  const isSecondInnings = match.currentInnings === 2;
  const hasStarted =
    sc.legalBalls > 0 ||
    sc.totalRuns > 0 ||
    sc.wickets > 0 ||
    isSecondInnings ||
    sc.isComplete;

  if (!hasStarted) return DEFAULT_TITLE;

  const teamACode = getTeamShortCode(match.teamA);
  const battingCode = getTeamShortCode(
    isSecondInnings ? match.teamB : match.teamA,
  );

  // Match Complete
  if (sc.isComplete && sc.target !== null) {
    if (sc.totalRuns >= sc.target) {
      const wktsLeft = Math.max(1, 10 - sc.wickets);
      return `${battingCode} won by ${wktsLeft} wkt${wktsLeft === 1 ? "" : "s"} · ${DEFAULT_TITLE}`;
    }
    if (sc.totalRuns === sc.target - 1) {
      return `Match Tied · ${DEFAULT_TITLE}`;
    }
    const margin = Math.max(0, sc.target - 1 - sc.totalRuns);
    return `${teamACode} won by ${margin} run${margin === 1 ? "" : "s"} · ${DEFAULT_TITLE}`;
  }

  const scorePart = `${battingCode} ${sc.totalRuns}/${sc.wickets} (${sc.overs})`;

  // 2nd Innings active/paused chase
  if (sc.target !== null) {
    const needed = Math.max(0, sc.runsNeeded ?? sc.target - sc.totalRuns);
    return `${scorePart} · Need ${needed} · ${DEFAULT_TITLE}`;
  }

  // 1st Innings active/paused
  return `${scorePart} · ${DEFAULT_TITLE}`;
}

export function useLiveDocumentTitle(snapshot: MatchSnapshot | null): void {
  const title = formatLiveDocumentTitle(snapshot);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = title;
  }, [title]);

  useEffect(() => {
    return () => {
      if (typeof document !== "undefined") {
        document.title = DEFAULT_TITLE;
      }
    };
  }, []);
}
