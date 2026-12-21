import Link from "next/link";
import { Avatar, staffPhotos } from "./avatar";
import { Trophy } from "lucide-react";
import { orgAccess, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { dateRange, periods } from "@/lib/metrics";
import { Amount, money } from "@/lib/pricing";
import { salespersonRoster } from "@/lib/sales-team";
import type { Params } from "./shared";
import styles from "./sales-ranking.module.css";

const options = {
  all: "All time",
  month: periods.month,
  previousMonth: periods.previousMonth,
  year: periods.year,
};

export async function SalesRanking({ member, params }: { member: Member; params: Params }) {
  const salesperson = member.assignments.some(
    ({ role }) => role.isSystem && role.name === "Salesperson",
  );
  if (!salesperson && !(orgAccess(member, "orders.view") && orgAccess(member, "evaluations.view")))
    return null;

  const period = params.ranking && Object.hasOwn(options, params.ranking) ? params.ranking : "all";
  const { organizationId } = member;
  const db = getDb();
  const people = await db.user.findMany({
    where: { ...salespersonRoster(organizationId), status: "active" },
    select: { id: true, displayName: true },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
  // Only this aggregate is shared across salespeople. Record lists retain their own scopes.
  const sales = await db.workRecord.groupBy({
    by: ["ownerId"],
    where: {
      organizationId,
      kind: "orders",
      ownerId: { in: people.map(({ id }) => id) },
      status: { not: "cancelled" },
      effectiveAt:
        period === "all" ? { not: null } : dateRange(member.organization.timezone, period).window,
    },
    _sum: { amount: true },
  });
  const photos = await staffPhotos(organizationId, people);
  const totals = new Map(
    sales.map((row) => [row.ownerId, new Amount(String(row._sum.amount ?? 0))]),
  );
  const sorted = people
    .map((person) => ({
      ...person,
      total: totals.get(person.id) ?? new Amount(0),
    }))
    .sort((a, b) => b.total.cmp(a.total));
  let rank = 0;
  const ranked = [];
  for (const [index, person] of sorted.entries()) {
    if (!index || !person.total.eq(sorted[index - 1].total)) rank = index + 1;
    ranked.push({ ...person, rank });
  }

  return (
    <section className="panel stack" aria-label="Sales ranking">
      <div className="between">
        <h2 className="row">
          <Trophy size={20} aria-hidden="true" /> Sales ranking
        </h2>
        <div className={styles.periods}>
          {Object.entries(options).map(([key, label]) => (
            <Link
              key={key}
              href={"?" + new URLSearchParams({ ...params, ranking: key })}
              aria-current={period === key ? "true" : undefined}
              scroll={false}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>
      <p>Booked sales including tax, excluding cancelled orders. Equal totals share a rank.</p>
      {ranked.length ? (
        <ol className={styles.list}>
          {ranked.map(({ id, displayName, total, rank }) => (
            <li key={id} value={rank} data-self={id === member.id}>
              <span className={styles.rank} data-first={rank === 1 && total.gt(0)}>
                #{rank}
              </span>
              <span className={styles.photo} aria-hidden="true">
                <Avatar name={displayName} photo={photos.get(id)} />
              </span>
              <span>
                {displayName}
                {id === member.id && <b> (You)</b>}
              </span>
              <strong>{money(total)}</strong>
              <div className={styles.track} aria-hidden="true">
                <div
                  style={{
                    width: sorted[0].total.gt(0)
                      ? total.div(sorted[0].total).times(100).toFixed(2) + "%"
                      : "0%",
                  }}
                />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p>No active salespeople.</p>
      )}
    </section>
  );
}
