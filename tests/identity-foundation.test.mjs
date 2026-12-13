import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import nextEnv from "@next/env";
import { getDb } from "../lib/db.ts";

nextEnv.loadEnvConfig(process.cwd(), true);

// Verify the PostgreSQL error code and recover the transaction after a rejected write.
async function expectViolation(tx, code, write) {
  await tx.$executeRaw`SAVEPOINT invalid_write`;
  await assert.rejects(write, (error) => {
    assert.equal(error.code, "P2010");
    assert.equal(error.meta.driverAdapterError.cause.originalCode, code);
    return true;
  });
  await tx.$executeRaw`ROLLBACK TO SAVEPOINT invalid_write`;
  await tx.$executeRaw`RELEASE SAVEPOINT invalid_write`;
}

test("identity, scoped grants, credentials and append-only audit", async (t) => {
  const db = getDb();
  t.after(() => db.$disconnect());
  const rollback = new Error("Roll back all fixtures");
  const organizationId = randomUUID();

  async function verify(tx) {
    const otherId = randomUUID();
    for (const id of [organizationId, otherId]) {
      await tx.organization.create({
        data: { id, name: "Test", legalName: "Test", slug: id },
      });
      await tx.user.create({
        data: { organizationId: id, displayName: "Test", normalizedEmail: "test@example.invalid" },
      });
    }
    const user = await tx.user.findFirstOrThrow({ where: { organizationId } });
    const userId = user.id;
    assert.equal(user.status, "invited");
    await expectViolation(tx, "23505", () => tx.$executeRaw`
      INSERT INTO users (organization_id, display_name, normalized_email)
      VALUES (${organizationId}::uuid, 'Duplicate', 'test@example.invalid')`);
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      UPDATE users SET status = 'active' WHERE id = ${userId}::uuid`);
    await tx.user.update({
      where: { id: userId, version: 1 },
      data: { authSubject: randomUUID(), status: "active" },
    });
    const stale = await tx.user.updateMany({
      where: { id: userId, version: 1 },
      data: { displayName: "Stale" },
    });
    assert.equal(stale.count, 0);

    const branch = await tx.branch.create({
      data: { organizationId, name: "Test", code: "A", managerId: userId },
    });
    await expectViolation(tx, "23503", () => tx.$executeRaw`
      UPDATE users SET primary_branch_id = ${branch.id}::uuid WHERE organization_id = ${otherId}::uuid`);
    const team = await tx.team.create({
      data: { organizationId, branchId: branch.id, name: "Test", code: "A" },
    });
    const child = await tx.team.create({
      data: { organizationId, branchId: branch.id, name: "Child", code: "B", parentTeamId: team.id },
    });
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      UPDATE teams SET parent_team_id = ${child.id}::uuid WHERE id = ${team.id}::uuid`);
    await tx.teamMembership.create({
      data: { organizationId, userId, teamId: team.id, roleInTeam: "member" },
    });
    await expectViolation(tx, "23P01", () => tx.$executeRaw`
      INSERT INTO team_memberships (organization_id, user_id, team_id, role_in_team)
      VALUES (${organizationId}::uuid, ${userId}::uuid, ${team.id}::uuid, 'member')`);

    const role = await tx.role.create({ data: { organizationId, name: "Test", description: "Test" } });
    const key = randomUUID();
    await tx.permission.create({ data: { key, domain: key, action: "view", description: "Test" } });
    await tx.rolePermission.create({
      data: { organizationId, roleId: role.id, permissionKey: key, scopeType: "team" },
    });
    const grant = { organizationId, userId, roleId: role.id, scopeType: "team", teamId: team.id };
    const boundary = new Date("2026-02-01T00:00:00Z");
    await tx.userRoleAssignment.create({
      data: { ...grant, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: boundary },
    });
    await tx.userRoleAssignment.create({ data: { ...grant, effectiveFrom: boundary } });
    await expectViolation(tx, "23P01", () => tx.$executeRaw`
      INSERT INTO user_role_assignments (organization_id, user_id, role_id, scope_type, team_id, effective_from)
      VALUES (${organizationId}::uuid, ${userId}::uuid, ${role.id}::uuid, 'team', ${team.id}::uuid, '2026-02-02')`);
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      INSERT INTO user_role_assignments (organization_id, user_id, role_id, scope_type)
      VALUES (${organizationId}::uuid, ${userId}::uuid, ${role.id}::uuid, 'branch')`);

    await tx.userPreference.create({ data: { organizationId, userId, dateFormat: "yyyy-MM-dd" } });
    const [{ expiresAt }] = await tx.$queryRaw`SELECT now() + interval '1 hour' AS "expiresAt"`;
    const invitation = await tx.invitation.create({
      data: { organizationId, userId, expiresAt, tokenHash: randomUUID() },
    });
    await tx.$executeRaw`UPDATE invitations SET accepted_at = clock_timestamp() WHERE id = ${invitation.id}::uuid`;
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      UPDATE invitations SET accepted_at = NULL WHERE id = ${invitation.id}::uuid`);
    const session = await tx.authSession.create({
      data: { organizationId, userId, expiresAt, tokenHash: randomUUID() },
    });
    await tx.$executeRaw`UPDATE auth_sessions SET revoked_at = clock_timestamp() WHERE id = ${session.id}::uuid`;
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      UPDATE auth_sessions SET revoked_at = NULL WHERE id = ${session.id}::uuid`);
    const event = await tx.auditEvent.create({
      data: { organizationId, actorId: userId, targetRoleId: role.id, action: "test", outcome: "success", requestId: randomUUID() },
    });
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      UPDATE audit_events SET action = 'modified' WHERE id = ${event.id}::uuid`);
    await expectViolation(tx, "23514", () => tx.$executeRaw`
      DELETE FROM audit_events WHERE id = ${event.id}::uuid`);

    throw rollback;
  }

  await assert.rejects(db.$transaction(verify, { timeout: 60_000 }), (error) => error === rollback);
  assert.equal(await db.organization.count({ where: { id: organizationId } }), 0);
});
