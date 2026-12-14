import type { Member } from "./member.ts";
export type { Member };
export function grants(member: Member, key: string) {
  key = key.replace(/^(policies|templates)\./, "settings.");
  return member.assignments
    .filter(
      ({ role }) =>
        key !== "products.create" || (role.isSystem && role.name === "System administrator"),
    )
    .flatMap((a) =>
      a.role.permissions
        .filter((p) => p.permissionKey === key)
        .map((p) => ({
          scope: a.scopeType === "org" ? p.scopeType : a.scopeType,
          branchId: a.branchId,
          teamId: a.teamId,
          maximum: p.scopeType,
        })),
    )
    .filter(
      (g) =>
        (g.maximum === "org" || g.maximum === g.scope) &&
        (g.scope !== "team" || g.teamId) &&
        (g.scope !== "branch" || g.branchId),
    );
}
export const can = (member: Member, key: string) => grants(member, key).length > 0;
export const orgAccess = (member: Member, key: string) =>
  grants(member, key).some((g) => g.scope === "org");
export const canGrantCustomPermission = (member: Member, key: string) =>
  key !== "products.create" && orgAccess(member, key);
