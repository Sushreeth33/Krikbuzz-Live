import { useEffect, useState } from "react";
import {
  API_HEALTH_PATH,
  WS_PATH,
  type HealthResponse,
  type WsHelloEvent,
} from "@krikbuzz/shared";

type ConnectionState = "connecting" | "connected" | "error";

export default function App() {
  const [apiStatus, setApiStatus] = useState<ConnectionState>("connecting");
  const [apiMessage, setApiMessage] = useState<string>("Checking...");
  const [apiInstanceId, setApiInstanceId] = useState<string | null>(null);

  const [wsStatus, setWsStatus] = useState<ConnectionState>("connecting");
  const [wsInstanceId, setWsInstanceId] = useState<string | null>(null);
  const [lastSeq, setLastSeq] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const res = await fetch(API_HEALTH_PATH, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as HealthResponse;
        setApiStatus(data.status === "ok" ? "connected" : "error");
        setApiMessage(data.status);
        setApiInstanceId(res.headers.get("x-instance-id"));
      } catch (err) {
        if (controller.signal.aborted) return;
        setApiStatus("error");
        setApiMessage(err instanceof Error ? err.message : "Failed");
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}${WS_PATH}`;
    const socket = new WebSocket(wsUrl);

    socket.addEventListener("open", () => {
      setWsStatus("connected");
    });

    socket.addEventListener("message", (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as WsHelloEvent;
        if (payload.type === "hello") {
          setWsInstanceId(payload.instanceId);
          setLastSeq(payload.lastSeq);
        }
      } catch {
        setWsStatus("error");
      }
    });

    socket.addEventListener("error", () => {
      setWsStatus("error");
    });

    socket.addEventListener("close", () => {
      setWsStatus((prev) => (prev === "error" ? "error" : "connecting"));
    });

    return () => socket.close();
  }, []);

  const badgeClass = (state: ConnectionState) => {
    if (state === "connected") {
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    }
    if (state === "error") {
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    }
    return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  };

  const activeInstanceId = wsInstanceId ?? apiInstanceId ?? "pending";

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100">
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <header className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
            Milestone 1 · Walking Skeleton
          </p>
          <h1 className="text-2xl font-bold tracking-tight">Krikbuzz Live</h1>
          <p className="text-sm text-slate-400">
            Single-origin REST &amp; native WebSocket connectivity check.
          </p>
        </header>

        <section
          aria-label="Service status"
          className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-slate-200">API Status</h2>
              <p className="text-xs text-slate-400">
                GET {API_HEALTH_PATH} · {apiMessage}
              </p>
            </div>
            <span
              className={`rounded-full border px-2.5 py-1 text-xs font-semibold capitalize ${badgeClass(apiStatus)}`}
            >
              {apiStatus}
            </span>
          </div>

          <hr className="border-slate-800" />

          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-slate-200">
                WebSocket Status
              </h2>
              <p className="text-xs text-slate-400">
                {WS_PATH} · lastSeq: {lastSeq ?? "—"}
              </p>
            </div>
            <span
              className={`rounded-full border px-2.5 py-1 text-xs font-semibold capitalize ${badgeClass(wsStatus)}`}
            >
              {wsStatus}
            </span>
          </div>
        </section>

        <footer className="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-center text-xs text-slate-400">
          Connected via:{" "}
          <span className="font-mono font-semibold text-slate-200">
            {activeInstanceId}
          </span>
        </footer>
      </div>
    </main>
  );
}
