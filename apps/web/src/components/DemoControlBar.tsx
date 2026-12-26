export function DemoControlBar(props: {
  demoPaused: boolean;
  demoBusy: boolean;
  isOnline: boolean;
  onToggleDemo: () => void;
}) {
  const { demoPaused, demoBusy, isOnline, onToggleDemo } = props;

  return (
    <section
      aria-label="Demo simulation controls"
      className="kb-card flex items-center justify-between gap-2 px-3.5 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            demoPaused ? "bg-amber-500" : "bg-emerald-600 animate-pulse"
          }`}
        />
        <span
          className={`truncate font-semibold ${
            demoPaused ? "text-[#0F172A]" : "text-emerald-800 dark:text-emerald-300"
          }`}
        >
          {demoPaused ? "Demo Paused" : "Live Demo"}
        </span>
      </div>

      <button
        type="button"
        onClick={onToggleDemo}
        disabled={demoBusy || !isOnline}
        aria-pressed={!demoPaused}
        className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-[#2563A8] disabled:cursor-not-allowed disabled:opacity-50 ${
          demoPaused
            ? "bg-[#2563A8] text-white hover:bg-[#1E4E8C]"
            : "border border-[#E5E7EB] bg-slate-100 text-[#0F172A] hover:bg-slate-200"
        }`}
      >
        {demoBusy ? "..." : demoPaused ? "▶ Start Demo" : "⏸ Pause Demo"}
      </button>
    </section>
  );
}
