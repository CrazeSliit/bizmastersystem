import type { Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { scope, type Values } from "@/lib/records";
import { balance, deliveryItems } from "@/lib/commerce";
import { divisions } from "@/lib/operations";
import { billable, orderPayments } from "@/lib/invoicing";
import { catalogPrices } from "@/lib/catalog";
import type { WorkRecord } from "@/lib/generated/prisma/client";
import { Card, Table, Field, date } from "./shared";
import { Form, Print, PaymentAmount } from "./controls";
import { ItemGrid } from "./items";
import { displayStage, modules, recordPath } from "@/lib/modules";
import Link from "next/link";
import { Brand, Letterhead } from "../brand";
import { QuotePreview } from "./quote-preview";
import { money } from "@/lib/pricing";

export async function DeliveryPlan({ row }: { row: WorkRecord }) {
  const items = await deliveryItems(getDb(), row);
  return (
    <div className="stack">
      <h3>Operations teams</h3>
      {items.map((item) =>
        item.division ? (
          <div className="between" key={item.position}>
            <span>
              {item.quantity.toString()} × {item.description}
            </span>
            <strong>{item.division}</strong>
          </div>
        ) : (
          <Field
            key={item.position}
            label={"Team for " + item.description}
            name={"team-" + item.position}
            options={divisions.map((team) => [team, team])}
            required
          />
        ),
      )}
    </div>
  );
}

export async function OrderPayment({ row, member }: { row: WorkRecord; member: Member }) {
  if (row.ownerId !== member.id || !["confirmed", "handed_over", "completed"].includes(row.status))
    return null;
  const advance = row.status === "confirmed";
  const db = getDb();
  const invoice = await db.workRecord.findFirst({
    where: {
      organizationId: member.organizationId,
      kind: "invoices",
      sourceId: row.id,
      status: "issued",
    },
  });
  const summary = invoice ? await balance(db, invoice) : null;
  const due = summary?.due ?? row.amount;
  if (!due || !row.amount || (invoice && !invoice.amount?.eq(row.amount.toString()))) return null;
  const collect = due.gt(0) && (advance ? !summary || summary.paid.isZero() : !!invoice);
  const methods = modules.payments.fields.find((field) => field.name === "method")!.options!;
  return (
    <Card title={advance ? "Advance payment" : "Payment summary"}>
      <div className="stats">
        <div>
          Order total<strong>{money(row.amount)}</strong>
        </div>
        <div>
          Received<strong>{money(summary?.paid ?? 0)}</strong>
        </div>
        <div>
          Outstanding<strong>{money(due)}</strong>
        </div>
      </div>
      {due.isZero() && <strong>Paid in full</strong>}
      {row.status === "handed_over" && collect && (
        <p>
          Record any payment already received. Only the remaining balance will need follow-up after
          delivery.
        </p>
      )}
      {collect && (
        <Form
          action="transition"
          id={row.id}
          version={row.version}
          label={advance ? "Record advance and send to Operations" : "Record payment"}
          confirm="Confirm that this payment has been received and the amount and reference are correct."
        >
          <input type="hidden" name="kind" value="orders" />
          <input type="hidden" name="next" value={advance ? "advance_received" : "balance_received"} />
          {advance && (
            <p>
              Recording the advance issues one invoice and receipt, then creates a project for each team.
            </p>
          )}
          {advance && <DeliveryPlan row={row} />}
          <div className="grid2">
            <PaymentAmount key={row.version} advance={advance} due={due.toFixed(2)} />
            <Field label="Payment method" name="method" options={methods.map((m) => [m, m])} required />
          </div>
          <Field label="Receipt or transaction reference" name="code" required />
        </Form>
      )}
    </Card>
  );
}

export async function ExtraFields({
  member,
  kind,
  row,
  sourceId,
}: {
  member: Member;
  kind: string;
  row?: WorkRecord;
  sourceId?: string;
}) {
  const db = getDb();
  if (kind === "invoices") {
    const id = row?.sourceId || sourceId;
    if (!id)
      return <p>To invoice specific quantities, open the order or renewal and choose New invoice.</p>;
    const source = await db.workRecord.findFirst({
      where: { id, OR: [scope(member, "orders"), scope(member, "renewals")] },
    });
    if (!source) return null;
    const items = await billable(db, source);
    const draft = row ? await db.documentLine.findMany({ where: { documentId: row.id } }) : [];
    return (
      <Card title="Billable items">
        <p>{source.title} · Enter zero to leave an item for a later invoice.</p>
        {items.map(({ line, remaining }) => (
          <label key={line.id}>
            {line.description} · {remaining.toString()} {line.unit} available
            <input
              type="number"
              name={"bill-" + line.position}
              min="0"
              step="0.0001"
              max={remaining.toString()}
              defaultValue={
                row
                  ? draft.find((l) => l.position === line.position)?.quantity.toString() || "0"
                  : remaining.toString()
              }
              required
            />
          </label>
        ))}
      </Card>
    );
  }
  if (["quotes", "packages", "price-lists"].includes(kind)) {
    const products = await db.workRecord.findMany({
      where: { ...scope(member, "products"), status: "published" },
      take: 250,
      orderBy: { title: "asc" },
    });
    const lines = row
      ? await db.documentLine.findMany({
          where: { organizationId: member.organizationId, documentId: row.id },
          orderBy: { position: "asc" },
        })
      : [];
    if (!products.length) return <p className="error">Publish a product before adding items.</p>;
    const prices =
      kind !== "price-lists"
        ? await catalogPrices(
            db,
            member,
            products.map((p) => p.id),
          )
        : undefined;
    const packages =
      kind === "quotes"
        ? await db.workRecord.findMany({
            where: { ...scope(member, "packages"), status: "published" },
            orderBy: { title: "asc" },
            take: 250,
          })
        : [];
    return (
      <ItemGrid
        packages={packages.map((p) => ({ id: p.id, label: p.title, price: p.amount!.toFixed(2) }))}
        packageId={(row?.fields as Values | undefined)?.packageId}
        products={products.map((p) => ({
          id: p.id,
          label: p.title,
          price: prices?.get(p.id)?.price ?? String(p.amount),
          tax: (p.fields as Values).taxRate,
        }))}
        initial={lines.map((l) => ({
          id: l.id,
          product: l.productId,
          quantity: String(l.quantity),
          price: String(l.price),
          discount: String(l.discount),
          mode: "fixed",
        }))}
        customPrice={kind === "price-lists"}
      />
    );
  }
  if (kind === "payouts") {
    const entries = await db.workRecord.findMany({
      where: { ...scope(member, "commissions", "update"), status: "approved" },
      include: { owner: true },
      take: 200,
    });
    return (
      <>
        <h2>Approved commissions</h2>
        {!entries.length && <p>No approved entries available.</p>}
        {entries.map((e) => (
          <label key={e.id} className="check">
            <input type="checkbox" name="commission" value={e.id} />
            {e.number} · {e.owner.displayName} · LKR {String(e.amount)}
          </label>
        ))}
      </>
    );
  }
  if (kind === "targets") {
    const staff = await db.user.findMany({
      where: { organizationId: member.organizationId, status: "active" },
    });
    return (
      <Field
        name="ownerId"
        label="Employee"
        required
        options={staff.map((u) => [u.id, u.displayName])}
        value={row?.ownerId ?? member.id}
      />
    );
  }
  return null;
}

async function OrderPreviewTotals({ row }: { row: WorkRecord }) {
  const fields = row.fields as Values;
  const [payment] = await orderPayments(getDb(), row.organizationId, [row]);
  const otherPayments = payment.received.minus(payment.advance);
  return (
    <dl className="order-preview-totals" aria-label="Payment summary">
      {Number(fields.tax) > 0 && (
        <div className="between">
          <dt>Tax included</dt>
          <dd>{money(fields.tax)}</dd>
        </div>
      )}
      <div className="between">
        <dt>Order total</dt>
        <dd>{money(row.amount)}</dd>
      </div>
      {payment.due !== null && (
        <>
          {Number(fields.advanceDue) > 0 && (
            <div className="between">
              <dt>Required advance</dt>
              <dd>{money(fields.advanceDue)}</dd>
            </div>
          )}
          <div className="between">
            <dt>Advance paid</dt>
            <dd>{money(payment.advance)}</dd>
          </div>
          {!otherPayments.isZero() && (
            <div className="between">
              <dt>Other payments</dt>
              <dd>{money(otherPayments)}</dd>
            </div>
          )}
          <div className="between balance-due">
            <dt>Balance due</dt>
            <dd>{money(payment.due)}</dd>
          </div>
        </>
      )}
    </dl>
  );
}

export async function Document({
  member,
  row,
  preview = false,
}: {
  member: Member;
  row: WorkRecord;
  preview?: boolean;
}) {
  const db = getDb();
  const fields = row.fields as Values;
  const lines = await db.documentLine.findMany({
    where: { organizationId: member.organizationId, documentId: row.id },
    orderBy: { position: "asc" },
  });
  if (preview && row.kind === "quotes")
    return <QuotePreview row={row} lines={lines} organization={member.organization} />;
  const orderPreview = preview && row.kind === "orders";
  const showDocument = lines.length > 0 || orderPreview;
  const dateLabel = orderPreview
    ? "Quote valid through"
    : row.kind === "quotes"
      ? "Valid through"
      : "Due";
  const values = row.kind === "invoices" && row.status === "issued" ? await balance(db, row) : null;
  const receipt = row.kind === "payments" && ["posted", "reconciled", "reversed"].includes(row.status);
  const credit = row.kind === "credit-notes" && row.status === "issued";
  const content = (
    <>
      {(receipt || credit) && (
        <Card title={credit ? "Credit note" : "Payment receipt"}>
          <div className="between">
            {!preview && <Brand />}
            <strong>
              {row.number} · {row.status.toUpperCase()}
            </strong>
          </div>
          <p>
            {member.organization.legalName} · {date(row.effectiveAt, member.organization.timezone)}
          </p>
          <p>
            {fields.customer} · {fields.invoiceNumber}
          </p>
          <strong>LKR {row.amount?.toFixed(2)}</strong>
          <p>{credit ? fields.justification : fields.method + " · " + fields.code}</p>
          {!preview && <Link href={recordPath(row.kind, row.id) + "/preview"}>Print preview</Link>}
        </Card>
      )}
      {showDocument && (
        <Card>
          <div className="between">
            {!preview && <Brand />}
            <strong>
              {row.number} · {displayStage(row.kind, row.status).replaceAll("_", " ").toUpperCase()} · v
              {row.version}
            </strong>
          </div>
          <h2>{row.title}</h2>
          <p>
            {member.organization.legalName} ·{" "}
            {date(row.effectiveAt || row.createdAt, member.organization.timezone)}
          </p>
          {fields.customer && <strong>{fields.customer}</strong>}
          {fields.address && <p>{fields.address}</p>}
          {lines.length > 0 && (
            <Table
              columns={["Description", "Units", "Price", "Discount", "Net", "Tax", "Total"]}
              rows={lines.map((l) => [
                l.description,
                l.quantity + " " + l.unit,
                l.price.toFixed(2),
                l.discount.add(l.allocated).toFixed(2),
                l.net.toFixed(2),
                l.tax.toFixed(2),
                l.total.toFixed(2),
              ])}
            />
          )}
          {orderPreview ? (
            <OrderPreviewTotals row={row} />
          ) : (
            <>
              <div className="between">
                <span>{fields.tax && <>Tax · LKR {fields.tax}</>}</span>
                <strong>Total · LKR {row.amount?.toFixed(2)}</strong>
              </div>
              {fields.advanceDue && <p>Required advance · LKR {fields.advanceDue}</p>}
            </>
          )}
          {fields.due && (
            <p>
              {dateLabel} · {fields.due}
            </p>
          )}
          <p>{fields.terms}</p>
          {!preview && <Link href={recordPath(row.kind, row.id) + "/preview"}>Print preview</Link>}
        </Card>
      )}
      {values && (
        <Card title="Settlement">
          <div className="stats">
            {Object.entries(values).map(([key, value]) => (
              <div key={key}>
                {key}
                <strong>LKR {value.toFixed(2)}</strong>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
  if (!preview) return content;
  return (
    <div className="document-preview stack">
      <div className="no-print between">
        <Link href={recordPath(row.kind, row.id)}>Back to record</Link>
        <Print />
      </div>
      <article>
        {(receipt || credit || showDocument) && <Letterhead />}
        {content}
      </article>
    </div>
  );
}
export function ProjectTasks({ row }: { row: WorkRecord }) {
  const f = row.fields as Values;
  return (
    <Card title="Required tasks">
      <Form action="transition" id={row.id} version={row.version} label="Save progress">
        <input type="hidden" name="kind" value="projects" />
        <input type="hidden" name="next" value="tasks" />
        {f.tasks.split("\n").map((task, index) => (
          <label className="check" key={index}>
            <input
              name="task"
              value={index}
              type="checkbox"
              defaultChecked={f.completed?.split(",").includes(String(index))}
            />
            {task}
          </label>
        ))}
      </Form>
    </Card>
  );
}
