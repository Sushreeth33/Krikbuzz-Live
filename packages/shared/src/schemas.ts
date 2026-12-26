import { z } from "zod";

export const userRoleSchema = z.enum(["fan", "admin"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const matchStatusSchema = z.enum(["live", "completed"]);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const extraTypeSchema = z.enum(["wide", "noball", "bye", "legbye"]);
export type ExtraType = z.infer<typeof extraTypeSchema>;

export const commentarySourceSchema = z.enum(["ai", "template"]);
export type CommentarySource = z.infer<typeof commentarySourceSchema>;

export const predictionBucketSchema = z.enum(["0-5", "6-10", "11+"]);
export type PredictionBucket = z.infer<typeof predictionBucketSchema>;

export const signupRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

const INVALID_WIDE_WICKET_TYPES = new Set([
  "bowled",
  "lbw",
  "caught",
  "hit_wicket",
]);

const INVALID_NOBALL_WICKET_TYPES = new Set([
  "bowled",
  "lbw",
  "caught",
  "stumped",
]);

const INVALID_BYE_WICKET_TYPES = new Set([
  "bowled",
  "lbw",
  "caught",
  "stumped",
]);

export const simulateBallOverrideSchema = z
  .object({
    runsBat: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(10).optional(),
    extraType: extraTypeSchema.nullable().optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().trim().min(1).max(40).nullable().optional(),
    playerOut: z.string().trim().min(1).max(80).nullable().optional(),
    striker: z.string().trim().min(1).max(80).optional(),
    nonStriker: z.string().trim().min(1).max(80).optional(),
    bowler: z.string().trim().min(1).max(80).optional(),
    commentary: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const extraType = data.extraType ?? null;
    const runsBat = data.runsBat ?? 0;
    const isWicket = data.isWicket ?? false;
    const wicketType = data.wicketType?.trim().toLowerCase() ?? "";

    if (extraType === "wide" && runsBat > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["runsBat"],
        message: "Cannot score runs off the bat on a wide delivery.",
      });
    }
    if (
      extraType === "wide" &&
      isWicket &&
      wicketType &&
      INVALID_WIDE_WICKET_TYPES.has(wicketType)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["wicketType"],
        message: `Dismissal "${wicketType}" is invalid on a wide delivery.`,
      });
    }
    if (
      extraType === "noball" &&
      isWicket &&
      wicketType &&
      INVALID_NOBALL_WICKET_TYPES.has(wicketType)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["wicketType"],
        message: `Dismissal "${wicketType}" is invalid on a no-ball delivery.`,
      });
    }
    if ((extraType === "bye" || extraType === "legbye") && runsBat > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["runsBat"],
        message: `Cannot combine bat runs with "${extraType}".`,
      });
    }
    if (
      (extraType === "bye" || extraType === "legbye") &&
      isWicket &&
      wicketType &&
      INVALID_BYE_WICKET_TYPES.has(wicketType)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["wicketType"],
        message: `Dismissal "${wicketType}" is invalid on a "${extraType}" delivery.`,
      });
    }
  })
  .optional();
export type SimulateBallOverride = z.infer<typeof simulateBallOverrideSchema>;

export const ballRecordSchema = z.object({
  matchId: z.string(),
  cycle: z.number().int().positive(),
  seq: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  overNumber: z.number().int().positive(),
  ballInOver: z.number().int().min(0).max(6),
  isLegal: z.boolean(),
  runsBat: z.number().int().min(0).max(6),
  extras: z.number().int().min(0),
  extraType: extraTypeSchema.nullable(),
  isWicket: z.boolean(),
  wicketType: z.string().nullable(),
  playerOut: z.string().nullable(),
  striker: z.string(),
  nonStriker: z.string(),
  bowler: z.string(),
  commentary: z.string(),
  commentarySource: commentarySourceSchema,
  commentaryTranslations: z
    .object({
      hi: z.string().optional(),
      te: z.string().optional(),
    })
    .optional(),
  createdAt: z.string(),
});
export type BallRecord = z.infer<typeof ballRecordSchema>;

export const predictionWindowSchema = z.object({
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().positive(),
});
export type PredictionWindow = z.infer<typeof predictionWindowSchema>;

export const matchRecordSchema = z.object({
  id: z.string(),
  teamA: z.string(),
  teamB: z.string(),
  status: matchStatusSchema,
  cycle: z.number().int().positive(),
  currentInnings: z.union([z.literal(1), z.literal(2)]),
  currentOver: z.number().int().positive(),
  currentLegalBall: z.number().int().min(0).max(6),
  latestSeq: z.number().int().min(0),
  maxOvers: z.number().int().positive(),
  target: z.number().int().positive().nullable(),
  openCycle: z.number().int().positive(),
  openInnings: z.union([z.literal(1), z.literal(2)]),
  openOver: z.number().int().positive(),
});
export type MatchRecord = z.infer<typeof matchRecordSchema>;

export const createPredictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: predictionBucketSchema,
});
export type CreatePredictionRequest = z.infer<typeof createPredictionSchema>;

export const chatMessageRequestSchema = z.object({
  text: z.string().trim().min(1).max(400),
});
export type ChatMessageRequest = z.infer<typeof chatMessageRequestSchema>;

export const chatMessageRecordSchema = z.object({
  id: z.string().uuid(),
  matchId: z.string(),
  userId: z.string().uuid(),
  userName: z.string(),
  text: z.string(),
  createdAt: z.string(),
});
export type ChatMessageRecord = z.infer<typeof chatMessageRecordSchema>;

export const playerRoleSchema = z.enum(["Batter", "Bowler", "All-Rounder"]);
export type PlayerRole = z.infer<typeof playerRoleSchema>;

export const squadPlayerSchema = z.object({
  name: z.string(),
  role: playerRoleSchema,
  isCaptain: z.boolean().optional(),
  isKeeper: z.boolean().optional(),
});
export type SquadPlayer = z.infer<typeof squadPlayerSchema>;

export interface MatchSquads {
  teamA: SquadPlayer[];
  teamB: SquadPlayer[];
  benchA?: SquadPlayer[];
  benchB?: SquadPlayer[];
}

export interface FirstInningsScore {
  totalRuns: number;
  wickets: number;
  overs: string;
}
