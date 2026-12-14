import { actions, administration, operations, roleDomains, initialActions } from "../lib/roles.ts";
import { appName, invite } from "../lib/identity.ts";
export async function bootstrap(db, details, executive, businessAdmin) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(672017)`;
      const slug = "bizmaster-solutions";
      const existing = await tx.organization.findUnique({ where: { slug } });
      if (existing) {
        const pending = await tx.user.findFirst({
          where: { organizationId: existing.id, status: "invited", normalizedEmail: details.email },
        });
        if (
          !pending ||
          (await tx.user.count({ where: { organizationId: existing.id, status: "active" } }))
        )
          return null;
        return invite(tx, pending);
      }
      const { id: organizationId } = await tx.organization.create({
        data: { name: appName, legalName: appName, slug },
      });
      const branch = await tx.branch.create({
        data: { organizationId, name: "Main office", code: "MAIN" },
      });
      const user = await tx.user.create({
        data: {
          organizationId,
          primaryBranchId: branch.id,
          displayName: details.name,
          normalizedEmail: details.email,
          mfaRequired: true,
        },
      });
      await tx.permission.createMany({
        data: [...administration, ...operations].flatMap((domain) =>
          actions.map((action) => ({
            domain,
            action,
            key: domain + "." + action,
            description: action + " " + domain,
          })),
        ),
        skipDuplicates: true,
      });
      const roles = await tx.role.createManyAndReturn({
        data: Object.keys(roleDomains).map((name) => ({
          organizationId,
          name,
          description: name,
          isSystem: true,
        })),
      });
      await tx.rolePermission.createMany({
        data: roles.flatMap((role) =>
          roleDomains[role.name].flatMap((domain) =>
            initialActions(role.name, domain).map((action) => ({
              organizationId,
              roleId: role.id,
              permissionKey: domain + "." + action,
              scopeType:
                role.name === "Salesperson" && !["products", "packages", "price-lists"].includes(domain)
                  ? "own"
                  : "org",
            })),
          ),
        ),
      });
      for (const role of roles.filter(
        (r) => r.name === "System administrator" || (executive && r.name === "Executive"),
      )) {
        await tx.userRoleAssignment.create({
          data: { organizationId, userId: user.id, roleId: role.id, scopeType: "org" },
        });
      }
      if (!executive && businessAdmin) {
        const operator = await tx.user.create({
          data: {
            organizationId,
            primaryBranchId: branch.id,
            displayName: businessAdmin.name,
            normalizedEmail: businessAdmin.email,
            mfaRequired: true,
          },
        });
        for (const role of roles.filter((r) => ["System administrator", "Executive"].includes(r.name))) {
          await tx.userRoleAssignment.create({
            data: { organizationId, userId: operator.id, roleId: role.id, scopeType: "org" },
          });
        }
        await invite(tx, operator);
      }
      return invite(tx, user);
    },
    { timeout: 30000 },
  );
}
