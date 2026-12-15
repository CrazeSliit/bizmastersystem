import type { Tx } from "./identity.ts";
import type { WorkRecord } from "./generated/prisma/client.ts";
import { localTime, type Values } from "./records.ts";
import { orgAccess, type Member } from "./permissions.ts";
import { Amount } from "./pricing.ts";

// The same accounting window and seller attribution are used live and when locking.
export async function targetProgress(tx: Tx, member: Member, row: WorkRecord) {
  const f = row.fields as Values;
  if (
    row.kind !== "targets" ||
    row.status !== "published" ||
    !orgAccess(member, "targets.view") ||
    !orgAccess(member, f.metric + ".view")
  )
    return { actual: f.actual, attainment: f.attainment };
  const { organizationId, ownerId } = row;
  const effectiveAt = { gte: localTime(f.start, member.organization.timezone), lt: row.dueAt! };
  let actual: string;
  if (f.metric === "payments") {
    const result = await tx.allocationEvent.aggregate({
      where: { organizationId, invoice: { source: { organizationId, ownerId } }, effectiveAt },
      _sum: { amount: true },
    });
    actual = result._sum.amount?.toString() ?? "0";
  } else {
    const order = f.metric === "orders";
    const result = await tx.documentLine.aggregate({
      where: {
        organizationId,
        document: {
          organizationId,
          kind: f.metric,
          effectiveAt,
          ...(order
            ? { ownerId, status: { in: ["confirmed", "completed", "handed_over"] } }
            : { source: { organizationId, ownerId }, status: "issued" }),
        },
      },
      _sum: { net: true },
    });
    actual = result._sum.net?.toString() ?? "0";
  }
  const attainment = row.amount?.gt(0)
    ? new Amount(actual).div(row.amount.toString()).mul(100).toFixed(2) + "%"
    : "N/A";
  return { actual, attainment };
}

type SellerCollections = {
  id: string;
  seller: string;
  sales: number;
  advances: string;
  other: string;
  collected: string;
  latest: Date;
  unprocessed: number;
  ready: string;
  paid: string;
};

export async function sellerCollections(tx: Tx, member: Member, employee?: string) {
  if (!["payments", "invoices", "orders"].every((k) => orgAccess(member, k + ".view"))) return [];
  const seller = employee ?? null;
  // A receipt may be posted by Finance. Its sale determines who earned it.
  return tx.$queryRaw<SellerCollections[]>`
    WITH receipts AS (
      SELECT s.owner_id, s.id AS sale, p.id, p.effective_at,
             coalesce(s.fields->>'advanceReceipt' = p.number, false) AS advance,
             sum(a.amount) AS received
      FROM allocation_events a
      JOIN entity_refs p ON p.id=a.payment_id AND p.organization_id=a.organization_id
      JOIN entity_refs i ON i.id=a.invoice_id AND i.organization_id=a.organization_id
      JOIN entity_refs s ON s.id=i.source_id AND s.organization_id=a.organization_id
      WHERE a.organization_id=${member.organizationId}::uuid AND p.kind='payments'
        AND p.status IN ('posted','reconciled') AND i.kind='invoices'
        AND s.kind IN ('orders','renewals') AND (${seller}::uuid IS NULL OR s.owner_id=${seller}::uuid)
      GROUP BY s.id,p.id
      HAVING sum(a.amount)>0
    )
    SELECT u.id, u.display_name AS seller, count(DISTINCT r.sale)::int AS sales,
      coalesce(sum(r.received) FILTER (WHERE r.advance),0)::text AS advances,
      coalesce(sum(r.received) FILTER (WHERE NOT r.advance),0)::text AS other,
      sum(r.received)::text AS collected, max(r.effective_at) AS latest,
      count(*) FILTER (WHERE c.id IS NULL)::int AS unprocessed,
      coalesce(sum(c.amount) FILTER (WHERE c.status='approved'),0)::text AS ready,
      coalesce(sum(c.amount) FILTER (WHERE c.status='paid'),0)::text AS paid
    FROM receipts r JOIN users u ON u.id=r.owner_id AND u.organization_id=${member.organizationId}::uuid
    LEFT JOIN entity_refs c ON c.source_id=r.id AND c.organization_id=u.organization_id
      AND c.kind='commissions' AND c.status<>'rejected' AND ${orgAccess(member, "commissions.view")}
    GROUP BY u.id ORDER BY max(r.effective_at) DESC, u.id
  `;
}
