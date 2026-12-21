import { CollectionProgress } from "./collection-progress";
import { SalesRanking } from "./sales-ranking";
import { ActivityHistory } from "./activity-history";
import { OrderStaff, orderStaffScope, OrderSummary } from "./order-staff";
import { targetProgress } from "@/lib/performance";
import { orderPayments, orderTotals } from "@/lib/invoicing";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import { getDb } from "@/lib/db";
import { uuid } from "@/lib/admin";
import { can, orgAccess, type Member } from "@/lib/access";
import { ImportCustomers } from "./import";
import { ProductName } from "./product-name";
import { FollowupStatus, ProspectAge, RecordClock, TimeRemaining } from "./record-clock";
import {
  followupSections,
  openFollowups,
  scheduledSection,
  nextStep,
  stageSuggestions,
  suggestionSize,
} from "@/lib/followups";
import { isOrgAdmin, isSalesperson, showModuleLink } from "@/lib/permissions";
import { UserSearch, Phone, CreditCard, Mail, MessageCircle } from "lucide-react";
import { FollowupCategories } from "./followup-categories";
import { canMonitor, dashboardSalespeople, dashboardTeam } from "./monitoring";
import { finance as financeKinds, teamRecordFilter } from "@/lib/sales-team";
import { leadStages } from "./dashboard-filters";
import { ProspectPie, prospectSourceFilters } from "./prospect-sources";
import {
  modules, recordLabel, recordPath, editable, requiredReason, displayStage, prospectName, prospectTitles,
} from "@/lib/modules";
import { scope, visible, localTime, assignable, type Values } from "@/lib/records";
import type { WorkRecord, Prisma } from "@/lib/generated/prisma/client";
import {
  Card,
  Field,
  Table,
  Heading,
  Filter,
  Badge,
  Pager,
  skip,
  pageSize,
  date,
  type Params,
} from "./shared";
import { Form } from "./controls";
import { Document, ExtraFields, ProjectTasks, OrderPayment, DeliveryPlan } from "./commercial";
import { printable } from "./document-preview";
import { divisions } from "@/lib/operations";
import { Conversation, inlineNotes } from "./conversation";
import { money } from "@/lib/pricing";
import { dateRange, directSaleCounts, periods } from "@/lib/metrics";
import { PeriodFields } from "./period-fields";
import { FinanceSummary } from "./finance";
import { SellerFilter } from "./seller-filter";
import { DirectBusiness } from "./direct-business";
import { DirectBusinessCard, directPath } from "./direct-card";
import { DirectCustomer } from "./direct-customer";
import { quoteSources } from "@/lib/quote-sources";
import { QuoteSourceSearch } from "./quote-source-search";
import { availableTransitions, catalogItem } from "@/lib/catalog";

const label = (s: string) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const derivedLabels: Values = {
  actual: "Actual",
  attainment: "Attainment",
  basis: "Eligible amount",
  policy: "Policy",
  decidedBy: "Reviewed by",
  decidedAt: "Review date",
  priceLists: "Price lists",
  packageNumber: "Package",
  invoiceNumber: "Invoice",
  advanceReceived: "Advance received (LKR)",
  advanceReceipt: "Advance receipt",
  lastReceipt: "Latest receipt",
  operationsProject: "Operations projects",
  operationsTeams: "Operations teams",
  handover: "Sales order",
  customer: "Customer",
  customerBusinessName: "Business name",
  acceptedEvidence: "Acceptance evidence",
  sentEvidence: "Delivery evidence",
  closedEvidence: "Sign-off",
  paidEvidence: "Payout evidence",
  reconciledEvidence: "Reconciliation",
  handed_overEvidence: "Handover",
};
export function RecordLink({ row }: { row: WorkRecord }) {
  return (
    <Link href={recordPath(row.kind, row.id)}>
      {row.number} · {row.title}
    </Link>
  );
}
function FollowFields() {
  return (
    <details>
      <summary>Schedule a follow-up</summary>
      <div className="grid2">
        <Field name="nextSubject" label="Subject" />
        <Field name="nextDue" label="Due date and time" type="datetime-local" />
      </div>
    </details>
  );
}
type View = { member: Member; kind: string; params: Params };
export async function Choices({
  member,
  kinds,
  name = "sourceId",
  value,
  required = true,
  title,
}: {
  member: Member;
  kinds: string[];
  name?: string;
  value?: string;
  required?: boolean;
  title: string;
}) {
  const rows = await getDb().workRecord.findMany({
    where: {
      ...visible(member, kinds),
      status: { notIn: ["archived", "cancelled", "retired", "void"] },
    },
    orderBy: { updatedAt: "desc" },
    take: 250,
  });
  return (
    <Field
      name={name}
      label={title}
      value={value}
      required={required}
      options={rows.map((r) => [r.id, r.number + " · " + r.title])}
    />
  );
}
function ProspectNameFields({ row }: { row?: WorkRecord }) {
  // Keep a retired title in the name input so editing the phone or source won't drop it.
  const storedTitle = (row?.fields as Values | undefined)?.salutation;
  const salutation = prospectTitles.find((title) => title === storedTitle);
  return (
    <div className="prospect-name">
      <Field
        name="salutation"
        label="Title"
        options={prospectTitles.map((title) => [title, title])}
        value={salutation ?? ""}
      />
      <Field
        name="title"
        label="Person or company"
        value={row && prospectName(row.title, salutation)}
        required
      />
    </div>
  );
}

