import { auth } from "@/lib/auth";
import { appOrigin } from "@/lib/identity";
import { getDb } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { memberWhere } from "@/lib/member";
import { serial } from "@/lib/transaction";
const allowed = new Set([
  "sign-in/email",
  "sign-out",
  "request-password-reset",
  "reset-password",
  "two-factor/enable",
  "two-factor/verify-totp",
  "two-factor/verify-backup-code",
  "two-factor/generate-backup-codes",
  "change-password",
  "first-password",
  "revoke-other-sessions",
]);
export async function POST(request: Request) {
  const path = new URL(request.url).pathname.slice("/api/auth/".length);
  if (!allowed.has(path)) return new Response(null, { status: 404 });
  if (request.headers.get("origin") !== appOrigin())
    return Response.json({ code: "SITE_URL_MISMATCH" }, { status: 403 });
  if (!request.headers.get("content-type")?.includes("application/json"))
    return new Response(null, { status: 403 });
  const input = await request
    .clone()
    .json()
    .catch(() => null);
  if (!input || input.trustDevice) return new Response(null, { status: 400 });
  const db = getDb();
  const login = path === "sign-in/email";
  const current = login ? null : await auth().api.getSession({ headers: request.headers });
  const subject = current?.user.id;
  const signedIn = subject ? await db.user.findUnique({ where: { authSubject: subject } }) : null;
  if (path === "first-password") {
    if (!subject || !signedIn?.mustChangePassword || !current)
      return Response.json({ error: "Sign in with your temporary password." }, { status: 403 });
    const { password } = input;
    if (typeof password !== "string" || password.trim().length < 12 || password.length > 128)
      return Response.json({ error: "Invalid password." }, { status: 400 });
    const account = await db.account.findUnique({
      where: {
        providerId_accountId: { providerId: "credential", accountId: subject },
        userId: subject,
      },
    });
    if (!account?.password) return new Response(null, { status: 403 });
    if (await verifyPassword({ hash: account.password, password }))
      return Response.json({ reused: true });
    const hashed = await hashPassword(password);
    const changed = await serial(db, async (tx) => {
      const claimed = await tx.user.updateMany({
        where: { ...memberWhere(subject), mustChangePassword: true, id: signedIn.id },
        data: { mustChangePassword: false, updatedBy: signedIn.id },
      });
      if (!claimed.count) return false;
      await tx.session.findFirstOrThrow({
        where: { id: current.session.id, userId: subject, expiresAt: { gt: new Date() } },
      });
      await tx.account.update({
        where: { id: account.id, userId: subject, password: account.password },
        data: { password: hashed },
      });
      await tx.session.deleteMany({ where: { userId: subject, id: { not: current.session.id } } });
      await tx.auditEvent.create({
        data: {
          organizationId: signedIn.organizationId,
          actorId: signedIn.id,
          action: "auth.first-password",
          requestId: randomUUID(),
          outcome: "success",
        },
      });
      return true;
    });
    return Response.json({ changed }, { status: changed ? 200 : 409 });
  }
  if (
    signedIn?.mustChangePassword &&
    !["sign-out", "request-password-reset", "reset-password"].includes(path)
  )
    return Response.json({ error: "Set your own password first." }, { status: 403 });
  if (path === "two-factor/enable" && current?.user.twoFactorEnabled)
    return new Response(null, { status: 403 });
  const response = await auth().handler(request);
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : null;
  const member = subject
    ? signedIn
    : email
      ? await db.user.findFirst({ where: { normalizedEmail: email } })
      : null;
  if (member)
    await db.auditEvent.create({
      data: {
        organizationId: member.organizationId,
        actorId: member.id,
        action: "auth." + path,
        requestId: randomUUID(),
        outcome: response.ok ? "success" : "denied",
      },
    });
  if (!response.ok)
    return Response.json(
      { error: "Check your details or try again later." },
      { status: response.status },
    );
  return response;
}
