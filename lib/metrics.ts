import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { getDb } from "./db";
import { Amount, money } from "./pricing";
import { scope, localTime } from "./records";
import { can, type Member } from "./access";
import { recordPath } from "./modules";

export const periods = {
  today: "Today",
  week: "This week",
  month: "This month",
  quarter: "This quarter",
  year: "This year",
};
export function dateRange(timezone: string, key: string) {
  const end = Temporal.Now.plainDateISO(timezone);
  const first = end.with({ day: 1 });
  const start =
    key === "today"
      ? end
      : key === "week"
        ? end.subtract({ days: end.dayOfWeek - 1 })
        : key === "quarter"
          ? first.with({ month: 1 + 3 * Math.floor((first.month - 1) / 3) })
          : key === "year"
            ? first.with({ month: 1 })
            : first;
  return {
    start: start.toString(),
    end: end.toString(),
    window: {
      gte: localTime(start.toString(), timezone),
      lt: localTime(end.add({ days: 1 }).toString(), timezone),
    },
  };
}

export async function metrics(member: Member, period: string) {
  const db = getDb();
  const zone = member.organization.timezone;
  const { start, end, window } = dateRange(zone, period);
  const href = (kind: string, report: string, all = false) =>
    can(member, "reports.view")
      ? "/reports/" + report + "?end=" + end + (all ? "" : "&start=" + start)
      : recordPath(kind);
  const cards = [];
  if (can(member, "orders.view")) {
    const net = await db.documentLine.aggregate({
      where: {
        document: { ...scope(member, "orders"), effectiveAt: window, status: { not: "cancelled" } },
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
      where: { payment: scope(member, "payments"), effectiveAt: window },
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
    const invoice = { ...scope(member, "invoices"), status: "issued" };
    const [gross, allocations, credits] = await Promise.all([
      db.workRecord.aggregate({ where: invoice, _sum: { amount: true } }),
      db.allocationEvent.aggregate({ where: { invoice }, _sum: { amount: true } }),
      db.workRecord.aggregate({
        where: { kind: "credit-notes", status: "issued", source: invoice },
        _sum: { amount: true },
      }),
    ]);
    const due = new Amount(gross._sum.amount?.toString() || 0)
      .minus(allocations._sum.amount?.toString() || 0)
      .minus(credits._sum.amount?.toString() || 0);
    cards.push({
      name: "Receivables",
      value: money(due),
      explanation: "All open balances today",
      href: href("invoices", "receivable-aging", true),
    });
  }
  if (can(member, "leads.view")) {
    const groups = await db.workRecord.groupBy({
      by: ["status"],
      where: { ...scope(member, "leads"), effectiveAt: window, status: { in: ["won", "lost"] } },
      _count: true,
    });
    const wins = groups.find((g) => g.status === "won")?._count ?? 0;
    const total = groups.reduce((n, g) => n + g._count, 0);
    cards.push({
      name: "Win rate",
      value: total ? ((100 * wins) / total).toFixed(1) + "%" : "—",
      explanation: wins + " won · " + total + " closed",
      href: recordPath("leads"),
    });
  }
  return cards;
}
