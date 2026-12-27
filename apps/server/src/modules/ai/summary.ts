import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  computeScorecard,
  type BallRecord,
  type WsInningsSummaryEvent,
} from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { inningsSummaries } from "../../db/schema.js";
import type { GeminiClient } from "./gemini.js";
import {
  buildSummaryAllowedNumbers,
  verifyGeneratedNumbers,
} from "./grounding.js";

const geminiSummarySchema = z.object({
  headline: z.string().trim().min(5).max(140),
  summary: z.string().trim().min(10).max(400),
  highlights: z.array(z.string().trim().min(5).max(200)).min(1).max(3),
});

export interface InningsSummaryRecord {
  matchId: string;
  cycle: number;
  innings: number;
  headline: string;
  summary: string;
  highlights: string[];
  createdAt: string;
}

export interface InningsSummaryStore {
  getByCycleInnings(
    matchId: string,
    cycle: number,
    innings: number,
  ): Promise<InningsSummaryRecord | null>;
  saveIdempotent(input: {
    matchId: string;
    cycle: number;
    innings: number;
    headline: string;
    summary: string;
    highlights: string[];
  }): Promise<InningsSummaryRecord>;
  listForCycle(matchId: string, cycle: number): Promise<InningsSummaryRecord[]>;
}

export function createPgInningsSummaryStore(
  db: AppDatabase,
): InningsSummaryStore {
  const mapRow = (
    row: typeof inningsSummaries.$inferSelect,
  ): InningsSummaryRecord => ({
    matchId: row.matchId,
    cycle: row.cycle,
    innings: row.innings,
    headline: row.headline,
    summary: row.summary,
    highlights: Array.isArray(row.highlights)
      ? row.highlights.map((h) => String(h))
      : [],
    createdAt: row.createdAt.toISOString(),
  });

  return {
    async getByCycleInnings(matchId, cycle, innings) {
      const [row] = await db
        .select()
        .from(inningsSummaries)
        .where(
          and(
            eq(inningsSummaries.matchId, matchId),
            eq(inningsSummaries.cycle, cycle),
            eq(inningsSummaries.innings, innings),
          ),
        )
        .limit(1);
      return row ? mapRow(row) : null;
    },

    async saveIdempotent(input) {
      const [inserted] = await db
        .insert(inningsSummaries)
        .values({
          matchId: input.matchId,
          cycle: input.cycle,
          innings: input.innings,
          headline: input.headline,
          summary: input.summary,
          highlights: input.highlights,
        })
        .onConflictDoNothing({
          target: [
            inningsSummaries.matchId,
            inningsSummaries.cycle,
            inningsSummaries.innings,
          ],
        })
        .returning();

      if (inserted) {
        return mapRow(inserted);
      }

      const existing = await this.getByCycleInnings(
        input.matchId,
        input.cycle,
        input.innings,
      );
      if (!existing) {
        throw new Error("Failed to load existing innings summary");
      }
      return existing;
    },

    async listForCycle(matchId, cycle) {
      const rows = await db
        .select()
        .from(inningsSummaries)
        .where(
          and(
            eq(inningsSummaries.matchId, matchId),
            eq(inningsSummaries.cycle, cycle),
          ),
        )
        .orderBy(desc(inningsSummaries.innings));
      return rows.map(mapRow);
    },
  };
}

/**
 * Deterministically picks 3 highlight facts from the completed innings
 * (biggest over, top scorer, key wicket/bowling spell) so Gemini only
 * words the prose and never fabricates numbers.
 */
