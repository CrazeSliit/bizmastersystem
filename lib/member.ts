import "server-only";
import type { Tx } from "./identity.ts";

export const temporaryAdminEmail = "temp-admin@example.invalid";

export function currentGrant(now = new Date()) {
  return { effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] };
}

export function memberWhere(authSubject: string, now = new Date()) {
  return {
    authSubject,
    status: "active" as const,
    organization: { status: "active" as const, archivedAt: null },
    OR: [
      { normalizedEmail: { not: temporaryAdminEmail } },
      {
        assignments: {
          some: {
            effectiveFrom: { lte: now },
            effectiveTo: { gt: now },
            role: {
              name: "System administrator",
              isSystem: true,
              status: "active" as const,
              archivedAt: null,
            },
          },
        },
      },
    ],
  };
}

export async function activeMember(tx: Tx, authSubject: string) {
  const now = new Date();
  return tx.user.findUnique({
    where: memberWhere(authSubject, now),
    include: {
      organization: true,
      preferences: true,
      assignments: {
        where: {
          ...currentGrant(now),
          role: { status: "active", archivedAt: null },
        },
        include: { role: { include: { permissions: true } } },
      },
    },
  });
}
export type Member = NonNullable<Awaited<ReturnType<typeof activeMember>>>;
