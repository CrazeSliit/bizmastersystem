import nextEnv from "@next/env";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { getDb } from "../lib/db.ts";
import { staff, appOrigin } from "../lib/identity.ts";
import { bootstrap } from "./bootstrap.mjs";
nextEnv.loadEnvConfig(process.cwd(), true);
const db = getDb();
const prompt = createInterface({ input: stdin, output: stdout });
try {
  const name = await prompt.question("First administrator name: ");
  const email = await prompt.question("Administrator email: ");
  const details = staff.safeParse({ name, email });
  if (!details.success) throw new Error("Enter a name and valid email.");
  const executive =
    (await prompt.question("Also grant executive access to business and financial records? [y/N] "))
      .trim()
      .toLowerCase() === "y";
  let businessAdmin;
  if (!executive) {
    console.log(
      "Administration alone cannot grant sales or finance roles. You can designate a separate administrator with Executive access during initial setup.",
    );
    if (
      (await prompt.question("Invite a second administrator with both roles? [y/N] "))
        .trim()
        .toLowerCase() === "y"
    ) {
      businessAdmin = staff.parse({
        name: await prompt.question("Second administrator name: "),
        email: await prompt.question("Second administrator email: "),
      });
      if (businessAdmin.email === details.data.email) throw new Error("Separate email required.");
    }
  }
  const token = await bootstrap(db, details.data, executive, businessAdmin);
  if (token && businessAdmin)
    console.log("For local invitations use npm.cmd run mail:local in a private terminal.");
  console.log(
    token
      ? "Open this private, single-use link within 24 hours:\n" +
          appOrigin() +
          "/activate-account#" +
          token
      : "The workspace already has an administrator. Use staff invitations for additional accounts.",
  );
} catch (error) {
  console.error(error.code ?? "Setup was unsuccessful. Check the name, email and server configuration.");
  process.exitCode = 1;
} finally {
  prompt.close();
  await db.$disconnect();
}
