import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import { eq } from "drizzle-orm";
import { assertSafeAdminPassword, env } from "../env.js";
import { closeDbPool, db } from "./index.js";
import { matches, users } from "./schema.js";
import { hashPassword } from "../modules/auth/password.js";

async function seedMatches(): Promise<void> {
  const initialMatches = [
    {
      id: "demo",
      teamA: "Mumbai Mavericks",
      teamB: "Bengaluru Strikers",
      status: "live",
      cycle: 1,
      currentInnings: 1,
      currentOver: 1,
      currentLegalBall: 0,
      latestSeq: 0,
      maxOvers: 5,
      target: null,
      openCycle: 1,
      openInnings: 1,
      openOver: 1,
    },
    {
      id: "sandbox",
      teamA: "Chennai Chargers",
      teamB: "Delhi Dynamos",
      status: "live",
      cycle: 1,
      currentInnings: 1,
      currentOver: 1,
      currentLegalBall: 0,
      latestSeq: 0,
      maxOvers: 5,
      target: null,
      openCycle: 1,
      openInnings: 1,
      openOver: 1,
    },
  ];

  for (const match of initialMatches) {
    await db
      .insert(matches)
      .values(match)
      .onConflictDoNothing({ target: matches.id });
  }
}

async function seedAdmin(): Promise<void> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    console.log(
      "[seed] ADMIN_EMAIL / ADMIN_PASSWORD not set — skipping admin account seed.",
    );
    return;
  }

  assertSafeAdminPassword(env.ADMIN_PASSWORD);

  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing.length > 0) {
    console.log(`[seed] Admin user ${email} already exists.`);
    return;
  }

  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  await db.insert(users).values({
    email,
    passwordHash,
    name: env.ADMIN_NAME,
    role: "admin",
  });
  console.log(`[seed] Seeded admin user ${email}.`);
}

async function main(): Promise<void> {
  await seedMatches();
  await seedAdmin();
  console.log("[seed] Seed completed.");
}

main()
  .catch((err) => {
    console.error("[seed] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
