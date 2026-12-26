import { desc, eq } from "drizzle-orm";
import type { ChatMessageRecord } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { chatMessages, matches } from "../../db/schema.js";

export interface ChatStore {
  matchExists?(matchId: string): Promise<boolean>;
  listRecent(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;
  insertMessage(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord>;
}

export function createPgChatStore(db: AppDatabase): ChatStore {
  return {
    async matchExists(matchId: string): Promise<boolean> {
      const [row] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      return Boolean(row);
    },

    async listRecent(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
      const rows = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.matchId, matchId))
        .orderBy(desc(chatMessages.createdAt))
        .limit(limit);

      return rows
        .reverse()
        .map((row) => ({
          id: row.id,
          matchId: row.matchId,
          userId: row.userId,
          userName: row.userName,
          text: row.text,
          createdAt: row.createdAt.toISOString(),
        }));
    },

    async insertMessage(input): Promise<ChatMessageRecord> {
      const [row] = await db
        .insert(chatMessages)
        .values({
          matchId: input.matchId,
          userId: input.userId,
          userName: input.userName,
          text: input.text,
        })
        .returning();

      if (!row) {
        throw new Error("Failed to insert chat message");
      }

      return {
        id: row.id,
        matchId: row.matchId,
        userId: row.userId,
        userName: row.userName,
        text: row.text,
        createdAt: row.createdAt.toISOString(),
      };
    },
  };
}
