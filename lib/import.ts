import { z } from "zod";
import { check } from "./admin";
import { orgAccess } from "./permissions";
import { scope, type Context } from "./records";
import { randomUUID } from "node:crypto";
const field = z.string().trim().max(255);
const columns = z.object({
  name: field.min(1),
  email: z.union([z.email(), z.literal("")]),
  phone: field,
  contact: field,
  industry: field,
  website: field,
});
export async function importCustomers(ctx: Context, form: FormData) {
  const { tx, member, request } = ctx;
  const { organizationId, id: actorId, primaryBranchId } = member;
  check(
    primaryBranchId && orgAccess(member, "customers.create") && orgAccess(member, "customers.view"),
    "Customer import requires organization-wide customer access.",
  );
  const data = z
    .array(columns)
    .min(1)
    .max(200)
    .parse(JSON.parse(String(form.get("rows"))));
  const existing = await tx.workRecord.findMany({
    where: {
      AND: [
        scope(member, "customers"),
        {
          OR: data.flatMap((r) => [
            { title: { equals: r.name, mode: "insensitive" as const } },
            ...(r.email ? [{ fields: { path: ["email"], equals: r.email.toLowerCase() } }] : []),
            ...(r.phone ? [{ fields: { path: ["phone"], equals: r.phone } }] : []),
          ]),
        },
      ],
    },
    select: { title: true, fields: true },
  });
  const seen = new Set<string>();
  for (const row of existing) {
    const f = row.fields as Record<string, string>;
    for (const v of [row.title, f.email, f.phone]) if (v) seen.add(v.toLowerCase());
  }
  const records = [];
  const contacts = [];
  const year = Number(
    new Intl.DateTimeFormat("en", { year: "numeric", timeZone: member.organization.timezone }).format(
      new Date(),
    ),
  );
  const unique = data.filter((row) => {
    const keys = [row.name, row.email, row.phone].filter(Boolean).map((v) => v.toLowerCase());
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
  if (unique.length) {
    const seq = await tx.sequence.upsert({
      where: { organizationId_kind_year: { organizationId, kind: "customers", year } },
      create: { organizationId, kind: "customers", year, counter: unique.length },
      update: { counter: { increment: unique.length } },
    });
    for (const [i, row] of unique.entries()) {
      const id = randomUUID();
      const number = "CUS-" + year + "-" + String(seq.counter - unique.length + i + 1).padStart(5, "0");
      records.push({
        id,
        organizationId,
        branchId: primaryBranchId,
        ownerId: actorId,
        createdBy: actorId,
        updatedBy: actorId,
        kind: "customers",
        number,
        status: "active",
        title: row.name,
        fields: {
          ...row,
          email: row.email.toLowerCase(),
          source: "other",
          type: "business",
          consent: "unknown",
        },
      });
      if (row.email || row.phone || row.contact)
        contacts.push({
          organizationId,
          customerId: id,
          name: row.contact || row.name,
          email: row.email.toLowerCase() || null,
          phone: row.phone || null,
          isPrimary: true,
        });
    }
    const created = await tx.workRecord.createManyAndReturn({ data: records });
    if (contacts.length) await tx.contact.createMany({ data: contacts });
    await tx.recordEvent.createMany({
      data: created.map((r) => ({
        organizationId,
        actorId,
        recordId: r.id,
        action: "customers.import",
        toStatus: "active",
        version: 1,
        snapshot: JSON.parse(JSON.stringify(r)),
      })),
    });
    await tx.auditEvent.createMany({
      data: created.map((r) => ({
        organizationId,
        actorId,
        targetRecordId: r.id,
        action: "customers.import",
        requestId: request,
        outcome: "success",
      })),
    });
  }
  return "/customers?imported=" + unique.length + "&skipped=" + (data.length - unique.length);
}
