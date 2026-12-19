import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.ts";

const server = globalThis as typeof globalThis & { prisma?: PrismaClient };

export function getDb(): PrismaClient {
  if (server.prisma) return server.prisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");

  const schema = new URL(connectionString).searchParams.get("schema") ?? "public";
  const adapter = new PrismaPg(
    {
      connectionString,
      enableChannelBinding: true,
      // Prisma can submit multiple relation reads on a single transaction connection.
      pipeline: true,
      connectionTimeoutMillis: 15_000,
    },
    { schema },
  );
  server.prisma = new PrismaClient({ adapter });
  return server.prisma;
}
