import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { getDb } from "./db";
import { Amount, money } from "./pricing";
import { scope, localTime } from "./records";
import { can, type Member } from "./access";
import { isSalesperson } from "./permissions";
import { recordPath } from "./modules";
import type { Prisma } from "./generated/prisma/client";

export const periods = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  last7: "Last 7 days",
  month: "This month",
  previousMonth: "Last month",
  last30: "Last 30 days",
  quarter: "This quarter",
  year: "This year",
};
export function dateRange(timezone: string, key: string, from?: string, to?: string) {
  const today = Temporal.Now.plainDateISO(timezone);
  const first = today.with({ day: 1 });
  let start = first;
  let end = today;
  let error = "";
  switch (key) {
    case "today":
      start = today;
      break;
    case "yesterday":
      start = end = today.subtract({ days: 1 });
      break;
    case "week":
      start = today.subtract({ days: today.dayOfWeek - 1 });
      break;
    case "last7":
      start = today.subtract({ days: 6 });
      break;
    case "last30":
      start = today.subtract({ days: 29 });
      break;
    case "previousMonth":
      start = first.subtract({ months: 1 });
      end = first.subtract({ days: 1 });
      break;
    case "quarter":
      start = first.with({ month: 1 + 3 * Math.floor((first.month - 1) / 3) });
      break;
    case "year":
      start = first.with({ month: 1 });
      break;
    case "custom":
      try {
        const valid = /^[1-9]\d{3}-\d{2}-\d{2}$/;
        if (!from || !to || !valid.test(from) || !valid.test(to) || from > to)
          throw new RangeError();
        const dates = [Temporal.PlainDate.from(from), Temporal.PlainDate.from(to)];
        [start, end] = dates;
      } catch {
        error = "Choose a valid start and end date. Showing this month instead.";
      }
  }
  return {
    start: start.toString(),
    end: end.toString(),
    error,
    window: {
      gte: localTime(start.toString(), timezone),
      lt: localTime(end.add({ days: 1 }).toString(), timezone),
    },
  };
}

type SalesOwners = string | { in: string[] };

export function directProposals(member: Member) {
  return {
    ...scope(member, "quotes"),
    sourceId: null,
    fields: { path: ["salesChannel"], equals: "direct" },
  };
}

// A direct order skips the prospect and lead records. Count it once at booking,
// independently of the proposal date and the number of receipts or order lines.
export async function directSaleCounts(
  member: Member,
  window?: Prisma.WorkRecordWhereInput["effectiveAt"],
  ownerId?: SalesOwners,
  search?: string,
) {
  const q = search?.trim().slice(0, 128);
  const rows = await getDb().workRecord.groupBy({
    by: ["ownerId"],
    where: {
      ...scope(member, "orders"),
      ownerId,
      effectiveAt: window ?? { not: null },
      status: { in: ["confirmed", "handed_over", "completed"] },
      source: { ...directProposals(member), status: "accepted" },
      AND: q ? [{
        OR: [
          { title: { contains: q, mode: "insensitive" } },
          { number: { contains: q, mode: "insensitive" } },
          { fields: { path: ["customer"], string_contains: q, mode: "insensitive" } },
        ],
      }] : undefined,
    },
    _count: true,
  });
  const total = rows.reduce((sum, row) => sum + row._count, 0);
  const bySeller = new Map(rows.map(row => [row.ownerId, row._count]));
  return { total, bySeller };
}

// Select sales by booking date, then deduct all payments and credits posted to date.
export async function periodReceivables(
  member: Member,
  window: ReturnType<typeof dateRange>["window"],
  ownerId?: SalesOwners,
) {
  const db = getDb();
  const { organizationId } = member;
  const now = new Date();
  // Salespeople see aggregates only for their own orders and renewals, even
  // when Finance issued the invoice. Never accept a seller ID from this view.
  const personal = isSalesperson(member);
  if (personal) ownerId = member.id;
  const source = (kind: string) =>
    personal ? { ...scope(member, kind), ownerId } : { organizationId, kind, ownerId };
  const invoice = {
    ...(personal ? { organizationId, kind: "invoices" } : scope(member, "invoices")),
    status: "issued",
    AND: [
      {
        OR: [
          {
            source: {
              ...source("orders"),
              effectiveAt: window,
              status: { not: "cancelled" },
            },
          },
          // Renewals have no order booking date. Count them when invoiced.
          { source: source("renewals"), effectiveAt: window },
        ],
      },
    ],
  };
  const [billed, paid, credits] = await Promise.all([
    db.workRecord.aggregate({ where: invoice, _sum: { amount: true } }),
    db.allocationEvent.aggregate({
      where: { organizationId, invoice, effectiveAt: { lte: now } },
      _sum: { amount: true },
    }),
    db.workRecord.aggregate({
      where: {
        organizationId,
        kind: "credit-notes",
        status: "issued",
        source: invoice,
        effectiveAt: { lte: now },
      },
      _sum: { amount: true },
    }),
  ]);
  const gross = new Amount(String(billed._sum.amount ?? 0));
  const receipts = new Amount(String(paid._sum.amount ?? 0));
  const adjustments = new Amount(String(credits._sum.amount ?? 0));
  return { gross, receipts, adjustments, due: gross.minus(receipts).minus(adjustments) };
}

