import "server-only";
import type { Tx } from "./identity.ts";
import type { Member } from "./member.ts";
import { can } from "./permissions.ts";
import { scope, visible } from "./records.ts";
import type { WorkRecord } from "./generated/prisma/client.ts";

const steps: Record<string, Record<string, string>> = {
  prospects: { new: "Make first contact", contacted: "Check interest and qualify" },
  leads: {
    qualified: "Arrange a discovery call",
    discovery: "Confirm requirements",
    proposal: "Review the proposal with the customer",
    negotiation: "Confirm pricing and next steps",
  },
  quotes: {
    draft: "Share the quote with the customer",
    pending_approval: "Confirm the customer’s decision",
    approved: "Share the quote with the customer",
    sent: "Ask for the customer’s decision",
    rejected: "Review feedback before revising",
  },
  orders: { confirmed: "Collect the advance and hand over to Operations" },
  invoices: { issued: "Follow up on the outstanding balance" },
  projects: {
    pending: "Confirm the project start",
    active: "Check project progress",
    on_hold: "Resolve the blocker",
    awaiting_acceptance: "Request customer sign-off",
  },
  renewals: {
    upcoming: "Discuss renewal options",
    due: "Confirm the renewal decision",
    quoted: "Check the renewal quote",
    accepted: "Arrange renewal activation",
    awaiting_activation: "Confirm activation",
  },
};

export function nextStep(kind: string, status: string) {
  return steps[kind]?.[status];
}

export const suggestionSize = 8;

async function settledInvoices(
  db: Tx,
  organizationId: string,
  rows: Pick<WorkRecord, "kind" | "id" | "amount">[],
) {
  const invoices = rows.filter((row) => row.kind === "invoices");
  const settled = new Set<string>();
  if (!invoices.length) return settled;
  const ids = invoices.map((row) => row.id);
  const where = { organizationId, effectiveAt: { lte: new Date() } };
  const credits = await db.workRecord.groupBy({
    by: ["sourceId"],
    where: { ...where, kind: "credit-notes", status: "issued", sourceId: { in: ids } },
    _sum: { amount: true },
  });
  const payments = await db.allocationEvent.groupBy({
    by: ["invoiceId"],
    where: { ...where, invoiceId: { in: ids } },
    _sum: { amount: true },
  });
  const credited = new Map(credits.map((row) => [row.sourceId, row._sum.amount]));
  const paid = new Map(payments.map((row) => [row.invoiceId, row._sum.amount]));
  for (const { id, amount } of invoices) {
    if (
      !amount ||
      amount
        .minus(credited.get(id) ?? 0)
        .minus(paid.get(id) ?? 0)
        .lte(0)
    )
      settled.add(id);
  }
  return settled;
}

export async function stageSuggestions(db: Tx, member: Member, offset = 0) {
  if (!can(member, "followups.view")) return [];
  const tasks = scope(member, "followups");
  const results = [];
  let skip = 0;
  let remaining = offset;
  // Read in batches so completed tasks and settled invoices don't leave gaps on a page.
  while (results.length <= suggestionSize) {
    const rows = await db.workRecord.findMany({
      where: {
        AND: [
          visible(member, Object.keys(steps)),
          {
            OR: Object.entries(steps).map(([kind, actions]) => ({
              kind,
              ...(kind === "invoices" ? { dueAt: { not: null } } : {}),
              status: { in: Object.keys(actions) },
            })),
          },
        ],
        children: { none: { ...tasks, status: { in: ["open", "in_progress"] } } },
      },
      select: {
        id: true,
        kind: true,
        number: true,
        title: true,
        status: true,
        amount: true,
        createdAt: true,
        dueAt: true,
        owner: { select: { displayName: true } },
        events: {
          where: {
            OR: [
              { fromStatus: null },
              { NOT: { fromStatus: { equals: db.recordEvent.fields.toStatus } } },
            ],
          },
          orderBy: { version: "desc" },
          take: 1,
          select: { occurredAt: true },
        },
        children: {
          where: { ...tasks, status: "completed" },
          orderBy: { effectiveAt: "desc" },
          take: 1,
          select: { effectiveAt: true },
        },
      },
      orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
      skip,
      take: 50,
    });
    const settled = await settledInvoices(db, member.organizationId, rows);
    for (const source of rows) {
      const completed = source.children[0]?.effectiveAt;
      if (completed && completed >= (source.events[0]?.occurredAt ?? source.createdAt)) continue;
      if (settled.has(source.id)) continue;
      if (remaining > 0) {
        remaining--;
        continue;
      }
      results.push({ ...source, action: nextStep(source.kind, source.status) });
      if (results.length > suggestionSize) break;
    }
    if (rows.length < 50) break;
    skip += rows.length;
  }
  return results;
}
