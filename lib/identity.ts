import "server-only";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { hashPassword, symmetricEncrypt } from "better-auth/crypto";
import { z } from "zod";
import type { Prisma, User } from "./generated/prisma/client.ts";
import { getDb } from "./db.ts";

export type Tx = Prisma.TransactionClient;
export const staff = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().max(254).toLowerCase(),
});
export const appName = "Bizmaster Solutions";
export function appOrigin() {
  const configured = new URL(process.env.APP_BASE_URL?.trim() || "http://localhost:3000");
  // Use Netlify's canonical site URL when a deployment inherits local development defaults.
  // Never derive the trusted origin from request headers.
  if (
    process.env.SITE_ID &&
    process.env.URL &&
    ["localhost", "127.0.0.1", "[::1]"].includes(configured.hostname)
  ) {
    const site = new URL(process.env.URL);
    if (site.protocol === "https:") return site.origin;
  }
  return configured.origin;
}
export function secret() {
  const key = process.env.AUTH_SECRET;
  if (!key || key.length < 32) throw new Error("Configure AUTH_SECRET.");
  return key;
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export async function enqueueMail(tx: Tx, user: User, kind: string, path: string, expiresAt: Date) {
  const encryptedPayload = await symmetricEncrypt({
    key: secret(),
    data: JSON.stringify({ email: user.normalizedEmail, url: appOrigin() + path }),
  });
  await tx.mailJob.create({
    data: {
      organizationId: user.organizationId,
      recipientId: user.id,
      kind,
      encryptedPayload,
      expiresAt,
    },
  });
}

export async function invite(tx: Tx, user: User, actorId?: string) {
  if (user.status !== "invited") throw new Error("This account already exists.");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 86400000);
  const { organizationId, id: userId } = user;
  await tx.invitation.updateMany({
    where: { organizationId, userId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await tx.mailJob.updateMany({
    where: { organizationId, recipientId: userId, kind: "invite", state: "pending" },
    data: { state: "cancelled", encryptedPayload: null },
  });
  await tx.invitation.create({
    data: { userId, organizationId, tokenHash: digest(token), expiresAt, createdBy: actorId },
  });
  await enqueueMail(tx, user, "invite", "/activate-account#" + token, expiresAt);
  await tx.auditEvent.create({
    data: {
      organizationId,
      actorId,
      targetUserId: userId,
      action: "users.invite",
      outcome: "success",
      requestId: randomUUID(),
    },
  });
  return token;
}

export const activation = z.object({
  token: z.string().regex(/^[\w-]{43}$/),
  password: z.string().min(12).max(128),
});
export async function activate(input: z.infer<typeof activation>) {
  const { token, password } = activation.parse(input);
  const tokenHash = digest(token);
  const db = getDb();
  const invitation = await db.invitation.findUnique({ where: { tokenHash }, include: { user: true } });
  if (
    !invitation ||
    invitation.acceptedAt ||
    invitation.revokedAt ||
    invitation.expiresAt <= new Date() ||
    invitation.user.status !== "invited"
  )
    return false;
  const hashed = await hashPassword(password);
  return db.$transaction(
    async (tx) => {
      const { user, organizationId, id } = invitation;
      const now = new Date();
      const claimed = await tx.invitation.updateMany({
        where: { id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (!claimed.count) return false;
      const subject = randomUUID();
      await tx.identity.create({
        data: {
          id: subject,
          name: user.displayName,
          email: user.normalizedEmail,
          emailVerified: true,
          accounts: {
            create: { id: randomUUID(), providerId: "credential", accountId: subject, password: hashed },
          },
        },
      });
      await tx.user.update({
        where: { id: user.id, status: "invited" },
        data: { status: "active", authSubject: subject },
      });
      await tx.mailJob.updateMany({
        where: { recipientId: user.id, kind: "invite" },
        data: { encryptedPayload: null, state: "accepted" },
      });
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId: user.id,
          targetInvitationId: id,
          action: "users.activate",
          outcome: "success",
          requestId: randomUUID(),
        },
      });
      return true;
    },
    { timeout: 15000 },
  );
}
