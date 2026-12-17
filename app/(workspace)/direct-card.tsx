import Link from "next/link";
import { BriefcaseBusiness } from "lucide-react";
import { can, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { scope } from "@/lib/records";
import type { dashboardFilters } from "./dashboard-filters";
import type { Prisma } from "@/lib/generated/prisma/client";

export const directPath = "/sales/direct-business";
type Range = ReturnType<typeof dashboardFilters>["range"];
type Owners = string | { in: string[] };

export function proposals(member: Member) {
  return {
    ...scope(member, "quotes"),
    sourceId: null,
    fields: { path: ["salesChannel"], equals: "direct" },
  };
}

export async function directCounts(
  member: Member,
  filters: Prisma.WorkRecordWhereInput,
) {
  const groups = await getDb().workRecord.groupBy({
    by: ["ownerId"],
    where: { AND: [proposals(member), filters] },
    _count: true,
  });
  return {
    bySeller: new Map(groups.map((group) => [group.ownerId, group._count])),
    total: groups.reduce((sum, group) => sum + group._count, 0),
  };
}

export function directHref(range?: Range, seller?: string, search?: string) {
  const query = new URLSearchParams();
  if (range) {
    query.set("period", "custom");
    query.set("from", range.start);
    query.set("to", range.end);
  }
  if (seller === "mine") query.set("mine", "on");
  else if (seller) query.set("seller", seller);
  if (search) query.set("q", search);
  return directPath + (query.size ? "?" + query : "");
}

export async function DirectBusinessCard({
  member,
  range,
  ownerId,
  prospect = false,
  total,
}: {
  member: Member;
  range?: Range;
  ownerId?: Owners;
  prospect?: boolean;
  total?: number;
}) {
  if (!can(member, "quotes.view")) return null;
  const count =
    total ??
    (await getDb().workRecord.count({
      where: { ...proposals(member), ownerId, createdAt: range?.window },
    }));
  const seller =
    ownerId === member.id
      ? "mine"
      : typeof ownerId === "object"
        ? "all"
        : ownerId;
  return (
    <Link
      className={prospect ? "panel" : "panel metric"}
      href={directHref(range, seller)}
    >
      {prospect && <BriefcaseBusiness aria-hidden="true" />}
      <span>
        Direct Business{!prospect && <BriefcaseBusiness aria-hidden="true" />}
      </span>
      <strong>{count}</strong>
      {!prospect && <small>Direct proposals included in quotes</small>}
    </Link>
  );
}
