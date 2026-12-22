import type {
  AuthUser,
  BallRecord,
  ChatMessageRecord,
  MatchRecord,
  PredictionBucket,
  PredictionWindow,
  Scorecard,
} from "@krikbuzz/shared";

export interface InningsSummaryDto {
  matchId: string;
  cycle: number;
  innings: number;
  headline: string;
  summary: string;
  highlights: string[];
  createdAt: string;
}

export interface MatchSnapshot {
  match: MatchRecord;
  cycle: number;
  lastSeq: number;
  scorecard: Scorecard;
  recentBalls: BallRecord[];
  openWindow: PredictionWindow;
  latestInningsSummary: InningsSummaryDto | null;
  inningsSummaries: InningsSummaryDto[];
}

export interface PredictionDto {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  overNumber: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  isVoid: boolean;
  createdAt: string;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  scoredCount: number;
  exactCount: number;
}

export interface AskResponseDto {
  answer: string;
  intent: string;
  source: "regex" | "gemini" | "cache";
}

export interface StoredAuth {
  token: string;
  user: AuthUser;
}

export interface CachedSnapshot {
  savedAt: string;
  snapshot: MatchSnapshot;
  instanceId: string | null;
}

export type ActiveTab = "feed" | "predict" | "chat" | "ask";

export type SocketStatus = "connecting" | "connected" | "reconnecting" | "offline" | "error";

export type {
  AuthUser,
  BallRecord,
  ChatMessageRecord,
  MatchRecord,
  PredictionBucket,
  PredictionWindow,
  Scorecard,
};
