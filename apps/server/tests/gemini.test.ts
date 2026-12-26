import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEMINI_MODEL_CHAIN,
  DAILY_QUOTA_COOLDOWN_MS,
  TRANSIENT_COOLDOWN_MS,
  buildModelChain,
  createGeminiClient,
} from "../src/modules/ai/gemini.js";

describe("Multi-Model Gemini Fallback Chain", () => {
  it("builds exact deduplicated 8-model fallback chain with GEMINI_MODEL first", () => {
    expect(DEFAULT_GEMINI_MODEL_CHAIN).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.6-flash",
      "gemini-3.8-flash-lite",
      "gemini-3.8-flash",
      "gemini-4-hydrogen",
      "gemini-2.0-flash",
      "gemini-2.5-flash",
    ]);

    expect(buildModelChain("gemini-3.6-flash")[0]).toBe("gemini-3.6-flash");
    expect(buildModelChain("gemini-3.6-flash")).toHaveLength(8);
  });

  it("falls back 3.5-flash-lite -> 3.1-flash-lite -> 3.6-flash on 429/503 and skips cooled-down models", async () => {
    let now = 1_000_000;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const calledModels: string[] = [];
    const client = createGeminiClient({
      now: () => now,
      invokeModel: async ({ model }) => {
        calledModels.push(model);
        if (model === "gemini-3.5-flash-lite") {
          const err = new Error("429 Too Many Requests: rate limit") as Error & { status: number };
          err.status = 429;
          throw err;
        }
        if (model === "gemini-3.1-flash-lite") {
          const err = new Error("503 Service Unavailable") as Error & { status: number };
          err.status = 503;
          throw err;
        }
        return { text: '{"ok":true}' };
      },
    });

    const first = await client.generateJson({ prompt: "test 1" });
    expect(first.ok).toBe(true);
    expect(first.model).toBe("gemini-3.6-flash");
    expect(calledModels).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.6-flash",
    ]);

    // Second call skips cooled-down models and hits gemini-3.6-flash directly!
    calledModels.length = 0;
    const second = await client.generateJson({ prompt: "test 2" });
    expect(second.ok).toBe(true);
    expect(calledModels).toEqual(["gemini-3.6-flash"]);

    // After transient cooldown expires, 3.5-flash-lite is eligible again.
    now += TRANSIENT_COOLDOWN_MS + 1;
    calledModels.length = 0;
    await client.generateJson({ prompt: "test 3" });
    expect(calledModels[0]).toBe("gemini-3.5-flash-lite");

    warnSpy.mockRestore();
  });

  it("uses 15-minute cooldown for RPD daily quota exhaustion and returns clean failure when all models fail", async () => {
    let now = 2_000_000;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const called: string[] = [];

    const client = createGeminiClient({
      now: () => now,
      invokeModel: async ({ model }) => {
        called.push(model);
        const err = new Error("429 daily quota RPD exceeded") as Error & { status: number };
        err.status = 429;
        throw err;
      },
    });

    const res1 = await client.generateJson({ prompt: "exhaust all" });
    expect(res1.ok).toBe(false);
    expect(called).toHaveLength(8);

    // Within 60s, models are STILL on 15-min RPD cooldown -> 0 network calls.
    called.length = 0;
    now += TRANSIENT_COOLDOWN_MS + 5_000;
    const res2 = await client.generateJson({ prompt: "still cooled down" });
    expect(res2.ok).toBe(false);
    expect(called).toHaveLength(0);

    // After 15 minutes, chain is eligible again.
    now += DAILY_QUOTA_COOLDOWN_MS;
    await client.generateJson({ prompt: "eligible again" });
    expect(called).toHaveLength(8);

    warnSpy.mockRestore();
  });
});
