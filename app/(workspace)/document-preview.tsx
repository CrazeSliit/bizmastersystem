import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { DocumentLine, WorkRecord } from "@/lib/generated/prisma/client";
import type { Values } from "@/lib/records";
import { displayStage, recordPath } from "@/lib/modules";
import { formatAmount } from "@/lib/pricing";
import { getDb } from "@/lib/db";
import { balance } from "@/lib/commerce";
import { orderPayments } from "@/lib/invoicing";
import { Print } from "./controls";
import { PrintSheet } from "./print-sheet";
import styles from "./print-sheet.module.css";

const titles: Record<string, string> = {
  quotes: "Quotation",
  orders: "Bill",
  invoices: "Invoice",
  payments: "Payment receipt",
  "credit-notes": "Credit note",
  packages: "Package",
  "price-lists": "Price list",
  contracts: "Contract",
  renewals: "Renewal",
};

export function printable(row: WorkRecord) {
  if (row.kind === "payments") return ["posted", "reconciled", "reversed"].includes(row.status);
  if (row.kind === "credit-notes") return row.status === "issued";
  return Object.hasOwn(titles, row.kind);
}

function calendarDate(value: Date, timeZone: string) {
  return value.toLocaleDateString("en-US", { dateStyle: "long", timeZone });
}

function Items({ row, lines }: { row: WorkRecord; lines: DocumentLine[] }) {
  const fields = row.fields as Values;
  const receipt = row.kind === "payments";
  const credit = row.kind === "credit-notes";
  return (
    <table className={styles.items} aria-label={titles[row.kind] + " items"}>
      <thead>
        <tr>
          <th scope="col">Description</th>
          <th scope="col">Amount ({row.currency})</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => {
          const discount = line.discount.add(line.allocated);
          const breakdown = [];
          if (!line.quantity.eq(1) || line.unit || !discount.isZero() || !line.tax.isZero()) {
            breakdown.push(`${line.quantity} ${line.unit} × ${formatAmount(line.price)}`);
          }
          if (!discount.isZero()) breakdown.push("Discount " + formatAmount(discount));
          if (!line.tax.isZero()) {
            breakdown.push("Net " + formatAmount(line.net), "Tax " + formatAmount(line.tax));
          }
          return (
            <tr key={line.id}>
              <td>
                {line.description}
                {breakdown.length > 0 && <small>{breakdown.join(" · ")}</small>}
              </td>
              <td>{formatAmount(line.total)}</td>
            </tr>
          );
        })}
        {!lines.length && (
          <tr>
            <td>
              {(receipt || credit) && fields.invoiceNumber ? "Invoice " + fields.invoiceNumber : row.title}
              {receipt && <small>{[fields.method, fields.code].filter(Boolean).join(" · ")}</small>}
              {credit && <small>{fields.justification}</small>}
            </td>
            <td>{formatAmount(row.amount)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

async function Totals({ row }: { row: WorkRecord }) {
  const fields = row.fields as Values;
  const order = row.kind === "orders";
  const entries: [string, unknown][] = [];
  if (fields.subtotal && (Number(fields.discountTotal) > 0 || Number(fields.tax) > 0)) {
    entries.push(["Subtotal", fields.subtotal]);
  }
  if (Number(fields.discountTotal) > 0) entries.push(["Discount", "-" + fields.discountTotal]);
  if (Number(fields.tax) > 0) entries.push([fields.subtotal ? "Tax" : "Tax included", fields.tax]);
  let totalLabel = order ? "Order total" : "Total";
  if (row.kind === "payments") {
    totalLabel = row.status === "reversed" ? "Amount reversed" : "Amount received";
  }
  entries.push([totalLabel, row.amount ?? fields.total]);
  if (Number(fields.advanceDue) > 0 && row.status !== "cancelled") {
    entries.push(["Required advance", fields.advanceDue]);
  }
  if (order) {
    const [payment] = await orderPayments(getDb(), row.organizationId, [row]);
    if (payment.due !== null) {
      const other = payment.received.minus(payment.advance);
      entries.push(["Advance paid", payment.advance]);
      if (!other.isZero()) entries.push(["Other payments", other]);
      entries.push(["Balance due", payment.due]);
    }
  } else if (row.kind === "invoices" && row.status === "issued") {
    const { paid, credited, due } = await balance(getDb(), row);
    entries.push(["Payments received", paid]);
    if (!credited.isZero()) entries.push(["Credit applied", credited]);
    entries.push(["Balance due", due]);
  }
  return (
    <dl className={styles.totals} aria-label="Payment summary">
      {entries.map(([label, amount]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{row.currency} {formatAmount(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DocumentPreview({
  row,
  lines,
  organization,
}: {
  row: WorkRecord;
  lines: DocumentLine[];
  organization: { legalName: string; timezone: string };
}) {
  const f = row.fields as Values;
  const receipt = row.kind === "payments";
  const bill = row.kind === "orders" || row.kind === "invoices";
  const dueLabel = row.kind === "orders"
    ? "Quote valid through"
    : row.kind === "quotes" || row.kind === "price-lists" ? "Valid through" : "Due";
  const status = displayStage(row.kind, row.status).replaceAll("_", " ");
  return (
    <div className={`stack ${styles.preview}`}>
      <div className={`no-print between ${styles.actions}`}>
        <Link href={recordPath(row.kind, row.id)}>
          <ArrowLeft /> {row.kind === "quotes" ? "Back to quote" : "Back to record"}
        </Link>
        <Print />
      </div>
      <PrintSheet
        title={titles[row.kind]}
        reference={<>
          <strong>{row.number}</strong> · v{row.version} · {status.toUpperCase()}
          <p>{organization.legalName}</p>
        </>}
      >
        <div className={styles.intro}>
          <div className={styles.dates}>
            <span><b>Date: </b>{calendarDate(row.effectiveAt ?? row.createdAt, organization.timezone)}</span>
            {f.due && <span><b>{dueLabel}: </b>{calendarDate(new Date(f.due), "UTC")}</span>}
            {f.start && <span><b>Start: </b>{calendarDate(new Date(f.start), "UTC")}</span>}
            {f.end && <span><b>End (exclusive): </b>{calendarDate(new Date(f.end), "UTC")}</span>}
          </div>
          {f.customer && (
            <>
              <h2>{bill ? "Bill To" : receipt ? "Received from" : "Prepared for"}</h2>
              <strong>{f.customer}</strong>
              {f.customerBusinessName && <p>{f.customerBusinessName}</p>}
              {f.address && <p>{f.address}</p>}
            </>
          )}
          {lines.length > 0 && <p>{row.title}</p>}
        </div>
        <Items row={row} lines={lines} />
        <Totals row={row} />
        {f.terms && (
          <section className={styles.terms}>
            <h2>Terms and scope</h2>
            <p>{f.terms}</p>
          </section>
        )}
        <p className={styles.thanks}>Thank you for your business.</p>
        {row.kind === "quotes" && (
          <section className={styles.company}>
            <div>
              <h2>About BIZmaster Solutions</h2>
              <a href="https://bizmastersolutions.lk/" target="_blank" rel="noopener noreferrer">
                bizmastersolutions.lk
              </a>
            </div>
            <p>
              BIZmaster Solutions is a business development company based in Sri Lanka. We help clients
              build their brands, develop sales strategies and automate routine tasks with AI and
              software. We also provide financial and legal guidance and connect businesses with
              potential investors.
            </p>
          </section>
        )}
      </PrintSheet>
    </div>
  );
}
