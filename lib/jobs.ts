import "server-only";
import { getDb } from "./db.ts";
import { serial } from "./transaction.ts";
import { activeMember } from "./member.ts";
import { balance, commercialWrite } from "./commerce.ts";
import { scope, update, type Values } from "./records.ts";
import { recordPath } from "./modules.ts";
import type { Job } from "./generated/prisma/client.ts";
import type { Tx } from "./identity.ts";

async function processJob(tx: Tx, job: Job) {
  const { organizationId, recordId, type } = job;
  const record = await tx.workRecord.findUniqueOrThrow({
    where: { id: recordId, organizationId },
    include: { owner: true },
  });
  if (job.dedupeKey !== [type, recordId, record.version].join("/") || !record.owner.authSubject)
    return false;
  const member = await activeMember(tx, record.owner.authSubject);
  if (!member) return false;
  const canRead = await tx.workRecord.findFirst({
    where: { ...scope(member, record.kind), id: recordId },
  });
  if (!canRead) return false;
  const ctx = { tx, member, request: job.id };
  async function notify(recipientId: string, title: string) {
    await tx.notification.create({
      data: {
        organizationId,
        recipientId,
        title,
        body: record.number + " · " + record.title,
        href: recordPath(record.kind, record.id),
      },
    });
  }
  if (type === "approval") {
    if (record.kind === "quotes") return false;
    const staff = await tx.user.findMany({
      where: {
        organizationId,
        status: "active",
        authSubject: { not: null },
        id: { notIn: [record.createdBy, (record.fields as Values).requester] },
      },
      select: { authSubject: true },
    });
    for (const person of staff) {
      const reviewer = await activeMember(tx, person.authSubject!);
      if (!reviewer) continue;
      const allowed = await tx.workRecord.count({
        where: {
          id: recordId,
          AND: [scope(reviewer, record.kind), scope(reviewer, record.kind, "approve")],
        },
      });
      if (allowed) await notify(reviewer.id, "Approval requested");
    }
    return true;
  }
  if (type === "renewal") {
    const cycle = String(Number((record.fields as Values).cycle) + 1);
    const existing = await tx.workRecord.count({
      where: {
        organizationId,
        kind: "renewals",
        sourceId: recordId,
        fields: { path: ["cycle"], equals: cycle },
      },
    });
    if (existing) return false;
    const form = new FormData();
    for (const [k, v] of Object.entries({
      id: recordId,
      version: String(record.version),
      kind: "contracts",
      action: "transition",
      next: "generate",
    }))
      form.set(k, v);
    await commercialWrite(ctx, form);
    await notify(member.id, "Renewal generated");
    return true;
  }
  if (type === "unpaid" && (await balance(tx, record)).due.isZero()) return false;
  if (type === "expire" || type === "due") {
    await update(
      ctx,
      record,
      { status: type === "expire" ? "expired" : "due" },
      "Scheduled by organization policy",
      "scheduled",
    );
  }
  const labels: Values = {
    expire: "Quote expired",
    due: "Renewal due",
    followup: "Follow-up due",
    unpaid: "Invoice overdue",
    project: "Project deadline passed",
  };
  if (!labels[type]) return false;
  await notify(member.id, labels[type]);
  return true;
}

export async function runNext() {
  const db = getDb();
  const [claim] = await db.$queryRaw<{ id: string; attempts: number }[]>`
 UPDATE jobs SET status='running', attempts=attempts+1,lease_until=now()+interval '2 minutes'
 WHERE id=(SELECT id FROM jobs WHERE
 (status='queued' AND scheduled_at<=now()) OR (status='running' AND lease_until<now())
 ORDER BY scheduled_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,attempts`;
  if (!claim) return false;
  const where = { id: claim.id, status: "running", attempts: claim.attempts };
  try {
    await serial(db, async (tx) => {
      const job = await tx.job.findFirstOrThrow({ where });
      const completed = await processJob(tx, job);
      await tx.job.update({
        where,
        data: { status: completed ? "completed" : "cancelled", leaseUntil: null, lastError: null },
      });
    });
  } catch {
    const delay = Math.min(3600, 2 ** claim.attempts * 30) + Math.random() * 15;
    await db.job.updateMany({
      where,
      data: {
        status: claim.attempts >= 5 ? "failed" : "queued",
        leaseUntil: null,
        scheduledAt: new Date(Date.now() + delay * 1000),
        lastError: "process_failed",
      },
    });
  }
  return true;
}
