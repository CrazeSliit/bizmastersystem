import Image from "next/image";
import { getDb } from "@/lib/db";

// Fetch photos only for the people already visible in this directory.
export async function staffPhotos(organizationId: string, people: { id: string }[]) {
  const db = getDb();
  const users = await db.user.findMany({
    where: { organizationId, id: { in: people.map((p) => p.id) }, authSubject: { not: null } },
    select: { id: true, authSubject: true },
  });
  const ids = new Map(users.map((user) => [user.authSubject!, user.id]));
  const photos = await db.identity.findMany({
    where: { id: { in: [...ids.keys()] }, image: { not: null } },
    select: { id: true, image: true },
  });
  return new Map(photos.map((photo) => [ids.get(photo.id)!, photo.image]));
}

export function Avatar({
  photo,
  name,
  large,
}: {
  photo?: string | null;
  name: string;
  large?: boolean;
}) {
  if (photo?.startsWith("data:image/webp;base64,"))
    return (
      <Image className="staff-photo" src={photo} alt="" width={192} height={192} unoptimized />
    );
  return name
    .trim()
    .split(/\s+/)
    .slice(0, large ? 2 : 1)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
}
