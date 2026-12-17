import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { currentMember, can } from "@/lib/access";
import { getDb } from "@/lib/db";
import { appOrigin } from "@/lib/identity";
import { modules } from "@/lib/modules";
import { allowed, reports } from "@/lib/reports";
import { scope, visible, localTime } from "@/lib/records";
import { metrics, periods } from "@/lib/metrics";
import { quoteSources } from "@/lib/quote-sources";
import { balance } from "@/lib/commerce";
import { billable } from "@/lib/invoicing";
import { filters, mutationForm } from "@/lib/api-contract";
import { RequestConflict, writeRequest } from "@/lib/write";
import { InputError } from "@/lib/admin";
import type { Prisma } from "@/lib/generated/prisma/client";

const columns = {
  id: true,
  kind: true,
  number: true,
  title: true,
  version: true,
  status: true,
  ownerId: true,
  branchId: true,
  dueAt: true,
  amount: true,
  currency: true,
  createdAt: true,
  updatedAt: true,
  effectiveAt: true,
};
async function handle(request: Request, context: RouteContext<"/api/v1/[...resource]">) {
  const requestId = crypto.randomUUID();
  const headers = { "Cache-Control": "private, no-store", "X-Request-Id": requestId };
  const ok = (data: unknown, meta: Record<string, number> = {}, status = 200) =>
    Response.json({ data, meta: { requestId, ...meta } }, { headers, status });
  const fail = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message, fields: {}, requestId } }, { status, headers });
  const missing = () => fail(404, "NOT_FOUND", "Record or action unavailable.");
  const invalid = () => fail(422, "VALIDATION_ERROR", "Check the request fields and version.");
  try {
    const ctx = await currentMember();
    if (!ctx) return fail(401, "UNAUTHORIZED", "Sign in to continue.");
    if (ctx.member.mustChangePassword) return fail(403, "PASSWORD_CHANGE_REQUIRED", "Set your own password.");
    if (ctx.needsMfa) return fail(403, "MFA_REQUIRED", "Complete verification.");
    const { member: m } = ctx;
    const db = getDb();
    const { resource } = await context.params;
    const [base, id, sub, action] = resource;
    const kind = base === "payout-batches" ? "payouts" : base;
    const single = resource.length === 1;
    const query = Object.fromEntries(new URL(request.url).searchParams);
    if (request.method === "GET") {
      if (single && base === "me")
        return ok({
          id: m.id,
          displayName: m.displayName,
          email: m.normalizedEmail,
          locale: m.locale,
          version: m.version,
        });
      if (single && base === "dashboard")
        return ok(
          await metrics(m, query.period ? z.enum(Object.keys(periods)).parse(query.period) : "month"),
        );
      if (single && base === "reports")
        return ok(
          Object.keys(reports)
            .filter((t) => allowed(m, t))
            .map((type) => ({ type, title: reports[type][0] })),
        );
      const { page, pageSize, q, status, branchId, ownerId, from, to, sort, order } =
        filters.parse(query);
      const limit = { skip: (page - 1) * pageSize, take: pageSize };
      if (base === "notifications" && (single || (id === "unread-count" && resource.length === 2))) {
        const where = { organizationId: m.organizationId, recipientId: m.id };
        if (id) return ok({ count: await db.notification.count({ where: { ...where, readAt: null } }) });
        return ok(
          await db.notification.findMany({
            where,
            ...limit,
            orderBy: { createdAt: "desc" },
            select: { id: true, title: true, body: true, href: true, createdAt: true, readAt: true },
          }),
          { page, pageSize, total: await db.notification.count({ where }) },
        );
      }
      const search = base === "search" && single;
      if (!search && (!Object.hasOwn(modules, kind) || !can(m, kind + ".view"))) return missing();
      if (kind === "quotes" && id === "sources" && resource.length === 2) {
        if (!can(m, "quotes.create")) return missing();
        return ok(await quoteSources(m, q));
      }
      if (
        id &&
        !(
          resource.length === 2 &&
          ((kind === "leads" && id === "pipeline") ||
            (["followups", "renewals"].includes(kind) && id === "calendar"))
        )
      ) {
        if (!z.uuid().safeParse(id).success || resource.length > 3) return missing();
        const row = await db.workRecord.findFirst({
          where: { ...scope(m, kind), id },
          select: {
            ...columns,
            fields: true,
            lines: {
              orderBy: { position: "asc" },
              omit: { organizationId: true, documentId: true, id: true },
            },
          },
        });
        if (!row) return missing();
        if (!sub) return ok(row);
        if (sub === "balance" && kind === "invoices")
          return ok(await balance(db, { ...row, organizationId: m.organizationId }));
        if (sub === "billable-items" && kind === "orders")
          return ok(
            (await billable(db, { id, organizationId: m.organizationId })).map(
              ({ line, remaining }) => ({ position: line.position, sku: line.sku, remaining }),
            ),
          );
        if (["history", "versions"].includes(sub))
          return ok(
            await db.recordEvent.findMany({
              where: { organizationId: m.organizationId, recordId: id },
              orderBy: { version: "desc" },
              ...limit,
              select: {
                action: true,
                version: true,
                fromStatus: true,
                toStatus: true,
                occurredAt: true,
              },
            }),
            { page, pageSize },
          );
        return missing();
      }
      const zone = m.organization.timezone;
      const where: Prisma.WorkRecordWhereInput = {
        AND: [
          search ? visible(m) : scope(m, kind),
          {
            branchId,
            ownerId,
            status,
            createdAt: {
              gte: from ? localTime(from, zone) : undefined,
              lt: to
                ? localTime(Temporal.PlainDate.from(to).add({ days: 1 }).toString(), zone)
                : undefined,
            },
            OR: q
              ? [
                  { title: { contains: q, mode: "insensitive" } },
                  { number: { contains: q, mode: "insensitive" } },
                ]
              : undefined,
          },
        ],
      };
      const [rows, total] = await db.$transaction(
        [
          db.workRecord.findMany({
            where,
            ...limit,
            orderBy: [{ [sort]: order }, { id: "asc" }],
            select: columns,
          }),
          db.workRecord.count({ where }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return ok(rows, { page, pageSize, total });
    }
    if (request.headers.get("origin") !== appOrigin())
      return fail(403, "ORIGIN_DENIED", "Use the configured application origin.");
    if (!Object.hasOwn(modules, kind) || !can(m, kind + ".view")) return missing();
    const create = request.method === "POST" && single;
    if (
      !create &&
      !(request.method === "PATCH" && resource.length === 2) &&
      !(request.method === "POST" && resource.length === 4 && sub === "actions")
    )
      return missing();
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return fail(400, "BAD_REQUEST", "Send JSON.");
    if (Number(request.headers.get("content-length")) > 256000)
      return fail(413, "TOO_LARGE", "Request too large.");
    const form = mutationForm(kind, id, action, await request.json(), request.headers);
    if (!form) return invalid();
    const path = await writeRequest(m, form);
    return ok({ path, id: path.split("/").at(-1) }, {}, create ? 201 : 200);
  } catch (e) {
    if (e instanceof SyntaxError) return fail(400, "BAD_REQUEST", "Malformed JSON.");
    if (e instanceof RequestConflict) return fail(409, "CONFLICT", e.message);
    if (e instanceof InputError) return fail(422, "VALIDATION_ERROR", e.message);
    if (e instanceof z.ZodError || e instanceof RangeError) return invalid();
    if (e instanceof Error && "code" in e && ["P2002", "P2025", "P2034"].includes(String(e.code)))
      return fail(409, "CONFLICT", "Record unavailable or changed. Check the latest version.");
    return fail(500, "SERVER_ERROR", "Unable to process this request.");
  }
}
export { handle as GET, handle as POST, handle as PATCH };
