import Link from "next/link";
import { directCounts, directHref, directPath, proposals } from "./direct-card";
import { notFound } from "next/navigation";
import { can, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { emptyOrderTotals, orderPayments, orderTotals } from "@/lib/invoicing";
import { periods } from "@/lib/metrics";
import { displayStage, recordPath } from "@/lib/modules";
import { money } from "@/lib/pricing";
import { scope } from "@/lib/records";
import { dashboardFilters } from "./dashboard-filters";
import { canMonitor, dashboardSalespeople } from "./monitoring";
import { PeriodFields } from "./period-fields";
import { SellerFilter } from "./seller-filter";
import {
  Badge,
  Card,
  date,
  Heading,
  Pager,
  pageSize,
  skip,
  Table,
  type Params,
} from "./shared";

export async function DirectBusiness({
  member,
  params,
}: {
  member: Member;
  params: Params;
}) {
  const db = getDb();
  const { timezone } = member.organization;
  const { period, range } = dashboardFilters(params, timezone);
  const allDates = !params.period || params.period === "all";
  const admin = canMonitor(member) && !params.mine;
  const seller = admin ? params.seller : undefined;
  const people = admin ? await dashboardSalespeople(member.organizationId) : [];
  const selected = people.find((p) => p.id === seller);
  if (seller && seller !== "all" && !selected) notFound();
  const team = selected ? [selected] : people;
  const teamOwners = { in: team.map((p) => p.id) };
  const q = params.q?.trim().slice(0, 128);
  const filters = {
    ownerId: seller ? teamOwners : params.mine ? member.id : undefined,
    createdAt: allDates ? undefined : range.window,
    AND: q
      ? [
          {
            OR: [
              { title: { contains: q, mode: "insensitive" as const } },
              { number: { contains: q, mode: "insensitive" as const } },
              {
                fields: {
                  path: ["customer"],
                  string_contains: q,
                  mode: "insensitive" as const,
                },
              },
            ],
          },
        ]
      : undefined,
  };
  const where = { ...proposals(member), ...filters };
  const [quotes, counts, sales] = await Promise.all([
    db.workRecord.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pageSize(params),
      skip: skip(params),
      select: {
        id: true,
        number: true,
        title: true,
        createdAt: true,
        amount: true,
        fields: true,
        status: true,
        owner: { select: { displayName: true } },
        children: {
          where: scope(member, "orders"),
          take: 1,
          select: {
            id: true,
            number: true,
            status: true,
            amount: true,
            fields: true,
            ownerId: true,
          },
        },
      },
    }),
    directCounts(member, filters),
    admin
      ? orderTotals(db, member.organizationId, {
          ...scope(member, "orders"),
          ownerId: teamOwners,
          status: { not: "cancelled" },
          source: where,
        })
      : null,
  ]);
  const orders = quotes.flatMap((q) => q.children);
  const payments = await orderPayments(db, member.organizationId, orders);
  const byOrder = new Map(orders.map((o, i) => [o.id, payments[i]]));
  return (
    <>
      <Heading title="Direct Business">
        {can(member, "quotes.create") && can(member, "customers.view") && (
          <Link className="primary" href={directPath + "/new"}>
            New proposal
          </Link>
        )}
      </Heading>
      <Card>
        <p>
          Start with a customer and a proposal. Once the customer accepts,
          record an advance or the full payment.
        </p>
        <form
          action={directPath}
          key={JSON.stringify(params)}
          className="row monitor-filter"
        >
          {admin && (
            <SellerFilter
              people={[
                {
                  id: "all",
                  displayName: "All salespeople",
                  normalizedEmail: "",
                },
                ...people,
              ]}
              initialId={seller}
            />
          )}
          {params.mine && <input type="hidden" name="mine" value="on" />}
          <label>
            Search
            <input
              name="q"
              type="search"
              placeholder="Customer or proposal"
              defaultValue={q}
            />
          </label>
          <PeriodFields
            periods={{ all: "All dates", ...periods }}
            period={allDates ? "all" : period}
            start={range.start}
            end={range.end}
          />
          <button className="primary">Apply</button>
          <Link className="secondary" href={directPath}>
            Reset
          </Link>
        </form>
        {selected && (
          <Link href={directHref(allDates ? undefined : range, "all", q)}>
            View all salespeople
          </Link>
        )}
        {!allDates && range.error && (
          <p role="alert" className="error">
            {range.error}
          </p>
        )}
      </Card>
      {sales && (
        <Card title="Direct Business by salesperson">
          <small>
            Proposals created in the selected period. Sales and payments exclude
            cancelled orders. Select a name to view that salesperson’s
            proposals.
          </small>
          <Table
            columns={[
              "Salesperson",
              "Proposals",
              "Orders",
              "Total sales",
              "Received",
              "Outstanding",
            ]}
            rows={team.map((person) => {
              const totals = sales.sellers.get(person.id) ?? emptyOrderTotals();
              return [
                <Link
                  key={person.id}
                  href={directHref(allDates ? undefined : range, person.id, q)}
                >
                  {person.displayName}
                </Link>,
                counts.bySeller.get(person.id) ?? 0,
                totals.count,
                money(totals.value),
                money(totals.received),
                money(totals.due),
              ];
            })}
          />
        </Card>
      )}
      <Card title={"Direct proposals (" + counts.total + ")"}>
        <Table
          columns={[
            "Proposal",
            "Customer",
            "Salesperson",
            "Status",
            "Total",
            "Received",
            "Outstanding",
            "Next step",
          ]}
          rows={quotes.map((quote) => {
            const order = quote.children[0];
            const payment = order && byOrder.get(order.id);
            const path = recordPath("quotes", quote.id);
            return [
              <div key="proposal">
                <Link href={path}>
                  {quote.number} · {quote.title}
                </Link>
                <br />
                <small>{date(quote.createdAt, timezone)}</small>
              </div>,
              (quote.fields as Record<string, string>).customer,
              quote.owner.displayName,
              <Badge
                key="status"
                status={payment?.status ?? displayStage("quotes", quote.status)}
              />,
              money(quote.amount),
              money(payment?.received),
              money(payment?.due),
              order ? (
                <Link key="order" href={recordPath("orders", order.id)}>
                  {order.ownerId === member.id &&
                  can(member, "orders.create") &&
                  payment?.due?.gt(0)
                    ? "Record payment"
                    : order.number}
                </Link>
              ) : (
                <Link key="view" href={path}>
                  View proposal
                </Link>
              ),
            ];
          })}
        />
        {counts.total > pageSize(params) && (
          <Pager params={params} total={counts.total} />
        )}
      </Card>
    </>
  );
}
