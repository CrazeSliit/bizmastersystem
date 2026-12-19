import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { getDb } from "./db";
import { can, orgAccess, type Member } from "./access";
import { scope, localTime, type Values } from "./records";
import { Amount } from "./pricing";
import { check } from "./admin";
import { recordPath } from "./modules";
import { resolveSalesTeam, teamRecordFilter } from "./sales-team";

export const reports: Record<string, [string, string, string[]]> = {
  "sales-summary": ["Sales summary", "orders", ["Net", "Tax", "Gross"]],
  "sales-funnel": ["Sales funnel", "leads", ["Source", "Estimated", "Probability"]],
  "lead-loss": ["Lost opportunities", "leads", ["Source", "Estimated", "Reason"]],
  activity: ["Sales activity", "activities", ["Type", "Outcome", "Minutes"]],
  "followup-compliance": ["Follow-up compliance", "followups", ["Due", "Completed", "On time"]],
  "invoice-summary": ["Invoice summary", "invoices", ["Net", "Tax", "Gross", "Balance"]],
  "payment-collections": [
    "Payment collections",
    "payments",
    ["Method", "Posted", "Reversed", "Net collected"],
  ],
  "receivable-aging": ["Receivables aging", "invoices", ["Due", "Balance", "Days past due", "Bucket"]],
  "customer-history": ["Customer history", "customers", ["Source", "Industry", "Created"]],
  "product-performance": ["Product performance", "orders", ["Product ref", "Units", "Discount", "Net"]],
  projects: ["Projects", "projects", ["Start", "Due", "Progress"]],
  "renewal-performance": ["Renewal performance", "renewals", ["Cycle", "Due", "Amount"]],
  commission: ["Commissions", "commissions", ["Policy", "Rate (%)", "Basis", "Amount"]],
  "target-achievement": ["Target achievement", "targets", ["Metric", "Target", "Actual", "Attainment"]],
  "employee-evaluation": [
    "Employee evaluations",
    "evaluations",
    ["Actual", "Attainment", "Review date"],
  ],
  "audit-events": ["Audit events", "audit", ["Request", "Time"]],
};
export function allowed(member: Member, type: string, action = "view") {
  if (!Object.hasOwn(reports, type)) return false;
  const domain = reports[type][1];
  if (domain === "audit") return orgAccess(member, "audit." + action);
  return can(member, domain + "." + action) && can(member, "reports." + action);
}
export function safeCell(value: string) {
  return /^[\s\x00-\x1f]*[=+@-]/.test(value) ? "'" + value : value;
}
export function csv(rows: string[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) => row.map((v) => '"' + safeCell(v).replaceAll('"', '""') + '"').join(","))
      .join("\r\n")
  );
}
export type ReportRow = { cells: string[]; href?: string };
export async function report(
  member: Member,
  type: string,
  params: Record<string, string | undefined>,
  access = "view",
) {
  check(allowed(member, type, access), "Access denied.");
  const [title, kind, extra] = reports[type];
  const team = params.owner && ["sales-summary", "payment-collections", "receivable-aging"].includes(type)
    ? await resolveSalesTeam(member, params.owner) : null;
  if (params.owner) check(team && !params.mine, "Choose a valid salesperson.");
  const db = getDb();
  const organizationId = member.organizationId;
  const zone = member.organization.timezone;
  const today = Temporal.Now.plainDateISO(zone);
  const until = Temporal.PlainDate.from(params.end || today.toString());
  const aging = type === "receivable-aging";
  const from = aging ? params.issuedFrom : params.start;
  const start = from ? localTime(from, zone) : undefined;
  const end = localTime(until.add({ days: 1 }).toString(), zone);
  check(!start || end > start, "Check the reporting period.");
  const window = { gte: start, lt: end };
  const columns = ["Record", "Name", "Owner", "Status", ...extra];
  const rows: ReportRow[] = [];
  const limit = 5000;
  const permitted = { AND: [scope(member, kind), scope(member, kind, access)] };
  if (kind === "audit") {
    const events = await db.auditEvent.findMany({
      where: { organizationId, occurredAt: window },
      include: { actor: true },
      take: limit + 1,
      orderBy: { occurredAt: "desc" },
    });
    check(events.length <= limit, "Narrow the reporting period to at most 5,000 events.");
    for (const e of events)
      rows.push({
        cells: [
          e.id,
          e.action,
          e.actor?.displayName || "System",
          e.outcome,
          e.requestId,
          e.occurredAt.toISOString(),
        ],
      });
    return { title, columns, rows };
  }
  if (type === "payment-collections") {
    const events = await db.allocationEvent.findMany({
      where: {
        organizationId,
        effectiveAt: window,
        payment: { ...permitted, ownerId: params.mine ? member.id : undefined },
        invoice: team ? teamRecordFilter("invoices", team.ownerId) : undefined,
      },
      include: { payment: { include: { owner: { select: { displayName: true } } } } },
      take: limit + 1,
      orderBy: { effectiveAt: "desc" },
    });
    check(events.length <= limit, "Narrow the reporting period to at most 5,000 events.");
    for (const e of events) {
      const p = e.payment;
      const amount = e.amount.toFixed(2);
      rows.push({
        href: recordPath(kind, p.id),
        cells: [
          p.number,
          p.title,
          p.owner.displayName,
          e.action,
          (p.fields as Values).method,
          e.action === "posted" ? amount : "0",
          e.action === "reversed" ? e.amount.abs().toFixed(2) : "0",
          amount,
        ],
      });
    }
    return { title, columns, rows, sellerLabel: team?.label };
  }
  const dates = ["orders", "payments", "invoices", "activities"].includes(kind)
    ? "effectiveAt"
    : "createdAt";
  const records = await db.workRecord.findMany({
    where: {
      ...permitted,
      [dates]: window,
      ...(team ? teamRecordFilter(kind, team.ownerId) : { ownerId: params.mine ? member.id : undefined }),
    },
    include: {
      owner: { select: { displayName: true } },
      events: { where: { occurredAt: { lt: end } }, orderBy: { version: "desc" }, take: 1 },
      lines: type === "product-performance",
    },
    take: limit + 1,
    orderBy: { createdAt: "desc" },
  });
  check(records.length <= limit, "Narrow the reporting period to at most 5,000 records.");
  const ids = records.map((r) => r.id);
  const [credits, allocations] =
    kind === "invoices"
      ? await Promise.all([
          db.workRecord.groupBy({
            by: ["sourceId"],
            where: {
              organizationId,
              kind: "credit-notes",
              sourceId: { in: ids },
              status: "issued",
              effectiveAt: { lt: end },
            },
            _sum: { amount: true },
          }),
          db.allocationEvent.groupBy({
            by: ["invoiceId"],
            where: { organizationId, invoiceId: { in: ids }, effectiveAt: { lt: end } },
            _sum: { amount: true },
          }),
        ])
      : [[], []];
  const creditsById = new Map(credits.map((r) => [r.sourceId, r._sum.amount?.toString()]));
  const paymentsById = new Map(allocations.map((r) => [r.invoiceId, r._sum.amount?.toString()]));
  let billed = new Amount(0), received = new Amount(0), applied = new Amount(0);
  for (const record of records) {
    const event = record.events[0];
    if (!event) continue;
    const snapshot = event.snapshot as {
      fields: Values;
      title: string;
      amount: string | null;
      effectiveAt: string | null;
      number: string;
    };
    const f = snapshot.fields;
    const status = event.toStatus;
    const amount = snapshot.amount ?? "";
    const add = (...values: (string | number | undefined)[]) =>
      rows.push({
        href: recordPath(kind, record.id),
        cells: [
          snapshot.number,
          snapshot.title,
          record.owner.displayName,
          status,
          ...values.map((v) => String(v ?? "")),
        ],
      });
    switch (type) {
      case "sales-summary":
        if (status !== "cancelled") add(f.net, f.tax, amount);
        break;
      case "sales-funnel":
        add(f.source, amount, f.probability);
        break;
      case "lead-loss":
        if (status === "lost") add(f.source, amount, event.reason ?? "");
        break;
      case "activity":
        if (status === "completed") add(f.type, f.outcome, f.duration);
        break;
      case "followup-compliance": {
        const complete = status === "completed" && snapshot.effectiveAt;
        add(
          f.due,
          complete || "",
          complete ? (new Date(complete) <= localTime(f.due, zone) ? "Yes" : "No") : "—",
        );
        break;
      }
      case "invoice-summary":
      case "receivable-aging": {
        if (status !== "issued") break;
        const credited = new Amount(creditsById.get(record.id) || 0);
        const paid = new Amount(paymentsById.get(record.id) || 0);
        const due = new Amount(amount).minus(credited).minus(paid);
        if (aging) {
          billed = billed.plus(amount);
          received = received.plus(paid);
          applied = applied.plus(credited);
        }
        if (type === "invoice-summary") add(f.net, f.tax, amount, due.toFixed(2));
        else if (due.gt(0)) {
          if (!f.due) {
            add("On delivery", due.toFixed(2), 0, "Current");
            break;
          }
          const days = Math.max(
            0,
            until.since(Temporal.PlainDate.from(f.due), { largestUnit: "day" }).days,
          );
          add(
            f.due,
            due.toFixed(2),
            days,
            days === 0
              ? "Current"
              : days <= 30
                ? "1–30"
                : days <= 60
                  ? "31–60"
                  : days <= 90
                    ? "61–90"
                    : "90+",
          );
        }
        break;
      }
      case "customer-history":
        add(f.source, f.industry, record.createdAt.toISOString());
        break;
      case "product-performance":
        if (status !== "cancelled")
          for (const l of record.lines)
            add(l.sku, String(l.quantity), l.discount.add(l.allocated).toFixed(2), l.net.toFixed(2));
        break;
      case "projects":
        add(
          f.start,
          f.due,
          (f.completed?.split(",").filter(Boolean).length || 0) + " / " + f.tasks.split("\n").length,
        );
        break;
      case "renewal-performance":
        add(f.cycle, f.start, amount);
        break;
      case "commission":
        add(f.policy, f.rate, f.basis, amount);
        break;
      case "target-achievement":
        add(f.metric, amount, f.actual, f.attainment);
        break;
      case "employee-evaluation":
        add(f.actual, f.attainment, event.occurredAt.toISOString());
        break;
    }
  }
  return { title, columns, rows, sellerLabel: team?.label, summary: aging ? {
    billed: billed.toFixed(2), received: received.toFixed(2), credits: applied.toFixed(2),
  } : undefined };
}
export function sumColumn(rows: ReportRow[], index: number) {
  return rows.reduce((sum, r) => sum.add(r.cells[index] || 0), new Amount(0)).toFixed(2);
}
