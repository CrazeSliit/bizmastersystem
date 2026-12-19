import Link from "next/link";
import { BriefcaseBusiness } from "lucide-react";
import { can, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { directProposals } from "@/lib/metrics";
import { orderTotals } from "@/lib/invoicing";
import { scope } from "@/lib/records";
import type { dashboardFilters } from "./dashboard-filters";
import type { Prisma } from "@/lib/generated/prisma/client";

export const directPath = "/sales/direct-business";
type Range = ReturnType<typeof dashboardFilters>["range"];
type Owners = string | { in: string[] };

export async function directCounts(
  member: Member,
  filters: Prisma.WorkRecordWhereInput,
) {
  const groups = await getDb().workRecord.groupBy({
    by: ["ownerId", "status"],
    where: { AND: [directProposals(member), filters] },
    _count: true,
  });
  const bySeller = new Map<string, number>();
  const byStatus = new Map<string, number>();
  let total = 0;
  for (const { ownerId, status, _count } of groups) {
    bySeller.set(ownerId, (bySeller.get(ownerId) ?? 0) + _count);
    byStatus.set(status, (byStatus.get(status) ?? 0) + _count);
    total += _count;
  }
  return { bySeller, byStatus, total };
}

export function directOrderTotals(
  member: Member,
  ownerId: Owners,
  filters: Prisma.WorkRecordWhereInput,
) {
  return orderTotals(getDb(), member.organizationId, {
    ...scope(member, "orders"),
    ownerId,
    status: { not: "cancelled" },
    source: { AND: [directProposals(member), filters] },
  });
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
      where: { ...directProposals(member), ownerId, createdAt: range?.window },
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
