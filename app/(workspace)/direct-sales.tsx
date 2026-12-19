import type { ReactNode } from "react";
import { Clock3, ReceiptText, Wallet } from "lucide-react";
import type { OrderTotals } from "@/lib/invoicing";
import { money } from "@/lib/pricing";
import { StatusRing } from "./charts";
import { Bars } from "./monitoring";
import { Card } from "./shared";

function paymentRows(totals: OrderTotals) {
  const rows = [
    { label: "Paid in full", value: totals.fullCount },
    { label: "Partially paid", value: totals.partialCount },
    { label: "Unpaid", value: totals.dueCount - totals.partialCount },
  ];
  const other = totals.count - totals.fullCount - totals.dueCount;
  if (other) rows.push({ label: "Other orders with no balance", value: other });
  return rows;
}

export function DirectSales({
  counts,
  totals,
  children,
}: {
  counts: { byStatus: Map<string, number> };
  totals?: OrderTotals;
  children: ReactNode;
}) {
  const groups = Array.from(counts.byStatus, ([status, _count]) => ({ status, _count }))
    .sort((a, b) => b._count - a._count || a.status.localeCompare(b.status));
  return (
    <section className="stack direct-sales" aria-labelledby="direct-sales-title">
      <div className="between">
        <h2 id="direct-sales-title" className="activity-section-heading">Direct Sales</h2>
        <small>Direct proposals created in this period and their results to date</small>
      </div>
      <div className="stats dashboard-stats">
        {children}
        {totals && (
          <>
            <div className="panel metric">
              <span>Order value <ReceiptText aria-hidden="true" /></span>
              <strong>{money(totals.value)}</strong>
              <small>{totals.count} direct {totals.count === 1 ? "order" : "orders"} including tax</small>
            </div>
            <div className="panel metric">
              <span>Received <Wallet aria-hidden="true" /></span>
              <strong>{money(totals.received)}</strong>
              <small>Includes {money(totals.advances)} in advances</small>
            </div>
            <div className="panel metric">
              <span>Outstanding <Clock3 aria-hidden="true" /></span>
              <strong>{money(totals.due)}</strong>
              <small>{totals.dueCount} {totals.dueCount === 1 ? "order" : "orders"} with a balance due</small>
            </div>
          </>
        )}
      </div>
      <div className={totals ? "grid2" : undefined}>
        <StatusRing title="Direct proposal status" kind="quotes" groups={groups} />
        {totals && (
          <Card title="Direct orders by payment status">
            <small>Current payment status of each order, excluding cancelled orders</small>
            {totals.count ? <Bars rows={paymentRows(totals)} /> : <p>No direct orders for these proposals.</p>}
          </Card>
        )}
      </div>
    </section>
  );
}
