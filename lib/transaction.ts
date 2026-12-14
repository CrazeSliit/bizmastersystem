import "server-only";
import type { PrismaClient } from "./generated/prisma/client.ts";
import type { Tx } from "./identity.ts";
import { setTimeout as delay } from "node:timers/promises";

// Only database work belongs here. PostgreSQL discards all writes on a serialization conflict.
export async function serial<T>(db: PrismaClient, work: (tx: Tx) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(work, { timeout: 30000, isolationLevel: "Serializable" });
    } catch (error) {
      if (attempt >= 3 || !(error instanceof Error && "code" in error && error.code === "P2034"))
        throw error;
      await delay(25 * 2 ** attempt + Math.random() * 20);
    }
  }
}
