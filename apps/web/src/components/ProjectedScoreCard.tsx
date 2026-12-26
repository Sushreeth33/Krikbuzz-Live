import {
  computeProjectedScore,
  type AnalyticsBallInput,
} from "@krikbuzz/shared";

export function ProjectedScoreCard(props: {
  balls: readonly AnalyticsBallInput[];
  totalOvers: number;
}) {
  const { balls, totalOvers } = props;
  const projected = computeProjectedScore(balls, totalOvers);
  if (!projected) {
    return null;
  }

  return (
    <section aria-label="Projected score" className="kb-card px-3.5 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
          Projected Score
        </h2>
        <span className="text-[11px] font-semibold text-[#64748B] tabular-nums">
          {totalOvers} overs
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-[#2563A8]/20 bg-[#EFF6FF] px-3 py-2 text-center tabular-nums">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#2563A8]">
            Curr RR ({projected.currentRR.toFixed(2)})
          </p>
          <p className="mt-0.5 text-base font-extrabold text-[#0F172A]">
            {projected.atCurrentRR}
          </p>
        </div>

        {projected.benchmarks.map((b) => (
          <div
            key={b.rpo}
            className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-center tabular-nums"
          >
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
              At {b.rpo} RPO
            </p>
            <p className="mt-0.5 text-base font-extrabold text-[#0F172A]">
              {b.projected}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
