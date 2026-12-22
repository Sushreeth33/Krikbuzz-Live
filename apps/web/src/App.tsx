import { useCallback, useEffect, useRef, useState } from "react";
import { computeScorecard, type SimulateBallOverride } from "@krikbuzz/shared";
import {
  askMatchApi,
  fetchChatApi,
  fetchLeaderboardApi,
  fetchMatchSnapshot,
  fetchMyPredictionsApi,
  fetchVapidPublicKeyApi,
  loadCachedSnapshot,
  loadStoredAuth,
  loginApi,
  postChatApi,
  saveCachedSnapshot,
  saveStoredAuth,
  signupApi,
  simulateBallApi,
  submitPredictionApi,
  subscribePushApi,
  unsubscribePushApi,
} from "./api";
import { useMatchSocket } from "./hooks/useMatchSocket";
import { ScoreboardHeader } from "./components/ScoreboardHeader";
import { FeedTab } from "./components/FeedTab";
import { PredictTab } from "./components/PredictTab";
import { ChatTab } from "./components/ChatTab";
import { AskTab } from "./components/AskTab";
import { AuthModal } from "./components/AuthModal";
import { AdminControls } from "./components/AdminControls";
import type {
  ActiveTab,
  BallRecord,
  ChatMessageRecord,
  InningsSummaryDto,
  LeaderboardEntryDto,
  MatchSnapshot,
  PredictionBucket,
  PredictionDto,
  StoredAuth,
} from "./types";

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return buffer;
}

