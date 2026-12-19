import { targetProgress } from "./performance.ts";
import "server-only";
import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import type { WorkRecord, DocumentLine, Prisma } from "./generated/prisma/client.ts";
import { modules, recordPath, editable, requiredReason } from "./modules.ts";
import { check, text, uuid } from "./admin.ts";
import { can, orgAccess } from "./permissions.ts";
import {
  create,
  createDirectCustomer,
  update,
  localTime,
  parseFields,
  scope,
  sourceFor,
  target,
  type Context,
  type Values,
  numberFor,
  history,
} from "./records.ts";
import { Amount, decimal, calculate, anniversary } from "./pricing.ts";
import { invoiceItems } from "./invoicing.ts";
import { availableTransitions, catalogItem, catalogPrices, validatePublication } from "./catalog.ts";
import { divisions, divisionFor } from "./operations.ts";
import type { Tx } from "./identity.ts";

type Line = Omit<DocumentLine, "id" | "organizationId" | "documentId">;
const toMoney = (record: Pick<WorkRecord, "amount">) => new Amount(record.amount?.toString() ?? "0");
const fieldsOf = (record: WorkRecord) => record.fields as Values;
const total = (values: string[]) => values.reduce((n, v) => n.add(v), new Amount(0));
const string = (value: unknown) => String(value ?? "");
function checkedMoney(value: string) {
  const n = decimal(value);
  check(n.gt(0) && n.decimalPlaces() <= 2, "Enter a positive amount with up to two decimal places.");
  return n;
}