async function Editor({ member, kind, params, row, copy, direct = false }: {
  row?: WorkRecord;
  copy?: WorkRecord;
  direct?: boolean;
} & View) {
  if (!can(member, kind + (row ? ".update" : ".create"))) redirect("/403");
  const mod = modules[kind];
  if (mod.manual === false || (row && !editable(kind, row.status))) notFound();
  if (kind === "prospects" && !row) {
    const source = mod.fields.find((field) => field.name === "source")!;
    return (
      <div className="new-prospect stack">
        <Heading title="New prospect" />
        <Card>
          <Form action="save" back={recordPath(kind)}>
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="priority" value="normal" />
            <ProspectNameFields />
            <div className="grid2">
              <Field name="businessName" label="Company name" />
              <Field {...source} options={source.options?.map((value) => [value, label(value)])} />
              <Field name="phone" label="Phone (optional)" type="tel" />
              <Field name="email" label="Email" type="email" />
            </div>
            <Field name="street" label="Address" placeholder="Street, city and postal code (optional)" />
            <Field name="notes" label="Notes" type="textarea" />
          </Form>
        </Card>
      </div>
    );
  }
  const values = { ...((row?.fields ?? copy?.fields ?? {}) as Values) };
  if (kind === "quotes" && copy && values.due < Temporal.Now.plainDateISO(member.organization.timezone).toString()) {
    values.due = Temporal.Now.plainDateISO(member.organization.timezone).add({ days: 30 }).toString();
  }
  if (kind === "quotes" && !row && !copy) {
    values.due = Temporal.Now.plainDateISO(member.organization.timezone).add({ days: 30 }).toString();
    values.terms =
      "This quote is valid through the date shown above. It covers the products, services and quantities listed. We will quote any additional work separately for your approval.";
  }
  const sourceId = copy?.customerId ?? uuid.safeParse(params.source).data;
  const initialSource = kind === "quotes" && !direct && !row && sourceId
    ? (await quoteSources(member, "", sourceId))[0] : undefined;
  const customers = direct && !row ? await getDb().workRecord.findMany({
    where: { ...scope(member, "customers"), status: "active" },
    select: { id: true, title: true, number: true },
    orderBy: { title: "asc" },
  }) : [];
  const linked =
    kind === "followups" && !row && sourceId
      ? await getDb().workRecord.findFirst({
          where: { ...visible(member, mod.sources), id: sourceId },
          select: { id: true, title: true, kind: true, number: true, status: true },
        })
      : null;
  const step = linked && nextStep(linked.kind, linked.status);
  if (linked?.kind === "invoices") values.type = "payment reminder";
  if (linked?.kind === "renewals") values.type = "renewal reminder";
  if (linked) values.priority = "normal";
  const templateType = (
    { projects: "project checklist", quotes: "quote terms", invoices: "invoice terms" } as Values
  )[kind];
  const templates =
    !row && templateType
      ? await getDb().workRecord.findMany({
          where: {
            organizationId: member.organizationId,
            kind: "templates",
            status: "published",
            fields: { path: ["type"], equals: templateType },
          },
          take: 50,
        })
      : [];
  const template = templates.find((t) => t.id === params.template);
  if (template) values[kind === "projects" ? "tasks" : "terms"] = (template.fields as Values).body;
  return (
    <>
      <Heading title={copy ? "Edit as new quote" : direct ? "New direct proposal" : (row ? "Edit " : "New ") + mod.singular} />
      <Card>
        {copy && <p>Saving creates a separate direct quote. {copy.number} and any existing orders stay unchanged.</p>}
        {kind === "quotes" && row && row.status !== "draft" && <p>Saving returns this quote to draft for review.</p>}
        <Form
          key={[params.entry, sourceId, params.template].join("-")}
          action="save"
          back={copy ? recordPath(kind, copy.id) : direct ? directPath : recordPath(kind, row?.id)}
          label={copy ? "Save new quote" : direct ? "Save proposal" : "Save"}
          id={row?.id}
          version={row?.version}
        >
          <input type="hidden" name="kind" value={kind} />
          {direct && (
            <>
              <input type="hidden" name="channel" value="direct" />
              <h2>Customer</h2>
              <DirectCustomer
                customers={customers}
                initialId={sourceId}
                canCreate={can(member, "customers.create")}
                canUpdate={can(member, "customers.update")}
              />
              <h2>Proposal</h2>
            </>
          )}
          {templates.length > 0 && (
            <div className="row">
              Start from a template{" "}
              {templates.map((t) => (
                <Link
                  key={t.id}
                  href={
                    "?template=" +
                    t.id +
                    (sourceId ? "&source=" + sourceId : "")
                  }
                >
                  {t.title}
                </Link>
              ))}
            </div>
          )}
          <div className="grid2">
            {kind === "products" ? (
              <ProductName title={row?.title} category={values.category} team={values.operationsTeam} />
            ) : kind === "prospects" ? (
              <ProspectNameFields row={row} />
            ) : (
              <Field
                name="title"
                label={
                  direct ? "Proposal title" : kind === "customers"
                    ? "Display name"
                    : kind === "leads"
                      ? "Opportunity"
                      : "Title"
                }
                value={
                  row?.title ?? copy?.title ??
                  (linked && step ? (step + " · " + linked.title).slice(0, 255) : undefined)
                }
                required
              />
            )}
            {!row && !direct &&
              mod.sources &&
              (kind === "quotes" ? (
                <QuoteSourceSearch initial={initialSource} />
              ) : linked ? (
                <Field
                  name="sourceId"
                  label="Related record"
                  required
                  value={linked.id}
                  options={[[linked.id, linked.number + " · " + linked.title]]}
                />
              ) : kind === "invoices" && sourceId ? (
                <input type="hidden" name="sourceId" value={sourceId} />
              ) : (
                <Choices
                  member={member}
                  kinds={mod.sources}
                  value={sourceId}
                  title={
                    mod.sources.length === 1 ? label(modules[mod.sources[0]].singular) : "Related record"
                  }
                />
              ))}
            {mod.fields
              .filter(
                (f) =>
                  f.name !== "salutation" &&
                  (kind !== "products" || !["category", "project", "months", "operationsTeam"].includes(f.name)),
              )
              .map((f) => (
                <Field
                  key={f.name}
                  {...f}
                  placeholder={f.name === "taxRate" ? "Optional (defaults to 0%)" : undefined}
                  options={f.options?.map((v) => [
                    v,
                    kind === "products" && v === "recurring" && !values.months
                      ? "Recurring (monthly)"
                      : label(v),
                  ])}
                  value={values[f.name] ?? f.options?.[0]}
                />
              ))}
            {["customers", "prospects"].includes(kind) && (
              <Field name="reason" label="Reason to keep a possible duplicate" />
            )}
          </div>
          <ExtraFields member={member} kind={kind} row={row ?? copy} sourceId={sourceId} direct={direct && !row && !copy} />
          {["prospects", "leads"].includes(kind) && can(member, "followups.create") && <FollowFields />}
          <p>Times use {member.organization.timezone}.</p>
          {!row && !direct && (
            <label className="check">
              <input type="checkbox" name="again" />
              Create another after saving
            </label>
          )}
        </Form>
      </Card>
    </>
  );
}
function Transition({ member, row, next }: { member: Member; row: WorkRecord; next: string }) {
  const convert = next === "converted";
  const complete = row.kind === "followups" && next === "completed";
  const unpublish = catalogItem(row.kind) && next === "draft";
  const title =
    unpublish ? "Unpublish and edit" :
    catalogItem(row.kind) && next === "published" ? "Publish" :
    row.kind === "quotes" && next === "accepted"
      ? "Record customer acceptance"
      : row.kind === "projects" && next === "active"
        ? "Start project"
        : row.kind === "projects" && next === "closed"
          ? "Complete project"
          : convert
            ? "Convert to lead"
            : next === "open"
              ? "Reopen"
              : next === "sent"
                ? "Record external delivery"
                : next === "generate"
                  ? "Generate renewal"
                  : label(next);
  return (
    <details key={next}>
      <summary>{title}</summary>
      <Form
        action="transition"
        id={row.id}
        version={row.version}
        label={title}
        confirm={unpublish ? "Remove this item from the live catalog until you publish it again?" :
          requiredReason.includes(next) ? "Confirm " + title.toLowerCase() + "?" : undefined}
      >
        <input type="hidden" name="kind" value={row.kind} />
        <input type="hidden" name="next" value={next} />
        {row.kind === "quotes" && next === "accepted" && !(row.fields as Values).cycle && (
          <DeliveryPlan row={row} />
        )}
        {requiredReason.includes(next) && <Field name="reason" label="Reason" required />}
        {["sent", "accepted", "closed", "paid", "handed_over", "reconciled"].includes(next) && (
          <Field
            name="evidence"
            label={
              row.kind === "quotes" && next === "accepted"
                ? "Customer name, confirmation date and reference"
                : "Name, date and evidence reference"
            }
            required
          />
        )}
        {convert && (
          <>
            <Choices
              kinds={["customers"]}
              title="Existing customer (leave blank to create one)"
              member={member}
              name="customerId"
              required={false}
            />
            <Field name="title" label="Opportunity" value={row.title} required />
            <Field
              name="amount"
              type="number"
              label="Estimated value (LKR)"
              value={row.amount?.toString()}
              required
            />
          </>
        )}
        {complete && (
          <>
            <Field name="outcome" label="Outcome" required />
            <FollowFields />
          </>
        )}
        {next === "reschedule" && (
          <Field name="due" type="datetime-local" label="New due date and time" required />
        )}
      </Form>
    </details>
  );
}
async function followupSources(member: Member, ids: string[]) {
  const db = getDb();
  const records = ids.length
    ? await db.workRecord.findMany({
        where: { ...visible(member, modules.followups.sources), id: { in: ids } },
        select: {
          id: true,
          number: true,
          title: true,
          kind: true,
          status: true,
          fields: true,
          customerId: true,
        },
      })
    : [];
  return recordContacts(member, records);
}

