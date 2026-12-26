import type { BallRecord } from "../types";

export function getBallPill(ball: BallRecord): { label: string; cls: string } {
  if (ball.isWicket) {
    return { label: "W", cls: "kb-ball kb-ball-wicket" };
  }
  if (ball.extraType === "wide") {
    return { label: `${ball.extras}Wd`, cls: "kb-ball kb-ball-extra" };
  }
  if (ball.extraType === "noball") {
    return {
      label: `${ball.runsBat + ball.extras}Nb`,
      cls: "kb-ball kb-ball-extra",
    };
  }
  if (ball.extraType === "bye") {
    return { label: `${ball.extras}B`, cls: "kb-ball kb-ball-extra" };
  }
  if (ball.extraType === "legbye") {
    return { label: `${ball.extras}Lb`, cls: "kb-ball kb-ball-extra" };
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
    ? "bg-[#1D4ED8] text-white"
    : "bg-[#DC2626] text-white";
}
