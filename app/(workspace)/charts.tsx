import { Temporal } from "@js-temporal/polyfill";
import { getDb } from "@/lib/db";
import { money, Amount } from "@/lib/pricing";
import { displayStage } from "@/lib/modules";
import { Card } from "./shared";
import type { dateRange } from "@/lib/metrics";

type Range = ReturnType<typeof dateRange>;
type Point = { bucket: number; sales: string; receipts: string };

// Called only for organization-wide monitoring. Aggregate in the organization's local time.
export async function cashSeries(
  organizationId: string,
  timezone: string,
  ownerId: string | undefined,
  range: Range,
) {
  const start = Temporal.PlainDate.from(range.start);
  const days = start.until(Temporal.PlainDate.from(range.end)).days + 1;
  const step = Math.ceil(days / 12);
  const hourly = days === 1;
  const { gte, lt } = range.window;
  const seller = ownerId ?? null;
  const rows = await getDb().$queryRaw<Point[]>`
    WITH movements AS (
      SELECT o.effective_at AS moment, l.net AS sales, 0 AS receipts
      FROM document_lines l JOIN entity_refs o ON o.id = l.document_id AND o.organization_id = l.organization_id
      WHERE o.organization_id = ${organizationId}::uuid AND o.kind = 'orders' AND o.status <> 'cancelled'
        AND o.effective_at >= ${gte} AND o.effective_at < ${lt}
        AND (${seller}::uuid IS NULL OR o.owner_id = ${seller}::uuid)
      UNION ALL
      SELECT a.effective_at, 0, a.amount
      FROM allocation_events a JOIN entity_refs i ON i.id = a.invoice_id AND i.organization_id = a.organization_id
      LEFT JOIN entity_refs s ON s.id = i.source_id AND s.organization_id = i.organization_id
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.effective_at >= ${gte} AND a.effective_at < ${lt}
        AND (${seller}::uuid IS NULL OR s.owner_id = ${seller}::uuid)
    )
    SELECT CASE WHEN ${hourly} THEN extract(hour FROM moment AT TIME ZONE ${timezone})::int / 2
        ELSE ((moment AT TIME ZONE ${timezone})::date - ${range.start}::date) / ${step}::int END AS bucket,
      sum(sales)::text AS sales, sum(receipts)::text AS receipts
    FROM movements GROUP BY 1
  `;
  const day = (offset: number) =>
    start.add({ days: offset }).toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      ...(days > 365 ? { year: "2-digit" } : {}),
    });
  const hour = (h: number) => String(h).padStart(2, "0") + ":00";
  const points = Array.from({ length: hourly ? 12 : Math.ceil(days / step) }, (_, i) => {
    const from = i * step,
      to = Math.min(days - 1, from + step - 1);
    const label = hourly ? hour(i * 2) : day(from);
    const detail = hourly
      ? label + " – " + hour(i * 2 + 2)
      : from === to
        ? label
        : label + " – " + day(to);
    const row = rows.find((r) => r.bucket === i);
    return { label, detail, sales: row?.sales ?? "0", receipts: row?.receipts ?? "0" };
  });
  const collected = rows.reduce((sum, r) => sum.plus(r.receipts), new Amount(0));
  return { points, collected };
}

export function Trend({ points }: { points: Awaited<ReturnType<typeof cashSeries>>["points"] }) {
  const values = points.flatMap((p) => [Number(p.sales), Number(p.receipts)]);
  const high = Math.max(0, ...values),
    low = Math.min(0, ...values);
  const span = high - low || 1;
  const zero = (-low / span) * 100;
  const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
  return (
    <Card title="Sales and collections">
      <div className="between">
        <div className="row chart-key">
          <span>Sales before tax</span>
          <span>Net collections</span>
        </div>
        <small>
          LKR · {points[0].detail} to {points.at(-1)?.detail}
        </small>
      </div>
      {high === low ? (
        <p>No sales or collections in this period.</p>
      ) : (
        <div className="trend-plot">
          <div className="trend-axis">
            {[1, 0.75, 0.5, 0.25, 0].map((f) => (
              <small key={f}>{compact.format(low + span * f)}</small>
            ))}
          </div>
          <div className="trend-columns">
            <div className="trend-zero" style={{ bottom: zero + "%" }} />
            {points.map((p, i) => (
              <div
                className="trend-bin"
                key={i}
                tabIndex={0}
                role="img"
                aria-label={
                  p.detail + ", sales " + money(p.sales) + ", net collections " + money(p.receipts)
                }
              >
                {[p.sales, p.receipts].map((v, j) => (
                  <i
                    key={j}
                    style={{
                      height: (Math.abs(Number(v)) / span) * 100 + "%",
                      bottom: zero + (Math.min(0, Number(v)) / span) * 100 + "%",
                    }}
                  />
                ))}
                <small>{p.label}</small>
                <div className="trend-tip" data-align={i < points.length / 2 ? "left" : "right"}>
                  <strong>{p.detail}</strong>
                  <span>Sales {money(p.sales)}</span>
                  <span>Collected {money(p.receipts)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

type Group = { status: string; _count: number };
const palette: Record<string, string> = {
  open: "#418ce2",
  in_progress: "#d48b29",
  new: "#418ce2",
  contacted: "#9262d8",
  converted: "#159b83",
  won: "#159b83",
  lost: "#db6077",
  qualified: "#418ce2",
  discovery: "#9262d8",
  proposal: "#d48b29",
  disqualified: "#db6077",
  accepted: "#159b83",
  completed: "#159b83",
  confirmed: "#418ce2",
  sent: "#418ce2",
  draft: "#8194ad",
  pending_approval: "#d48b29",
  handed_over: "#9262d8",
  approved: "#9262d8",
  rejected: "#db6077",
  cancelled: "#ac748a",
};
export function StatusRing({ kind, groups, title }: { kind: string; groups: Group[]; title?: string }) {
  const titles: Record<string, string> = {
    prospects: "Prospect status",
    leads: "Lead status",
    quotes: "Quotation status",
    orders: "Order status",
    followups: "Follow-up status",
  };
  const total = groups.reduce((n, g) => n + g._count, 0);
  const segments = groups.map((g, i) => {
    const prior = groups.slice(0, i).reduce((sum, item) => sum + item._count, 0);
    const start = (prior / total) * 100;
    const offset = ((prior + g._count) / total) * 100;
    const color = palette[g.status] ?? "#22aabb";
    return { ...g, color, stop: color + " " + start + "% " + offset + "%" };
  });
  return (
    <Card title={title ?? titles[kind]}>
      <small>Current status of records created in the selected period</small>
      <div className="status-ring">
        <div
          style={{
            background: total
              ? "conic-gradient(" + segments.map((s) => s.stop).join(",") + ")"
              : "var(--edge)",
          }}
        >
          <strong>{total}</strong>
        </div>
        <div>
          {!total && <p>No matching {kind === "followups" ? "follow-ups" : kind} in this period.</p>}
          {segments.map((s) => (
            <div key={s.status}>
              <i style={{ background: s.color }} />
              <span>{displayStage(kind, s.status).replaceAll("_", " ")}</span>
              <strong>{s._count}</strong>
              <small>{Math.round((s._count / total) * 100)}%</small>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