export default function App() {
  const [matchId, setMatchId] = useState<string>("demo");
  const [activeTab, setActiveTab] = useState<ActiveTab>("feed");
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [latestSummary, setLatestSummary] = useState<InningsSummaryDto | null>(null);
  const [httpInstanceId, setHttpInstanceId] = useState<string | null>(null);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [viewerRank, setViewerRank] = useState<LeaderboardEntryDto | null>(null);
  const [predictLoading, setPredictLoading] = useState(false);

  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [swUpdateWaiting, setSwUpdateWaiting] = useState<ServiceWorker | null>(null);

  const [vapidEnabled, setVapidEnabled] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const lastSaveRef = useRef<number>(0);

  // Track online/offline transitions
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Register PWA Service Worker with update prompt
  useEffect(() => {
    if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        if (reg.waiting) setSwUpdateWaiting(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              setSwUpdateWaiting(worker);
            }
          });
        });
      })
      .catch(() => {
        // Ignore registration errors in unsupported environments.
      });
  }, []);

  // Fetch VAPID key for optional wicket push alerts
  useEffect(() => {
    if (!isOnline) return;
    fetchVapidPublicKeyApi()
      .then((info) => {
        setVapidEnabled(info.enabled && Boolean(info.publicKey));
        setVapidPublicKey(info.publicKey);
      })
      .catch(() => {
        setVapidEnabled(false);
      });
  }, [isOnline]);

  const loadSnapshot = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const { snapshot: snap, instanceId } = await fetchMatchSnapshot(
          matchId,
          signal,
        );
        setSnapshot(snap);
        setBalls(snap.recentBalls);
        setLatestSummary(snap.latestInningsSummary);
        setHttpInstanceId(instanceId);
        setOfflineSavedAt(new Date().toISOString());
        saveCachedSnapshot(matchId, snap, instanceId);
      } catch (err) {
        if (signal?.aborted) return;
        const cached = loadCachedSnapshot(matchId);
        if (cached) {
          setSnapshot(cached.snapshot);
          setBalls(cached.snapshot.recentBalls);
          setLatestSummary(cached.snapshot.latestInningsSummary);
          setHttpInstanceId(cached.instanceId);
          setOfflineSavedAt(cached.savedAt);
        } else {
          setError(
            err instanceof Error ? err.message : "Failed to load match snapshot.",
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [matchId],
  );

  const loadPredictionsAndLeaderboard = useCallback(async () => {
    setPredictLoading(true);
    try {
      const lb = await fetchLeaderboardApi(matchId, auth?.token);
      setLeaderboard(lb.leaderboard);
      setViewerRank(lb.viewerRank);
      if (auth?.token) {
        const mine = await fetchMyPredictionsApi(matchId, auth.token);
        setMyPredictions(mine);
      } else {
        setMyPredictions([]);
      }
    } catch {
      // Keep existing UI state on transient failure.
    } finally {
      setPredictLoading(false);
    }
  }, [matchId, auth?.token]);

  useEffect(() => {
    const controller = new AbortController();
    void loadSnapshot(controller.signal);
    if (isOnline) {
      fetchChatApi(matchId)
        .then(setChatMessages)
        .catch(() => {});
      void loadPredictionsAndLeaderboard();
    }
    return () => controller.abort();
  }, [matchId, isOnline, loadSnapshot, loadPredictionsAndLeaderboard]);

  // Persist snapshot to localStorage (throttled ~1/s) for instant offline resume.
  useEffect(() => {
    if (!snapshot) return;
    const now = Date.now();
    if (now - lastSaveRef.current < 1000) return;
    lastSaveRef.current = now;
    saveCachedSnapshot(matchId, snapshot, httpInstanceId);
  }, [matchId, snapshot, httpInstanceId]);

  const { status: socketStatus, instanceId: wsInstanceId } = useMatchSocket({
    matchId,
    initialSeq: snapshot?.lastSeq ?? 0,
    enabled: snapshot !== null,
    isOnline,
    handlers: {
      onHello: (inst) => {
        if (inst) setHttpInstanceId(inst);
      },
      onBall: (seq, ball, incomingScorecard) => {
        setBalls((prev) => {
          if (prev.some((b) => b.seq === seq)) return prev;
          const next = [...prev, ball].slice(-40);
          return next;
        });

        setSnapshot((prev) => {
          if (!prev) return prev;
          const inningsBalls =
            ball.cycle === prev.cycle && ball.innings === prev.match.currentInnings
              ? [...prev.recentBalls.filter((b) => b.seq !== seq), ball]
              : [ball];

          const nextScorecard =
            incomingScorecard ??
            computeScorecard(inningsBalls, {
              maxOvers: prev.match.maxOvers,
              target: prev.match.target,
            });

          return {
            ...prev,
            lastSeq: Math.max(prev.lastSeq, seq),
            scorecard: nextScorecard,
            recentBalls: inningsBalls.slice(-18),
            match: {
              ...prev.match,
              cycle: ball.cycle,
              currentInnings: ball.innings,
              currentOver: ball.overNumber,
              currentLegalBall: ball.ballInOver,
              latestSeq: Math.max(prev.match.latestSeq, seq),
            },
          };
        });

        // Polite ARIA announcement strictly for wickets and boundaries only.
        if (ball.isWicket) {
          setLiveAnnouncement(
            `Wicket! ${ball.playerOut ?? ball.striker} is out.`,
          );
        } else if (ball.runsBat === 6) {
          setLiveAnnouncement(`Six runs by ${ball.striker}!`);
        } else if (ball.runsBat === 4) {
          setLiveAnnouncement(`Four runs by ${ball.striker}!`);
        }
      },
      onCommentaryUpdate: (ballSeq, commentary, commentarySource) => {
        setBalls((prev) =>
          prev.map((b) =>
            b.seq === ballSeq ? { ...b, commentary, commentarySource } : b,
          ),
        );
      },
      onChat: (msg) => {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg].slice(-80);
        });
      },
      onPredictionWindow: (window) => {
        setSnapshot((prev) => (prev ? { ...prev, openWindow: window } : prev));
      },
      onLeaderboardUpdate: () => {
        void loadPredictionsAndLeaderboard();
      },
      onInningsSummary: (summary) => {
        setLatestSummary(summary);
      },
      onResetDetected: () => {
        void loadSnapshot();
      },
    },
  });

  const handleLogin = async (input: { email: string; password: string }) => {
    const session = await loginApi(input);
    setAuth(session);
    saveStoredAuth(session);
  };

  const handleSignup = async (input: {
    email: string;
    password: string;
    name: string;
  }) => {
    const session = await signupApi(input);
    setAuth(session);
    saveStoredAuth(session);
  };

  const handleLogout = () => {
    setAuth(null);
    saveStoredAuth(null);
    setMyPredictions([]);
  };

  const handleTogglePush = async () => {
    if (!auth) {
      setAuthModalOpen(true);
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    if (!vapidPublicKey) return;

    setPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing && pushSubscribed) {
        await unsubscribePushApi(auth.token, existing.endpoint);
        await existing.unsubscribe();
        setPushSubscribed(false);
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") return;

      const sub =
        existing ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        }));
      await subscribePushApi(auth.token, matchId, sub.toJSON());
      setPushSubscribed(true);
    } catch {
      // Ignore push permission/network errors gracefully.
    } finally {
      setPushBusy(false);
    }
  };

  const handleSubmitPrediction = async (body: {
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }) => {
    if (!auth) {
      setAuthModalOpen(true);
      return;
    }
    const created = await submitPredictionApi(matchId, auth.token, body);
    setMyPredictions((prev) => [created, ...prev]);
  };

  const handleSendChat = async (text: string) => {
    if (!auth) {
      setAuthModalOpen(true);
      return;
    }
    const saved = await postChatApi(matchId, auth.token, text);
    setChatMessages((prev) =>
      prev.some((m) => m.id === saved.id) ? prev : [...prev, saved].slice(-80),
    );
  };

  const handleSimulate = async (override?: SimulateBallOverride) => {
    if (!auth) return;
    await simulateBallApi(matchId, auth.token, override);
  };

  const activeInstanceId = wsInstanceId ?? httpInstanceId ?? "pending";

  const tabs: readonly { id: ActiveTab; label: string }[] = [
    { id: "feed", label: "Feed" },
    { id: "predict", label: "Predict" },
    { id: "chat", label: "Chat" },
    { id: "ask", label: "Ask" },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <ScoreboardHeader
        matchId={matchId}
        onSelectMatch={(id) => {
          setMatchId(id);
          setBalls([]);
          setChatMessages([]);
        }}
        snapshot={snapshot}
        socketStatus={socketStatus}
        isOnline={isOnline}
        offlineSavedAt={offlineSavedAt}
        user={auth?.user ?? null}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        pushSubscribed={pushSubscribed}
        pushBusy={pushBusy}
        pushEnabled={vapidEnabled}
        onTogglePush={() => void handleTogglePush()}
        liveAnnouncement={liveAnnouncement}
      />

      {swUpdateWaiting && (
        <div
          role="status"
          className="mx-auto mt-3 flex max-w-2xl items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs text-emerald-100"
        >
          <span>A new version of Krikbuzz Live is ready.</span>
          <button
            type="button"
            onClick={() => {
              swUpdateWaiting.postMessage({ type: "SKIP_WAITING" });
              window.location.reload();
            }}
            className="rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-slate-950"
          >
            Refresh
          </button>
        </div>
      )}

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-4">
        {/* Primary Navigation Tabs */}
        <nav
          aria-label="Match sections"
          className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-800 bg-slate-900/80 p-1"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={activeTab === tab.id ? "page" : undefined}
              className={`rounded-xl py-2 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                activeTab === tab.id
                  ? "bg-emerald-500 text-slate-950 shadow-sm"
                  : "text-slate-300 hover:bg-slate-800/70 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Admin Simulator Controls (visible strictly to admin role) */}
        {auth?.user.role === "admin" && (
          <AdminControls
            matchId={matchId}
            isOnline={isOnline}
            onSimulate={handleSimulate}
          />
        )}

        {activeTab === "feed" && (
          <FeedTab
            scorecard={snapshot?.scorecard ?? null}
            balls={balls}
            latestSummary={latestSummary}
            loading={loading}
            error={error}
            onRetry={() => void loadSnapshot()}
          />
        )}

        {activeTab === "predict" && (
          <PredictTab
            openWindow={snapshot?.openWindow ?? null}
            maxOvers={snapshot?.match.maxOvers ?? 5}
            user={auth?.user ?? null}
            isOnline={isOnline}
            myPredictions={myPredictions}
            leaderboard={leaderboard}
            viewerRank={viewerRank}
            loading={predictLoading}
            onRequireAuth={() => setAuthModalOpen(true)}
            onSubmitPrediction={handleSubmitPrediction}
          />
        )}

        {activeTab === "chat" && (
          <ChatTab
            messages={chatMessages}
            user={auth?.user ?? null}
            isOnline={isOnline}
            onRequireAuth={() => setAuthModalOpen(true)}
            onSend={handleSendChat}
          />
        )}

        {activeTab === "ask" && (
          <AskTab
            isOnline={isOnline}
            onAsk={(q) => askMatchApi(matchId, q)}
          />
        )}

        <footer className="pb-6 pt-2 text-center text-xs text-slate-500">
          Connected via:{" "}
          <span className="font-mono font-semibold text-slate-300">
            {activeInstanceId}
          </span>
        </footer>
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />
    </div>
  );
}
