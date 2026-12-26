import { useEffect, useRef } from "react";
import {
  groupBallsByOver,
  type AnalyticsBallInput,
  type GroupedOverBall,
} from "@krikbuzz/shared";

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

export function OverByOverStrip(props: {
  balls: readonly AnalyticsBallInput[];
  innings: 1 | 2;
  currentBowler: string | null;
}) {
  const { balls, innings, currentBowler } = props;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const overs = groupBallsByOver(balls, innings);
  const lastSeq = balls.length > 0 ? balls[balls.length - 1]?.seq ?? balls.length : 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [lastSeq, innings]);

  return (
    <section aria-label="Over by over deliveries" className="kb-card p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
          Over by Over
        </h2>
        {currentBowler && (
          <span className="text-xs text-[#64748B]">
            Bowling:{" "}
            <span className="font-semibold text-[#0F172A]">{currentBowler}</span>
          </span>
        )}
      </div>

      {overs.length === 0 ? (
        <p className="text-xs text-[#64748B]">
          Waiting for the first ball to be bowled...
        </p>
      ) : (
        <div
          ref={scrollRef}
          className="kb-no-scrollbar flex items-stretch gap-3 overflow-x-auto pb-1"
        >
          {overs.map((over, idx) => {
            const isLast = idx === overs.length - 1;
            return (
              <div
                key={over.overNumber}
                className={`flex shrink-0 flex-col gap-1.5 ${
                  isLast ? "pr-1" : "border-r border-slate-200 pr-3"
                }`}
              >
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  <span>Over {over.overNumber}</span>
                  {over.isComplete && (
                    <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-extrabold text-[#0F172A] tabular-nums">
                      = {over.runsInOver}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {over.balls.map((b, bi) => (
                    <span
                      key={b.seq ?? `${over.overNumber}-${bi}`}
                      title={`Over ${over.overNumber - 1}.${b.ballInOver}`}
                      className={`${pillClassForGroupedBall(b)} h-7! min-w-7! px-1.5!`}
                    >
                      {b.label}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
