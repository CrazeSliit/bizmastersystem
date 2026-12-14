import { auth } from "@/lib/auth";
import { appOrigin } from "@/lib/identity";
import { getDb } from "@/lib/db";
import { randomUUID } from "node:crypto";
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
  "revoke-other-sessions",
]);
export async function POST(request: Request) {
  const path = new URL(request.url).pathname.slice("/api/auth/".length);
  if (!allowed.has(path)) return new Response(null, { status: 404 });
  if (
    request.headers.get("origin") !== appOrigin() ||
    !request.headers.get("content-type")?.includes("application/json")
  )
    return new Response(null, { status: 403 });
  const input = await request
    .clone()
    .json()
    .catch(() => null);
  if (!input || input.trustDevice) return new Response(null, { status: 400 });
  const db = getDb();
  const login = path === "sign-in/email";
  const current = login ? null : await auth().api.getSession({ headers: request.headers });
  if (path === "two-factor/enable" && current?.user.twoFactorEnabled)
    return new Response(null, { status: 403 });
  const response = await auth().handler(request);
  const subject = current?.user.id;
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : null;
  const member = subject
    ? await db.user.findUnique({ where: { authSubject: subject } })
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
