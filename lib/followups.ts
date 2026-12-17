import "server-only";
import type { Tx } from "./identity.ts";
import type { Member } from "./member.ts";
import { can } from "./permissions.ts";
import { scope, visible } from "./records.ts";
import type { Prisma, WorkRecord } from "./generated/prisma/client.ts";

export const followupSections = [
  { key: "prospecting", label: "Prospecting", kinds: ["prospects"] },
  { key: "leads", label: "Leads", kinds: ["leads"] },
  { key: "quotations", label: "Quotations", kinds: ["quotes"] },
  { key: "payments", label: "Payments", kinds: ["orders", "invoices"] },
  { key: "other", label: "Other", kinds: ["customers", "projects", "renewals", "activities"] },
];
type Section = (typeof followupSections)[number];

export function scheduledSection(section: Section): Prisma.WorkRecordWhereInput {
  const reminder = { fields: { path: ["type"], equals: "payment reminder" } };
  // Keep the original record link for history, but show its follow-ups under Leads after conversion.
  if (section.key === "prospecting") {
    return { source: { kind: "prospects", status: { not: "converted" } }, NOT: reminder };
  }
  if (section.key === "leads") {
    return { source: { OR: [{ kind: "leads" }, { kind: "prospects", status: "converted" }] }, NOT: reminder };
  }
  const related = { source: { is: { kind: { in: section.kinds } } } };
  return section.key === "payments" ? { OR: [related, reminder] } : { ...related, NOT: reminder };
}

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
  orders: {
    confirmed: "Collect the advance and hand over to Operations",
    handed_over: "Record payments now. A reminder follows delivery if a balance remains.",
  },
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

type Owners = string | { in: string[] };

export async function openFollowups(
  db: Tx,
  member: Member,
  section: Section,
  ownerId?: Owners,
  dueAt?: { gte?: Date; lt: Date },
) {
  const [scheduled, steps] = await Promise.all([
    db.workRecord.count({
      where: {
        AND: [scope(member, "followups"), scheduledSection(section)],
        ownerId,
        dueAt,
        status: { in: ["open", "in_progress"] },
      },
    }),
    dueAt ? [] : stageSuggestions(db, member, 0, section, ownerId),
  ]);
  return {
    ...section,
    steps,
    count: scheduled + Math.min(steps.length, suggestionSize),
    more: steps.length > suggestionSize,
  };
}

async function invoiceBalances(
  db: Tx,
  organizationId: string,
  rows: Pick<WorkRecord, "kind" | "id" | "amount">[],
) {
  const invoices = rows.filter((row) => row.kind === "invoices");
  const balances = new Map<string, string>();
  if (!invoices.length) return balances;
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
    const due = amount?.minus(credited.get(id) ?? 0).minus(paid.get(id) ?? 0);
    if (due?.gt(0)) balances.set(id, due.toFixed(2));
  }
  return balances;
}

export async function stageSuggestions(
  db: Tx,
  member: Member,
  offset = 0,
  section?: Section,
  ownerId?: Owners,
) {
  if (!can(member, "followups.view")) return [];
  const kinds = (section?.kinds ?? Object.keys(steps)).filter(
    (kind) => steps[kind] && can(member, kind + ".view"),
  );
  if (!kinds.length) return [];
  const tasks = scope(member, "followups");
  const results = [];
  let skip = 0;
  let remaining = offset;
  // Read in batches so completed tasks and settled invoices don't leave gaps on a page.
  while (results.length <= suggestionSize) {
    const rows = await db.workRecord.findMany({
      where: {
        AND: [
          visible(member, kinds),
          {
            OR: kinds.map((kind) => ({
              kind,
              ...(kind === "invoices" ? { dueAt: { not: null } } : {}),
              status: { in: Object.keys(steps[kind]) },
            })),
          },
        ],
        ownerId,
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
    const pending = rows.filter((row) => row.kind === "orders" && row.status === "handed_over");
    const bills =
      pending.length && can(member, "orders.create")
        ? await db.workRecord.findMany({
            where: {
              organizationId: member.organizationId,
              kind: "invoices",
              status: "issued",
              sourceId: { in: pending.map((row) => row.id) },
              source: { is: { ownerId: member.id } },
            },
            select: { id: true, sourceId: true, kind: true, amount: true },
          })
        : [];
    const balances = await invoiceBalances(db, member.organizationId, [...rows, ...bills]);
    for (const source of rows) {
      const completed = source.children[0]?.effectiveAt;
      if (completed && completed >= (source.events[0]?.occurredAt ?? source.createdAt)) continue;
      if (source.kind === "invoices" && !balances.has(source.id)) continue;
      const waiting = source.kind === "orders" && source.status === "handed_over";
      const bill = waiting
        ? bills.find((b) => b.sourceId === source.id && b.amount?.eq(source.amount?.toString() ?? "0"))
        : undefined;
      const outstanding = bill && balances.get(bill.id);
      if (waiting && !outstanding) continue;
      if (remaining > 0) {
        remaining--;
        continue;
      }
      results.push({ ...source, outstanding, action: nextStep(source.kind, source.status) });
      if (results.length > suggestionSize) break;
    }
    if (rows.length < 50) break;
    skip += rows.length;
  }
  return results;
}
