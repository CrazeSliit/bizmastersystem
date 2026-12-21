import sharp from "sharp";
import { currentMember } from "@/lib/access";
import { getDb } from "@/lib/db";
import { appOrigin } from "@/lib/identity";

async function updatePhoto(request: Request) {
  if (request.headers.get("origin") !== appOrigin()) return new Response(null, { status: 403 });
  const context = await currentMember();
  if (!context || context.needsMfa || context.member.mustChangePassword)
    return new Response(null, { status: 403 });

  let image: string | null = null;
  if (request.method === "POST") {
    const size = Number(request.headers.get("content-length"));
    const type = request.headers.get("content-type");
    if (!Number.isSafeInteger(size) || size < 1 || size > 5 * 1024 * 1024)
      return new Response(null, { status: 413 });
    if (!type || !["image/png", "image/jpeg", "image/webp"].includes(type))
      return new Response(null, { status: 415 });
    try {
      const photo = sharp(Buffer.from(await request.arrayBuffer()), {
        limitInputPixels: 25_000_000,
        failOn: "warning",
      });
      const metadata = await photo.metadata();
      if ("image/" + metadata.format !== type || (metadata.pages ?? 1) !== 1)
        return new Response(null, { status: 415 });
      const thumbnail = await photo
        .rotate()
        .resize(192, 192, { fit: "cover" })
        .webp({ quality: 85 })
        .toBuffer();
      image = "data:image/webp;base64," + thumbnail.toString("base64");
    } catch {
      return new Response(null, { status: 422 });
    }
  }
  await getDb().identity.update({
    where: { id: context.session.user.id },
    data: { image },
    select: { id: true },
  });
  return new Response(null, { status: 204 });
}

export { updatePhoto as POST, updatePhoto as DELETE };
