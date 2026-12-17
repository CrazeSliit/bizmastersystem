import "server-only";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { z } from "zod";
import { check, InputError } from "./admin.ts";
import { target, type Context, type Values } from "./records.ts";
import { recordPath } from "./modules.ts";
import { can, isSalesperson, type Member } from "./permissions.ts";

// Salespeople can collect payments and leave notes on their own orders, but cannot edit them.
export function commentAction(member: Member, kind: string) {
  return kind === "orders" && isSalesperson(member) && can(member, "orders.create")
    ? "create"
    : "update";
}

export async function imageData(file: File) {
  check(
    file.size > 0 &&
      file.size <= 750000 &&
      ["image/png", "image/jpeg", "image/webp"].includes(file.type),
    "Use a JPEG, WebP or PNG up to 750 KB.",
  );
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), {
      limitInputPixels: 16000000,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if ("image/" + metadata.format !== file.type || (metadata.pages ?? 1) !== 1) throw Error();
    const content = await image
      .rotate()
      .resize(2400, 2400, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
    if (content.length > 4194304) throw Error();
    return {
      content: new Uint8Array(content),
      filename: file.name.slice(0, 150),
      byteSize: content.length,
      checksum: createHash("sha256").update(content).digest("hex"),
    };
  } catch {
    throw new InputError("Choose a valid, single-frame image up to 16 megapixels.");
  }
}
export async function collaborate(ctx: Context, form: FormData) {
  const input = Object.fromEntries(form) as Values;
  const action = input.action === "comment" ? commentAction(ctx.member, input.kind) : "update";
  const row = await target(ctx, input.kind, input, action);
  const { tx, member, request } = ctx;
  const base = { organizationId: member.organizationId, recordId: row.id };
  if (input.action === "comment") {
    const body = z.string().trim().min(1).max(2000).parse(input.body);
    await tx.comment.create({ data: { ...base, body, authorId: member.id } });
  } else {
    const file = form.get("attachment");
    check(file instanceof File, "Select a file.");
    const image = await imageData(file);
    await tx.attachment.create({ data: { ...base, ...image, uploadedBy: member.id } });
  }
  await tx.auditEvent.create({
    data: {
      organizationId: member.organizationId,
      actorId: member.id,
      targetRecordId: row.id,
      requestId: request,
      action: input.action,
      outcome: "success",
    },
  });
  return recordPath(row.kind, row.id);
}
