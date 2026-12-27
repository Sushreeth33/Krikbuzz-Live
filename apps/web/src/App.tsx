import { useCallback, useEffect, useRef, useState } from "react";
import { computeScorecard, type SimulateBallOverride } from "@krikbuzz/shared";
import {
  askMatchApi,
  fetchBallsSinceApi,
  fetchChatApi,
  fetchDemoStatusApi,
  fetchLeaderboardApi,
  fetchMatchSnapshot,
  fetchMyPredictionsApi,
  fetchPushStatusApi,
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
  toggleDemoApi,
  unsubscribePushApi,
} from "./api";
import { useMatchSocket } from "./hooks/useMatchSocket";
import { useLiveDocumentTitle } from "./hooks/useLiveDocumentTitle";
import { resolveInitialMatchId } from "./utils/urlMatch";
import { ScoreboardHeader } from "./components/ScoreboardHeader";
import { MatchInfoTab } from "./components/MatchInfoTab";
import { FeedTab } from "./components/FeedTab";
import { ScorecardTab } from "./components/ScorecardTab";
import { PredictTab } from "./components/PredictTab";
import { ChatTab } from "./components/ChatTab";
import { StatsTab } from "./components/StatsTab";
import { AuthModal } from "./components/AuthModal";
import { AdminControls } from "./components/AdminControls";
import { DemoControlBar } from "./components/DemoControlBar";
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

const TABS: readonly { id: ActiveTab; label: string }[] = [
  { id: "info", label: "Match Info" },
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Scorecard" },
  { id: "stats", label: "Stats" },
  { id: "predict", label: "Predictions" },
  { id: "chat", label: "Chat" },
];