async function recordContacts(
  member: Member,
  records: Pick<WorkRecord, "id" | "number" | "title" | "kind" | "status" | "fields" | "customerId">[],
) {
  const customerIds = records.flatMap((r) => (r.customerId ? [r.customerId] : []));
  const customers = customerIds.length
    ? await getDb().workRecord.findMany({
        where: { ...scope(member, "customers"), id: { in: customerIds } },
        select: { id: true, title: true, fields: true },
      })
    : [];
  const contacts = new Map(customers.map((c) => [c.id, { name: c.title, fields: c.fields as Values }]));
  return new Map(
    records.map(({ id, number, kind, status, title, fields, customerId }) => {
      const direct = fields as Values;
      const customer = customerId ? contacts.get(customerId) : undefined;
      const customerName =
        direct.customer ||
        customer?.name ||
        (kind === "prospects" || kind === "customers" ? title : undefined);
      const companyName = direct.customerBusinessName || customer?.fields.businessName ||
        (customer?.fields.type === "business" ? customer.fields.legalName : undefined);
      const quoteCustomer = companyName && companyName === customerName
        ? customer?.fields.contact
        : customerName;
      const optedOut = customer?.fields.consent === "no" || direct.consent === "no";
      const phone = optedOut ? undefined : customer?.fields.phone || direct.phone;
      const email = optedOut ? undefined : customer?.fields.email;
      const canShare = !optedOut && (!customerId || !!customer);
      return [id, { id, number, kind, status, phone, email, customerName, quoteCustomer, companyName, canShare }];
    }),
  );
}