async function buildLines(ctx: Context, form: FormData, fields: Values, kind: string) {
  const packageId = kind === "quotes" ? form.get("packageId") : null;
  const bundle = packageId
    ? await ctx.tx.workRecord.findFirstOrThrow({
        where: { ...scope(ctx.member, "packages"), id: uuid.parse(packageId), status: "published" },
        include: { lines: { orderBy: { position: "asc" } } },
      })
    : null;
  const products = bundle
    ? bundle.lines.map((l) => l.productId)
    : form.getAll("product").map((p) => uuid.parse(p));
  check(products.length && products.length <= 100, "Add at least one product.");
  if (bundle) {
    check(!form.has("product"), "Select a package or individual items.");
    fields.packageId = bundle.id;
    fields.packageNumber = bundle.number;
    fields.packageVersion = String(bundle.version);
  }
  if (kind === "price-lists") {
    check(new Set(products).size === products.length, "List each product only once.");
    check(Number.isSafeInteger(Number(fields.priority)), "Use a whole number for priority.");
  }
  const active = await ctx.tx.workRecord.findMany({
    where: { ...scope(ctx.member, "products"), id: { in: products }, status: "published" },
  });
  const prices =
    kind === "price-lists" || bundle ? undefined : await catalogPrices(ctx.tx, ctx.member, products);
  const sources = new Set<string>();
  const entries = [];
  for (const [index, id] of products.entries()) {
    const product = active.find((p) => p.id === id);
    check(product, "Choose published products you can access.");
    const f = fieldsOf(product);
    const line = bundle?.lines[index];
    const quantity = line?.quantity.toString() ?? string(form.getAll("quantity")[index]);
    const list = prices?.get(id);
    const custom = string(form.getAll("unitPrice")[index]).trim();
    const price = line?.price.toString() ?? (kind === "price-lists" || (kind === "quotes" && custom)
      ? custom
      : list?.price ?? toMoney(product).toString());
    if (list && decimal(price).eq(list.price)) sources.add(list.number);
    const discount = line?.discount.toString() || string(form.getAll("lineDiscount")[index]) || "0";
    if (kind === "price-lists")
      check(
        decimal(quantity).eq(1) && decimal(discount).isZero(),
        "Enter a unit price without discounts.",
      );
    entries.push({
      product,
      f,
      quantity,
      price,
      discount,
      percentage: !line && form.getAll("mode")[index] === "percent",
      taxRate: f.taxRate,
    });
  }
  if (sources.size) fields.priceLists = Array.from(sources).join(", ");
  const { items, ...totals } = calculate(entries, fields.discount, fields.advance);
  Object.assign(fields, {
    subtotal: totals.subtotal,
    discountTotal: totals.discount,
    net: totals.net,
    tax: totals.tax,
    total: totals.total,
    advanceDue: totals.advance,
  });
  return entries.map(({ product, f, quantity, price, taxRate }, i) => ({
    productId: product.id,
    position: i + 1,
    sku: product.code || product.number,
    description: product.title,
    unit: f.unit ?? "",
    quantity,
    price,
    taxRate: decimal(taxRate).div(100).toFixed(6),
    projectRequired: f.project === "yes",
    intervalMonths: f.type === "recurring" ? Number(f.months) : null,
    discount: items[i].discount,
    allocated: items[i].allocated,
    net: items[i].net,
    tax: items[i].tax,
    total: items[i].total,
  }));
}
type NewLine = Omit<Prisma.DocumentLineCreateManyInput, "organizationId" | "documentId" | "id">;
async function putLines(ctx: Context, row: WorkRecord, lines: NewLine[]) {
  if (lines.length)
    await ctx.tx.documentLine.createMany({
      data: lines.map((line) => ({ ...line, organizationId: row.organizationId, documentId: row.id })),
    });
}
async function copyLines(tx: Tx, row: WorkRecord): Promise<Line[]> {
  const lines = await tx.documentLine.findMany({
    where: { organizationId: row.organizationId, documentId: row.id },
    orderBy: { position: "asc" },
    omit: { organizationId: true, documentId: true, id: true },
  });
  return lines;
}
const reviewFields = ["requester", "submittedVersion", "approvalDigest", "decidedBy", "decidedAt"];
const approvalMetadata = [...reviewFields, "sentEvidence", "acceptedEvidence", "paidEvidence"];
async function approvalDigest(tx: Tx, row: WorkRecord) {
  const fields = Object.entries(fieldsOf(row))
    .filter(([key]) => !approvalMetadata.includes(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const items = await copyLines(tx, row);
  const payouts =
    row.kind === "payouts"
      ? await tx.payoutItem.findMany({
          where: { organizationId: row.organizationId, payoutId: row.id, released: false },
          select: { commissionId: true },
          orderBy: { commissionId: "asc" },
        })
      : [];
  const content = [
    row.id,
    row.title,
    row.number,
    row.currency,
    row.amount,
    row.customerId,
    row.ownerId,
    row.sourceId,
    row.dueAt,
    fields,
    items,
    payouts,
  ];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
export async function balance(
  tx: Tx,
  invoice: Pick<WorkRecord, "id" | "organizationId" | "amount">,
  asOf = new Date(),
) {
  const where = { organizationId: invoice.organizationId, effectiveAt: { lte: asOf } };
  const credits = await tx.workRecord.aggregate({
    where: { ...where, kind: "credit-notes", sourceId: invoice.id, status: "issued" },
    _sum: { amount: true },
  });
  const posted = await tx.allocationEvent.aggregate({
    where: { ...where, invoiceId: invoice.id },
    _sum: { amount: true },
  });
  const paid = new Amount(posted._sum.amount?.toString() ?? 0);
  const credited = new Amount(credits._sum.amount?.toString() ?? 0);
  const due = toMoney(invoice).minus(paid).minus(credited);
  return { paid, credited, due };
}

async function save(ctx: Context, form: FormData, input: Values) {
  const { kind } = input;
  const mod = modules[kind];
  const { tx, member } = ctx;
  const { organizationId, organization } = member;
  const row = input.id ? await target(ctx, kind, input) : null;
  if (kind === "evaluations")
    check(
      orgAccess(member, "evaluations." + (row ? "update" : "create")),
      "A reviewer must prepare this evaluation.",
    );
  check(mod.manual !== false && (!row || editable(kind, row.status)), "This document is locked.");
  const f = parseFields(kind, form);
  const title = text.parse(input.title);
  const dueAt = f.due ? localTime(f.due, organization.timezone) : null;
  if (f.start && f.due) check(f.due > f.start, "End date must be after start date.");
  let amount = f.amount ?? null;
  let ownerId = member.id;
  // Direct proposals use customerId only. The unique accepted-quote source is
  // reserved for a lead or renewal, so a customer can place repeat orders.
  const direct = kind === "quotes" && (row ? fieldsOf(row).salesChannel === "direct" : input.channel === "direct");
  if (direct) {
    check(!input.sourceId && !row?.sourceId, "A direct proposal cannot reference a lead or renewal.");
    check(can(member, "customers.view"), "You need access to customers.");
    f.salesChannel = "direct";
  }
  const source = mod.sources && !direct
    ? await sourceFor(ctx, row ? { sourceId: row.sourceId! } : input, mod.sources)
    : null;
  check(
    !source ||
      !["lost", "won", "cancelled", "void", "declined", "reversed", "lapsed"].includes(source.status),
    "This source is no longer eligible.",
  );
  let customerId = source?.customerId;
  let lines: NewLine[] = [];
  if (kind === "policies") {
    if (f.type === "commission")
      check(f.rate && decimal(f.rate).lte(100), "Specify a commission rate between 0 and 100.");
    if (f.type === "renewal")
      check(
        f.leadDays && Number.isInteger(Number(f.leadDays)) && Number(f.leadDays) <= 365,
        "Choose a lead time of up to 365 days.",
      );
    if (f.type === "evaluation") {
      const weights = f.weights?.split(",").map((v) => v.trim()) || [];
      check(
        weights.length === 3 &&
          weights.every((v) => /^\d+(\.\d{1,2})?$/.test(v)) &&
          total(weights).eq(100),
        "Three evaluation weights must total 100.",
      );
    }
  }
  if (kind === "products") {
    const previous = row ? fieldsOf(row) : undefined;
    const division = divisionFor(f.category, f.operationsTeam);
    check(division, "Choose Tech Hub or Creative Forge for this product.");
    f.operationsTeam = division;
    if (previous?.unit) f.unit = previous.unit;
    f.project ??= previous?.project ?? "no";
    f.taxRate ??= form.has("taxRate") ? "0" : (previous?.taxRate ?? "0");
    check(decimal(f.taxRate).lte(100), "Tax must be between 0 and 100 percent.");
    if (f.type === "recurring") {
      f.months ??= previous?.months ?? "1";
      check(
        Number.isInteger(Number(f.months)) && Number(f.months) > 0 && Number(f.months) <= 120,
        "Enter an interval of 1–120 months.",
      );
    }
  }
  if (["packages", "price-lists", "quotes"].includes(kind)) {
    if (kind === "quotes") {
      check(
        f.due >= Temporal.Now.plainDateISO(organization.timezone).toString(),
        "A new quote cannot be expired.",
      );
      if (source?.kind === "renewals")
        check(["due", "upcoming", "quoted"].includes(source.status), "This cycle is already accepted.");
      if (direct) customerId = row ? row.customerId : input.customerId;
      const customerNote = direct && !row
        ? string(input.customerNote).replace(/\r\n?/g, "\n").trim()
        : "";
      const customer = direct && !row && input.customerId === "new"
        ? await createDirectCustomer(ctx, { ...input, customerNote })
        : await sourceFor(ctx, { sourceId: customerId! }, ["customers"]);
      if (direct) {
        check(customer.status === "active", "Choose an active customer.");
        if (input.customerId !== "new" && customerNote) {
          const writable = await tx.workRecord.findFirst({
            where: { ...scope(member, "customers", "update"), id: customer.id },
            select: { id: true },
          });
          check(writable, "You need permission to add notes to this customer.");
          const fields = fieldsOf(customer);
          const notes = [fields.notes, customerNote].filter(Boolean).join("\n\n");
          check(notes.length <= 3000, "Keep the customer's combined notes within 3,000 characters.");
          await update(ctx, customer, { fields: { ...fields, notes } });
        }
        customerId = customer.id;
        const businessName = fieldsOf(customer).businessName;
        if (businessName && businessName !== customer.title) f.customerBusinessName = businessName;
      }
      f.customer = customer.title;
      f.address = fieldsOf(customer).street || "";
    }
    lines = await buildLines(ctx, form, f, kind);
    amount = f.total;
  }
  if (source && kind === "invoices") {
    check(
      ["confirmed", "handed_over", "completed", "accepted", "awaiting_activation"].includes(
        source.status,
      ),
      "Select a confirmed order or an accepted renewal.",
    );
    const quantities = new Map<number, string>();
    for (const [key, value] of form)
      if (key.startsWith("bill-")) quantities.set(Number(key.slice(5)), String(value));
    const invoice = await invoiceItems(tx, source, quantities);
    lines = invoice.lines;
    Object.assign(f, invoice.totals);
    for (const key of ["customer", "address"]) f[key] = fieldsOf(source)[key] || "";
    amount = invoice.totals.total;
  }
  if (source && ["payments", "credit-notes"].includes(kind)) {
    check(source.status === "issued", "Choose an issued invoice.");
    f.invoiceNumber = source.number;
    f.customer = fieldsOf(source).customer || "";
    check(
      checkedMoney(f.amount).lte((await balance(tx, source)).due),
      "Amount exceeds the outstanding balance.",
    );
    if (kind === "payments")
      check(
        localTime(f.received, organization.timezone) <= new Date(),
        "The received time is in the future.",
      );
  }
  if (kind === "projects" && source) {
    check(
      source.status === "handed_over" &&
        !fieldsOf(source).operationsProject &&
        (await tx.documentLine.count({ where: { documentId: source.id, projectRequired: true } })),
      "Choose a handed-over order with a project requirement.",
    );
    check(f.tasks.split("\n").length <= 100, "Use up to 100 tasks.");
  }
  if (kind === "contracts" && source) {
    const eligible = (await copyLines(tx, source)).filter((line) => line.intervalMonths);
    check(
      eligible.length && eligible.every((l) => l.intervalMonths === eligible[0].intervalMonths),
      "Select recurring items with the same billing interval.",
    );
    f.months = String(eligible[0].intervalMonths);
    f.cycle = "0";
    lines = eligible;
    amount = total(eligible.map((l) => String(l.total))).toFixed(2);
  }
  if (kind === "commissions" && source) {
    check(["posted", "reconciled"].includes(source.status), "Only posted collections can qualify.");
    const day = Temporal.Instant.from(source.effectiveAt!.toISOString())
      .toZonedDateTimeISO(organization.timezone)
      .toPlainDate()
      .toString();
    const rules = await tx.workRecord.findMany({
      where: {
        organizationId,
        kind: "policies",
        status: "published",
        fields: { path: ["type"], equals: "commission" },
      },
    });
    const rule = rules.find((r) => fieldsOf(r).start <= day && fieldsOf(r).due > day);
    check(rule, "Publish a commission policy covering the posting date first.");
    f.rate = fieldsOf(rule).rate;
    f.policy = rule.number;
    const invoice = await tx.workRecord.findFirstOrThrow({
      where: { ...scope(member, "invoices"), id: source.sourceId! },
    });
    const order = await tx.workRecord.findFirstOrThrow({
      where: { id: invoice.sourceId!, organizationId },
    });
    ownerId = order.ownerId;
    check(decimal(f.rate).lte(100) && toMoney(invoice).gt(0), "Check the rate and invoice value.");
    const net = decimal(fieldsOf(invoice).net);
    const basis = toMoney(source).mul(net).div(toMoney(invoice));
    f.basis = basis.toFixed(4);
    amount = basis.mul(f.rate).div(100).toFixed(2);
  }
  if (kind === "targets") {
    checkedMoney(f.amount);
    if (f.goal) checkedMoney(f.goal);
    if (input.ownerId) {
      check(
        input.ownerId === member.id || orgAccess(member, "targets.create"),
        "You can only assign your own targets.",
      );
      const selected = await tx.user.findUniqueOrThrow({
        where: { organizationId, id: uuid.parse(input.ownerId), status: "active" },
      });
      ownerId = selected.id;
    }
  }
  if (kind === "evaluations" && source) {
    check(source.status === "locked", "Lock the target before reviewing it.");
    ownerId = source.ownerId;
    f.actual = fieldsOf(source).actual;
    f.attainment = fieldsOf(source).attainment;
  }
  const payoutIds = kind === "payouts" ? form.getAll("commission").map((id) => uuid.parse(id)) : [];
  if (kind === "payouts") {
    check(!row && payoutIds.length > 0, "Select approved commissions for a new payout.");
    const eligible = await tx.workRecord.findMany({
      where: { ...scope(member, "commissions", "update"), id: { in: payoutIds }, status: "approved" },
    });
    check(eligible.length === payoutIds.length, "Some commissions are unavailable.");
    amount = total(eligible.map((e) => toMoney(e).toString())).toFixed(2);
  }
  const code = kind === "products" ? (row?.code ?? null) : f.code || null;
  const values = { title, fields: f, dueAt, amount, code,
    ...(kind === "quotes" && row ? { status: "draft", effectiveAt: null } : {}),
  };
  const saved = row
    ? await update(ctx, row, values)
    : await create(ctx, { kind, ...values, customerId, sourceId: source?.id, ownerId });
  if (lines.length) {
    if (row) await tx.documentLine.deleteMany({ where: { documentId: row.id, organizationId } });
    await putLines(ctx, saved, lines);
  }
  for (const id of payoutIds) {
    const entry = await tx.workRecord.findUniqueOrThrow({
      where: { id, organizationId, status: "approved" },
    });
    await tx.payoutItem.create({ data: { organizationId, payoutId: saved.id, commissionId: id } });
    await update(ctx, entry, { status: "allocated_to_batch" });
  }
  return input.again ? recordPath(kind, "new") : recordPath(kind, saved.id);
}

async function issueOrPost(ctx: Context, row: WorkRecord, next: string) {
  const { tx, member } = ctx;
  const { kind, organizationId, sourceId } = row;
  const source = await tx.workRecord.findFirstOrThrow({ where: { id: sourceId!, organizationId } });
  if (kind === "invoices") {
    check(
      ["confirmed", "handed_over", "completed", "accepted", "awaiting_activation"].includes(
        source.status,
      ),
      "Order or renewal is no longer billable.",
    );
    const existing = await tx.workRecord.aggregate({
      where: { sourceId, kind, status: "issued", organizationId },
      _sum: { amount: true },
    });
    check(
      toMoney(row)
        .add(existing._sum.amount?.toString() || 0)
        .lte(toMoney(source)),
      "Order is already billed.",
    );
    const draft = await copyLines(tx, row);
    const fresh = await invoiceItems(
      tx,
      source,
      new Map(draft.map((l) => [l.position, l.quantity.toString()])),
    );
    check(
      draft.length === fresh.lines.length &&
        draft.every(
          (l, i) => l.net.eq(String(fresh.lines[i].net)) && l.tax.eq(String(fresh.lines[i].tax)),
        ),
      "Billing changed. Recalculate this draft before issuing.",
    );
    return;
  }
  check(source.kind === "invoices" && source.status === "issued", "The invoice is no longer issued.");
  if (next === "reversed") {
    const commission = await tx.workRecord.findFirst({
      where: { sourceId: row.id, organizationId, kind: "commissions", status: { not: "rejected" } },
    });
    if (commission) {
      check(
        !["paid", "allocated_to_batch"].includes(commission.status),
        "Resolve the payout before reversing the payment.",
      );
      await update(ctx, commission, { status: "rejected" }, "Payment reversed");
    }
  } else
    check(
      toMoney(row).lte((await balance(tx, source)).due),
      "Outstanding value changed. Review the invoice.",
    );
  if (kind === "payments")
    await tx.allocationEvent.create({
      data: {
        organizationId,
        actorId: member.id,
        paymentId: row.id,
        invoiceId: source.id,
        action: next,
        amount: next === "posted" ? toMoney(row).toString() : toMoney(row).negated().toString(),
      },
    });
}

async function contractPeriod(ctx: Context, contract: WorkRecord, cycle: number, amount: string) {
  const { tx } = ctx;
  const f = fieldsOf(contract);
  const start = anniversary(f.start, Number(f.months), cycle);
  const end = anniversary(f.start, Number(f.months), cycle + 1);
  await tx.contractPeriod.create({
    data: {
      organizationId: contract.organizationId,
      contractId: contract.id,
      cycle,
      start: new Date(start),
      endExclusive: new Date(end),
      amount,
    },
  });
  return {
    dueAt: localTime(end, ctx.member.organization.timezone),
    fields: { ...f, cycle: String(cycle) },
  };
}
// Only the order workflow supplies the parent, owner, amounts and child kinds.
// Sales staff do not get general invoice, receipt or project write permissions.
async function orderChild(
  ctx: Context,
  parent: WorkRecord,
  kind: "invoices" | "payments" | "projects" | "followups",
  fields: Values,
  title: string,
  amount?: string,
  dueAt?: Date,
  projectTeamId?: string,
) {
  const { organizationId, branchId, teamId, ownerId, customerId, currency } = parent;
  check(organizationId === ctx.member.organizationId, "Invalid order.");
  const row = await ctx.tx.workRecord.create({
    data: {
      organizationId,
      branchId,
      teamId: kind === "projects" ? projectTeamId : teamId,
      ownerId,
      customerId,
      currency,
      sourceId: parent.id,
      kind,
      title,
      fields,
      amount,
      dueAt,
      number: await numberFor(ctx, kind),
      status: modules[kind].initial,
      createdBy: ctx.member.id,
      updatedBy: ctx.member.id,
      code: kind === "payments" ? fields.code : null,
    },
  });
  return history(ctx, row);
}

async function orderInvoice(ctx: Context, order: WorkRecord) {
  const { tx } = ctx;
  const existing = await tx.workRecord.findMany({
    where: {
      organizationId: order.organizationId,
      sourceId: order.id,
      kind: "invoices",
      status: "issued",
    },
  });
  if (existing.length) {
    check(
      existing.length === 1 && toMoney(existing[0]).eq(toMoney(order)),
      "Resolve partial invoices with Finance before recording payment.",
    );
    return existing[0];
  }
  check(order.status === "confirmed", "No issued invoice for this order.");
  check(
    !(await tx.workRecord.count({
      where: {
        organizationId: order.organizationId,
        sourceId: order.id,
        kind: "invoices",
        status: "draft",
      },
    })),
    "Resolve the draft invoice with Finance before recording payment.",
  );
  const { lines, totals } = await invoiceItems(tx, order, new Map());
  const f = fieldsOf(order);
  check(toMoney(order).eq(totals.total), "Review the order amount before billing.");
  const draft = await orderChild(
    ctx,
    order,
    "invoices",
    {
      ...totals,
      customer: f.customer || "",
      address: f.address || "",
      terms: f.terms || "",
      dueOnDelivery: "yes",
    },
    order.title,
    totals.total,
  );
  await putLines(ctx, draft, lines);
  await issueOrPost(ctx, draft, "issued");
  return update(ctx, draft, {
    status: "issued",
    number: await numberFor(ctx, "invoices-issued", "INV"),
    effectiveAt: new Date(),
  });
}

export async function deliveryItems(tx: Tx, document: WorkRecord) {
  const lines = await tx.documentLine.findMany({
    where: { organizationId: document.organizationId, documentId: document.id },
    select: { position: true, quantity: true, description: true, product: { select: { fields: true } } },
    orderBy: { position: "asc" },
  });
  const plan = fieldsOf(document).divisionPlan?.split("|");
  return lines.map(({ product, ...line }, index) => {
    const fields = product.fields as Values;
    const division = plan
      ? divisions.find((d) => d === plan[index])
      : divisionFor(fields.category || "", fields.operationsTeam);
    return { ...line, division };
  });
}

async function routeItems(tx: Tx, document: WorkRecord, input: Values) {
  const items = await deliveryItems(tx, document);
  check(items.length, "This order has no products.");
  return items.map((item) => {
    const division = item.division ?? divisions.find((d) => d === input["team-" + item.position]);
    check(division, "Choose an Operations team for " + item.description + ".");
    return { ...item, division };
  });
}

async function recordOrderPayment(ctx: Context, input: Values) {
  const { tx, member } = ctx;
  const order = await target(ctx, "orders", input, "create");
  const advance = input.next === "advance_received";
  check(
    order.ownerId === member.id &&
      (advance ? order.status === "confirmed" : ["handed_over", "completed"].includes(order.status)),
    "Only the assigned salesperson can record payment at this stage.",
  );
  const quote = await sourceFor(ctx, { sourceId: order.sourceId! }, ["quotes"]);
  check(quote.status === "accepted", "Customer acceptance is required.");
  const amount = checkedMoney(input.amount);
  const code = text.parse(input.code);
  const method = text.parse(input.method);
  check(
    modules.payments.fields.find((field) => field.name === "method")!.options!.includes(method),
    "Choose a payment method.",
  );
  const invoice = await orderInvoice(ctx, order);
  const before = await balance(tx, invoice);
  check(amount.lte(before.due), "Amount exceeds the outstanding balance.");
  if (advance) check(before.paid.isZero(), "An advance is already recorded. Do not enter it twice.");
  const now = new Date();
  const received = Temporal.Now.plainDateTimeISO(member.organization.timezone).toString({
    smallestUnit: "minute",
  });
  const payment = await orderChild(
    ctx,
    invoice,
    "payments",
    {
      customer: fieldsOf(invoice).customer || "",
      invoiceNumber: invoice.number,
      amount: amount.toFixed(2),
      method,
      code,
      received,
    },
    (advance ? "Advance" : "Payment") + " · " + order.number,
    amount.toFixed(2),
  );
  await issueOrPost(ctx, payment, "posted");
  const receipt = await update(ctx, payment, {
    status: "posted",
    effectiveAt: now,
    number: await numberFor(ctx, "payments-posted", "RCP"),
  });
  if (advance) {
    const f = fieldsOf(order);
    const items = await routeItems(tx, order, input);
    const projectNumbers = [];
    for (const division of divisions) {
      const assigned = items.filter((item) => item.division === division);
      if (!assigned.length) continue;
      const team = await tx.team.findFirst({
        where: {
          organizationId: order.organizationId,
          branchId: order.branchId,
          name: division,
          status: "active",
          archivedAt: null,
        },
        select: { id: true },
      });
      check(team, "Set up the " + division + " team for this branch before handover.");
      const project = await orderChild(
        ctx,
        order,
        "projects",
        {
          start: received.slice(0, 10),
          priority: "normal",
          criteria: f.terms || order.title,
          tasks: assigned.map((item) => item.quantity.toString() + " × " + item.description).join("\n"),
          operationsTeam: division,
          handover: order.number,
          customer: f.customer || "",
        },
        (division + " · " + order.title).slice(0, 255),
        undefined,
        undefined,
        team.id,
      );
      projectNumbers.push(project.number);
    }
    await update(ctx, order, {
      status: "handed_over",
      fields: {
        ...f,
        advanceReceived: amount.toFixed(2),
        invoiceNumber: invoice.number,
        advanceReceipt: receipt.number,
        operationsProject: projectNumbers.join(", "),
      },
    });
  } else {
    await update(
      ctx,
      order,
      { fields: { ...fieldsOf(order), lastReceipt: receipt.number } },
      undefined,
      "payment",
    );
    if (order.status === "completed") await syncCollection(ctx, order, invoice);
  }
  return recordPath("orders", order.id);
}

async function syncCollection(ctx: Context, order: WorkRecord, invoice: WorkRecord) {
  const { tx } = ctx;
  const { due } = await balance(tx, invoice);
  const task = await tx.workRecord.findFirst({
    where: {
      organizationId: order.organizationId,
      sourceId: order.id,
      kind: "followups",
      fields: { path: ["collectionInvoice"], equals: invoice.id },
      status: { in: ["open", "in_progress"] },
    },
  });
  if (due.lte(0)) {
    if (task)
      await update(ctx, task, {
        status: "completed",
        effectiveAt: new Date(),
        fields: { ...fieldsOf(task), outcome: "Balance settled" },
      });
    return;
  }
  const title =
    "Collect LKR " +
    due.toFixed(2) +
    " · " +
    order.number +
    " · " +
    (fieldsOf(order).customer || order.title);
  if (task) {
    await update(ctx, task, { title: title.slice(0, 255) });
    return;
  }
  await orderChild(
    ctx,
    order,
    "followups",
    {
      type: "payment reminder",
      priority: "high",
      collectionInvoice: invoice.id,
      due: Temporal.Now.plainDateTimeISO(ctx.member.organization.timezone).toString({
        smallestUnit: "minute",
      }),
      notes: "Operations completed the project. Open the order to record the remaining payment.",
    },
    title.slice(0, 255),
    undefined,
    new Date(),
  );
}

export async function commercialWrite(ctx: Context, form: FormData) {
  const input = Object.fromEntries(form) as Values;
  const { member, tx } = ctx;
  const { kind, next } = input;
  const { organizationId, organization } = member;
  if (input.action === "save") return save(ctx, form, input);
  if (kind === "orders" && ["advance_received", "balance_received"].includes(next))
    return recordOrderPayment(ctx, input);
  const decision = kind !== "quotes" && ["approved", "rejected"].includes(next);
  const row = await target(ctx, kind, input, decision ? "approve" : "update");
  if (kind === "evaluations" && next !== "acknowledged")
    check(orgAccess(member, "evaluations.update"), "A reviewer must manage this evaluation.");
  const f = { ...fieldsOf(row) };
  const now = new Date();
  const today = Temporal.Now.plainDateISO(organization.timezone).toString();
  const reason = requiredReason.includes(next) ? text.parse(input.reason) : undefined;
  const back = recordPath(kind, row.id);
  if (kind === "projects" && next === "tasks" && row.status === "active") {
    f.completed = form
      .getAll("task")
      .map((id) => z.coerce.number().int().nonnegative().parse(id))
      .join(",");
    await update(ctx, row, { fields: f }, undefined, "tasks");
    return back;
  }
  check(availableTransitions(member, row).includes(next), "Invalid transition.");
  if (catalogItem(kind) && next === "draft") {
    for (const key of approvalMetadata) delete f[key];
    await update(ctx, row, { status: next, fields: f });
    return back + "/edit";
  }
  const changes: Prisma.WorkRecordUncheckedUpdateInput = { status: next, fields: f };
  if (kind === "orders" && next === "handed_over") {
    const invoice = await orderInvoice(ctx, row);
    check(
      (await balance(tx, invoice)).paid.gt(0),
      "Record the advance before handing over to Operations.",
    );
  }
  if (kind === "orders" && next === "completed")
    check(!f.operationsProject, "Operations must complete the linked project.");
  if (kind === "projects") {
    if (row.status === "active" && next === "closed")
      check(f.handover, "Submit the completed tasks for acceptance first.");
    if (f.handover) {
      check(
        !["cancelled", "awaiting_acceptance"].includes(next),
        "Complete or pause the assigned project.",
      );
      const order = await tx.workRecord.findFirstOrThrow({
        where: { id: row.sourceId!, organizationId, kind: "orders", status: "handed_over" },
      });
      const projects = fieldsOf(order).operationsProject?.split(", ") ?? [];
      check(projects.includes(row.number), "Project does not match the handover.");
      const invoice = await orderInvoice(ctx, order);
      if (next === "active") {
        check(
          (await balance(tx, invoice)).paid.gt(0),
          "The advance must be received before work starts.",
        );
        if (row.status === "pending") changes.ownerId = member.id;
      }
      if (next === "closed") {
        f.closedEvidence = text.parse(input.evidence);
        f.completed = f.tasks
          .split("\n")
          .map((_, index) => index)
          .join(",");
        const completed = await tx.workRecord.count({
          where: {
            organizationId,
            sourceId: order.id,
            kind: "projects",
            status: "closed",
            number: { in: projects },
          },
        });
        if (completed + 1 < projects.length) {
          await update(ctx, row, changes, undefined, "closed");
          return back;
        }
        if (fieldsOf(invoice).dueOnDelivery && !invoice.dueAt)
          await update(
            ctx,
            invoice,
            {
              dueAt: localTime(today, organization.timezone),
              fields: { ...fieldsOf(invoice), due: today },
            },
            undefined,
            "delivered",
          );
        await update(ctx, order, { status: "completed" });
        await syncCollection(ctx, order, invoice);
      }
    }
  }
  if (["packages", "price-lists"].includes(kind) && next === "published")
    await validatePublication(tx, row);
  if (kind === "quotes" && next === "draft") {
    for (const key of approvalMetadata) delete f[key];
  }
  if (kind === "policies" && next === "published") {
    const existing = await tx.workRecord.findMany({
      where: { organizationId, kind, status: "published", fields: { path: ["type"], equals: f.type } },
    });
    check(
      !existing.some((p) => fieldsOf(p).start < f.due && fieldsOf(p).due > f.start),
      "A published policy already covers part of this period.",
    );
  }
  if (next === "pending_approval") {
    f.requester = member.id;
    f.submittedVersion = String(row.version + 1);
    f.approvalDigest = await approvalDigest(tx, row);
  }
  if (decision || (kind !== "quotes" && row.status === "approved" && next !== "cancelled")) {
    check(
      f.approvalDigest === (await approvalDigest(tx, row)),
      "Submitted content changed. Request a new review.",
    );
  }
  if (decision) {
    check(
      f.requester !== member.id &&
        row.createdBy !== member.id &&
        f.submittedVersion === String(row.version),
      "A different approver must review the submitted version.",
    );
    if (kind === "commissions")
      check(row.ownerId !== member.id, "You cannot approve your own earnings.");
    if (kind === "payouts")
      check(
        !(await tx.payoutItem.count({
          where: { payoutId: row.id, commission: { ownerId: member.id } },
        })),
        "A beneficiary cannot approve a payout.",
      );
    f.decidedBy = member.displayName;
    f.decidedAt = now.toISOString();
  }
  if (kind === "quotes") {
    if (next !== "draft") for (const key of reviewFields) delete f[key];
    if (["sent", "accepted"].includes(next)) {
      check(f.due >= today, "The quote has expired.");
      f[next + "Evidence"] = text.parse(input.evidence);
    }
    if (next === "accepted") {
      const direct = f.salesChannel === "direct";
      const source = direct
        ? await sourceFor(ctx, { sourceId: row.customerId! }, ["customers"])
        : await sourceFor(ctx, { sourceId: row.sourceId! }, ["leads", "renewals"]);
      if (direct) check(!row.sourceId && source.status === "active", "Choose an active customer.");
      check(
        !["won", "lost", "declined", "renewed", "accepted", "awaiting_activation"].includes(
          source.status,
        ),
        "Opportunity already closed.",
      );
      await update(ctx, row, changes);
      const lines = await copyLines(tx, row);
      if (direct || source.kind === "leads") {
        const items = await routeItems(tx, row, input);
        const order = await create(ctx, {
          kind: "orders",
          title: row.title,
          sourceId: row.id,
          customerId: row.customerId,
          ownerId: direct ? row.ownerId : source.ownerId,
          branchId: direct ? row.branchId : source.branchId,
          amount: toMoney(row).toString(),
          fields: {
            ...f,
            divisionPlan: items.map((item) => item.division).join("|"),
            operationsTeams: [...new Set(items.map((item) => item.division))].join(", "),
          },
          effectiveAt: now,
        });
        await putLines(ctx, order, lines);
        if (!direct) await update(ctx, source, { status: "won", effectiveAt: now });
        return recordPath("orders", order.id);
      }
      await putLines(ctx, source, lines);
      await update(ctx, source, {
        status: "accepted",
        amount: row.amount,
        fields: {
          ...fieldsOf(source),
          net: f.net,
          tax: f.tax,
          total: f.total,
          customer: f.customer,
          terms: f.terms,
        },
      });
      return recordPath("renewals", source.id);
    }
  }
  if (kind === "orders" && next === "cancelled") {
    check(
      !(await tx.workRecord.count({
        where: { sourceId: row.id, organizationId, status: { notIn: ["cancelled", "void"] } },
      })),
      "Resolve linked work and billing first.",
    );
  }
  if (next === "void") {
    const { paid, credited } = await balance(tx, row);
    check(paid.isZero() && credited.isZero(), "Reverse payments and resolve credits before voiding.");
  }
  if (["issued", "posted", "reversed"].includes(next)) {
    await issueOrPost(ctx, row, next);
    if (next !== "reversed") {
      changes.effectiveAt = now;
      changes.number = await numberFor(
        ctx,
        kind + "-" + next,
        kind === "payments" ? "RCP" : kind === "invoices" ? "INV" : "CR",
      );
    }
  }
  if (next === "reconciled" || next === "paid" || next === "closed" || next === "handed_over")
    f[next + "Evidence"] = text.parse(input.evidence);
  if (kind === "projects" && next === "awaiting_acceptance") {
    const done = new Set(f.completed?.split(",") ?? []);
    check(
      f.tasks.split("\n").every((_, i) => done.has(String(i))),
      "Finish every required task before delivery.",
    );
  }
  if (kind === "contracts" && next === "active" && row.status === "pending") {
    Object.assign(changes, await contractPeriod(ctx, row, 0, toMoney(row).toString()));
  }
  if (kind === "contracts" && next === "generate") {
    const cycle = Number(f.cycle) + 1;
    const start = anniversary(f.start, Number(f.months), cycle);
    const end = anniversary(f.start, Number(f.months), cycle + 1);
    const renewal = await create(ctx, {
      kind: "renewals",
      sourceId: row.id,
      customerId: row.customerId,
      title: row.title + " · Cycle " + cycle,
      ownerId: row.ownerId,
      amount: toMoney(row).toString(),
      dueAt: localTime(start, organization.timezone),
      fields: { cycle: String(cycle), start, end },
      status: start <= today ? "due" : "upcoming",
    });
    return recordPath("renewals", renewal.id);
  }
  if (kind === "renewals" && next === "due") check(f.start <= today, "Renewal date has not arrived.");
  if (kind === "renewals" && next === "renewed") {
    const contract = await sourceFor(ctx, { sourceId: row.sourceId! }, ["contracts"]);
    check(
      contract.status === "active" && Number(fieldsOf(contract).cycle) + 1 === Number(f.cycle),
      "Check the contract and cycle.",
    );
    const invoices = await tx.workRecord.findMany({
      where: { organizationId, kind: "invoices", sourceId: row.id, status: "issued" },
    });
    check(
      invoices.length > 0 && total(invoices.map((i) => toMoney(i).toString())).eq(toMoney(row)),
      "Invoice the accepted renewal first.",
    );
    for (const invoice of invoices)
      check((await balance(tx, invoice)).due.isZero(), "A balance remains on the renewal.");
    const period = await contractPeriod(ctx, contract, Number(f.cycle), toMoney(row).toString());
    await update(ctx, contract, { ...period, amount: row.amount }, undefined, "period");
    changes.effectiveAt = now;
  }
  if (kind === "payouts" && ["paid", "cancelled", "rejected"].includes(next)) {
    const items = await tx.payoutItem.findMany({
      where: { organizationId, payoutId: row.id, released: false },
      include: { commission: true },
    });
    for (const item of items) {
      check(item.commission.status === "allocated_to_batch", "Review the payout entries.");
      await update(ctx, item.commission, { status: next === "paid" ? "paid" : "approved" });
    }
    if (next !== "paid")
      await tx.payoutItem.updateMany({
        where: { organizationId, payoutId: row.id },
        data: { released: true },
      });
  }
  if (kind === "targets" && next === "locked") {
    check(f.due <= today, "Wait for the target period to finish.");
    check(orgAccess(member, f.metric + ".view"), "You need access to verify this metric.");
    Object.assign(f, await targetProgress(tx, member, row));
  }
  if (next === "acknowledged")
    check(row.ownerId === member.id, "Only the employee may acknowledge this review.");
  await update(ctx, row, changes, reason);
  if (
    (kind === "payments" && ["posted", "reversed"].includes(next)) ||
    (kind === "credit-notes" && next === "issued")
  ) {
    const invoice = await tx.workRecord.findFirstOrThrow({
      where: { organizationId, id: row.sourceId!, kind: "invoices" },
    });
    const order = await tx.workRecord.findFirst({
      where: { organizationId, id: invoice.sourceId!, kind: "orders", status: "completed" },
    });
    if (order && fieldsOf(order).operationsProject) await syncCollection(ctx, order, invoice);
  }
  return back;
}
