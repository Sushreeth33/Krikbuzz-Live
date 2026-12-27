-- Idempotent migration: persist AI commentary translations ({ hi, te }) on balls.
ALTER TABLE "balls" ADD COLUMN IF NOT EXISTS "translations" jsonb;
