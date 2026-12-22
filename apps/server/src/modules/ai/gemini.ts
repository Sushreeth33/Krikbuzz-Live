import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export interface GeminiJsonCallOptions {
  prompt: string;
  systemInstruction?: string;
  timeoutMs?: number;
}

export interface GeminiJsonCallResult {
  ok: boolean;
  text: string | null;
  safetyBlocked: boolean;
  reason?: string;
}

export interface GeminiClient {
  readonly isConfigured: boolean;
  generateJson(options: GeminiJsonCallOptions): Promise<GeminiJsonCallResult>;
}

const SAFETY_BLOCK_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "RECITATION",
]);

/**
 * Shared Gemini 3.5 Flash-Lite client wrapper.
 * - Uses `thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }`
 * - Never relies on custom `temperature` (ignored by gemini-3.5-flash-lite)
 * - Gracefully handles missing API key, timeouts, 503s, and provider safety blocks
 */
export function createGeminiClient(options: {
  apiKey?: string;
  model?: string;
}): GeminiClient {
  const apiKey = options.apiKey?.trim();
  const model = options.model ?? "gemini-3.5-flash-lite";
  const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

  return {
    isConfigured: Boolean(ai),

    async generateJson({
      prompt,
      systemInstruction,
      timeoutMs = 4_000,
    }): Promise<GeminiJsonCallResult> {
      if (!ai) {
        return {
          ok: false,
          text: null,
          safetyBlocked: false,
          reason: "GEMINI_API_KEY not configured",
        };
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction,
              responseMimeType: "application/json",
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.MINIMAL,
              },
              abortSignal: controller.signal,
            },
          });

          const blockReason = response.promptFeedback?.blockReason;
          if (blockReason) {
            return {
              ok: false,
              text: null,
              safetyBlocked: true,
              reason: `Prompt blocked: ${blockReason}`,
            };
          }

          const finishReason = response.candidates?.[0]?.finishReason;
          if (finishReason && SAFETY_BLOCK_FINISH_REASONS.has(finishReason)) {
            return {
              ok: false,
              text: null,
              safetyBlocked: true,
              reason: `Output blocked: ${finishReason}`,
            };
          }

          const text = response.text?.trim() ?? "";
          if (!text) {
            return {
              ok: false,
              text: null,
              safetyBlocked: false,
              reason: "Empty Gemini response",
            };
          }

          return {
            ok: true,
            text,
            safetyBlocked: false,
          };
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const lowered = message.toLowerCase();
        const looksLikeSafetyBlock =
          lowered.includes("safety") ||
          lowered.includes("prohibited") ||
          lowered.includes("blocklist");

        return {
          ok: false,
          text: null,
          safetyBlocked: looksLikeSafetyBlock,
          reason: message,
        };
      }
    },
  };
}
