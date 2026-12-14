import { randomUUID } from "node:crypto";
import nextEnv from "@next/env";
import { getDb } from "../lib/db.ts";
import { appOrigin, invite, staff } from "../lib/identity.ts";
import { initialActions, roleDomains } from "../lib/roles.ts";

nextEnv.loadEnvConfig(process.cwd(), true);
if (
  process.env.NODE_ENV === "production" ||
  !["localhost", "127.0.0.1"].includes(new URL(appOrigin()).hostname)
) {
  throw new Error("This seed is for local setup only.");
}

const details = staff.parse({ name: "Salesperson", email: "sales@bizmastersolutions.lk" });
const db = getDb();
try {
  const created = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(672017)`;
      const { id: organizationId } = await tx.organization.findUniqueOrThrow({
        where: { slug: "bizmaster-solutions", status: "active", archivedAt: null },
      });
      const normalizedEmail = details.email;
      if (await tx.user.findFirst({ where: { normalizedEmail } })) return false;
      if (await tx.identity.findUnique({ where: { email: normalizedEmail } })) return false;

      const branch = await tx.branch.findFirstOrThrow({
        where: { organizationId, code: "MAIN", status: "active", archivedAt: null },
      });
      const role = await tx.role.findFirstOrThrow({
        where: {
          organizationId,
          name: "Salesperson",
          isSystem: true,
          status: "active",
          archivedAt: null,
        },
        include: { permissions: true },
      });
      // The org assignment preserves the role's per-permission limits.
      const expected = new Map();
      for (const domain of roleDomains.Salesperson) {
        const scope = ["products", "packages", "price-lists"].includes(domain) ? "org" : "own";
        for (const action of initialActions("Salesperson", domain))
          expected.set(domain + "." + action, scope);
      }
      if (
        role.permissions.length !== expected.size ||
        role.permissions.some((p) => expected.get(p.permissionKey) !== p.scopeType)
      ) {
        throw new Error("Unexpected Salesperson permissions.");
      }
      const user = await tx.user.create({
        data: {
          organizationId,
          normalizedEmail,
          displayName: details.name,
          primaryBranchId: branch.id,
          mfaRequired: true,
        },
      });
      const grant = await tx.userRoleAssignment.create({
        data: { organizationId, userId: user.id, roleId: role.id, scopeType: "org" },
      });
      await invite(tx, user);
      await tx.auditEvent.create({
        data: {
          organizationId,
          action: "setup.salesperson",
          outcome: "success",
          requestId: randomUUID(),
          targetUserRoleAssignmentId: grant.id,
          branchId: branch.id,
        },
      });
      return true;
    },
    { timeout: 30000 },
  );
  console.log(
    created
      ? "Salesperson seeded. Use npm.cmd run mail:local privately to activate."
      : "Address already in use. No changes made.",
  );
} catch (error) {
  console.error("Salesperson setup failed.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
