export * from "./schemas.js";
export * from "./cricket.js";
export * from "./analytics.js";
export * from "./commentary.js";

export const HEALTH_STATUS_OK = "ok" as const;

export const DEFAULT_INSTANCE_ID = "app-1";
export const WS_PATH = "/ws";
export const API_HEALTH_PATH = "/api/health";
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
export const WS_LIVE_BACKPRESSURE_LIMIT_BYTES = 1_024 * 1_024;
export const WS_RING_SIZE = 1_000;
export const WS_REPLAY_PAGE_SIZE = 100;
export const WS_RECONCILE_INTERVAL_MS = 4_000;
export const LEADER_LOCK_ID = 73_910_001;
export const LEADER_RETRY_INTERVAL_MS = 3_000;

export interface HealthResponse {
  status: typeof HEALTH_STATUS_OK;
}

/**
 * WebSocket event sequence invariant:
 * Only `type: "ball"` frames may carry a top-level `seq`.
 * All other frames use `lastSeq`, `ballSeq`, or no sequence field.
 */
export interface WsHelloEvent {
  type: "hello";
  instanceId: string;
  lastSeq: number;
}

export interface WsBallEvent {
  type: "ball";
  seq: number;
  [key: string]: unknown;
}

export interface WsCommentaryUpdateEvent {
  type: "commentary_update";
  ballSeq: number;
  commentary: string;
  commentarySource: "ai" | "template";
  commentaryTranslations?: {
    hi?: string;
    te?: string;
  };
}

export interface WsMatchResetEvent {
  type: "match_reset";
  lastSeq: number;
  cycle?: number;
  innings?: number;
}

export interface WsPredictionWindowEvent {
  type: "prediction_window";
  cycle: number;
  innings: 1 | 2;
  over: number;
}

export interface WsChatEvent {
  type: "chat";
  message: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  };
}

export interface WsLeaderboardUpdateEvent {
  type: "leaderboard_update";
  matchId: string;
  settledOver?: {
    cycle: number;
    innings: number;
    overNumber: number;
    actualRuns: number;
    bucket: string;
    partial: boolean;
  };
}

export interface WsInningsSummaryEvent {
  type: "innings_summary";
  summary: {
    matchId: string;
    cycle: number;
    innings: number;
    headline: string;
    summary: string;
    highlights: unknown[];
    createdAt: string;
  };
}

export type WsServerEvent =
  | WsHelloEvent
  | WsBallEvent
  | WsCommentaryUpdateEvent
  | WsMatchResetEvent
  | WsPredictionWindowEvent
  | WsChatEvent
  | WsLeaderboardUpdateEvent
  | WsInningsSummaryEvent;

/**
 * Enforces the WebSocket frame sequence invariant:
 * only `type: "ball"` frames may contain a top-level `seq` field.
 */
export function enforceWsFrameInvariant<T extends { type: string } & Record<string, unknown>>(
  event: T,
): T {
  if (event.type === "ball") {
    return event;
  }
  if (!("seq" in event)) {
    return event;
  }
  const clone = { ...event };
  delete clone.seq;
  return clone;
}
