import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import type { WorkRecord } from "./generated/prisma/client.ts";
import type { Tx } from "./identity.ts";
import type { Values } from "./records.ts";

export async function schedule(tx: Tx, record: WorkRecord, zone: string) {
  const { organizationId, id: recordId, status, kind, dueAt } = record;
  const queue = async (type: string, scheduledAt: Date) => {
    const dedupeKey = [type, recordId, record.version].join("/");
    await tx.job.upsert({
      where: { organizationId_dedupeKey: { organizationId, dedupeKey } },
      update: {},
      create: { organizationId, recordId, dedupeKey, type, scheduledAt },
    });
  };
  await tx.job.updateMany({
    where: { organizationId, recordId, status: "queued" },
    data: { status: "cancelled" },
  });
  if (status === "pending_approval") await queue("approval", new Date());
  if (!dueAt) return;
  const date = Temporal.Instant.from(dueAt.toISOString()).toZonedDateTimeISO(zone);
  const nextDay = new Date(date.add({ days: 1 }).epochMilliseconds);
  if (kind === "quotes" && ["approved", "sent"].includes(status)) await queue("expire", nextDay);
  if (kind === "invoices" && status === "issued") await queue("unpaid", nextDay);
  if (kind === "followups" && ["open", "in_progress"].includes(status)) await queue("followup", dueAt);
  if (kind === "projects" && ["pending", "active", "on_hold"].includes(status))
    await queue("project", nextDay);
  if (kind === "renewals" && status === "upcoming") await queue("due", dueAt);
  if (kind === "contracts" && status === "active") {
    const policies = await tx.workRecord.findMany({
      where: {
        organizationId,
        kind: "policies",
        status: "published",
        fields: { path: ["type"], equals: "renewal" },
      },
    });
    const day = date.toPlainDate().toString();
    const rule = policies.map((p) => p.fields as Values).find((f) => f.start <= day && f.due > day);
    if (rule)
      await queue("renewal", new Date(date.subtract({ days: Number(rule.leadDays) }).epochMilliseconds));
  }
}
