import nextEnv from "@next/env";
import { setTimeout as pause } from "node:timers/promises";
import { getDb } from "../lib/db.ts";
import { runNext } from "../lib/jobs.ts";
nextEnv.loadEnvConfig(process.cwd(), true);
let stop = false;
process.once("SIGINT", () => {
  stop = true;
});
process.once("SIGTERM", () => {
  stop = true;
});
try {
  while (!stop) {
    const worked = await runNext();
    if (!worked) {
      if (process.argv.includes("--once")) break;
      await pause(5000);
    }
  }
} finally {
  await getDb().$disconnect();
}
