import "server-only";
import { getDb } from "./db";
import { modules } from "./modules";
import type { Member } from "./permissions";
import { scope, visible } from "./records";

export function quoteSources(member: Member, query = "", id?: string) {
  const match = { contains: query, mode: "insensitive" as const };
  return getDb().workRecord.findMany({
    where: {
      id,
      AND: [
        visible(member, modules.quotes.sources),
        {
          OR: [
            {
              kind: "leads",
              status: {
                notIn: [
                  "won",
                  "lost",
                  "archived",
                  "cancelled",
                  "retired",
                  "void",
                ],
              },
            },
            { kind: "renewals", status: { in: ["due", "upcoming", "quoted"] } },
          ],
        },
      ],
      OR: query
        ? [
            { title: match },
            { number: match },
            { customer: { ...scope(member, "customers"), title: match } },
          ]
        : undefined,
    },
    select: { id: true, kind: true, number: true, title: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 25,
  });
}

export type QuoteSource = Awaited<ReturnType<typeof quoteSources>>[number];
