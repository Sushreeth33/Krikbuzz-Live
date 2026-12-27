-- Idempotent indexes covering prediction settlement and leaderboard aggregation.
CREATE INDEX IF NOT EXISTS "idx_predictions_match_innings_over"
  ON "predictions" ("match_id", "innings", "over_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_predictions_match_user_points"
  ON "predictions" ("match_id", "user_id", "points_awarded");
