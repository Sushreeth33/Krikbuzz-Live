export * from "./schemas.js";
export * from "./cricket.js";

export const HEALTH_STATUS_OK = "ok" as const;

export const DEFAULT_INSTANCE_ID = "app-1";
export const WS_PATH = "/ws";
export const API_HEALTH_PATH = "/api/health";
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
export const WS_LIVE_BACKPRESSURE_LIMIT_BYTES = 1_024 * 1_024;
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

export type WsServerEvent =
  | WsHelloEvent
  | WsBallEvent
  | WsCommentaryUpdateEvent
  | WsMatchResetEvent
  | WsPredictionWindowEvent;
