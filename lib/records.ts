import "server-only";
import { schedule } from "./schedule.ts";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { can, grants, orgAccess, type Member } from "./permissions.ts";
import { activeMember } from "./member.ts";
import { check, InputError, text, uuid, version } from "./admin.ts";
import { modules, recordPath, editable, requiredReason, prospectName, prospectTitles } from "./modules.ts";
import type { Tx } from "./identity.ts";
import type { WorkRecord, Prisma } from "./generated/prisma/client.ts";

export type Values = Record<string, string>;
export class DuplicateRecord extends InputError {
  readonly path: string;
  constructor(path: string, number: string) {
    super("Possible duplicate " + number + ". Open the existing record or enter a reason to continue.");
    this.path = path;
  }
}
export type Context = { tx: Tx; member: Member; request: string };
export function scope(m: Member, kind: string, action = "view"): Prisma.WorkRecordWhereInput {
  const conditions: Prisma.WorkRecordWhereInput[] = [];
  for (const grant of grants(m, kind + "." + action)) {
    if (grant.scope === "org") return { organizationId: m.organizationId, kind };
    if (grant.scope === "team" && grant.teamId) conditions.push({ teamId: grant.teamId });
    if (grant.scope === "branch" && grant.branchId) conditions.push({ branchId: grant.branchId });
    if (["own", "assigned"].includes(grant.scope))
      conditions.push({
        ownerId: m.id,
        ...(kind === "evaluations" ? { status: { in: ["published", "acknowledged", "locked"] } } : {}),
      });
  }
  // Empty OR filters can be dropped inside compound predicates. Fail closed even when nested.
  if (!conditions.length) return { organizationId: m.organizationId, kind: { in: [] } };
  return { organizationId: m.organizationId, kind, OR: conditions };
}
export function visible(m: Member, kinds = Object.keys(modules)): Prisma.WorkRecordWhereInput {
  const permitted = kinds.filter((k) => can(m, k + ".view")).map((k) => scope(m, k));
  if (!permitted.length) return { organizationId: m.organizationId, kind: { in: [] } };
  return { organizationId: m.organizationId, OR: permitted };
}
export function localTime(value: string, zone: string) {
  const d = Temporal.PlainDateTime.from(value.includes("T") ? value : value + "T00:00");
  return new Date(d.toZonedDateTime(zone, { disambiguation: "reject" }).epochMilliseconds);
}
export function parseFields(kind: string, form: FormData) {
  const fields: Values = {};
  for (const f of modules[kind].fields) {
    const v = String(form.get(f.name) ?? "").trim();
    check(!f.required || v, "Enter " + f.label.toLowerCase() + ".");
    if (!v) continue;
    check(v.length <= (f.type === "textarea" ? 3000 : 255), "Shorten " + f.label + ".");
    if (f.options) check(f.options.includes(v), "Choose a valid " + f.label + ".");
    if (f.type === "email") z.email().parse(v);
    if (f.type === "url") z.url({ protocol: /^https?$/ }).parse(v);
    if (f.type === "number")
      check(/^\d{1,13}(\.\d{1,4})?$/.test(v), "Enter a valid non-negative " + f.label + ".");
    if (f.type === "date") z.iso.date().parse(v);
    if (f.type === "datetime-local") z.iso.datetime({ local: true }).parse(v);
    fields[f.name] = f.type === "email" ? v.toLowerCase() : v;
  }
  if (fields.probability)
    check(Number(fields.probability) <= 100, "Probability must be between 0 and 100.");
  return fields;
}
export async function numberFor(ctx: Context, kind: string, prefix = modules[kind].prefix) {
  const { organizationId, organization } = ctx.member;
  const year = Temporal.Now.plainDateISO(organization.timezone).year;
  const seq = await ctx.tx.sequence.upsert({
    where: { organizationId_kind_year: { organizationId, kind, year } },
    create: { organizationId, kind, year, counter: 1 },
    update: { counter: { increment: 1 } },
  });
  return prefix + "-" + year + "-" + String(seq.counter).padStart(5, "0");
}
export async function history(
  ctx: Context,
  row: WorkRecord,
  from?: string,
  reason?: string,
  operation?: string,
) {
  const { tx, member, request } = ctx;
  const { organizationId, id: recordId, status: toStatus, version } = row;
  const actorId = member.id;
  const action =
    row.kind +
    "." +
    (operation ?? (from === undefined ? "create" : from === toStatus ? "update" : toStatus));
  const snapshot = JSON.parse(JSON.stringify(row));
  if (toStatus === "pending_approval" || toStatus === "issued") {
    const lines = await tx.documentLine.findMany({
      where: { organizationId, documentId: recordId },
      orderBy: { position: "asc" },
      omit: { id: true, documentId: true, organizationId: true },
    });
    snapshot.lines = JSON.parse(JSON.stringify(lines));
  }
  await tx.recordEvent.create({
    data: {
      organizationId,
      recordId,
      actorId,
      action,
      fromStatus: from,
      toStatus,
      version,
      reason,
      snapshot,
    },
  });
  await tx.auditEvent.create({
    data: {
      organizationId,
      actorId,
      action,
      requestId: request,
      targetRecordId: recordId,
      branchId: row.branchId,
      outcome: "success",
      reason,
      safeDiff: { version, toStatus, from: from ?? null },
    },
  });
  if (row.ownerId !== actorId)
    await tx.notification.create({
      data: {
        organizationId,
        recipientId: row.ownerId,
        title: row.number,
        body: "Status updated to " + toStatus,
        href: recordPath(row.kind, recordId),
      },
    });
  await schedule(tx, row, member.organization.timezone);
  return row;
}
type Draft = {
  kind: string;
  title: string;
  fields: Values;
  sourceId?: string | null;
  customerId?: string | null;
  amount?: string | null;
  code?: string | null;
  dueAt?: Date | null;
  effectiveAt?: Date | null;
  ownerId?: string;
  branchId?: string;
  status?: string;
};
export async function create(ctx: Context, draft: Draft) {
  const { tx, member: m } = ctx;
  const { organizationId, id } = m;
  const { kind } = draft;
  check(can(m, kind + ".create"), "You need permission to create " + kind + ".");
  const ownerId = draft.ownerId ?? id;
  const owner = await tx.user.findUniqueOrThrow({
    where: { id: ownerId, organizationId, status: "active" },
    include: {
      memberships: {
        where: {
          effectiveFrom: { lte: new Date() },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }],
        },
        include: { team: true },
      },
    },
  });
  const branchId = draft.branchId ?? owner.primaryBranchId;
  check(branchId, "A branch is required.");
  const teamId = owner.memberships.find(
    (a) => a.team.branchId === branchId && a.team.status === "active",
  )?.teamId;
  const allowed = grants(m, kind + ".create").some(
    (g) =>
      g.scope === "org" ||
      (g.scope === "branch" && g.branchId === branchId) ||
      (g.scope === "team" && teamId && g.teamId === teamId) ||
      (["own", "assigned"].includes(g.scope) && ownerId === id && branchId === m.primaryBranchId),
  );
  check(allowed, "This record is outside your assigned scope.");
  const row = await tx.workRecord.create({
    data: {
      ...draft,
      organizationId,
      ownerId,
      branchId,
      teamId,
      number: await numberFor(ctx, kind),
      status: draft.status ?? modules[kind].initial,
      createdBy: id,
      updatedBy: id,
      currency: m.organization.baseCurrency,
    },
  });
  return history(ctx, row);
}
export async function update(
  ctx: Context,
  row: WorkRecord,
  changes: Prisma.WorkRecordUncheckedUpdateInput,
  reason?: string,
  operation?: string,
) {
  const next = await ctx.tx.workRecord.update({
    where: { id: row.id, organizationId: ctx.member.organizationId, version: row.version },
    data: { ...changes, updatedBy: ctx.member.id },
  });
  return history(ctx, next, row.status, reason, operation);
}
export async function target(ctx: Context, kind: string, input: Values, action = "update") {
  return ctx.tx.workRecord.findFirstOrThrow({
    where: {
      id: uuid.parse(input.id),
      version: version.parse(input.version),
      AND: [scope(ctx.member, kind), scope(ctx.member, kind, action)],
    },
  });
}
export async function sourceFor(ctx: Context, input: Values, kinds: string[]) {
  return ctx.tx.workRecord.findFirstOrThrow({
    where: { id: uuid.parse(input.sourceId), ...visible(ctx.member, kinds) },
  });
}
export const assignable = [
  "prospects",
  "customers",
  "leads",
  "followups",
  "contracts",
  "projects",
  "renewals",
];
export async function assign(ctx: Context, form: FormData) {
  const input = Object.fromEntries(form) as Values;
  const { kind } = input;
  const { tx, member } = ctx;
  check(
    assignable.includes(kind) && orgAccess(member, kind + ".update"),
    "Organization-wide update permission required.",
  );
  const record = await target(ctx, kind, input);
  check(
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
    ].includes(record.status),
    "Closed records retain their owner.",
  );
  const owner = await tx.user.findFirstOrThrow({
    where: {
      id: uuid.parse(input.ownerId),
      organizationId: member.organizationId,
      primaryBranchId: record.branchId,
      status: "active",
    },
  });
  const person = owner.authSubject && (await activeMember(tx, owner.authSubject));
  check(person && person.id !== record.ownerId, "Choose a different active owner in this branch.");
  if (record.teamId)
    check(
      await tx.teamMembership.count({
        where: {
          organizationId: member.organizationId,
          teamId: record.teamId,
          userId: person.id,
          effectiveFrom: { lte: new Date() },
          effectiveTo: null,
        },
      }),
      "Choose a member of the assigned team.",
    );
  for (const action of kind === "renewals" && can(person, "quotes.create")
    ? ["view"]
    : ["view", "update"]) {
    check(
      grants(person, kind + "." + action).some(
        (g) =>
          ["own", "assigned", "org"].includes(g.scope) ||
          (g.scope === "branch" && g.branchId === record.branchId) ||
          (g.scope === "team" && g.teamId === record.teamId),
      ),
      "The new owner needs permission to work on this record.",
    );
  }
  if (kind === "followups" && record.sourceId)
    await sourceFor(
      { ...ctx, member: person },
      { sourceId: record.sourceId },
      modules.followups.sources!,
    );
  if (["leads", "renewals"].includes(kind) && record.customerId)
    await sourceFor({ ...ctx, member: person }, { sourceId: record.customerId }, ["customers"]);
  await update(ctx, record, { ownerId: person.id }, text.parse(input.reason), "assign");
  return recordPath(kind, record.id);
}
async function customerDetails(ctx: Context, row: WorkRecord, allowAddressOnly = false) {
  const { tx } = ctx;
  const { id: customerId, organizationId } = row;
  const f = row.fields as Values;
  const where = { organizationId, customerId };
  const contact = await tx.contact.findFirst({ where: { ...where, isPrimary: true } });
  const data = {
    name: f.contact || row.title,
    email: f.email ?? null,
    phone: f.phone ?? null,
    isPrimary: true,
  };
  if (contact) await tx.contact.update({ where: { id: contact.id }, data });
  else if (f.email || f.phone || f.contact) await tx.contact.create({ data: { ...where, ...data } });
  // A prospect's free-form address stays on the customer until billing details are complete.
  if (allowAddressOnly && !f.city && !f.country) return;
  if (f.street || f.city || f.country) {
    check(f.city && f.country && f.street, "Enter street, city and country together.");
    const address = await tx.address.findFirst({
      where: { ...where, type: "billing", isDefault: true },
    });
    const billing = { street: f.street, city: f.city, country: f.country };
    if (address) await tx.address.update({ where: { id: address.id }, data: billing });
    else await tx.address.create({ data: { ...where, ...billing, type: "billing", isDefault: true } });
  }
}
async function follow(ctx: Context, record: WorkRecord, input: Values) {
  if (!input.nextDue) return;
  const dueAt = localTime(input.nextDue, ctx.member.organization.timezone);
  check(dueAt > new Date(), "Schedule the follow-up in the future.");
  await create(ctx, {
    kind: "followups",
    sourceId: record.id,
    customerId: record.kind === "customers" ? record.id : record.customerId,
    title: text.parse(input.nextSubject),
    dueAt,
    fields: { type: "call", priority: "normal", due: input.nextDue },
  });
}
async function checkDuplicate(
  { tx, member }: Context, kind: string, title: string, fields: Values, reason?: string, id?: string,
) {
  // Changing a prospect's title should not bypass the existing name check.
  const names = kind === "prospects"
    ? { in: [title, ...prospectTitles.map((prefix) => prefix + " " + title)] }
    : { equals: title };
  const matches: Prisma.WorkRecordWhereInput[] = [{ title: { ...names, mode: "insensitive" } }];
  for (const key of ["email", "phone"])
    if (fields[key]) matches.push({ fields: { path: [key], equals: fields[key] } });
  const duplicate = await tx.workRecord.findFirst({
    where: { AND: [scope(member, kind), { OR: matches }], id: id ? { not: id } : undefined },
  });
  if (duplicate && !reason?.trim())
    throw new DuplicateRecord(recordPath(kind, duplicate.id), duplicate.number);
  if (reason) fields.duplicateReason = text.parse(reason);
}

