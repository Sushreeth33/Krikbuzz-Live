import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("fan"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  teamA: text("team_a").notNull(),
  teamB: text("team_b").notNull(),
  status: text("status").notNull().default("live"),
  cycle: integer("cycle").notNull().default(1),
  currentInnings: integer("current_innings").notNull().default(1),
  currentOver: integer("current_over").notNull().default(1),
  currentLegalBall: integer("current_legal_ball").notNull().default(0),
  latestSeq: integer("latest_seq").notNull().default(0),
  maxOvers: integer("max_overs").notNull().default(5),
  target: integer("target"),
  openCycle: integer("open_cycle").notNull().default(1),
  openInnings: integer("open_innings").notNull().default(1),
  openOver: integer("open_over").notNull().default(1),
});

export const balls = pgTable(
  "balls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    cycle: integer("cycle").notNull(),
    seq: integer("seq").notNull(),
    innings: integer("innings").notNull(),
    overNumber: integer("over_number").notNull(),
    ballInOver: integer("ball_in_over").notNull(),
    isLegal: boolean("is_legal").notNull().default(true),
    runsBat: integer("runs_bat").notNull().default(0),
    extras: integer("extras").notNull().default(0),
    extraType: text("extra_type"),
    isWicket: boolean("is_wicket").notNull().default(false),
    wicketType: text("wicket_type"),
    playerOut: text("player_out"),
    striker: text("striker").notNull(),
    nonStriker: text("non_striker").notNull(),
    bowler: text("bowler").notNull(),
    commentary: text("commentary").notNull(),
    commentarySource: text("commentary_source").notNull().default("template"),
    translations: jsonb("translations"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("balls_match_seq_uidx").on(table.matchId, table.seq),
    index("balls_match_seq_idx").on(table.matchId, table.seq),
    index("balls_match_cycle_seq_idx").on(
      table.matchId,
      table.cycle,
      table.seq,
    ),
  ],
);

export const predictions = pgTable(
  "predictions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    cycle: integer("cycle").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    innings: integer("innings").notNull(),
    overNumber: integer("over_number").notNull(),
    bucket: text("bucket").notNull(),
    pointsAwarded: integer("points_awarded"),
    isVoid: boolean("is_void").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("predictions_unique_user_over_uidx").on(
      table.matchId,
      table.cycle,
      table.userId,
      table.innings,
      table.overNumber,
    ),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userName: text("user_name").notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("chat_messages_match_created_idx").on(
      table.matchId,
      table.createdAt,
    ),
  ],
);

export const inningsSummaries = pgTable(
  "innings_summaries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    cycle: integer("cycle").notNull(),
    innings: integer("innings").notNull(),
    headline: text("headline").notNull(),
    summary: text("summary").notNull(),
    highlights: jsonb("highlights").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("innings_summaries_match_cycle_innings_uidx").on(
      table.matchId,
      table.cycle,
      table.innings,
    ),
  ],
);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  matchId: text("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const commentaryCache = pgTable("commentary_cache", {
  inputHash: text("input_hash").primaryKey(),
  line: text("line").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
