import Link from "next/link";
import { Avatar, staffPhotos } from "./avatar";
import { ArrowRight } from "lucide-react";
import { type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { currentGrant } from "@/lib/member";
import { scope } from "@/lib/records";
import { money } from "@/lib/pricing";
import { orderTotals, emptyOrderTotals, type OrderTotals } from "@/lib/invoicing";
import { Card, Heading, type Params } from "./shared";
import styles from "./activity-history.module.css";

export function orderStaffScope(member: Member) {
  return {
    organizationId: member.organizationId,
    OR: [
      { ownedRecords: { some: scope(member, "orders") } },
      {
        assignments: {
          some: {
            ...currentGrant(),
            role: {
              isSystem: true,
              name: "Salesperson",
              status: "active" as const,
              archivedAt: null,
            },
          },
        },
      },
    ],
  };
}

export function OrderSummary({ totals }: { totals: OrderTotals }) {
  return (
    <div className={styles.paymentSummary}>
      <div>
        <small>Advances ({totals.advanceCount})</small>
        <strong>{money(totals.advances)}</strong>
      </div>
      <div>
        <small>Paid in full ({totals.fullCount})</small>
        <strong>{money(totals.full)}</strong>
      </div>
      <div>
        <small>Total received</small>
        <strong>{money(totals.received)}</strong>
      </div>
      <div data-due={totals.due.gt(0)}>
        <small>To collect ({totals.dueCount})</small>
        <strong>{money(totals.due)}</strong>
      </div>
    </div>
  );
}

export async function OrderStaff({ member, params }: { member: Member; params: Params }) {
  const db = getDb();
  const search = params.staff?.trim().slice(0, 128) ?? "";
  const match = { contains: search, mode: "insensitive" as const };
  const searchWhere = search
    ? { OR: [{ displayName: match }, { normalizedEmail: match }] }
    : undefined;
  const [people, totals] = await Promise.all([
    db.user.findMany({
      where: {
        ...orderStaffScope(member),
        AND: searchWhere,
      },
      select: { id: true, displayName: true, normalizedEmail: true },
      orderBy: { displayName: "asc" },
    }),
    orderTotals(db, member.organizationId, { ...scope(member, "orders"), owner: searchWhere }),
  ]);
  const photos = await staffPhotos(member.organizationId, people);
  const staff = people
    .map((p) => ({ ...p, ...(totals.sellers.get(p.id) ?? emptyOrderTotals()) }))
    .sort((a, b) => b.count - a.count);
  return (
    <>
      <Heading title="Orders">
        <Link className="secondary" href="/orders/all">
          All orders
        </Link>
      </Heading>
      <Card title="Orders by salesperson">
        <form className="row" action="/orders" key={search}>
          <input
            type="search"
            aria-label="Salesperson"
            placeholder="Name or email"
            name="staff"
            defaultValue={search}
            maxLength={128}
          />
          <button className="primary">Search</button>
          <Link href="/orders">Reset</Link>
        </form>
        <section aria-label="Order payment totals">
          <h3>
            {search ? "Matching salespeople" : "All salespeople"} · {money(totals.all.value)}
          </h3>
          <OrderSummary totals={totals.all} />
          <small>
            Total received includes advances. Paid in full shows the value of fully paid orders.
            Only the order count includes cancellations.
          </small>
        </section>
        <section className={styles.byStaff}>
          <nav aria-label="Orders by salesperson">
            {staff.map((p) => (
              <Link
                key={p.id}
                href={
                  "/orders/staff/" + p.id + (search ? "?staff=" + encodeURIComponent(search) : "")
                }
                prefetch={false}
              >
                <span aria-hidden="true"><Avatar name={p.displayName} photo={photos.get(p.id)} /></span>
                <div>
                  <strong>{p.displayName}</strong>
                  <small>{p.normalizedEmail}</small>
                </div>
                <div className={styles.orderTotal}>
                  <strong>{money(p.value)}</strong>
                  <small>
                    {p.count} {p.count === 1 ? "order" : "orders"}
                  </small>
                </div>
                <ArrowRight size={16} aria-hidden="true" />
                <OrderSummary totals={p} />
              </Link>
            ))}
          </nav>
          {!staff.length && <p>No matching salespeople.</p>}
        </section>
      </Card>
    </>
  );
}
