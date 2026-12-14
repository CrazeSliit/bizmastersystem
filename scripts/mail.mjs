import nextEnv from "@next/env";
import { symmetricDecrypt } from "better-auth/crypto";
import { getDb } from "../lib/db.ts";
import { secret, appOrigin } from "../lib/identity.ts";
nextEnv.loadEnvConfig(process.cwd(), true);
if (
  process.env.NODE_ENV === "production" ||
  !["localhost", "127.0.0.1"].includes(new URL(appOrigin()).hostname)
)
  throw new Error("Local development only");
const db = getDb();
try {
  const jobs = await db.mailJob.findMany({
    where: { state: "pending", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  for (const job of jobs) {
    const { email, url } = JSON.parse(
      await symmetricDecrypt({ key: secret(), data: job.encryptedPayload }),
    );
    console.log(job.kind, email, url);
  }
  if (!jobs.length) console.log("No pending messages.");
} finally {
  await db.$disconnect();
}
