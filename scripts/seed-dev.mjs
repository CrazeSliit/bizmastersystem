import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { getDb } from "../lib/db.ts";
import { activate, invite } from "../lib/identity.ts";
import { localOrigin, localPort, localUsers } from "../lib/local-seeds.ts";
import { bootstrap } from "./bootstrap.mjs";

if (process.env.NODE_ENV === "production") throw new Error("Development only");
const directory = join(
  process.env.LOCALAPPDATA || homedir(),
  "Bizmaster",
  "dev",
);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const credentials = join(directory, "users.json");
const databaseDir = join(directory, "postgres");
const random = () => randomBytes(32).toString("hex");
function privateFile(file, create) {
  if (!existsSync(file))
    writeFileSync(file, JSON.stringify(create(), null, 2), {
      flag: "wx",
      mode: 0o600,
    });
  return JSON.parse(readFileSync(file, "utf8"));
}
const keys = privateFile(join(directory, "keys.json"), () => ({
  database: random(),
  auth: random(),
}));
const users = privateFile(credentials, () =>
  localUsers.map(({ email }) => ({
    email,
    password: randomBytes(18).toString("base64url"),
  })),
);
if (!/^[a-f0-9]{64}$/.test(keys.database))
  throw new Error("Invalid local database key");
const url = `postgresql://postgres:${keys.database}@127.0.0.1:${localPort}/postgres`;
Object.assign(process.env, {
  NODE_ENV: "development",
  DATABASE_URL: url,
  DIRECT_URL: url,
  APP_BASE_URL: localOrigin,
  AUTH_SECRET: keys.auth,
});
const postgres = new EmbeddedPostgres({
  databaseDir,
  port: localPort,
  user: "postgres",
  password: keys.database,
  postgresFlags: ["-h", "127.0.0.1"],
  authMethod: "scram-sha-256",
  persistent: true,
  autoRehydrateSymlinks: true,
  onLog: () => {},
});

async function seed(db) {
  const ids = {};
  for (const profile of localUsers) {
    const { email, name, role, team } = profile;
    const entry = users.find((u) => u.email === email);
    if (!entry || !entry.password)
      throw new Error("Missing local credentials for " + email);
    const where = { normalizedEmail: email };
    const existing = await db.user.findFirst({ where });
    if (existing?.authSubject) {
      if (entry.subject !== existing.authSubject)
        throw new Error("Unrecognized identity for " + email);
    } else {
      if (entry.subject)
        throw new Error("Missing seeded identity for " + email);
      const token =
        role === "System administrator"
          ? await bootstrap(db, { email, name }, false)
          : await db.$transaction(async (tx) => {
              if (existing) return invite(tx, existing);
              const branch = await tx.branch.findFirstOrThrow({
                where: { code: "MAIN" },
              });
              const { organizationId } = branch;
              const { id: roleId } = await tx.role.findFirstOrThrow({
                where: { organizationId, name: role, isSystem: true },
              });
              const { id: teamId } = team
                ? await tx.team.findFirstOrThrow({
                    where: { organizationId, code: team },
                  })
                : {};
              const user = await tx.user.create({
                data: {
                  organizationId,
                  primaryBranchId: branch.id,
                  displayName: name,
                  normalizedEmail: email,
                  mfaRequired: true,
                },
              });
              const assignment = { organizationId, userId: user.id, teamId };
              if (teamId)
                await tx.teamMembership.create({
                  data: { ...assignment, roleInTeam: "member" },
                });
              await tx.userRoleAssignment.create({
                data: {
                  ...assignment,
                  roleId,
                  scopeType: teamId ? "team" : "org",
                },
              });
              return invite(tx, user);
            });
      if (!token || !(await activate({ token, password: entry.password })))
        throw new Error("Could not activate " + email);
      entry.subject = (await db.user.findFirstOrThrow({ where })).authSubject;
      writeFileSync(credentials, JSON.stringify(users, null, 2), {
        mode: 0o600,
      });
    }
    ids[email] = entry.subject;
  }
  return ids;
}

if (!existsSync(join(databaseDir, "PG_VERSION"))) await postgres.initialise();
await postgres.start().catch(() => {
  throw new Error(
    "Could not start local database. Is dev:local already running?",
  );
});
try {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { stdio: "inherit", windowsHide: true },
  );
  const db = getDb();
  try {
    process.env.BIZMASTER_LOCAL_SEEDS = JSON.stringify(await seed(db));
  } finally {
    await db.$disconnect();
  }
  console.log("Local logins saved in", credentials);
  if (process.argv.includes("--serve")) {
    const { hostname, port } = new URL(localOrigin);
    const child = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "--hostname",
        hostname,
        "--port",
        port,
      ],
      { stdio: "inherit", windowsHide: true },
    );
    for (const signal of ["SIGINT", "SIGTERM"])
      process.once(signal, () => child.kill(signal));
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 0;
  }
} finally {
  await postgres.stop();
}