function QuoteActions({ row, contact }: {
  row: WorkRecord;
  contact?: { phone?: string; email?: string; canShare: boolean };
}) {
  const fields = row.fields as Values;
  const subject = "Quotation " + row.number + " – " + row.title.replace(/[\r\n]+/g, " ");
  const message = [
    fields.customer ? "Hello " + fields.customer + "," : "Hello,",
    "",
    subject,
    "Total: " + money(row.amount),
    fields.due && "Valid through: " + fields.due,
    "",
    "Thank you,",
    "Bizmaster Solutions",
  ].filter(line => line !== undefined).join("\r\n");
  const body = encodeURIComponent(message);
  const phone = (contact?.phone || "").replace(/[\s().-]/g, "")
    .replace(/^\+|^00/, "").replace(/^0(?=\d{9}$)/, "94");
  const number = /^[1-9]\d{7,14}$/.test(phone) ? phone : "";
  const email = encodeURIComponent(contact?.email || "").replace("%40", "@");
  return (
    <div className="quote-actions">
      <button type="button" className="secondary" disabled title="Payment coming soon">
        <CreditCard aria-hidden="true" /> Payment
      </button>
      {!contact?.canShare ? <>
        <button className="secondary" disabled title="Contact unavailable"><MessageCircle aria-hidden="true" /> WhatsApp</button>
        <button className="secondary" disabled title="Contact unavailable"><Mail aria-hidden="true" /> Email</button>
      </> : <>
        <a className="secondary" href={`https://wa.me/${number}?text=${body}`}
          target="_blank" rel="noopener noreferrer" title="Share quotation summary on WhatsApp">
          <MessageCircle aria-hidden="true" /> WhatsApp
        </a>
        <a className="secondary" href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${body}`}
          title="Email quotation summary">
          <Mail aria-hidden="true" /> Email
        </a>
      </>}
    </div>
  );
}

function relatedLink(source?: Pick<WorkRecord, "id" | "kind" | "number" | "status">) {
  return source && (
    <Link key={source.id} href={recordPath(source.kind, source.id)}>
      {source.number} · {label(displayStage(source.kind, source.status))}
    </Link>
  );
}

function CallLink({ phone }: { phone?: string }) {
  const number = typeof phone === "string" ? phone.replace(/[\s().-]/g, "") : "";
  if (!number || !/^\+?\d{3,15}$/.test(number)) return null;
  return (
    <a className="secondary followup-call" href={"tel:" + number}>
      <Phone aria-hidden="true" /> Call {phone}
    </a>
  );
}

async function Detail({ member, kind, row }: { member: Member; kind: string; row: WorkRecord }) {
  const db = getDb();
  const mod = modules[kind];
  const contact = kind === "followups" && row.sourceId
    ? (await followupSources(member, [row.sourceId])).get(row.sourceId) : undefined;
  const values: Values = { ...(row.fields as Values), ...(kind === "targets" ? await targetProgress(db, member, row) : {}) };
  const links = await db.workRecord.findMany({
    where: {
      AND: [
        visible(member),
        {
          OR: [
            { id: { in: [row.sourceId, row.customerId].filter((v): v is string => !!v) } },
            { sourceId: row.id },
            { customerId: row.id },
          ],
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const events = await db.recordEvent.findMany({
    where: { organizationId: member.organizationId, recordId: row.id },
    include: { actor: { select: { displayName: true } } },
    orderBy: { version: "desc" },
    take: 50,
  });
  const edit = await db.workRecord.count({ where: { ...scope(member, kind, "update"), id: row.id } });
  const states = availableTransitions(member, row);
  const colleagues =
    assignable.includes(kind) &&
    orgAccess(member, kind + ".update") &&
    states.length &&
    ![
      "archived",
      "void",
      "cancelled",
      "lost",
      "won",
      "converted",
      "completed",
      "closed",
      "renewed",
      "declined",
    ].includes(row.status)
      ? await db.user.findMany({
          where: {
            organizationId: member.organizationId,
            primaryBranchId: row.branchId,
            status: "active",
            id: { not: row.ownerId },
          },
          select: { id: true, displayName: true },
          orderBy: { displayName: "asc" },
        })
      : [];
  const approve =
    states.some((s) => ["approved", "rejected"].includes(s)) &&
    (await db.workRecord.count({ where: { ...scope(member, kind, "approve"), id: row.id } }));
  const next = (
    kind === "followups" && editable(kind, row.status) ? [...states, "reschedule"] : states
  ).filter((s) => {
    if (kind === "followups" && values.collectionInvoice && !["in_progress", "reschedule"].includes(s))
      return false;
    if (
      kind === "projects" &&
      (values.handover
        ? ["cancelled", "awaiting_acceptance"].includes(s)
        : row.status === "active" && s === "closed")
    )
      return false;
    if (kind === "orders" && s === "completed" && values.operationsProject) return false;
    if (kind !== "quotes" && ["approved", "rejected"].includes(s))
      return !!approve && values.requester !== member.id && row.createdBy !== member.id;
    if (s === "acknowledged") return row.ownerId === member.id && edit;
    if (kind === "evaluations" && !orgAccess(member, "evaluations.update")) return false;
    return edit;
  });
  return (
    <>
      <Link href={recordPath(kind)}>← {recordLabel(kind, isSalesperson(member))}</Link>
      <Heading title={row.title}>
        <Badge status={displayStage(kind, row.status)} />
        {contact && <CallLink phone={contact.phone} />}
        {!!edit && editable(kind, row.status) && !values.collectionInvoice && (
          <Link href={recordPath(kind, row.id) + "/edit"} className={kind === "quotes" ? "primary" : "secondary"}>
            {kind === "quotes" ? "Edit quote" : "Edit"}
          </Link>
        )}
        {kind === "quotes" && ["accepted", "cancelled"].includes(row.status) &&
          can(member, "quotes.create") && can(member, "customers.view") && (
            <Link className="primary" href={recordPath(kind, row.id) + "/edit"}>Edit as new quote</Link>
          )}
      </Heading>
      <div className="row">
        {values.salesChannel === "direct" && (
          <Link href={directPath} className="secondary">Direct Business</Link>
        )}
        {kind === "customers" && row.status === "active" && can(member, "quotes.create") && (
          <Link className="secondary" href={directPath + "/new?source=" + row.id}>New direct proposal</Link>
        )}
        {Object.entries(modules)
          .filter(
            ([key, m]) =>
              m.sources?.includes(kind) && m.manual !== false &&
              showModuleLink(member, key) && can(member, key + ".create"),
          )
          .map(([key, m]) => (
            <Link className="secondary" key={key} href={recordPath(key, "new") + "?source=" + row.id}>
              New {m.singular}
            </Link>
          ))}
      </div>
      {kind === "orders" && can(member, "orders.create") && <OrderPayment row={row} member={member} />}
      {kind === "followups" &&
        values.collectionInvoice &&
        row.sourceId &&
        links.some((r) => r.id === row.sourceId) && (
          <Link className="primary" href={recordPath("orders", row.sourceId)}>
            Open order and record payment
          </Link>
        )}
      <div className="detail">
        <Card title={row.number}>
          <dl>
            {mod.fields
              .filter((f) => values[f.name])
              .map((f) => (
                <div key={f.name}>
                  <dt>{f.label}</dt>
                  <dd className={f.type === "textarea" ? "whitespace-pre-line" : undefined}>
                    {values[f.name]}
                  </dd>
                </div>
              ))}
            {kind === "followups" && values.outcome && (
              <div><dt>Outcome</dt><dd>{values.outcome}</dd></div>
            )}
            {row.amount !== null && (
              <div>
                <dt>Value</dt>
                <dd>{money(row.amount)}</dd>
              </div>
            )}
            {Object.entries(derivedLabels)
              .filter(([key]) => values[key])
              .map(([key, title]) => (
                <div key={key}>
                  <dt>{title}</dt>
                  <dd>{values[key]}</dd>
                </div>
              ))}
            <div>
              <dt>Created</dt>
              <dd>{date(row.createdAt, member.organization.timezone)}</dd>
            </div>
          </dl>
        </Card>
        <div className="stack">
          {next.length > 0 && (
            <Card title="Actions">
              {next.map((s) => (
                <Transition key={s} row={row} member={member} next={s} />
              ))}
            </Card>
          )}
          {colleagues.length > 0 && (
            <Card>
              <details>
                <summary>Change owner</summary>
                <Form action="assign" id={row.id} version={row.version} label="Assign">
                  <input type="hidden" name="kind" value={kind} />
                  <Field
                    name="ownerId"
                    label="New owner"
                    options={colleagues.map((u) => [u.id, u.displayName])}
                    required
                  />
                  <Field name="reason" label="Reason" required />
                </Form>
              </details>
            </Card>
          )}
          <Card title="Linked records">
            {links.length === 0 ? (
              <p>No links yet.</p>
            ) : (
              links.map((r) => <RecordLink row={r} key={r.id} />)
            )}
          </Card>
        </div>
      </div>
      {kind === "projects" && !values.handover && row.status === "active" && !!edit && (
        <ProjectTasks row={row} />
      )}
      <Document row={row} member={member} />
      <Conversation row={row} write={!!edit} />
      <Card title="Timeline">
        {events.map((e) => (
          <div key={e.id} className="between">
            <span>
              {e.actor.displayName} · {label(e.action.split(".").at(-1)!)} {e.reason && " · " + e.reason}
            </span>
            <small>{date(e.occurredAt, member.organization.timezone)}</small>
          </div>
        ))}
      </Card>
    </>
  );
}
export function filters({ member, kind, params }: View): Prisma.WorkRecordWhereInput {
  const q = params.q?.trim().slice(0, 128);
  const search = q
    ? {
        OR: [
          { title: { contains: q, mode: "insensitive" as const } },
          { number: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};
  return {
    AND: [scope(member, kind), search],
    status: kind === "leads" && params.status
      ? { in: leadStages(params.status) }
      : params.status || (kind === "prospects" ? { not: "converted" } : undefined),
    ownerId: params.mine ? member.id : undefined,
  };
}
const duePeriods = {
  all: "All dates",
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  next7: "Next 7 days",
  next30: "Next 30 days",
  month: "This month",
};

function followupDates(params: Params, zone: string) {
  const period = params.period && (Object.hasOwn(duePeriods, params.period) || params.period === "custom")
    ? params.period : "all";
  const today = Temporal.Now.plainDateISO(zone);
  const tomorrow = today.add({ days: 1 });
  const start = period === "month" ? today.with({ day: 1 }) : period === "tomorrow" ? tomorrow : today;
  const end = period === "month" ? start.with({ day: start.daysInMonth })
    : period === "next7" ? today.add({ days: 6 })
    : period === "next30" ? today.add({ days: 29 }) : start;
  const range = period === "custom"
    ? dateRange(zone, "custom", params.from, params.to)
    : dateRange(zone, "custom", start.toString(), end.toString());
  const window = period === "all" ? undefined : period === "overdue" ? { lt: new Date() } : range.window;
  const retained: Record<string, string> = period === "custom" ? { period, from: range.start, to: range.end }
    : period !== "all" ? { period } : {};
  return { period, range, window, retained };
}

async function followupTabs(member: Member, params: Params, dueAt?: { gte?: Date; lt: Date }) {
  const db = getDb();
  const seller = params.seller && canMonitor(member) ? params.seller : undefined;
  const team = seller ? await dashboardTeam(member, seller) : null;
  const ownerId = team?.ownerId ?? (params.mine || isSalesperson(member) ? member.id : undefined);
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.stagePage ?? "1") || 1));
  const tabs = await Promise.all(
    followupSections.map(async (section) => {
      const tab = await openFollowups(db, member, section, ownerId, dueAt);
      const history =
        section.key === "other" &&
        !tab.count &&
        (await db.workRecord.findFirst({
          where: {
            AND: [scope(member, "followups"), scheduledSection(section)],
            ownerId,
          },
          select: { id: true },
        }));
      return { ...tab, history };
    }),
  );
  const current = tabs.find((t) => t.key === params.section) ?? tabs.find((t) => t.count) ?? tabs[0];
  const items =
    !dueAt && page > 1
      ? await stageSuggestions(db, member, (page - 1) * suggestionSize, current, ownerId)
      : current.steps;
  return {
    ownerId,
    seller,
    sellerLabel: team?.label,
    tabs: tabs.filter((t) => t.key !== "other" || t.count || t.history || current === t),
    current,
    items,
    page,
  };
}
function StageFollowups({
  member,
  params,
  items,
  sources,
  notes,
  page,
}: Pick<View, "member" | "params"> & {
  items: Awaited<ReturnType<typeof stageSuggestions>>;
  sources: Awaited<ReturnType<typeof followupSources>>;
  notes: Awaited<ReturnType<typeof inlineNotes>>;
  page: number;
}) {
  if (!items.length && page === 1) return null;
  const href = (n: number) => "?" + new URLSearchParams({ ...params, stagePage: String(n) });
  return (
    <Card title="Next steps">
      {items.length === 0 && <p>No unscheduled follow-ups for these stages.</p>}
      <div className="stage-list">
        {items.slice(0, suggestionSize).map((item) => {
          const contact = sources.get(item.id);
          return (
            <div className="stage-item" key={item.id}>
              <div>
                <div className="row">
                  <strong>{label(modules[item.kind].singular)}</strong>
                  <Badge status={displayStage(item.kind, item.status)} />
                </div>
                <Link href={recordPath(item.kind, item.id)}>
                  {item.number}
                  {contact?.customerName !== item.title && " · " + item.title}
                </Link>
                {contact?.customerName && (
                  <div>
                    <small>Customer name</small> <strong>{contact.customerName}</strong>
                  </div>
                )}
                <CallLink phone={contact?.phone} />
              </div>
              <div>
                {item.outstanding && <strong>Outstanding · {money(item.outstanding)}</strong>}
                <strong>{item.action}</strong>
                <p>
                  {item.owner.displayName}
                  {item.dueAt &&
                    " · " +
                      (item.kind === "quotes" ? "Valid through " : "Target date ") +
                      item.dueAt.toLocaleDateString("en-GB", {
                        dateStyle: "medium",
                        timeZone: member.organization.timezone,
                      })}
                </p>
              </div>
              {notes.get(item.id)}
              {item.outstanding ? (
                <Link className="secondary" href={recordPath(item.kind, item.id)}>
                  Record payment
                </Link>
              ) : (
                can(member, "followups.create") && (
                  <Link
                    className="secondary"
                    href={"/followups/new?source=" + item.id}
                    aria-label={"Schedule follow-up for " + item.number}
                  >
                    Schedule
                  </Link>
                )
              )}
            </div>
          );
        })}
      </div>
      {(page > 1 || items.length > suggestionSize) && (
        <div className="between">
          {page > 1 && <Link href={href(page - 1)}>Previous steps</Link>}
          {items.length > suggestionSize && <Link href={href(page + 1)}>More steps</Link>}
        </div>
      )}
    </Card>
  );
}
async function List({ member, kind, params: query, mode, seller }: View & {
  mode?: string;
  seller?: { id: string; displayName: string };
}) {
  const mod = modules[kind];
  const db = getDb();
  const zone = member.organization.timezone;
  const calendar = mode === "calendar";
  const invalidMonth = calendar && !!query.month && !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(query.month);
  const month = calendar
    ? query.month && !invalidMonth
      ? Temporal.PlainDate.from(query.month + "-01")
      : Temporal.Now.plainDateISO(zone).with({ day: 1 })
    : null;
  const dueFilter = kind === "followups" && !calendar ? followupDates(query, zone) : null;
  const dueAt = month
    ? {
        gte: localTime(month.toString(), zone),
        lt: localTime(month.add({ months: 1 }).toString(), zone),
      }
    : dueFilter?.window;
  const followups = kind === "followups" ? await followupTabs(member, query, dueAt) : null;
  const params = followups ? { ...query, section: followups.current.key } : query;
  const base = filters({ member, kind, params });
  // Quotes can be assigned to someone other than their creator. Keep the
  // dashboard's owner scope separate from the existing Created by filter.
  const team = params.owner && !seller && canMonitor(member) &&
    ["prospects", "leads", "quotes", "orders", "renewals", "contracts", ...financeKinds].includes(kind)
    ? await dashboardTeam(member, params.owner) : null;
  if (team) Object.assign(base, teamRecordFilter(kind, team.ownerId));
  const showOwner = !seller && ["prospects", "leads", "quotes", "orders"].includes(kind) && canMonitor(member);
  const ownerFilter = showOwner ? (
    <SellerFilter
      name="owner"
      initialId={params.owner || (params.mine ? "mine" : undefined)}
      people={[
        { id: "all", displayName: "All salespeople", normalizedEmail: "" },
        { id: "mine", displayName: "Mine", normalizedEmail: "" },
        ...(team?.people ?? await dashboardSalespeople(member.organizationId)),
      ]}
    />
  ) : team ? <input type="hidden" name="owner" value={params.owner} /> : null;
  if (followups) base.ownerId = followups.ownerId;
  const sectionQuery = followups ? "?" + new URLSearchParams({
    section: followups.current.key,
    ...(followups.seller ? { seller: followups.seller } : {}),
  }) : team ? "?" + new URLSearchParams({ owner: team.seller?.id ?? "all" }) : "";
  if (dueFilter?.period === "overdue") {
    base.status = { in: ["open", "in_progress"].filter(s => !params.status || params.status === s) };
  }
  if (seller) base.ownerId = seller.id;
  const finance = ["invoices", "payments", "credit-notes"].includes(kind);
  const period = params.period && (Object.hasOwn(periods, params.period) || params.period === "custom")
    ? params.period : "all";
  const range = finance ? dateRange(zone, period, params.from, params.to) : null;
  if (range && period !== "all") {
    base.OR = [{ effectiveAt: range.window }, { effectiveAt: null, createdAt: range.window }];
  }
  if (kind === "payments" && params.method)
    base.fields = { path: ["method"], equals: params.method };
  const adminQuotes = kind === "quotes" && orgAccess(member, "quotes.view") && orgAccess(member, "users.view");
  const creators = adminQuotes ? await db.user.findMany({
    where: { organizationId: member.organizationId },
    select: { id: true, displayName: true, normalizedEmail: true },
    orderBy: { displayName: "asc" },
  }) : [];
  const filterCreated = kind === "leads" || adminQuotes || (isSalesperson(member) && kind === "quotes")
    || (kind === "orders" && !!(seller || team));
  const prospectPeriod = params.period === "all" || period !== "all"
    ? period
    : params.from || params.to ? "custom" : "month";
  const prospectDates = kind === "prospects"
    ? dateRange(zone, prospectPeriod, params.from || params.to, params.to || params.from)
    : null;
  if (prospectDates && prospectPeriod !== "all") {
    base.createdAt = prospectDates.window;
    if (!params.period && prospectPeriod === "custom" && !prospectDates.error) {
      if (!params.from) base.createdAt = { lt: prospectDates.window.lt };
      if (!params.to) base.createdAt = { gte: prospectDates.window.gte };
    }
  }
  const priorities = mod.fields.find((field) => field.name === "priority")?.options ?? [];
  const priority = priorities.find((value) => value === params.priority);
  if (prospectDates && priority) base.fields = { path: ["priority"], equals: priority };
  const createdDates = filterCreated && (params.from || params.to)
    ? dateRange(zone, "custom", params.from || params.to, params.to || params.from) : undefined;
  if (adminQuotes && params.seller) {
    base.createdBy = creators.find(person => person.id === params.seller)?.id ?? { in: [] };
  }
  if (createdDates) base.createdAt = createdDates.error ? createdDates.window : {
    gte: params.from ? createdDates.window.gte : undefined,
    lt: params.to ? createdDates.window.lt : undefined,
  };
  const where: Prisma.WorkRecordWhereInput = followups
    ? { AND: [base, scheduledSection(followups.current)] }
    : base;
  const division = kind === "projects" && divisions.find((name) => name === params.division);
  if (division) where.team = { is: { name: division } };
  if (dueAt) where.dueAt = dueAt;
  const sourceCards = kind === "prospects" ? prospectSourceFilters(where) : [];
  const selectedSource = sourceCards.find((source) => source.key === params.source);
  const listWhere = selectedSource?.filter ?? where;
  function sourceHref(source?: string) {
    const query = new URLSearchParams();
    for (const key of ["q", "period", "status", "priority", "mine", "from", "to", "sort", "size", "owner"])
      if (params[key]) query.set(key, params[key]!);
    if (source) query.set("source", source);
    return recordPath("prospects") + (query.size ? "?" + query : "");
  }
  const statuses = Array.from(
    new Set([
      mod.initial,
      ...Object.keys(mod.states),
      ...Object.values(mod.states).flat(),
      ...(kind === "leads" ? ["won"] : []),
    ]),
  );
  const board = mode === "board" || mode === "pipeline";
  const sort =
    params.sort === "title"
      ? { title: "asc" as const }
      : calendar
        ? { dueAt: "asc" as const }
        : { createdAt: "desc" as const };
  const includeDirect = (kind === "prospects" && !priority && (!params.status || params.status === "converted"))
    || (kind === "leads" && leadStages(params.status).includes("won"));
  const [allSourcesTotal, rows, groups, orderSummary, sourceCounts, directSales] = await Promise.all([
    db.workRecord.count({ where }),
    db.workRecord.findMany({
      where: listWhere,
      include: {
        owner: { select: { displayName: true } },
        creator: adminQuotes ? { select: { displayName: true } } : false,
      },
      take: pageSize(params),
      skip: skip(params),
      orderBy: [sort, { id: "asc" }],
    }),
    db.workRecord.groupBy({ by: ["status"], where: listWhere, _count: true, _sum: { amount: true } }),
    kind === "orders" ? orderTotals(db,member.organizationId,where) : null,
    Promise.all(sourceCards.map(({ filter }) => db.workRecord.count({ where: filter }))),
    includeDirect ? directSaleCounts(member, base.createdAt, team?.ownerId ?? (params.mine ? member.id : undefined), params.q) : null,
  ]);
  const total = selectedSource ? sourceCounts[sourceCards.indexOf(selectedSource)] : allSourcesTotal;
  const steps = followups?.items.slice(0, suggestionSize) ?? [];
  const [notes, sources, payments] = await Promise.all([
    inlineNotes(member, followups || kind === "orders" ? [...rows, ...steps] : []),
    kind === "orders" || kind === "quotes" ? recordContacts(member, rows) : followupSources(member, followups ? [
      ...rows.flatMap(row => row.sourceId ? [row.sourceId] : []),
      ...steps.map(item => item.id),
    ] : []),
    kind === "orders" ? orderPayments(db, member.organizationId, rows) : [],
  ]);
  const progress = kind === "targets" ? await Promise.all(rows.map(row => targetProgress(db,member,row))) : [];
  const other = (
    {
      leads: "sales/pipeline",
      projects: "projects/board",
      followups: "followups/calendar",
      renewals: "renewals/calendar",
    } as Values
  )[kind];
  return (
    <>
      <Heading
        title={
          seller ? "Orders · " + seller.displayName : board
            ? kind === "leads"
              ? "Sales Stages"
              : "Project board"
            : calendar
              ? mod.label + " calendar"
              : followups && isSalesperson(member)
                ? "My follow-ups"
                : recordLabel(kind, isSalesperson(member))
        }
        create={
          can(member, kind + ".create") && mod.manual !== false
            ? [recordPath(kind, "new"), "New " + mod.singular]
            : undefined
        }
      >
        {(seller || mode === "all") && (
          <Link className="secondary" href={params.staff ? "/orders?staff="+encodeURIComponent(params.staff) : "/orders"}>
            Back to salespeople
          </Link>
        )}
        {kind === "customers" && orgAccess(member, "customers.create") && (
          <Link href="/customers/import" className="secondary">
            Import CSV
          </Link>
        )}
        {other && !(kind === "leads" && !mode && (isSalesperson(member) || isOrgAdmin(member))) && (
          <Link
            href={
              (mode ? recordPath(kind) : "/" + other) +
              sectionQuery
            }
            className="secondary"
          >
            {mode ? "List" : kind === "leads" ? "Sales Stages" : label(other.split("/").at(-1)!)}
          </Link>
        )}
      </Heading>
      {kind === "evaluations" && <SalesRanking member={member} params={params} />}
      <CollectionProgress member={member} kind={kind} owners={team?.ownerId} />
      {team && (
        <div className="row">
          <strong>Salesperson · {team.label}</strong>
          {kind === "payouts" && <small>Showing whole batches that include the selected salespeople.</small>}
          <Link href="?">Clear salesperson filter</Link>
        </div>
      )}
      {prospectDates && (
        <form
          key={JSON.stringify(params)}
          className="panel prospect-filters"
          aria-label="Prospect filters"
          action={recordPath(kind)}
        >
          {selectedSource && <input type="hidden" name="source" value={selectedSource.key} />}
          {ownerFilter}
          <label>
            Search records
            <input name="q" type="search" placeholder="Name or number" defaultValue={params.q} />
          </label>
          <PeriodFields
            periods={{ all: "All time", ...periods }}
            period={prospectPeriod}
            start={prospectDates.start}
            end={prospectDates.end}
          />
          <label>
            Status
            <select name="status" defaultValue={params.status}>
              <option value="">All statuses</option>
              {statuses.map((s) => <option key={s} value={s}>{s === "converted" ? "Converted (history)" : label(s)}</option>)}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={priority}>
              <option value="">All priorities</option>
              {priorities.map((p) => <option key={p} value={p}>{label(p)}</option>)}
            </select>
          </label>
          <label>
            Sort
            <select name="sort" defaultValue={params.sort}>
              <option value="">Newest</option>
              <option value="title">Name</option>
            </select>
          </label>
          <label>
            Rows per page
            <select name="size" defaultValue={params.size}>
              {[25, 50, 100].map((size) => <option key={size}>{size}</option>)}
            </select>
          </label>
          {!showOwner && !team && !isSalesperson(member) && (
            <label className="check">
              <input type="checkbox" name="mine" defaultChecked={!!params.mine} /> Mine
            </label>
          )}
          <div className="row">
            <button className="primary">Apply</button>
            <Link className="secondary" href={recordPath(kind)}>Reset</Link>
          </div>
          {prospectDates.error && <p role="alert" className="error">{prospectDates.error}</p>}
        </form>
      )}
      {sourceCards.length > 0 && (
        <nav className="prospect-sources" aria-label="Prospect sources">
          <Link className="panel" href={sourceHref()} aria-current={!selectedSource ? "page" : undefined}>
            <UserSearch aria-hidden="true" />
            <span>Total Prospects</span>
            <strong>{allSourcesTotal + (directSales?.total ?? 0)}</strong>
          </Link>
          {sourceCards.map(({ key, name, Icon }, index) => (
            <Link key={key} className="panel" href={sourceHref(key)}
              aria-current={selectedSource?.key === key ? "page" : undefined}>
              <Icon aria-hidden="true" />
              <span>{name}</span>
              <strong>{sourceCounts[index]}</strong>
            </Link>
          ))}
          <DirectBusinessCard member={member} prospect ownerId={team?.ownerId ?? (params.mine ? member.id : undefined)}
            range={prospectPeriod === "all" ? undefined : prospectDates ?? undefined} />
        </nav>
      )}
      {kind === "prospects" && !!directSales?.total && !selectedSource && (
        <small>
          Total Prospects includes {directSales.total} direct {directSales.total === 1 ? "sale" : "sales"} counted as converted.
          The table lists prospect records only.
        </small>
      )}
      {sourceCards.length > 0 && <ProspectPie counts={sourceCounts} />}
      {kind === "customers" && params.imported && (
        <p className="notice">
          Imported {params.imported} customers. Skipped {params.skipped} duplicates.
        </p>
      )}
      {followups?.seller && (
        <div className="row">
          <strong>{followups.sellerLabel}</strong>
          <Link href={"?section=" + followups.current.key}>Clear salesperson filter</Link>
        </div>
      )}
      {followups && dueFilter && (
        <form className="panel row monitor-filter" aria-label="Follow-up dates"
          key={JSON.stringify(dueFilter.retained)} action="/followups">
          <input type="hidden" name="section" value={followups.current.key} />
          {followups.seller && <input type="hidden" name="seller" value={followups.seller} />}
          {["q", "mine", "status", "sort", "size"].map(key => params[key] && (
            <input type="hidden" key={key} name={key} value={params[key]} />
          ))}
          <PeriodFields label="Due date" periods={duePeriods} period={dueFilter.period}
            start={dueFilter.range.start} end={dueFilter.range.end} />
          <button className="primary">Apply</button>
          <Link className="secondary" href={"/followups" + sectionQuery}>Reset</Link>
          {dueFilter.range.error && <p className="error" role="alert">{dueFilter.range.error}</p>}
        </form>
      )}
      {followups && (
        <FollowupCategories
          tabs={followups.tabs}
          current={followups.current.key}
          filters={{
            ...dueFilter?.retained,
            ...(followups.seller ? { seller: followups.seller } : {}),
            ...(params.mine ? { mine: "on" } : {}),
            ...(calendar && params.month && !invalidMonth ? { month: params.month } : {}),
          }}
        />
      )}
      {followups && !calendar && !dueAt && (
        <StageFollowups member={member} params={params} items={followups.items} sources={sources} notes={notes} page={followups.page} />
      )}
      <Card title={kind === "followups" && !calendar ? "Scheduled follow-ups" : undefined}>
        {selectedSource && (
          <div className="between">
            <h2>{selectedSource.name} prospects</h2>
            <Link href={sourceHref()}>All sources</Link>
          </div>
        )}
        {!prospectDates && <Filter
          key={showOwner || filterCreated || finance ? JSON.stringify(params) : followups?.current.key}
          params={params}
          clearHref={kind === "evaluations" && params.ranking ? "?ranking="+encodeURIComponent(params.ranking) : followups || (team && !showOwner) ? sectionQuery : seller && params.staff ? "?staff="+encodeURIComponent(params.staff) : undefined}
        >
          {kind === "evaluations" && params.ranking && <input type="hidden" name="ranking" value={params.ranking} />}
          {ownerFilter}
          {seller && params.staff && <input type="hidden" name="staff" value={params.staff}/>}
          {followups && <input type="hidden" name="section" value={followups.current.key} />}
          {followups?.seller && <input type="hidden" name="seller" value={followups.seller} />}
          {dueFilter && Object.entries(dueFilter.retained).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {range && <PeriodFields periods={{ all: "All time", ...periods }} period={period} start={range.start} end={range.end} />}
          {kind === "payments" && (
            <select name="method" aria-label="Payment method" defaultValue={params.method}>
              <option value="">All payment methods</option>
              {["bank transfer", "cash", "card", "cheque", "other"].map(method =>
                <option value={method} key={method}>{label(method)}</option>)}
            </select>
          )}
          {filterCreated && <>
            {adminQuotes && <SellerFilter people={creators} initialId={params.seller} label="Created by" />}
            <label>From<input type="date" name="from" defaultValue={params.from} /></label>
            <label>To<input type="date" name="to" defaultValue={params.to} /></label>
          </>}
          {kind === "projects" && (
            <select name="division" aria-label="Operations team" defaultValue={params.division}>
              <option value="">All Operations teams</option>
              {divisions.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
          <select name="status" aria-label="Status" defaultValue={params.status}>
            <option value="">All statuses</option>
            {kind === "leads" && <>
              <option value="open">Open leads</option>
              <option value="closed">Closed leads</option>
            </>}
            {statuses.map((s) => (
              <option value={s} key={s}>
                {label(displayStage(kind, s))}
              </option>
            ))}
          </select>
          <select name="sort" aria-label="Sort" defaultValue={params.sort}>
            <option value="">Newest</option>
            <option value="title">Name</option>
          </select>
          <select name="size" aria-label="Rows per page" defaultValue={params.size}>
            {[25, 50, 100].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          {month && (
            <input
              name="month"
              type="month"
              aria-label="Month"
              defaultValue={month.toString().slice(0, 7)}
            />
          )}
          {!showOwner && !seller && !team && !followups?.seller && !isSalesperson(member) && (
            <label className="check">
              <input type="checkbox" name="mine" defaultChecked={!!params.mine} />
              Mine
            </label>
          )}
        </Filter>}
        {invalidMonth && <p role="alert" className="error">Invalid month. Showing this month instead.</p>}
        {kind === "leads" && !!directSales?.total && !board && (
          <div className="panel between">
            <strong>Total leads {total + directSales.total}</strong>
            <small>
              {total} lead {total === 1 ? "record" : "records"} and {directSales.total} direct {directSales.total === 1 ? "sale" : "sales"} counted as won
            </small>
          </div>
        )}
        {orderSummary && <section aria-label="Order payment totals">
          <OrderSummary totals={orderSummary.all}/>
          <small>Total received includes advances. Paid in full shows the value of fully paid orders.</small>
        </section>}
        {range && <>
          {range.error && <p role="alert" className="error">{range.error}</p>}
          <small>Filtered by effective date, or creation date for unposted records. Invoice balances are current through today.</small>
          <FinanceSummary member={member} kind={kind} where={where} groups={groups} />
        </>}
        {createdDates?.error && <p role="alert" className="error">{createdDates.error}</p>}
        {board ? (
          <div className="board">
            {statuses.map((s) => (
              <div key={s}>
                <h3>
                  {label(s)} · {groups.find((g) => g.status === s)?._count ?? 0}
                </h3>
                {rows
                  .filter((r) => r.status === s)
                  .map((r) => (
                    <Card key={r.id}>
                      <RecordLink row={r} />
                      <p>
                        {r.owner.displayName} · {money(r.amount)}
                      </p>
                    </Card>
                  ))}
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className="row">
              {groups.map((g) => (
                <span className="badge" key={g.status}>
                  {label(displayStage(kind, g.status))} · {g._count} {mod.money && money(g._sum.amount)}
                </span>
              ))}
            </div>
            <RecordClock start={kind === "prospects" || followups ? Temporal.Now.instant().epochMilliseconds : undefined}>
            <Table
              className={followups ? "followup-records" : kind === "orders" ? "order-records" : kind === "quotes" ? "quote-records" : undefined}
              columns={[
                "Record",
                "Status",
                ...(followups ? ["Time remaining"] : []),
                ...(followups || kind === "orders" ? ["Customer name", "Latest note"] : []),
                ...(kind === "orders" ? ["Payment status", "Order total", "Advance", "Total received", "Balance due"] : []),
                ...(kind === "followups" ? ["Related stage"] : []),
                ...(kind === "quotes" ? ["Customer name", "Company name"] : []),
                ...(adminQuotes ? ["Created by"] : []),
                "Owner",
                ...(mod.money && kind !== "orders" ? ["Value"] : []),
                ...(kind === "targets" ? ["Actual", "Attainment"] : []),
                "Due",
                "Created",
                ...(kind === "prospects" ? ["Days in system"] : []),
                ...(adminQuotes ? ["Document"] : []),
              ]}
              rows={rows.map((r, index) => [
                followups ? (
                  <div className="followup-contact" key={r.id}>
                    <RecordLink row={r} />
                    <CallLink phone={sources.get(r.sourceId ?? "")?.phone} />
                  </div>
                ) : kind === "quotes" ? (
                  <div className="quote-record" key={r.id}>
                    <RecordLink row={r} />
                    <QuoteActions row={r} contact={sources.get(r.id)} />
                  </div>
                ) : <RecordLink key={r.id} row={r} />,
                ...(followups && r.dueAt && editable(kind, r.status) ? [
                  <FollowupStatus key={r.id} dueAt={r.dueAt.getTime()}>
                    <Badge status={r.status} />
                  </FollowupStatus>,
                  <TimeRemaining key={r.id} dueAt={r.dueAt.getTime()} />,
                ] : [
                  <Badge key={r.id} status={displayStage(kind, r.status)} />,
                  ...(followups ? ["—"] : []),
                ]),
                ...(followups || kind === "orders" ? [
                  sources.get(followups ? r.sourceId ?? "" : r.id)?.customerName ?? "—",
                  notes.get(r.id),
                ] : []),
                ...(kind === "orders" ? [
                  <Badge key={r.id} status={payments[index].status} />,
                  money(r.amount),
                  money(payments[index].advance),
                  money(payments[index].received),
                  money(payments[index].due),
                ] : []),
                ...(followups ? [relatedLink(sources.get(r.sourceId ?? ""))] : []),
                ...(kind === "quotes" ? [
                  sources.get(r.id)?.quoteCustomer || "—",
                  sources.get(r.id)?.companyName || "—",
                ] : []),
                ...(adminQuotes ? [r.creator.displayName] : []),
                r.owner.displayName,
                ...(mod.money && kind !== "orders" ? [money(r.amount)] : []),
                ...(kind === "targets" ? [money(progress[index].actual), progress[index].attainment] : []),
                date(r.dueAt, zone),
                date(r.createdAt, zone),
                ...(kind === "prospects" ? [
                  <ProspectAge key={r.id} createdAt={r.createdAt.getTime()} />,
                ] : []),
                ...(adminQuotes ? [<Link key={r.id} href={recordPath(kind, r.id) + "/preview"}>Preview</Link>] : []),
              ])}
            />
            </RecordClock>
          </>
        )}
        <Pager total={total} params={params} />
      </Card>
    </>
  );
}
export async function Records({
  member,
  slug,
  params,
}: {
  member: Member;
  slug: string[];
  params: Params;
}) {
  const path = slug.join("/");
  if ("/" + path === directPath || "/" + path === directPath + "/new") {
    if (!can(member, "quotes.view")) redirect("/403");
    if (slug[2] === "new") {
      if (!can(member, "customers.view")) redirect("/403");
      return <Editor member={member} kind="quotes" params={params} direct />;
    }
    return <DirectBusiness member={member} params={params} />;
  }
  const kind =
    path === "sales/pipeline"
      ? "leads"
      : Object.keys(modules)
          .sort((a, b) => modules[b].path.length - modules[a].path.length)
          .find((k) => path === modules[k].path || path.startsWith(modules[k].path + "/"));
  if (!kind) notFound();
  if (!can(member, kind + ".view")) redirect("/403");
  const [item, operation, extra] =
    path === "sales/pipeline" ? ["pipeline"] : slug.slice(modules[kind].path.split("/").length);
  if (isSalesperson(member)) {
    if (kind === "leads" && (item === "pipeline" || item === "board")) notFound();
    if (kind === "activities" && item && !uuid.safeParse(item).success) notFound();
  }
  const view = { kind, member, params };
  if (kind === "customers" && item === "import" && orgAccess(member, "customers.create"))
    return (
      <>
        <Heading title="Import customers" />
        <Card>
          <ImportCustomers />
        </Card>
      </>
    );
  if (extra) notFound();
  if (kind === "orders" && (!item || item === "staff" || item === "all")) {
    const browse = isOrgAdmin(member) && orgAccess(member,"users.view") && orgAccess(member,"orders.view");
    if (!item && browse) return <OrderStaff member={member} params={params}/>;
    if (item && !browse) notFound();
    if (item === "all" && !operation) return <List {...view} mode="all"/>;
    if (item === "staff") {
      if (!operation || !uuid.safeParse(operation).success) notFound();
      const seller = await getDb().user.findFirst({
        where: {...orderStaffScope(member),id:operation},
        select: {id:true,displayName:true},
      });
      if (!seller) notFound();
      return <List {...view} seller={seller}/>;
    }
  }
  if (kind === "activities" && item === "staff" && operation)
    return <ActivityHistory member={member} params={params} staffId={operation} />;
  if (kind === "activities" && !item) return <ActivityHistory member={member} params={params} />;
  if (!item || ["board", "pipeline", "calendar"].includes(item)) return <List {...view} mode={item} />;
  if (kind === "activities" && item === "new") redirect(recordPath(kind));
  if (item === "new") return <Editor {...view} />;
  if (!uuid.safeParse(item).success) notFound();
  const row = await getDb().workRecord.findFirst({ where: { ...scope(member, kind), id: item } });
  if (!row) notFound();
  if (operation === "edit" && kind === "quotes" && ["accepted", "cancelled"].includes(row.status)) {
    if (!can(member, "customers.view")) redirect("/403");
    return <Editor {...view} copy={row} direct />;
  }
  if (operation === "edit") return <Editor {...view} row={row} />;
  if (operation === "preview" && printable(row))
    return <Document member={member} row={row} preview />;
  if (operation) notFound();
  return <Detail member={member} kind={kind} row={row} />;
}
