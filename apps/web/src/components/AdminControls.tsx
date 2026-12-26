import { useState } from "react";
import type { SimulateBallOverride } from "@krikbuzz/shared";
import { ApiError } from "../api";

const PRESETS: readonly { label: string; override?: SimulateBallOverride }[] = [
  { label: "Next Scripted" },
  { label: "Dot (0)", override: { runsBat: 0, extraType: null, isWicket: false } },
  { label: "Four (4)", override: { runsBat: 4, extraType: null, isWicket: false } },
  { label: "Six (6)", override: { runsBat: 6, extraType: null, isWicket: false } },
  {
    label: "Wide",
    override: { runsBat: 0, extras: 1, extraType: "wide", isWicket: false },
  },
  {
    label: "Wicket!",
    override: {
      runsBat: 0,
      extraType: null,
      isWicket: true,
      wicketType: "bowled",
    },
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
      className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-amber-800">
          Admin Simulator Controls ({matchId})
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
            disabled={busy || !isOnline}
            onClick={() => void run(p.label, p.override)}
            className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
          >
            {p.label}
          </button>
        ))}
      </div>
    </section>
  );
}