export async function createDirectCustomer(ctx: Context, input: Values) {
  const businessName = input.businessName?.trim().replace(/\s+/g, " ");
  const name = input.customerName?.trim() || businessName;
  check(name, "Enter a customer name or business name.");
  const title = text.parse(name);
  const form = new FormData();
  form.set("type", businessName ? "business" : input.customerType || "individual");
  if (businessName) form.set("businessName", businessName);
  form.set("source", "direct");
  form.set("consent", "unknown");
  if (input.customerNote) form.set("notes", input.customerNote);
  for (const key of ["phone", "email", "contact"]) if (input[key]) form.set(key, input[key]);
  const fields = parseFields("customers", form);
  await checkDuplicate(ctx, "customers", title, fields, input.reason);
  const customer = await create(ctx, { kind: "customers", title, fields });
  await customerDetails(ctx, customer);
  return customer;
}

export async function crmWrite(ctx: Context, form: FormData) {
  const input = Object.fromEntries(form) as Values;
  const kind = input.kind;
  const mod = modules[kind];
  const { tx, member: m } = ctx;
  const zone = m.organization.timezone;
  if (input.action === "save") {
    check(mod.manual !== false, "Activities are recorded automatically when follow-ups are completed.");
    const row = input.id ? await target(ctx, kind, input) : null;
    check(!row || editable(kind, row.status), "This record is locked.");
    const fields = parseFields(kind, form);
    const submitted = text.parse(input.title);
    const name = prospectName(submitted, fields.salutation);
    const title = fields.salutation ? fields.salutation + " " + name : name;
    check(name.length > 0, "Enter a name after the title.");
    check(title.length <= 255, "Keep the title and name within 255 characters.");
    const dueAt = fields.due ? localTime(fields.due, zone) : null;
    const effectiveAt = fields.occurred ? localTime(fields.occurred, zone) : null;
    check(!effectiveAt || effectiveAt <= new Date(), "Use a follow-up for a future activity.");
    if (kind === "followups") {
      check(
        !(row?.fields as Values | undefined)?.collectionInvoice,
        "Use Reschedule for payment reminders.",
      );
      check(dueAt && dueAt > new Date(), "A future due date is required.");
      if (row) check(row.dueAt?.getTime() === dueAt.getTime(), "Use Reschedule to change the due date.");
    }
    if (kind === "prospects" || kind === "customers")
      await checkDuplicate(ctx, kind, name, fields, input.reason, row?.id);
    const source = !row && mod.sources ? await sourceFor(ctx, input, mod.sources) : null;
    check(source?.status !== "archived", "Choose an active record.");
    const customerId = source?.kind === "customers" ? source.id : source?.customerId;
    const values = { title, fields, dueAt, effectiveAt, amount: fields.amount ?? null };
    const saved = row
      ? await update(ctx, row, values)
      : await create(ctx, {
          kind,
          ...values,
          customerId,
          sourceId: kind === "leads" ? null : source?.id,
        });
    if (kind === "customers") {
      const previous = row?.fields as Values | undefined;
      await customerDetails(ctx, saved, !!previous?.street && !previous.city && !previous.country);
    }
    await follow(ctx, saved, input);
    return input.again ? recordPath(kind, "new") : recordPath(kind, saved.id);
  }
  const row = await target(ctx, kind, input);
  const fields = row.fields as Values;
  const next = input.next;
  if (kind === "followups" && fields.collectionInvoice)
    check(
      ["in_progress", "reschedule"].includes(next),
      "Record the payment on the order to settle this reminder.",
    );
  const reason = requiredReason.includes(next) ? text.parse(input.reason) : input.reason?.trim();
  if (kind === "followups" && next === "reschedule") {
    check(["open", "in_progress"].includes(row.status), "Only open tasks can be rescheduled.");
    const dueAt = localTime(input.due, zone);
    check(dueAt > new Date(), "Schedule the follow-up in the future.");
    await update(ctx, row, { dueAt, fields: { ...fields, due: input.due } }, reason, "reschedule");
  } else {
    check(mod.states[row.status]?.includes(next), "This change is unavailable.");
    if (kind === "prospects" && next === "converted") {
      const customer = input.customerId
        ? await sourceFor(ctx, { sourceId: input.customerId }, ["customers"])
        : await create(ctx, {
            kind: "customers",
            title: row.title,
            fields: { ...fields, type: "business", consent: "unknown" },
          });
      check(customer.status === "active", "Choose an active customer.");
      if (!input.customerId) await customerDetails(ctx, customer, true);
      const amount = z
        .string()
        .regex(/^\d{1,13}(\.\d{1,4})?$/)
        .parse(input.amount);
      const lead = await create(ctx, {
        kind: "leads",
        sourceId: row.id,
        customerId: customer.id,
        title: text.parse(input.title),
        amount,
        ownerId: row.ownerId,
        fields: {
          source: fields.source,
          priority: fields.priority || "normal",
          probability: "0",
          amount,
        },
      });
      await update(ctx, row, { status: next, customerId: customer.id });
      return recordPath("leads", lead.id);
    }
    if (["lost", "disqualified"].includes(next)) {
      const open = await tx.workRecord.count({
        where: { sourceId: row.id, kind: "followups", status: { in: ["open", "in_progress"] } },
      });
      check(!open, "Complete or cancel open follow-ups first.");
    }
    if (kind === "followups" && next === "completed") {
      const outcome = text.parse(input.outcome);
      const source = await sourceFor(ctx, { sourceId: row.sourceId! }, mod.sources!);
      const now = new Date();
      await create(ctx, {
        kind: "activities",
        sourceId: source.id,
        customerId: row.customerId,
        title: row.title,
        effectiveAt: now,
        fields: {
          type: fields.type,
          outcome,
          occurred: Temporal.Now.plainDateTimeISO(zone).toString({ smallestUnit: "minute" }),
        },
      });
      await follow(ctx, source, input);
      await update(ctx, row, { status: next, effectiveAt: now, fields: { ...fields, outcome } });
    } else
      await update(
        ctx,
        row,
        {
          status: next,
          effectiveAt:
            next === "lost" ? new Date() : next === "qualified" || next === "open" ? null : undefined,
        },
        reason,
      );
  }
  return recordPath(kind, row.id);
}
