import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { DocumentLine, WorkRecord } from "@/lib/generated/prisma/client";
import type { Values } from "@/lib/records";
import { displayStage, recordPath } from "@/lib/modules";
import { Letterhead } from "../brand";
import { Print } from "./controls";
import styles from "./quote-preview.module.css";

// Group the stored decimal strings without rounding through floating point.
function money(value: string) {
  const [whole, fraction = "00"] = value.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + fraction.padEnd(2, "0");
}

export function QuotePreview({
  row,
  lines,
  organization,
}: {
  row: WorkRecord;
  lines: DocumentLine[];
  organization: { legalName: string; timezone: string };
}) {
  const f = row.fields as Values;
  const discount = lines.some((line) => !line.discount.add(line.allocated).isZero());
  const tax = lines.some((line) => !line.tax.isZero());
  const total = money(row.amount?.toFixed(2) ?? f.total);
  const date = (value: Date, timeZone: string) =>
    value.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone });
  return (
    <div className={`document-preview stack ${styles.preview}`}>
      <div className={`no-print between ${styles.actions}`}>
        <Link href={recordPath(row.kind, row.id)}>
          <ArrowLeft />
          Back to quote
        </Link>
        <Print />
      </div>
      <article className={styles.sheet} aria-label="Quotation">
        <Letterhead />
        <div className={styles.body}>
          <div className={styles.intro}>
            <div>
              <div className={styles.title}>
                <h1>Quotation</h1>
                <span>{displayStage(row.kind, row.status).replaceAll("_", " ")}</span>
              </div>
              <p>
                {row.number} · v{row.version}
              </p>
            </div>
            <div className={styles.dates}>
              <span>Quote date</span>
              <strong>{date(row.effectiveAt ?? row.createdAt, organization.timezone)}</strong>
              {f.due && (
                <>
                  <span>Valid through</span>
                  <strong>{date(new Date(f.due), "UTC")}</strong>
                </>
              )}
            </div>
          </div>
          <div className={styles.parties}>
            <div>
              <h2>Prepared for</h2>
              <strong>{f.customer || "Customer"}</strong>
              {f.address && <p>{f.address}</p>}
            </div>
            <div>
              <h2>Subject</h2>
              <strong>{row.title}</strong>
            </div>
          </div>
          <table aria-label="Quotation items">
            <thead>
              <tr>
                <th>Description</th>
                <th>Qty</th>
                <th>Price</th>
                {discount && <th>Discount</th>}
                {discount && tax && <th>Net</th>}
                {tax && <th>Tax</th>}
                <th>Amount ({row.currency})</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.description}</td>
                  <td data-label="Qty">
                    {line.quantity.toString()} {line.unit}
                  </td>
                  <td data-label="Price">{money(line.price.toFixed(2))}</td>
                  {discount && (
                    <td data-label="Discount">{money(line.discount.add(line.allocated).toFixed(2))}</td>
                  )}
                  {discount && tax && <td data-label="Net">{money(line.net.toFixed(2))}</td>}
                  {tax && <td data-label="Tax">{money(line.tax.toFixed(2))}</td>}
                  <td data-label={`Amount (${row.currency})`}>{money(line.total.toFixed(2))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className={styles.summary}>
            <div className={styles.totals}>
              {(discount || tax) && (
                <div>
                  Subtotal <span>{money(f.subtotal)}</span>
                </div>
              )}
              {discount && (
                <div>
                  Discount <span>−{money(f.discountTotal)}</span>
                </div>
              )}
              {tax && (
                <div>
                  Tax <span>{money(f.tax)}</span>
                </div>
              )}
              <div className={styles.total}>
                Total{" "}
                <strong>
                  {row.currency} {total}
                </strong>
              </div>
              {Number(f.advanceDue) > 0 && (
                <div>
                  Required advance{" "}
                  <strong>
                    {row.currency} {money(f.advanceDue)}
                  </strong>
                </div>
              )}
            </div>
            <div className={styles.terms}>
              <h2>Terms and scope</h2>
              <p>{f.terms}</p>
            </div>
          </div>
          <footer className={styles.footer}>
            <strong>{organization.legalName}</strong>
            <span>{row.number}</span>
          </footer>
        </div>
      </article>
    </div>
  );
}
