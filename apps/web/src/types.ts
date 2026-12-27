import type {
  AuthUser,
  BallRecord,
  ChatMessageRecord,
  FirstInningsScore,
  MatchRecord,
  MatchSquads,
  PredictionBucket,
  PredictionWindow,
  Scorecard,
  SquadPlayer,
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
  firstInningsScore?: FirstInningsScore | null;
  recentBalls: BallRecord[];
  openWindow: PredictionWindow;
  latestInningsSummary: InningsSummaryDto | null;
  inningsSummaries: InningsSummaryDto[];
  toss?: string;
  venue?: string;
  pitchNote?: string;
  squads?: MatchSquads;
  bench?: {
    teamA: SquadPlayer[];
    teamB: SquadPlayer[];
  };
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
  source: "regex" | "gemini" | "cache" | "gemini_fallback";
  language?: "en" | "hi" | "te";
}

export interface StoredAuth {
  token: string;
  user: AuthUser;
}

export interface CachedSnapshot {
  savedAt: string;
  snapshot: MatchSnapshot;
  balls?: BallRecord[];
  instanceId: string | null;
}

export type ActiveTab =
  | "info"
  | "live"
  | "scorecard"
  | "stats"
  | "predict"
  | "chat";

export type SocketStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error";

export type {
  AuthUser,
  BallRecord,
  ChatMessageRecord,
  FirstInningsScore,
  MatchRecord,
  MatchSquads,
  PredictionBucket,
  PredictionWindow,
  Scorecard,
  SquadPlayer,
};
