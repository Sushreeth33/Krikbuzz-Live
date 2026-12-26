import { z } from "zod";
import { DEFAULT_INSTANCE_ID } from "@krikbuzz/shared";

export const DEV_FALLBACK_JWT_SECRET = "dev-only-change-me-krikbuzz-jwt-secret";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  INSTANCE_ID: z.string().min(1).default(DEFAULT_INSTANCE_ID),
  DATABASE_URL: z
    .string()
    .url()
    .default("postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz"),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(16).default(DEV_FALLBACK_JWT_SECRET),
  JWT_EXPIRES_IN: z.string().min(1).default("7d"),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  ADMIN_NAME: z.string().min(1).default("Krikbuzz Admin"),
  SIMULATOR_TICK_MS: z.coerce.number().int().positive().default(2500),
  ENABLE_SIMULATOR: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
  GEMINI_MODEL_FALLBACKS: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).default("mailto:admin@krikbuzz.local"),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv): AppEnv {
  const parsed = envSchema.parse(raw);
  if (parsed.NODE_ENV === "production") {
    const rawSecret = raw.JWT_SECRET?.trim();
    if (!rawSecret || rawSecret === DEV_FALLBACK_JWT_SECRET) {
      throw new Error(
        "FATAL: JWT_SECRET must be explicitly set to a strong non-default secret in production.",
      );
    }
  }
  return parsed;
}

export const env: AppEnv = parseEnv(process.env);
