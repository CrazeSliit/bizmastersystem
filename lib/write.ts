import "server-only";
import { z } from "zod";
import type { Member } from "@/lib/member";
import { getDb } from "@/lib/db";
import { adminWrite, InputError } from "@/lib/admin";
import { crmWrite, assign } from "@/lib/records";
import { commercialWrite } from "@/lib/commerce";
import { importCustomers } from "@/lib/import";
import { modules } from "@/lib/modules";
import { createHash } from "node:crypto";
import { serial } from "@/lib/transaction";
import { activeMember } from "@/lib/member";
import { collaborate } from "@/lib/collaboration";

export async function writeRequest(signedIn: Member, form: FormData) {
  const db = getDb();
  const key = z.uuid().parse(form.get("request"));
  // Never persist a fast digest of a temporary password in the request log.
  const entries = Array.from(form).filter(
    ([name]) => !name.startsWith("$ACTION") && name !== "temporaryPassword",
  );
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const digest = createHash("sha256").update(JSON.stringify(entries));
  const file = form.get("attachment");
  if (file instanceof File) digest.update(new Uint8Array(await file.arrayBuffer()));
  const hash = digest.digest("hex");
  const request = { organizationId: signedIn.organizationId, actorId: signedIn.id, key };
  function replay(previous: { hash: string; path: string }) {
    if (previous.hash !== hash)
      throw new RequestConflict(
        "This form was submitted with different values. Reload to continue.",
      );
    return previous.path;
  }
  try {
    return await serial(db, async (tx) => {
      const member = await activeMember(tx, signedIn.authSubject!);
      if (!member) throw new InputError("Sign in again to continue.");
      const previous = await tx.requestLog.findUnique({
        where: { organizationId_actorId_key: request },
      });
      if (previous) return replay(previous);
      await tx.requestLog.create({ data: { ...request, hash, path: "" } });
      const kind = form.get("kind");
      if (kind && !Object.hasOwn(modules, String(kind)))
        throw new InputError("Unknown record type.");
      let write = commerceOrCrm(String(kind));
      if (form.get("action") === "assign") write = assign;
      if (kind === "customers" && form.get("action") === "import") write = importCustomers;
      if (["comment", "attachment"].includes(String(form.get("action")))) write = collaborate;
      const result = kind
        ? await write({ tx, member, request: key }, form)
        : await adminWrite(tx, member, form);
      await tx.requestLog.update({
        where: { organizationId_actorId_key: request },
        data: { path: result },
      });
      return result;
    });
  } catch (error) {
    // Another transaction may have committed the key since our snapshot was taken.
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      const prior = await db.requestLog.findUnique({
        where: { organizationId_actorId_key: request },
      });
      if (prior) return replay(prior);
    }
    throw error;
  }
}
export class RequestConflict extends InputError {}
function commerceOrCrm(kind: string) {
  return ["customers", "leads", "prospects", "activities", "followups"].includes(kind)
    ? crmWrite
    : commercialWrite;
}
