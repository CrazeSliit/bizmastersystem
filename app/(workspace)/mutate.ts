"use server";
import { redirect } from "next/navigation";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/access";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/admin";
import { DuplicateRecord } from "@/lib/records";
import { writeRequest } from "@/lib/write";
export async function saveTheme(theme: "light" | "dark") {
  const member = await requireMember();
  const form = new FormData();
  form.set("request", crypto.randomUUID());
  form.set("action", "profile.theme");
  form.set("theme", theme);
  await writeRequest(member, form);
  revalidatePath("/", "layout");
}

export async function mutate(_previous: { error: string }, form: FormData) {
  const signedIn = await requireMember();
  const db = getDb();
  let path: string;
  try {
    path = await writeRequest(signedIn, form);
  } catch (error) {
    if (error instanceof z.ZodError)
      return { error: "Check the required values, formats and selected options." };
    if (error instanceof RangeError)
      return { error: "Check dates, quantities, prices, discounts, and rates." };
    if (error instanceof InputError) {
      await db.auditEvent.create({
        data: {
          organizationId: signedIn.organizationId,
          actorId: signedIn.id,
          action: "request.denied",
          outcome: "denied",
          requestId: crypto.randomUUID(),
          reason: error.message,
        },
      });
      if (error instanceof DuplicateRecord && form.get("kind") === "prospects" && !form.has("id")) {
        return { error: error.message, duplicatePath: error.path };
      }
      return { error: error.message };
    }
    const code = error instanceof Error && "code" in error ? error.code : "";
    if (code === "P2002") return { error: "This record already exists." };
    if (code === "P2025" || code === "P2034")
      return { error: "This record changed. Reload it before saving." };
    return { error: "Unable to save. Check the details and retry." };
  }
  if (form.get("action") === "comment" && form.get("kind") === "followups" && form.has("inlineNote")) {
    revalidatePath(path);
    refresh();
    return { error: "" };
  }
  redirect(
    path +
      (path.includes("?") ? "&" : "?") +
      "saved=1" +
      (form.has("again") ? "&entry=" + form.get("request") : ""),
  );
}