export function buildDeterministicHighlights(
  inningsBalls: readonly BallRecord[],
  options: { maxOvers: number; target: number | null; teamName: string },
): {
  headline: string;
  summary: string;
  highlights: string[];
  facts: Record<string, unknown>;
  scorecard: ReturnType<typeof computeScorecard>;
} {
  const scorecard = computeScorecard(inningsBalls, {
    maxOvers: options.maxOvers,
    target: options.target,
  });

  const topBatters = [...scorecard.batters]
    .sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)
    .slice(0, 2);
  const topBowlers = [...scorecard.bowlers]
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
    .slice(0, 2);
  const biggestOver = [...scorecard.overSummaries].sort(
    (a, b) => b.runs - a.runs,
  )[0];

  const highlights: string[] = [];
  if (topBatters[0]) {
    highlights.push(
      `${topBatters[0].name} led the charge with ${topBatters[0].runs} off ${topBatters[0].ballsFaced} balls (${topBatters[0].fours}x4, ${topBatters[0].sixes}x6).`,
    );
  }
  if (biggestOver) {
    highlights.push(
      `Biggest over: Over ${biggestOver.overNumber} yielded ${biggestOver.runs} runs.`,
    );
  }
  if (topBowlers[0]) {
    highlights.push(
      `Pick of the bowlers: ${topBowlers[0].name} finished with ${topBowlers[0].wickets}/${topBowlers[0].runsConceded} in ${topBowlers[0].overs} overs.`,
    );
  }
  while (highlights.length < 3 && scorecard.fallOfWickets.length > 0) {
    const fw = scorecard.fallOfWickets[scorecard.fallOfWickets.length - 1]!;
    highlights.push(
      `Key breakthrough: ${fw.playerOut} dismissed (${fw.wicketType ?? "out"}) at ${fw.score}/${fw.wickets}.`,
    );
    break;
  }

  const headline = `${options.teamName} finish on ${scorecard.totalRuns}/${scorecard.wickets} (${scorecard.overs} ov)`;
  const summary = `${options.teamName} posted ${scorecard.totalRuns}/${scorecard.wickets} in ${scorecard.overs} overs at ${scorecard.runRate} runs per over, hitting ${scorecard.fours} fours and ${scorecard.sixes} sixes.`;

  return {
    headline,
    summary,
    highlights: highlights.slice(0, 3),
    facts: {
      teamName: options.teamName,
      totalRuns: scorecard.totalRuns,
      wickets: scorecard.wickets,
      overs: scorecard.overs,
      runRate: scorecard.runRate,
      fours: scorecard.fours,
      sixes: scorecard.sixes,
      topBatters,
      topBowlers,
      biggestOver,
      wicketsFallen: scorecard.fallOfWickets.length,
      ...(options.target !== null ? { target: options.target } : {}),
    },
    scorecard,
  };
}

export async function generateAndPersistInningsSummary(params: {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  teamName: string;
  maxOvers: number;
  target: number | null;
  inningsBalls: readonly BallRecord[];
  store: InningsSummaryStore;
  gemini: GeminiClient;
  publishEvent: (
    matchId: string,
    event: WsInningsSummaryEvent,
  ) => Promise<void> | void;
}): Promise<InningsSummaryRecord> {
  const existing = await params.store.getByCycleInnings(
    params.matchId,
    params.cycle,
    params.innings,
  );
  if (existing) {
    return existing;
  }

  const fallback = buildDeterministicHighlights(params.inningsBalls, {
    maxOvers: params.maxOvers,
    target: params.target,
    teamName: params.teamName,
  });

  let headline = fallback.headline;
  let summary = fallback.summary;
  let highlights = fallback.highlights;

  if (params.gemini.isConfigured) {
    const res = await params.gemini.generateJson({
      timeoutMs: 4_000,
      systemInstruction:
        "You are a cricket analyst writing an innings wrap-up strictly from the verified JSON facts provided. Do NOT invent or alter any number or player name. Respond ONLY with JSON: {\"headline\": string, \"summary\": string, \"highlights\": [string, string, string]}.",
      prompt: `Write a crisp innings summary for these facts:\n${JSON.stringify(fallback.facts)}`,
    });

    if (res.ok && res.text) {
      try {
        const parsed = geminiSummarySchema.safeParse(JSON.parse(res.text));
        if (parsed.success) {
          const allowedNums = buildSummaryAllowedNumbers(
            fallback.facts,
            fallback.scorecard,
          );
          const combined = [
            parsed.data.headline,
            parsed.data.summary,
            ...parsed.data.highlights,
          ].join(" ");
          const check = verifyGeneratedNumbers(combined, allowedNums);
          if (check.valid) {
            headline = parsed.data.headline;
            summary = parsed.data.summary;
            highlights = parsed.data.highlights;
          } else {
            console.warn(
              `[ai-summary] discarding ungrounded LLM summary for ${params.matchId} c=${params.cycle} inn=${params.innings} (ungrounded: ${check.ungrounded.join(", ")})`,
            );
          }
        }
      } catch {
        // Keep deterministic template fallback.
      }
    }
  }

  const saved = await params.store.saveIdempotent({
    matchId: params.matchId,
    cycle: params.cycle,
    innings: params.innings,
    headline,
    summary,
    highlights,
  });

  await params.publishEvent(params.matchId, {
    type: "innings_summary",
    summary: saved,
  });

  return saved;
}
