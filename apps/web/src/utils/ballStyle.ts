import type { BallRecord } from "../types";

export function getBallPill(ball: BallRecord): { label: string; cls: string } {
  if (ball.isWicket) {
    return { label: "W", cls: "kb-ball kb-ball-wicket" };
  }
  if (ball.extraType === "wide") {
    const label = ball.extras > 1 ? `${ball.extras}Wd` : "Wd";
    return {
      label,
      cls: `kb-ball kb-ball-extra whitespace-nowrap${label.length >= 3 ? " text-[10px]!" : ""}`,
    };
  }
  if (ball.extraType === "noball") {
    const label =
      ball.runsBat > 0
        ? `Nb+${ball.runsBat}`
        : ball.extras > 1
          ? `${ball.extras}Nb`
          : "Nb";
    return {
      label,
      cls: `kb-ball kb-ball-extra whitespace-nowrap${label.length >= 3 ? " text-[10px]!" : ""}`,
    };
  }
  if (ball.extraType === "bye") {
    const label = ball.extras > 0 ? `${ball.extras}B` : "B";
    return {
      label,
      cls: `kb-ball kb-ball-run whitespace-nowrap${label.length >= 3 ? " text-[10px]!" : ""}`,
    };
  }
  if (ball.extraType === "legbye") {
    const label = ball.extras > 0 ? `${ball.extras}LB` : "LB";
    return {
      label,
      cls: `kb-ball kb-ball-run whitespace-nowrap${label.length >= 3 ? " text-[10px]!" : ""}`,
    };
  }
  if (ball.runsBat === 6) {
    return { label: "6", cls: "kb-ball kb-ball-six" };
  }
  if (ball.runsBat === 4) {
    return { label: "4", cls: "kb-ball kb-ball-four" };
  }
  if (ball.runsBat === 0) {
    return { label: "0", cls: "kb-ball kb-ball-dot" };
  }
  return { label: String(ball.runsBat), cls: "kb-ball kb-ball-run" };
}

export function getTeamShortCode(teamName: string): string {
  const words = teamName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }
  return teamName.slice(0, 3).toUpperCase();
}

export function getTeamMonogramClass(side: "a" | "b"): string {
  return side === "a"
    ? "bg-[#2563A8] text-white"
    : "bg-[#B93A46] text-white";
}
