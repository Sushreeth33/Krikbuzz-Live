import { eq } from "drizzle-orm";
import type { AuthUser, UserRole } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { users } from "../../db/schema.js";

export interface StoredUser extends AuthUser {
  passwordHash: string;
  createdAt: Date;
}

export interface UserStore {
  findByEmail(email: string): Promise<StoredUser | null>;
  findById?(id: string): Promise<StoredUser | null>;
  createUser(input: {
    email: string;
    passwordHash: string;
    name: string;
    role: UserRole;
  }): Promise<StoredUser>;
}

export function toPublicUser(user: StoredUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function createPgUserStore(db: AppDatabase): UserStore {
  return {
    async findByEmail(email: string): Promise<StoredUser | null> {
      const normalized = email.trim().toLowerCase();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role === "admin" ? "admin" : "fan",
        passwordHash: row.passwordHash,
        createdAt: row.createdAt,
      };
    },

    async findById(id: string): Promise<StoredUser | null> {
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role === "admin" ? "admin" : "fan",
        passwordHash: row.passwordHash,
        createdAt: row.createdAt,
      };
    },

    async createUser(input): Promise<StoredUser> {
      const normalized = input.email.trim().toLowerCase();
      const [row] = await db
        .insert(users)
        .values({
          email: normalized,
          passwordHash: input.passwordHash,
          name: input.name,
          role: input.role,
        })
        .returning();

      if (!row) {
        throw new Error("Failed to insert user");
      }

      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role === "admin" ? "admin" : "fan",
        passwordHash: row.passwordHash,
        createdAt: row.createdAt,
      };
    },
  };
}
