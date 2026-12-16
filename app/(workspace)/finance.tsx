import { getDb } from "@/lib/db";
import { can, type Member } from "@/lib/access";
import { scope } from "@/lib/records";
import { Amount, money } from "@/lib/pricing";
import type { Prisma } from "@/lib/generated/prisma/client";
import styles from "./finance.module.css";

type Split = [string, string, string][];

export function Breakdown({ title, items }: { title: string; items: Split }) {
  const total = items.reduce((sum, [, value]) => sum.plus(value), new Amount(0));
  return (
    <section className={styles.chart} aria-label={title}>
      <h3>{title}</h3>
      <div className={styles.bar} aria-hidden="true">
        {items.map(([name, value, color]) => (
          <span
            key={name}
            style={{
              background: color,
              width: total.gt(0) ? new Amount(value).div(total).mul(100).toNumber() + "%" : "0%",
            }}
          />
        ))}
      </div>
      <div className={styles.legend}>
        {items.map(([name, value, color]) => (
          <div key={name}>
            <span>
              <i style={{ background: color }} />
              {name}
            </span>
            <strong>{money(value)}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

export function InvoiceSplit({
  billed,
  received,
  credits,
  linked = false,
}: {
  billed: string;
  received: string;
  credits: string;
  linked?: boolean;
}) {
  const net = new Amount(billed).minus(credits);
  const due = Amount.max(0, net.minus(received));
  return (
    <Breakdown
      title={
        (linked ? "Linked invoices · all payments to date" : "Issued invoices") +
        " · " +
        (net.eq(billed) ? money(billed) : "Net " + money(net))
      }
      items={[
        ["Received", received, "#0d9488"],
        ["Outstanding", due.toFixed(2), "#e99a24"],
      ]}
    />
  );
}

export async function FinanceSummary({
  member,
  kind,
  where,
  groups,
}: {
  member: Member;
  kind: string;
  where: Prisma.WorkRecordWhereInput;
  groups: { status: string; _sum: { amount: unknown } }[];
}) {
  const sum = (...statuses: string[]) =>
    groups
      .reduce(
        (acc, g) => (statuses.includes(g.status) ? acc.plus(String(g._sum.amount ?? 0)) : acc),
        new Amount(0),
      )
      .toFixed(2);
  const db = getDb();
  const organizationId = member.organizationId;
  const invoice: Prisma.WorkRecordWhereInput = {
    AND: [scope(member, "invoices"), kind === "invoices" ? where : { children: { some: where } }],
    status: "issued",
  };
  const effectiveAt = { lte: new Date() };
  const totals = can(member, "invoices.view")
    ? await Promise.all([
        db.workRecord.aggregate({ where: invoice, _sum: { amount: true } }),
        db.allocationEvent.aggregate({
          where: { organizationId, invoice, effectiveAt },
          _sum: { amount: true },
        }),
        db.workRecord.aggregate({
          where: {
            organizationId,
            source: invoice,
            kind: "credit-notes",
            status: "issued",
            effectiveAt,
          },
          _sum: { amount: true },
        }),
      ])
    : null;
  return (
    <>
      {kind === "payments" && (
        <Breakdown
          title="Matching payments"
          items={[
            ["Net received", sum("posted", "reconciled"), "#0d9488"],
            ["Awaiting posting", sum("recorded"), "#4786df"],
            ["Reversed", sum("reversed"), "#db6372"],
          ]}
        />
      )}
      {kind === "credit-notes" && (
        <Breakdown
          title="Matching credit notes"
          items={[
            ["Issued", sum("issued"), "#9061dc"],
            ["Approved", sum("approved"), "#0d9488"],
            ["Pending approval", sum("pending_approval"), "#e99a24"],
            ["Draft", sum("draft"), "#4786df"],
            ["Rejected", sum("rejected"), "#db6372"],
          ]}
        />
      )}
      {totals && (
        <InvoiceSplit
          linked={kind !== "invoices"}
          billed={String(totals[0]._sum.amount ?? 0)}
          received={String(totals[1]._sum.amount ?? 0)}
          credits={String(totals[2]._sum.amount ?? 0)}
        />
      )}
    </>
  );
}