export default function App() {
  const [matchId, setMatchId] = useState<string>(() =>
    typeof window !== "undefined"
      ? resolveInitialMatchId(window.location.search)
      : "demo",
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>("live");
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
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
  );

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      try {
        localStorage.setItem("krikbuzz-theme", next);
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  const lastSaveRef = useRef<number>(0);

  // Keep browser tab title synced with live match score
  useLiveDocumentTitle(snapshot);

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

  // Register PWA Service Worker with update prompt + restore existing push subscription state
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
        if ("PushManager" in window) {
          reg.pushManager
            .getSubscription()
            .then((existing) => setPushSubscribed(Boolean(existing)))
            .catch(() => {});
        }
      })
      .catch(() => {
        // Ignore registration errors in unsupported environments.
      });
  }, []);

  // Fetch VAPID key and sync demo simulation status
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
    fetchDemoStatusApi()
      .then((status) => setDemoPaused(status.manualPaused))
      .catch(() => {});
  }, [isOnline]);

  // Scoped push subscription check on load, login/logout, and match switch
  useEffect(() => {
    if (!isOnline || !auth?.token) {
      setPushSubscribed(false);
      return;
    }
    let cancelled = false;
    const syncPushState = async () => {
      try {
        let endpoint: string | undefined;
        if ("serviceWorker" in navigator && "PushManager" in window) {
          const reg = await navigator.serviceWorker.ready;
          const existing = await reg.pushManager.getSubscription();
          endpoint = existing?.endpoint;
        }
        const status = await fetchPushStatusApi(auth.token, matchId, endpoint);
        if (!cancelled) setPushSubscribed(status.subscribed);
      } catch {
        // Ignore transient status lookup errors.
      }
    };
    void syncPushState();
    return () => {
      cancelled = true;
    };
  }, [isOnline, auth?.token, matchId]);

  const loadSnapshot = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const { snapshot: snap, instanceId } = await fetchMatchSnapshot(
          matchId,
          signal,
        );

        // Hydrate full current cycle (both 1st and 2nd innings, ~60–75 balls for T5)
        // using existing paged /balls endpoint without altering any API contract.
        let hydratedBalls = snap.recentBalls;
        if (snap.lastSeq > 0) {
          try {
            const hydrateSince = Math.max(0, snap.lastSeq - 100);
            const recentHistory = await fetchBallsSinceApi(
              matchId,
              hydrateSince,
              1000,
              signal,
            );
            const cycleHistory = recentHistory.filter(
              (b) => b.cycle === snap.cycle,
            );
            if (cycleHistory.length > 0) {
              const merged = new Map<number, BallRecord>();
              for (const b of cycleHistory) merged.set(b.seq, b);
              for (const b of snap.recentBalls) merged.set(b.seq, b);
              hydratedBalls = Array.from(merged.values()).sort(
                (a, b) => a.seq - b.seq,
              );
            }
          } catch {
            // Fall back to snapshot.recentBalls on transient failure.
          }
        }

        setSnapshot(snap);
        setBalls(hydratedBalls);
        setLatestSummary(snap.latestInningsSummary);
        setHttpInstanceId(instanceId);
        setOfflineSavedAt(new Date().toISOString());
        saveCachedSnapshot(matchId, snap, instanceId, hydratedBalls);
      } catch (err) {
        if (signal?.aborted) return;
        const cached = loadCachedSnapshot(matchId);
        if (cached) {
          setSnapshot(cached.snapshot);
          setBalls(cached.balls ?? cached.snapshot.recentBalls);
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
    saveCachedSnapshot(matchId, snapshot, httpInstanceId, balls);
  }, [matchId, snapshot, httpInstanceId, balls]);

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
          return [...prev, ball].slice(-120);
        });

        setSnapshot((prev) => {
          if (!prev) return prev;
          const sameInnings =
            ball.cycle === prev.cycle &&
            ball.innings === prev.match.currentInnings;

          const inningsBalls = sameInnings
            ? [...prev.recentBalls.filter((b) => b.seq !== seq), ball]
            : [ball];

          const nextFirstInningsScore =
            ball.innings === 2 &&
            ball.cycle === prev.cycle &&
            prev.match.currentInnings === 1
              ? {
                  totalRuns: prev.scorecard.totalRuns,
                  wickets: prev.scorecard.wickets,
                  overs: prev.scorecard.overs,
                }
              : ball.innings === 1 && ball.cycle !== prev.cycle
                ? null
                : prev.firstInningsScore ?? null;

          const nextScorecard =
            incomingScorecard ??
            computeScorecard(inningsBalls, {
              maxOvers: prev.match.maxOvers,
              target: prev.match.target,
            });

          return {
            ...prev,
            cycle: ball.cycle,
            lastSeq: Math.max(prev.lastSeq, seq),
            scorecard: nextScorecard,
            firstInningsScore: nextFirstInningsScore,
            recentBalls: inningsBalls,
            match: {
              ...prev.match,
              cycle: ball.cycle,
              currentInnings: ball.innings,
              currentOver: ball.overNumber,
              currentLegalBall: ball.ballInOver,
              latestSeq: Math.max(prev.match.latestSeq, seq),
              target: nextScorecard.target,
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
      onCommentaryUpdate: (
        ballSeq,
        commentary,
        commentarySource,
        commentaryTranslations,
      ) => {
        setBalls((prev) =>
          prev.map((b) =>
            b.seq === ballSeq
              ? {
                  ...b,
                  commentary,
                  commentarySource,
                  ...(commentaryTranslations ? { commentaryTranslations } : {}),
                }
              : b,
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

  const handleToggleDemo = async () => {
    if (!auth || auth.user.role !== "admin") return;
    setDemoBusy(true);
    setDemoError(null);
    try {
      const next = await toggleDemoApi(auth.token);
      setDemoPaused(next.manualPaused);
    } catch (err) {
      setDemoError(
        err instanceof Error ? err.message : "Could not toggle demo simulation.",
      );
    } finally {
      setDemoBusy(false);
    }
  };

  const activeInstanceId = wsInstanceId ?? httpInstanceId ?? "pending";
  const latestBall: BallRecord | null = (() => {
    const pool = snapshot
      ? balls.filter(
          (b) =>
            b.cycle === snapshot.match.cycle &&
            b.innings === snapshot.match.currentInnings,
        )
      : balls;
    if (pool.length === 0) return null;
    return pool.reduce((best, b) => (b.seq > best.seq ? b : best));
  })();

  return (
    <div className="min-h-screen bg-[#F3F4F6] text-[#0F172A]">
      <ScoreboardHeader
        matchId={matchId}
        onSelectMatch={(id) => {
          if (id === matchId) return;
          setMatchId(id);
          setSnapshot(null);
          setLatestSummary(null);
          setBalls([]);
          setChatMessages([]);
          setError(null);
          setLoading(true);
        }}
        snapshot={snapshot}
        socketStatus={socketStatus}
        instanceId={activeInstanceId}
        isOnline={isOnline}
        offlineSavedAt={offlineSavedAt}
        user={auth?.user ?? null}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        pushSubscribed={pushSubscribed}
        pushBusy={pushBusy}
        pushEnabled={vapidEnabled}
        onTogglePush={() => void handleTogglePush()}
        demoPaused={demoPaused}
        liveAnnouncement={liveAnnouncement}
        latestBall={latestBall}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Sticky 6-Tab Navigation Bar */}
      <nav
        aria-label="Match sections"
        className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-white/95 shadow-xs backdrop-blur-sm"
      >
        <div className="kb-no-scrollbar mx-auto flex max-w-6xl overflow-x-auto px-2 sm:px-4 lg:px-6">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={active ? "page" : undefined}
                className={`relative shrink-0 whitespace-nowrap px-3.5 py-3 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#2563A8] sm:px-4 sm:text-[13px] ${
                  active
                    ? "text-[#2563A8]"
                    : "text-[#64748B] hover:text-[#0F172A]"
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-t-full bg-[#2563A8]" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {demoError && (
        <div
          role="alert"
          className="mx-auto mt-3 flex max-w-6xl items-center justify-between gap-2 rounded-xl border border-rose-200 bg-[#FFF1F2] px-4 py-2 text-xs font-medium text-[#B93A46] lg:px-6"
        >
          <span>{demoError}</span>
          <button
            type="button"
            onClick={() => setDemoError(null)}
            className="font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {swUpdateWaiting && (
        <div
          role="status"
          className="mx-auto mt-3 flex max-w-6xl items-center justify-between gap-2 rounded-xl border border-[#2563A8]/30 bg-[#EFF6FF] px-4 py-2 text-xs font-medium text-[#1E4E8C] lg:px-6"
        >
          <span>A new version of Krikbuzz Live is ready.</span>
          <button
            type="button"
            onClick={() => {
              swUpdateWaiting.postMessage({ type: "SKIP_WAITING" });
              window.location.reload();
            }}
            className="rounded-lg bg-[#2563A8] px-2.5 py-1 font-bold text-white hover:bg-[#1E4E8C]"
          >
            Refresh
          </button>
        </div>
      )}

      <main className="mx-auto max-w-6xl space-y-4 px-4 py-4 lg:px-6 lg:py-5">
        {activeTab === "info" && (
          <MatchInfoTab snapshot={snapshot} loading={loading} />
        )}

        {activeTab === "live" && (
          <FeedTab
            snapshot={snapshot}
            scorecard={snapshot?.scorecard ?? null}
            balls={balls}
            latestSummary={latestSummary}
            loading={loading}
            error={error}
            onRetry={() => void loadSnapshot()}
            topControl={
              auth?.user.role === "admin" ? (
                <>
                  <DemoControlBar
                    demoPaused={demoPaused}
                    demoBusy={demoBusy}
                    isOnline={isOnline}
                    onToggleDemo={() => void handleToggleDemo()}
                  />
                  <AdminControls
                    matchId={matchId}
                    isOnline={isOnline}
                    onSimulate={handleSimulate}
                  />
                </>
              ) : demoPaused ? (
                <div
                  role="status"
                  className="kb-card flex items-center gap-2 border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-300"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                  <span>Match paused by admin</span>
                </div>
              ) : undefined
            }
          />
        )}

        {activeTab === "scorecard" && (
          <ScorecardTab
            snapshot={snapshot}
            balls={balls}
            loading={loading}
          />
        )}

        {activeTab === "stats" && (
          <StatsTab
            snapshot={snapshot}
            balls={balls}
            isOnline={isOnline}
            onAsk={(q) => askMatchApi(matchId, q)}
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

        <footer className="pb-6 pt-2 text-center text-xs text-[#64748B]">
          Connected via:{" "}
          <span className="font-mono font-semibold text-[#0F172A]">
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
