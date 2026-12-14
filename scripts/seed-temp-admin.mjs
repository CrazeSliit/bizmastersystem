import nextEnv from "@next/env";
import { getDb } from "../lib/db.ts";
import { appOrigin } from "../lib/identity.ts";
import { temporaryAdminEmail } from "../lib/member.ts";
import { seedTempAdmin } from "./bootstrap.mjs";

nextEnv.loadEnvConfig(process.cwd(), true);
if (
  process.env.NODE_ENV === "production" ||
  !["localhost", "127.0.0.1"].includes(new URL(appOrigin()).hostname)
) {
  throw new Error("Temporary setup is available for local development only.");
}
const db = getDb();
try {
  const expiry = await seedTempAdmin(db);
  if (expiry)
    console.log(
      "Seeded",
      temporaryAdminEmail,
      "until",
      expiry.toISOString(),
      "Run npm.cmd run mail:local privately for activation.",
    );
  else console.log("Workspace already exists. No accounts or expiry dates changed.");
} catch (error) {
  console.error("Temporary setup failed.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
