import "server-only";
import type { Tx } from "./identity.ts";

export async function activeMember(tx: Tx, authSubject: string) {
  const now = new Date();
  return tx.user.findUnique({
    where: { authSubject, status: "active", organization: { status: "active", archivedAt: null } },
    include: {
      organization: true,
      preferences: true,
      assignments: {
        where: {
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
          role: { status: "active", archivedAt: null },
        },
        include: { role: { include: { permissions: true } } },
      },
    },
  });
}
export type Member = NonNullable<Awaited<ReturnType<typeof activeMember>>>;