export async function totalSales(
  member: Member,
  window: ReturnType<typeof dateRange>["window"],
  ownerId?: string,
) {
  const orders = await getDb().workRecord.aggregate({
    where: {
      ...scope(member, "orders"),
      ownerId,
      effectiveAt: window,
      status: { not: "cancelled" },
    },
    _sum: { amount: true },
  });
  return money(orders._sum.amount ?? 0);
}

export async function metrics(
  member: Member,
  period: string,
  range = dateRange(member.organization.timezone, period),
  context?: "dashboard" | { ownerId: SalesOwners; receivables: ReturnType<typeof periodReceivables> },
) {
  const db = getDb();
  const sales = context === "dashboard" ? undefined : context;
  const { start, end, window } = range;
  const href = (kind: string, report: string, all = false) =>
    can(member, "reports.view")
      ? "/reports/" + report + (all ? "" : "?end=" + end + "&start=" + start)
      : recordPath(kind);
  const cards = [];
  const showOrders = can(member, "orders.view");
  if (showOrders && context === "dashboard") {
    cards.push({
      name: "Total sales",
      value: await totalSales(member, window),
      explanation: "Confirmed orders including tax",
      href: href("orders", "sales-summary"),
    });
  } else if (showOrders) {
    const net = await db.documentLine.aggregate({
      where: {
        document: {
          ...scope(member, "orders"),
          ownerId: sales?.ownerId,
          effectiveAt: window,
          status: { not: "cancelled" },
        },
      },
      _sum: { net: true },
    });
    cards.push({
      name: "Booked sales",
      value: money(new Amount(net._sum.net?.toString() || 0)),
      explanation: "Confirmed orders before tax",
      href: href("orders", "sales-summary"),
    });
  }
  if (can(member, "payments.view")) {
    const net = await db.allocationEvent.aggregate({
      where: {
        payment: scope(member, "payments"),
        // Finance may post receipts on behalf of the salesperson who owns the sale.
        invoice: sales ? {
          organizationId: member.organizationId,
          source: { kind: { in: ["orders", "renewals"] }, ownerId: sales.ownerId },
        } : undefined,
        effectiveAt: window,
      },
      _sum: { amount: true },
    });
    cards.push({
      name: "Net collections",
      value: money(new Amount(net._sum.amount?.toString() || 0)),
      explanation: "Posted payments less reversals",
      href: href("payments", "payment-collections"),
    });
  }
  if (can(member, "invoices.view")) {
    const { due } = await (sales?.receivables ?? periodReceivables(member, window));
    cards.push({
      name: "Receivables",
      value: money(due),
      explanation: "Still due on sales in this period",
      href: href("invoices", "receivable-aging", true),
    });
  }
  if (context !== "dashboard" && can(member, "leads.view")) {
    const [groups, direct] = await Promise.all([
      db.workRecord.groupBy({
        by: ["status"],
        where: {
          ...scope(member, "leads"),
          ownerId: sales?.ownerId,
          effectiveAt: window,
          status: { in: ["won", "lost"] },
        },
        _count: true,
      }),
      directSaleCounts(member, window, sales?.ownerId),
    ]);
    const wins = (groups.find((g) => g.status === "won")?._count ?? 0) + direct.total;
    const total = groups.reduce((n, g) => n + g._count, direct.total);
    cards.push({
      name: "Win rate",
      value: total ? ((100 * wins) / total).toFixed(1) + "%" : "—",
      explanation: wins + " won · " + total + " closed",
      href: recordPath("leads"),
    });
  }
  return cards;
}
