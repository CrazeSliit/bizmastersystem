import type { Member } from "./member.ts";
export type { Member };
export function isOrgAdmin(member: Member) {
  return member.assignments.some(
    (a) => a.scopeType === "org" && a.role.isSystem && a.role.name === "System administrator",
  );
}
// Navigation only. Existing documents still participate in invoice balances and history.
export function showModuleLink(member: Member, kind: string) {
  return kind !== "credit-notes" || !isOrgAdmin(member);
}
export function isSalesperson(member: Member) {
  return (
    member.assignments.length > 0 &&
    member.assignments.every(({ role }) => role.isSystem && role.name === "Salesperson")
  );
}
export function grants(member: Member, key: string) {
  key = key.replace(/^(policies|templates)\./, "settings.");
  const personal = !["products", "packages", "price-lists"].includes(key.split(".")[0]);
  return member.assignments
    .filter(
      ({ role }) =>
        key !== "products.create" || (role.isSystem && role.name === "System administrator"),
    )
    .flatMap((a) =>
      a.role.permissions
        .filter((p) => p.permissionKey === key)
        .map((p) => ({
          scope:
            personal && a.role.isSystem && a.role.name === "Salesperson"
              ? ("own" as const)
              : a.scopeType === "org"
                ? p.scopeType
                : a.scopeType,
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

export function canAssignRole(member: Member, role: Member["assignments"][number]["role"]) {
  if (
    !orgAccess(member, "roles.update") ||
    role.status !== "active" ||
    role.archivedAt ||
    role.organizationId !== member.organizationId
  )
    return false;
  if (role.isSystem && ["System administrator", "Salesperson"].includes(role.name))
    return isOrgAdmin(member);
  return role.permissions.every((p) => orgAccess(member, p.permissionKey));
}
