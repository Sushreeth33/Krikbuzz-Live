import { useEffect, useRef, useState } from "react";
import { WS_PATH, type CommentaryTranslations } from "@krikbuzz/shared";
import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryDto,
  PredictionWindow,
  Scorecard,
  SocketStatus,
} from "../types";

export interface MatchSocketHandlers {
  onHello?: (instanceId: string, serverLastSeq: number) => void;
  onBall?: (seq: number, ball: BallRecord, scorecard?: Scorecard) => void;
  onCommentaryUpdate?: (
    ballSeq: number,
    commentary: string,
    commentarySource: "ai" | "template",
    commentaryTranslations?: CommentaryTranslations,
  ) => void;
  onChat?: (message: ChatMessageRecord) => void;
  onPredictionWindow?: (window: PredictionWindow) => void;
  onLeaderboardUpdate?: () => void;
  onInningsSummary?: (summary: InningsSummaryDto) => void;
  onResetDetected?: () => void;
}

export function useMatchSocket(params: {
  matchId: string;
  initialSeq: number;
  enabled: boolean;
  isOnline: boolean;
  handlers: MatchSocketHandlers;
}): {
  status: SocketStatus;
  instanceId: string | null;
} {
  const { matchId, initialSeq, enabled, isOnline, handlers } = params;
  const [status, setStatus] = useState<SocketStatus>(
    isOnline ? "connecting" : "offline",
  );
  const [instanceId, setInstanceId] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(initialSeq);
  const lastMatchIdRef = useRef<string>(matchId);
  const handlersRef = useRef<MatchSocketHandlers>(handlers);
  handlersRef.current = handlers;

  // Reset cursor immediately when switching matches so the old match's seq
  // is never sent for the new match.
  if (lastMatchIdRef.current !== matchId) {
    lastMatchIdRef.current = matchId;
    lastSeqRef.current = 0;
  }

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
    }
  }, [initialSeq]);

  useEffect(() => {
    lastSeqRef.current = initialSeq;
  }, [matchId]);

  useEffect(() => {
    if (!enabled) return;
    if (!isOnline) {
      setStatus("offline");
      return;
    }

    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      setStatus(attempt === 0 ? "connecting" : "reconnecting");

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const since = lastSeqRef.current;
      const wsUrl = `${protocol}//${window.location.host}${WS_PATH}?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      socket = new WebSocket(wsUrl);

      socket.addEventListener("open", () => {
        if (cancelled) return;
        attempt = 0;
        setStatus("connected");
      });

      socket.addEventListener("message", (event) => {
        if (cancelled) return;
        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = frame.type;
        if (type === "hello") {
          const inst =
            typeof frame.instanceId === "string" ? frame.instanceId : null;
          const serverLastSeq = Number(frame.lastSeq ?? 0);
          if (inst) setInstanceId(inst);
          if (Number.isFinite(serverLastSeq) && lastSeqRef.current > serverLastSeq) {
            // DB reset detected: reload snapshot from REST.
            lastSeqRef.current = serverLastSeq;
            handlersRef.current.onResetDetected?.();
          }
          handlersRef.current.onHello?.(inst ?? "unknown", serverLastSeq);
          return;
        }

        if (type === "ball") {
          const seq = Number(frame.seq);
          if (!Number.isFinite(seq) || seq <= lastSeqRef.current) {
            // Idempotent deduplication.
            return;
          }
          lastSeqRef.current = seq;
          const ball = frame.ball as BallRecord | undefined;
          const scorecard = frame.scorecard as Scorecard | undefined;
          if (ball) {
            handlersRef.current.onBall?.(seq, ball, scorecard);
          }
          return;
        }

        if (type === "commentary_update") {
          const ballSeq = Number(frame.ballSeq);
          const commentary = String(frame.commentary ?? "");
          const source = frame.commentarySource === "ai" ? "ai" : "template";
          const translations = frame.commentaryTranslations as
            | CommentaryTranslations
            | undefined;
          if (Number.isFinite(ballSeq) && commentary) {
            handlersRef.current.onCommentaryUpdate?.(
              ballSeq,
              commentary,
              source,
              translations,
            );
          }
          return;
        }

        if (type === "chat") {
          const msg = frame.message as ChatMessageRecord | undefined;
          if (msg) handlersRef.current.onChat?.(msg);
          return;
        }

        if (type === "prediction_window") {
          const cycle = Number(frame.cycle);
          const innings = frame.innings === 2 ? 2 : 1;
          const over = Number(frame.over);
          if (Number.isFinite(cycle) && Number.isFinite(over)) {
            handlersRef.current.onPredictionWindow?.({ cycle, innings, over });
          }
          return;
        }

        if (type === "leaderboard_update") {
          handlersRef.current.onLeaderboardUpdate?.();
          return;
        }

        if (type === "innings_summary") {
          const summary = frame.summary as InningsSummaryDto | undefined;
          if (summary) handlersRef.current.onInningsSummary?.(summary);
          return;
        }

        if (type === "match_reset") {
          handlersRef.current.onResetDetected?.();
        }
      });

      socket.addEventListener("close", () => {
        if (cancelled) return;
        setStatus("reconnecting");
        // Jittered exponential backoff (capped at 10s).
        const base = Math.min(10_000, 600 * Math.pow(2, attempt));
        const delay = Math.round(base * (0.7 + Math.random() * 0.6));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      });

      socket.addEventListener("error", () => {
        if (cancelled) return;
        setStatus("error");
      });
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [matchId, enabled, isOnline]);

  return { status, instanceId };
}
