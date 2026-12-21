import { z } from "zod";
import { DEFAULT_INSTANCE_ID } from "@krikbuzz/shared";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  INSTANCE_ID: z.string().min(1).default(DEFAULT_INSTANCE_ID),
  DATABASE_URL: z
    .string()
    .url()
    .default("postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz"),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
});

export type AppEnv = z.infer<typeof envSchema>;

export const env: AppEnv = envSchema.parse(process.env);
