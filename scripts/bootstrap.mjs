import { actions, administration, operations, roleDomains, initialActions } from "../lib/roles.ts";
import { operationsTeams } from "../lib/operations.ts";
import { appName, invite } from "../lib/identity.ts";
import { temporaryAdminEmail } from "../lib/member.ts";

export function seedTempAdmin(db) {
  return initialize(
    db,
    { name: "Temporary Administrator", email: temporaryAdminEmail },
    false,
    undefined,
    true,
  );
}

export function bootstrap(db, details, executive, businessAdmin) {
  if ([details.email, businessAdmin?.email].includes(temporaryAdminEmail))
    throw new Error("Reserved address");
  return initialize(db, details, executive, businessAdmin, false);
}

async function initialize(db, details, executive, businessAdmin, temporary) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(672017)`;
      const slug = "bizmaster-solutions";
      const existing = await tx.organization.findUnique({ where: { slug } });
      if (existing) {
        if (temporary || existing.status !== "active" || existing.archivedAt) return null;
        const permanentUsers = await tx.user.count({
          where: { organizationId: existing.id, normalizedEmail: { not: temporaryAdminEmail } },
        });
        // A temporary seed must not prevent the first private setup.
        if (
          !permanentUsers &&
          (await tx.auditEvent.count({
            where: { organizationId: existing.id, action: "setup.temporary" },
          }))
        ) {
          const branch = await tx.branch.findFirstOrThrow({
            where: { organizationId: existing.id, code: "MAIN", status: "active" },
          });
          return createAdministrators(
            tx,
            existing.id,
            branch.id,
            details,
            executive,
            businessAdmin,
            false,
          );
        }
        const pending = await tx.user.findFirst({
          where: { organizationId: existing.id, status: "invited", normalizedEmail: details.email },
        });
        if (
          !pending ||
          (await tx.user.count({
            where: {
              organizationId: existing.id,
              status: "active",
              normalizedEmail: { not: temporaryAdminEmail },
            },
          }))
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
      await tx.team.createMany({ data: operationsTeams(organizationId, branch.id, branch.code) });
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
      return createAdministrators(
        tx,
        organizationId,
        branch.id,
        details,
        executive,
        businessAdmin,
        temporary,
      );
    },
    { timeout: 30000 },
  );
}

async function createAdministrators(
  tx,
  organizationId,
  primaryBranchId,
  details,
  executive,
  businessAdmin,
  temporary,
) {
  async function create(person, withExecutive) {
    const user = await tx.user.create({
      data: {
        organizationId,
        primaryBranchId,
        displayName: person.name,
        normalizedEmail: person.email,
        mfaRequired: true,
      },
    });
    const token = await invite(tx, user);
    const effectiveTo = temporary
      ? (await tx.invitation.findFirstOrThrow({ where: { organizationId, userId: user.id } })).expiresAt
      : null;
    for (const name of withExecutive
      ? ["System administrator", "Executive"]
      : ["System administrator"]) {
      const role = await tx.role.findFirstOrThrow({
        where: { organizationId, name, isSystem: true, status: "active", archivedAt: null },
      });
      await tx.userRoleAssignment.create({
        data: { organizationId, userId: user.id, roleId: role.id, scopeType: "org", effectiveTo },
      });
    }
    if (temporary) {
      await tx.auditEvent.create({
        data: {
          organizationId,
          targetUserId: user.id,
          action: "setup.temporary",
          requestId: crypto.randomUUID(),
          outcome: "success",
          safeDiff: { expiresAt: effectiveTo.toISOString() },
        },
      });
      return effectiveTo;
    }
    return token;
  }
  const result = await create(details, executive);
  if (!executive && businessAdmin) await create(businessAdmin, true);
  return result;
}
