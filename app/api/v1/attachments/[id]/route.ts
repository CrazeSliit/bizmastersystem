import { getDb } from "@/lib/db";
import { currentMember } from "@/lib/access";
import { visible } from "@/lib/records";
import { z } from "zod";
export async function GET(_request: Request, { params }: RouteContext<"/api/v1/attachments/[id]">) {
  const context = await currentMember();
  const { id } = await params;
  if (!context || context.member.mustChangePassword || context.needsMfa || !z.uuid().safeParse(id).success)
    return new Response(null, { status: 404 });
  const file = await getDb().attachment.findFirst({
    where: { id, organizationId: context.member.organizationId, record: visible(context.member) },
  });
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Disposition": 'attachment; filename="' + file.id + '.webp"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
