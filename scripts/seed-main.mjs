import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import nextEnv from "@next/env";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import { getDb } from "../lib/db.ts";
import { localUsers } from "../lib/local-seeds.ts";

nextEnv.loadEnvConfig(process.cwd(), true);
if (process.env.BIZMASTER_LOCAL_SEEDS || !process.env.DATABASE_URL)
  throw new Error("Use the configured main database.");

// Keep the password-bearing seed outside the repository and OneDrive.
const folder = join(process.env.LOCALAPPDATA || homedir(), "Bizmaster");
const demo = process.argv.includes("--demo");
const profiles = demo
  ? [
      { email: "demo.admin@bizmaster.test", name: "Demo Admin", role: "System administrator" },
      { email: "demo.sales@bizmaster.test", name: "Demo Sales", role: "Salesperson" },
    ]
  : localUsers;
const path = join(folder, demo ? "demo-logins.json" : "main-users.seed.json");
mkdirSync(folder, { recursive: true, mode: 0o700 });
const db = getDb();
try {
  const emails = profiles.map(({ email }) => email);
  if (!existsSync(path)) {
    const inUse = await db.user.count({ where: { normalizedEmail: { in: emails } } });
    if (inUse || (await db.identity.count({ where: { email: { in: emails } } })))
      throw new Error("Seed addresses already in use");
    const entries = profiles.map(({ email, role, team }) => ({
      email,
      password: randomBytes(24).toString("base64url"),
      role,
      team,
      subject: randomUUID(),
    }));
    writeFileSync(path, JSON.stringify(entries, null, 2), { flag: "wx", mode: 0o600 });
  }
  const seed = z
    .array(
      z.object({
        email: z.email(),
        password: z.string().min(20).max(128),
        subject: z.uuid(),
      }),
    )
    .length(emails.length)
    .parse(JSON.parse(readFileSync(path, "utf8")));
  const entries = await Promise.all(
    profiles.map(async (profile) => {
      const entry = seed.find((e) => e.email === profile.email);
      if (!entry) throw new Error("Missing seed entry");
      return { ...profile, ...entry, hash: await hashPassword(entry.password) };
    }),
  );
  const created = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(672017)`;
      const active = { status: "active", archivedAt: null };
      const { id: organizationId } = await tx.organization.findFirstOrThrow({
        where: { slug: "bizmaster-solutions", ...active },
      });
      const { id: branchId } = await tx.branch.findFirstOrThrow({
        where: { organizationId, code: "MAIN", ...active },
      });
      let count = 0;
      for (const { email, name, subject, role, team, hash } of entries) {
        const existing = await tx.user.findFirst({ where: { normalizedEmail: email } });
        if (existing) {
          if (existing.organizationId !== organizationId || existing.authSubject !== subject)
            throw new Error("Seed identity conflict");
          continue;
        }
        const { id: roleId } = await tx.role.findFirstOrThrow({
          where: { organizationId, name: role, isSystem: true, ...active },
        });
        const teamId = team
          ? (
              await tx.team.findFirstOrThrow({
                where: { organizationId, branchId, code: team, ...active },
              })
            ).id
          : undefined;
        await tx.identity.create({
          data: {
            id: subject,
            email,
            name,
            emailVerified: true,
            accounts: {
              create: {
                id: randomUUID(),
                providerId: "credential",
                accountId: subject,
                password: hash,
              },
            },
          },
        });
        const { id: userId } = await tx.user.create({
          data: {
            organizationId,
            primaryBranchId: branchId,
            displayName: name,
            normalizedEmail: email,
            authSubject: subject,
            status: "active",
            mfaRequired: true,
          },
        });
        if (teamId)
          await tx.teamMembership.create({
            data: { organizationId, userId, teamId, roleInTeam: "member" },
          });
        const grant = await tx.userRoleAssignment.create({
          data: {
            organizationId,
            userId,
            roleId,
            teamId,
            scopeType: teamId ? "team" : "org",
          },
        });
        await tx.auditEvent.create({
          data: {
            organizationId,
            branchId,
            targetUserRoleAssignmentId: grant.id,
            requestId: randomUUID(),
            action: demo ? "setup.demo_user" : "setup.main_user",
            outcome: "success",
          },
        });
        count++;
      }
      return count;
    },
    { timeout: 60000 },
  );
  console.log("Created", created, "main users. Seed file:", path);
  for (const { email, subject, password } of entries) {
    const identity = await db.identity.findUniqueOrThrow({
      where: { id: subject, email },
      include: { accounts: { where: { providerId: "credential" } } },
    });
    const hash = identity.accounts[0]?.password;
    if (!hash || !(await verifyPassword({ hash, password })))
      throw new Error("Stored password changed");
  }
  console.log("Verified", entries.length, "password hashes.");
} catch (error) {
  console.error("Main seed failed. Existing credentials were not reset.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
