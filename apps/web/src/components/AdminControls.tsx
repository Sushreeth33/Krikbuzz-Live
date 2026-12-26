import { useState } from "react";
import type { SimulateBallOverride } from "@krikbuzz/shared";
import { ApiError } from "../api";

const PRESETS: readonly {
  label: string;
  title?: string;
  cls?: string;
  override?: SimulateBallOverride;
}[] = [
  { label: "Next Scripted" },
  { label: "0", title: "Dot ball", override: { runsBat: 0, extraType: null, isWicket: false } },
  { label: "1", title: "Single (rotates strike)", override: { runsBat: 1, extraType: null, isWicket: false } },
  { label: "2", title: "Two runs", override: { runsBat: 2, extraType: null, isWicket: false } },
  { label: "3", title: "Three runs (rotates strike)", override: { runsBat: 3, extraType: null, isWicket: false } },
  {
    label: "4",
    title: "Boundary Four",
    cls: "border-blue-300 bg-[#EFF6FF] text-[#2563A8] hover:bg-blue-100",
    override: { runsBat: 4, extraType: null, isWicket: false },
  },
  {
    label: "6",
    title: "Six",
    cls: "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
    override: { runsBat: 6, extraType: null, isWicket: false },
  },
  {
    label: "W",
    title: "Wicket (Bowled)",
    cls: "border-rose-300 bg-[#FFF1F2] text-[#B93A46] hover:bg-rose-100",
    override: {
      runsBat: 0,
      extraType: null,
      isWicket: true,
      wicketType: "bowled",
    },
  },
  {
    label: "Wd",
    title: "Wide (+1 extra)",
    cls: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
    override: { runsBat: 0, extras: 1, extraType: "wide", isWicket: false },
  },
  {
    label: "Nb",
    title: "No-ball (+1 extra)",
    cls: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
    override: { runsBat: 0, extras: 1, extraType: "noball", isWicket: false },
  },
  {
    label: "B",
    title: "Bye (+1 extra)",
    cls: "border-[#E5E7EB] bg-white text-[#0F172A] hover:bg-slate-50",
    override: { runsBat: 0, extras: 1, extraType: "bye", isWicket: false },
  },
  {
    label: "Lb",
    title: "Leg-bye (+1 extra)",
    cls: "border-[#E5E7EB] bg-white text-[#0F172A] hover:bg-slate-50",
    override: { runsBat: 0, extras: 1, extraType: "legbye", isWicket: false },
  },
];

export function AdminControls(props: {
  matchId: string;
  isOnline: boolean;
  onSimulate: (override?: SimulateBallOverride) => Promise<void>;
}) {
  const { matchId, isOnline, onSimulate } = props;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const run = async (label: string, override?: SimulateBallOverride) => {
    setBusy(true);
    setStatus(null);
    try {
      await onSimulate(override);
      setStatus(`Bowled "${label}" on ${matchId}.`);
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : "Simulation failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Admin simulator controls"
      className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-amber-800">
          Admin Scoring Pad ({matchId})
        </h2>
        {status && (
          <span className="text-[11px] font-medium text-amber-800">
            {status}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            title={p.title}
            disabled={busy || !isOnline}
            onClick={() => void run(p.label, p.override)}
            className={`min-w-9 rounded-lg border px-2.5 py-1.5 text-xs font-bold tabular-nums transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:opacity-50 ${
              p.cls ??
              "border-[#E5E7EB] bg-white text-[#0F172A] hover:bg-slate-50"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
    </section>
  );
}
