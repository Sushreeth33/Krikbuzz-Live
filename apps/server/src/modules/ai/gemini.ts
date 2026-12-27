import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export const DEFAULT_GEMINI_MODEL_CHAIN: readonly string[] = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-2.0-flash",
  "gemini-2.5-flash",
];

export const TRANSIENT_COOLDOWN_MS = 60_000;
export const DAILY_QUOTA_COOLDOWN_MS = 15 * 60_000;
export const DEFAULT_GEMINI_TIMEOUT_MS = 8_000;

export interface GeminiJsonCallOptions {
  prompt: string;
  systemInstruction?: string;
  timeoutMs?: number;
  skipCooldownOnTimeout?: boolean;
  maxModels?: number;
}

export interface GeminiJsonCallResult {
  ok: boolean;
  text: string | null;
  safetyBlocked: boolean;
  model?: string;
  reason?: string;
}

export interface GeminiClient {
  readonly isConfigured: boolean;
  readonly modelChain: readonly string[];
  generateJson(options: GeminiJsonCallOptions): Promise<GeminiJsonCallResult>;
  generateText?(options: GeminiJsonCallOptions): Promise<GeminiJsonCallResult>;
}

const SAFETY_BLOCK_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "RECITATION",
]);

export function buildModelChain(
  primaryModel?: string,
  fallbacksEnv?: string,
): string[] {
  const customFallbacks = fallbacksEnv
    ? fallbacksEnv
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const ordered = [
    ...(primaryModel?.trim() ? [primaryModel.trim()] : []),
    ...(customFallbacks.length > 0
      ? customFallbacks
      : DEFAULT_GEMINI_MODEL_CHAIN),
  ];

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const m of ordered) {
    if (!seen.has(m)) {
      seen.add(m);
      deduped.push(m);
    }
  }
  return deduped;
}

function classifyError(err: unknown): {
  code: string;
  cooldownMs: number;
  retryable: boolean;
  safetyBlocked: boolean;
  message: string;
} {
  const message = err instanceof Error ? err.message : String(err);
  const lowered = message.toLowerCase();
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;

  const isSafety =
    lowered.includes("safety") ||
    lowered.includes("prohibited") ||
    lowered.includes("blocklist");
  if (isSafety) {
    return {
      code: "SAFETY",
      cooldownMs: 0,
      retryable: false,
      safetyBlocked: true,
      message,
    };
  }

  const isDailyQuota =
    lowered.includes("per day") ||
    lowered.includes("rpd") ||
    lowered.includes("daily quota");

  if (status === 429 || lowered.includes("429") || lowered.includes("quota") || lowered.includes("rate limit")) {
    return {
      code: "429",
      cooldownMs: isDailyQuota ? DAILY_QUOTA_COOLDOWN_MS : TRANSIENT_COOLDOWN_MS,
      retryable: true,
      safetyBlocked: false,
      message,
    };
  }

  if (status === 503 || lowered.includes("503") || lowered.includes("high demand") || lowered.includes("overloaded")) {
    return {
      code: "503",
      cooldownMs: TRANSIENT_COOLDOWN_MS,
      retryable: true,
      safetyBlocked: false,
      message,
    };
  }

  if (status === 404 || lowered.includes("404") || lowered.includes("not found")) {
    return {
      code: "404",
      cooldownMs: DAILY_QUOTA_COOLDOWN_MS,
      retryable: true,
      safetyBlocked: false,
      message,
    };
  }

  if (lowered.includes("abort") || lowered.includes("timeout")) {
    return {
      code: "timeout",
      cooldownMs: TRANSIENT_COOLDOWN_MS,
      retryable: true,
      safetyBlocked: false,
      message,
    };
  }

  return {
    code: "error",
    cooldownMs: TRANSIENT_COOLDOWN_MS,
    retryable: true,
    safetyBlocked: false,
    message,
  };
}

export type ModelInvoker = (params: {
  model: string;
  prompt: string;
  systemInstruction?: string;
  responseMimeType?: string;
  signal: AbortSignal;
}) => Promise<{
  text?: string | null;
  promptFeedback?: { blockReason?: string } | null;
  candidates?: Array<{ finishReason?: string }> | null;
}>;

