import { z } from "zod";
import { DEFAULT_INSTANCE_ID } from "@krikbuzz/shared";

export const DEV_FALLBACK_JWT_SECRET = "dev-only-change-me-krikbuzz-jwt-secret";
const KNOWN_PLACEHOLDER_SECRETS = new Set([
  DEV_FALLBACK_JWT_SECRET,
  "change-me-to-a-long-random-secret-in-production",
]);
const PLACEHOLDER_SECRET_FRAGMENTS = [
  "change-me",
  "placeholder",
  "dev-secret",
  "replace_with",
];

export function assertSafeAdminPassword(password: string): void {
  if (password.toLowerCase().includes("replace_with")) {
    throw new Error(
      'FATAL: ADMIN_PASSWORD must not contain placeholder text ("replace_with").',
    );
  }
}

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
  JWT_EXPIRES_IN: z.string().min(1).default("24h"),
  AUTO_MIGRATE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  SIGNUP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  SIGNUP_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60_000),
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
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined && value.trim() !== "") {
      cleaned[key] = value;
    }
  }

  const parsed = envSchema.parse(cleaned);
  if (parsed.NODE_ENV === "production") {
    const rawSecret = cleaned.JWT_SECRET?.trim() ?? "";
    const lowered = rawSecret.toLowerCase();
    const isPlaceholder =
      !rawSecret ||
      rawSecret.length < 24 ||
      KNOWN_PLACEHOLDER_SECRETS.has(rawSecret) ||
      PLACEHOLDER_SECRET_FRAGMENTS.some((frag) => lowered.includes(frag));
    if (isPlaceholder) {
      throw new Error(
        "FATAL: JWT_SECRET must be at least 24 characters and must not be a placeholder/default secret in production.",
      );
    }
    if (parsed.ADMIN_PASSWORD) {
      assertSafeAdminPassword(parsed.ADMIN_PASSWORD);
    }
  }
  return parsed;
}

export const env: AppEnv = parseEnv(process.env);
