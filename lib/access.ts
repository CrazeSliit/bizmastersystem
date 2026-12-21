import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";
import { getDb } from "./db";
import { activeMember } from "./member";
import { localSeedMember } from "./local-seeds";

export async function currentMember() {
  const session = await auth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const member = await activeMember(getDb(), session.user.id);
  if (!member) return null;
  return {
    member: { ...member, profileImage: session.user.image },
    session,
    needsMfa:
      !session.user.twoFactorEnabled &&
      !localSeedMember(member) &&
      (member.mfaRequired || member.assignments.some((a) => a.role.name === "System administrator")),
  };
}
export async function requireMember() {
  const context = await currentMember();
  if (!context) redirect("/login");
  if (context.member.mustChangePassword) redirect("/first-login");
  if (context.needsMfa) redirect("/mfa?enroll=1");
  return context.member;
}
export type Member = Awaited<ReturnType<typeof requireMember>>;
export { grants, can, canGrantCustomPermission, orgAccess } from "./permissions.ts";