/**
 * Shared multi-model Gemini client with ordered RPM/RPD fallback chain:
 * - Deduplicates `model` at the front of the 8-model fallback chain
 * - Strict per-call timeout (default 8,000 ms)
 * - In-memory per-model cooldown map on 429 / 503 / 404 / timeout
 * - Concise one-line warning on fallback without ever logging secrets
 * - Gracefully handles missing API key or full chain exhaustion
 */
export function createGeminiClient(options: {
  apiKey?: string;
  model?: string;
  fallbacks?: string;
  invokeModel?: ModelInvoker;
  now?: () => number;
}): GeminiClient {
  const apiKey = options.apiKey?.trim();
  const modelChain = buildModelChain(options.model, options.fallbacks);
  const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;
  const isConfigured = Boolean(ai || options.invokeModel);
  const nowFn = options.now ?? (() => Date.now());
  const cooldownUntil = new Map<string, number>();

  const invoker: ModelInvoker | null =
    options.invokeModel ??
    (ai
      ? async ({ model, prompt, systemInstruction, responseMimeType, signal }) => {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction,
              ...(responseMimeType ? { responseMimeType } : {}),
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.MINIMAL,
              },
              abortSignal: signal,
            },
          });
          return response;
        }
      : null);

  async function callWithFallback(
    callOptions: GeminiJsonCallOptions,
    responseMimeType?: string,
  ): Promise<GeminiJsonCallResult> {
    if (!invoker) {
      return {
        ok: false,
        text: null,
        safetyBlocked: false,
        reason: "GEMINI_API_KEY not configured",
      };
    }

    const timeoutMs = callOptions.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
    const eligibleModels = modelChain.filter((m) => {
      const until = cooldownUntil.get(m);
      if (until === undefined) return true;
      if (nowFn() >= until) {
        cooldownUntil.delete(m);
        return true;
      }
      return false;
    });
    const availableModels =
      callOptions.maxModels !== undefined && callOptions.maxModels > 0
        ? eligibleModels.slice(0, callOptions.maxModels)
        : eligibleModels;

    if (availableModels.length === 0) {
      return {
        ok: false,
        text: null,
        safetyBlocked: false,
        reason: "All Gemini models are currently on cooldown",
      };
    }

    let lastReason = "All Gemini models failed";

    for (let i = 0; i < availableModels.length; i += 1) {
      const model = availableModels[i]!;
      const nextModel = availableModels[i + 1];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await invoker({
          model,
          prompt: callOptions.prompt,
          systemInstruction: callOptions.systemInstruction,
          responseMimeType,
          signal: controller.signal,
        });

        const blockReason = response.promptFeedback?.blockReason;
        if (blockReason) {
          return {
            ok: false,
            text: null,
            safetyBlocked: true,
            model,
            reason: `Prompt blocked: ${blockReason}`,
          };
        }

        const finishReason = response.candidates?.[0]?.finishReason;
        if (finishReason && SAFETY_BLOCK_FINISH_REASONS.has(finishReason)) {
          return {
            ok: false,
            text: null,
            safetyBlocked: true,
            model,
            reason: `Output blocked: ${finishReason}`,
          };
        }

        const text = response.text?.trim() ?? "";
        if (!text) {
          lastReason = `Empty response from ${model}`;
          if (nextModel) {
            console.warn(
              `[gemini] ${model} returned empty response, falling back to ${nextModel}`,
            );
          }
          continue;
        }

        return {
          ok: true,
          text,
          safetyBlocked: false,
          model,
        };
      } catch (err) {
        const classified = classifyError(err);
        lastReason = classified.message;
        if (classified.safetyBlocked) {
          return {
            ok: false,
            text: null,
            safetyBlocked: true,
            model,
            reason: classified.message,
          };
        }
        const isTimeout = classified.code === "timeout";
        if (
          classified.cooldownMs > 0 &&
          !(isTimeout && callOptions.skipCooldownOnTimeout)
        ) {
          cooldownUntil.set(model, nowFn() + classified.cooldownMs);
        }
        if (nextModel) {
          console.warn(
            `[gemini] ${model} hit ${classified.code}, falling back to ${nextModel}`,
          );
        }
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      ok: false,
      text: null,
      safetyBlocked: false,
      reason: lastReason,
    };
  }

  return {
    isConfigured,
    modelChain,
    generateJson: (opts) => callWithFallback(opts, "application/json"),
    generateText: (opts) => callWithFallback(opts),
  };
}
