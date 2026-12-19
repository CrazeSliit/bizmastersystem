import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  ChartNoAxesCombined,
  ChevronRight,
  CircleCheck,
  Clock3,
  ContactRound,
  FileCheck2,
  FileText,
  Handshake,
  ListChecks,
  Wallet,
} from "lucide-react";
import { can, type Member } from "@/lib/access";
import { isSalesperson } from "@/lib/permissions";
import { modules, recordLabel, recordPath, displayStage } from "@/lib/modules";
import { directSaleCounts, metrics, periods, periodReceivables } from "@/lib/metrics";
import { getDb } from "@/lib/db";
import { scope, visible } from "@/lib/records";
import { followupSections, openFollowups, scheduledSection } from "@/lib/followups";
import { FollowupCategories } from "./followup-categories";
import { DirectBusinessCard, directCounts, directHref, directOrderTotals, directPath } from "./direct-card";
import { DirectSales } from "./direct-sales";
import { emptyOrderTotals, orderTotals, type OrderTotals } from "@/lib/invoicing";
import {
  Heading,
  Card,
  Badge,
  Table,
  Pager,
  date,
  pageSize,
  skip,
  type Params,
} from "./shared";
import { Bars, canMonitor, dashboardSalespeople } from "./monitoring";
import { SellerFilter } from "./seller-filter";
import { Amount, money } from "@/lib/pricing";
import { businessQuery, dashboardFilters, personalFilters } from "./dashboard-filters";
import { PeriodFields } from "./period-fields";
import { StatusRing } from "./charts";
import { ProspectPie, prospectSourceFilters } from "./prospect-sources";
import styles from "./business-performance.module.css";

const home = "/dashboard/business-performance";
const activityShortcuts = {
  prospects: ContactRound,
  leads: Handshake,
  quotes: FileText,
  orders: FileCheck2,
  followups: ListChecks,
};

function billingCycle(months: number) {
  if (months === 1) return "Monthly";
  if (months === 3) return "Quarterly";
  if (months === 12) return "Yearly";
  return `Every ${months} months`;
}

function PaymentCards({ totals }: { totals: OrderTotals }) {
  const cards = [
    {
      label: "Advances received",
      amount: totals.advances,
      count: totals.advanceCount,
      detail: "with an advance",
      Icon: Wallet,
    },
    {
      label: "Outstanding",
      amount: totals.due,
      count: totals.dueCount,
      detail: "with a balance due",
      Icon: Clock3,
    },
    {
      label: "Full payments received",
      amount: totals.full,
      count: totals.fullCount,
      detail: "paid in full, including advances",
      Icon: CircleCheck,
    },
  ];
  return (
    <section className="stats dashboard-stats payment-cards" aria-label="Order payment totals">
      {cards.map(({ label, amount, count, detail, Icon }) => (
        <div className="panel metric" key={label}>
          <span>
            {label}
            <Icon aria-hidden="true" />
          </span>
          <strong>{money(amount)}</strong>
          <small>
            {count} {count === 1 ? "order" : "orders"} {detail}
          </small>
        </div>
      ))}
    </section>
  );
}

export async function BusinessPerformance({
  member,
  params,
}: {
  member: Member;
  params: Params;
}) {
  const admin = canMonitor(member);
  if (!admin && !isSalesperson(member)) redirect("/403");
  const { organizationId } = member;
  const filters = dashboardFilters(params, member.organization.timezone);
  const { period, range } = filters;
  const people = admin ? await dashboardSalespeople(organizationId) : [];
  const seller = people.find((person) => person.id === params.seller);
  if (admin && params.seller && !seller) notFound();
  const selected = seller ? [seller] : people;
  const ownerId = admin ? seller?.id ?? { in: people.map((p) => p.id) } : member.id;
  const periodQuery = businessQuery(filters, seller?.id);
  const retained = admin && (params.period || seller) ? "?" + periodQuery : "";
  const viewLink = (view: string) => home + "?view=" + view + "&" + periodQuery;

  if (params.view !== "activity" && params.view !== "performance") {
    return (
      <>
        <Heading title="Business Performance">
          {can(member, "quotes.view") && <Link className="secondary" href={directPath}>Direct Business</Link>}
          <Link className="secondary" href={"/dashboard" + retained}>
            <ArrowLeft /> Dashboard
          </Link>
        </Heading>
        <section
          className="panel business-frame"
          aria-label="Business Performance"
        >
          <Link href={viewLink("activity")}>
            <Activity /> Sales Activities
          </Link>
          <Link href={viewLink("performance")}>
            <ChartNoAxesCombined /> Sales Performance
          </Link>
        </section>
      </>
    );
  }
  const db = getDb();
  const activity = params.view === "activity";
  const sellerLink = (id: string) => {
    const query = businessQuery(filters, id);
    if (!activity) {
      for (const key of ["project", "quotes", "orders"])
        if (params[key]) query.set(key, params[key]);
    }
    return home + "?view=" + params.view + "&" + query;
  };
  const heading = (
    <Heading title={activity ? "Sales Activities" : "Sales Performance"}>
      <Link
        className="secondary"
        href={viewLink(activity ? "performance" : "activity")}
      >
        {activity ? "Sales Performance" : "Sales Activities"}
      </Link>
      <Link className="secondary" href={home + retained}>
        <ArrowLeft /> Business Performance
      </Link>
    </Heading>
  );
  const periodFields = (
    <>
      {admin && (
        <SellerFilter people={people} initialId={seller?.id} allLabel="All salespeople" />
      )}
      <PeriodFields periods={periods} period={period} start={range.start} end={range.end} />
    </>
  );
  if (activity) {
    const kinds = [...Object.keys(activityShortcuts), "activities"].filter((kind) =>
      can(member, kind + ".view"),
    );
    const sourceFilters = prospectSourceFilters({
      ...scope(member, "prospects"),
      status: { not: "converted" },
      ownerId,
      createdAt: range.window,
    });

    const showFollowups = kinds.includes("followups");
    const directFilters = { ownerId, createdAt: range.window };
    const [counts, sourceCounts, followupRows, openTabs, direct, directOrders, directSales] = await Promise.all([
      db.workRecord.groupBy({
        by: ["ownerId", "kind", "status"],
        where: {
          ...visible(member, kinds),
          ownerId,
          NOT: { kind: "prospects", status: "converted" },
          createdAt: range.window,
        },
        _count: true,
        orderBy: { status: "asc" },
      }),

      Promise.all(
        sourceFilters.map(({ filter }) =>
          db.workRecord.count({ where: filter }),
        ),
      ),
      Promise.all(
        (showFollowups ? followupSections : []).map(async (section) => ({
          label: section.label,
          value: await db.workRecord.count({
            where: {
              AND: [scope(member, "followups"), scheduledSection(section)],
              ownerId,
              createdAt: range.window,
            },
          }),
        })),
      ),
      Promise.all(
        (showFollowups ? followupSections : [])
          .filter((section) => section.key !== "other")
          .map((section) => openFollowups(db, member, section, ownerId)),
      ),
      kinds.includes("quotes") ? directCounts(member, directFilters) : null,
      kinds.includes("quotes") && kinds.includes("orders")
        ? directOrderTotals(member, ownerId, directFilters)
        : null,
      directSaleCounts(member, range.window, ownerId),
    ]);
    for (const [ownerId, _count] of directSales.bySeller) {
      if (kinds.includes("prospects")) counts.push({ ownerId, kind: "prospects", status: "converted", _count });
      if (kinds.includes("leads")) counts.push({ ownerId, kind: "leads", status: "won", _count });
    }
    const bySeller = new Map<string, Map<string, number>>();
    const byStage = new Map<string, Map<string, number>>();
    for (const row of counts) {
      const personal = bySeller.get(row.ownerId) ?? new Map<string, number>();
      personal.set(row.kind, (personal.get(row.kind) ?? 0) + row._count);
      bySeller.set(row.ownerId, personal);
      const stages = byStage.get(row.kind) ?? new Map<string, number>();
      stages.set(row.status, (stages.get(row.status) ?? 0) + row._count);
      byStage.set(row.kind, stages);
    }
    const groups = (kind: string) =>
      Array.from(byStage.get(kind) ?? [], ([status, _count]) => ({ status, _count }));
    const activityPath = (kind: string) =>
      seller && ["orders", "activities"].includes(kind)
        ? recordPath(kind) + "/staff/" + seller.id
        : recordPath(kind);
    const dates = new URLSearchParams({ from: range.start, to: range.end });
    const activityRows = kinds.map((kind) => ({
      label: recordLabel(kind, !admin),
      value: groups(kind).reduce((sum, g) => sum + g._count, 0),
      href:
        activityPath(kind) +
        (kind === "activities"
          ? "?period=custom&" + dates
          : ["quotes", "prospects", "leads"].includes(kind)
            ? "?" + dates
            : ""),
    }));

    const leads = groups("leads");
    const followups = groups("followups");
    return (
      <>
        {heading}
        <form
          key={periodQuery.toString()}
          className="panel row monitor-filter business-filters"
          action={home}
        >
          <input type="hidden" name="view" value="activity" />
          {periodFields}
          <button className="primary">Apply</button>
          <Link className="secondary" href={home + "?view=activity"}>
            Reset
          </Link>
          <small>
            Showing records created from {range.start} to {range.end}.
          </small>
          {range.error && (
            <p role="alert" className="error">
              {range.error}
            </p>
          )}
        </form>
        {admin && direct && (
          <Card title="Activity by salesperson">
            <small>Records by current owner. Select a name to filter the charts.</small>
            <Table
              columns={["Salesperson", ...activityRows.map((row) => row.label), "Direct Business"]}
              rows={selected.map((person) => [
                <Link key={person.id} href={sellerLink(person.id)}>{person.displayName}</Link>,
                ...kinds.map((kind) => bySeller.get(person.id)?.get(kind) ?? 0),
                <Link key="direct" href={directHref(range, person.id)}>
                  {direct.bySeller.get(person.id) ?? 0}
                </Link>,
              ])}
            />
          </Card>
        )}
        {kinds.includes("prospects") && <ProspectPie counts={sourceCounts} />}
        <div className="grid2">
          <Card title="Records created">
            {directSales.total > 0 && (
              <small>Includes {directSales.total} direct {directSales.total === 1 ? "sale" : "sales"} booked in this period. Each counts as one prospect and one won lead.</small>
            )}
            <Bars rows={activityRows} />
          </Card>
          {kinds.includes("leads") && (
            <Card title="Leads by stage">
              <small>Current stage of leads created in this period</small>
              {leads.length ? (
                <Bars
                  rows={leads.map((g) => ({
                    label: g.status
                      .replaceAll("_", " ")
                      .replace(/^./, (c) => c.toUpperCase()),
                    value: g._count,
                  }))}
                />
              ) : (
                <p>No leads created in this period.</p>
              )}
            </Card>
          )}
        </div>
        {direct && (
          <DirectSales counts={direct} totals={directOrders?.all}>
            <DirectBusinessCard member={member} range={range} ownerId={ownerId} total={direct.total} />
          </DirectSales>
        )}
        {showFollowups && (
          <div className="grid2" role="region" aria-label="Follow-up charts">
            <StatusRing kind="followups" groups={followups} />
            <Card title="Follow-ups by category">
              <small>Scheduled follow-ups created in the selected period</small>
              {followups.length ? (
                <Bars rows={followupRows} />
              ) : (
                <p>No follow-ups created in this period.</p>
              )}
            </Card>
          </div>
        )}
        <nav className={styles.shortcuts} aria-label="Sales Activities">
          {Object.entries(activityShortcuts)
            .filter(([kind]) => kinds.includes(kind))
            .map(([kind, Icon]) => (
              <Link key={kind} data-kind={kind} href={activityPath(kind)}>
                <Icon className={styles.icon} aria-hidden="true" />
                {recordLabel(kind, !admin)}
                <ChevronRight className={styles.arrow} aria-hidden="true" />
              </Link>
            ))}
        </nav>

        {showFollowups && (
          <div className="stack">
            <div className="between">
              <h2 className="activity-section-heading">Open follow-ups</h2>
              <small>Open tasks and suggested next steps across all dates</small>
            </div>
            <FollowupCategories
              path="/followups"
              tabs={openTabs}
              filters={admin ? { seller: seller?.id ?? "all" } : undefined}
            />
          </div>
        )}
      </>
    );
  }

  const statusFilters = personalFilters(member, params).charts.filter(
    (c) => c.kind !== "prospects",
  );
  const project =
    params.project === "accepted" || params.project === "completed"
      ? params.project
      : "";
  const accepted = { fromStatus: "pending", toStatus: "active" };
  const completed = { toStatus: "closed", fromStatus: { not: "closed" } };
  const milestones =
    project === "accepted"
      ? [accepted]
      : project === "completed"
        ? [completed]
        : [accepted, completed];
  const projectWhere = {
    organizationId,
    kind: "projects",
    source: { ...scope(member, "orders"), ownerId },
    events: { some: { occurredAt: range.window, OR: milestones } },
  };
  const receivables = periodReceivables(member, range.window, ownerId);
  const bookedOrders = can(member, "orders.view") ? {
    ...scope(member, "orders"),
    ownerId,
    effectiveAt: range.window,
    status: { not: "cancelled" },
  } : null;
  const [cards, totals, sales, groups, projects, projectCount, direct, renewals, subscriptions] = await Promise.all([
    metrics(member, period, range, { ownerId, receivables }),
    receivables,
    bookedOrders ? orderTotals(db, organizationId, bookedOrders) : null,
    db.workRecord.groupBy({
      by: ["kind", "status"],
      where: {
        organizationId,
        ownerId,
        kind: { in: statusFilters.map(({ kind }) => kind) },
        createdAt: range.window,
      },
      _count: true,
      orderBy: { status: "asc" },
    }),
    db.workRecord.findMany({
      where: projectWhere,
      select: {
        number: true,
        title: true,
        status: true,
        source: { select: { id: true, number: true, ownerId: true } },
        events: {
          where: { OR: [accepted, completed] },
          select: { toStatus: true, occurredAt: true },
          orderBy: { occurredAt: "asc" },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: skip(params),
      take: pageSize(params),
    }),
    db.workRecord.count({ where: projectWhere }),
    admin ? directCounts(member, { ownerId, createdAt: range.window }) : null,
    can(member, "renewals.view") ? db.workRecord.groupBy({
      by: ["status"],
      where: { ...scope(member, "renewals"), ownerId, dueAt: range.window },
      _count: true,
      _sum: { amount: true },
      orderBy: { status: "asc" },
    }) : null,
    bookedOrders ? db.documentLine.groupBy({
      by: ["intervalMonths"],
      where: { organizationId, document: bookedOrders, intervalMonths: { gt: 0 } },
      _sum: { quantity: true, total: true },
      orderBy: { intervalMonths: "asc" },
    }) : null,
  ]);
  const cycles = subscriptions?.map(({ intervalMonths, _sum }) => {
    const value = new Amount(String(_sum.total ?? 0));
    return {
      label: billingCycle(intervalMonths!),
      units: new Amount(String(_sum.quantity ?? 0)),
      value,
      monthly: value.div(intervalMonths!),
    };
  });
  const financeRows = [
    { label: "Invoiced", amount: totals.gross },
    { label: "Payments less reversals", amount: totals.receipts },
    { label: "Outstanding", amount: totals.due },
  ].map(({ label, amount }) => ({
    label,
    value: amount.toNumber(),
    text: money(amount),
  }));
  const finance = [
    "invoices",
    "payments",
    "credit-notes",
    "commissions",
    "payouts",
  ].filter((kind) => can(member, kind + ".view"));
  return (
    <>
      {heading}
      <form
        key={JSON.stringify([
          periodQuery.toString(),
          project,
          params.quotes,
          params.orders,
        ])}
        className="panel row monitor-filter business-filters"
        action={home}
      >
        <input type="hidden" name="view" value="performance" />
        {periodFields}
        {statusFilters.map(({ kind, label, selected, options }) => (
          <label key={kind}>
            {label}
            <select name={kind} defaultValue={selected ?? ""}>
              <option value="">All {kind}</option>
              {options.map((status) => (
                <option key={status} value={status}>
                  {displayStage(kind, status).replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Project milestone
          <select name="project" defaultValue={project}>
            <option value="">Accepted or completed</option>
            <option value="accepted">Accepted</option>
            <option value="completed">Completed</option>
          </select>
        </label>
        <button className="primary">Apply</button>
        <Link className="secondary" href={home + "?view=performance"}>
          Reset
        </Link>
        <small>
          Payment cards include payments through today for orders booked from {range.start} to {range.end}.
          Status filters apply to the quotation and order charts.
        </small>
        {range.error && (
          <p role="alert" className="error">
            {range.error}
          </p>
        )}
      </form>
      <div className="stats dashboard-stats">
        {cards.map((card) => (
          <Link className="panel metric" key={card.name} href={card.href}>
            <span>{card.name}</span>
            <strong>{card.value}</strong>
            <small>{card.explanation}</small>
          </Link>
        ))}
        <DirectBusinessCard member={member} range={range} ownerId={ownerId} total={direct?.total} />
      </div>
      {sales && <PaymentCards totals={sales.all} />}
      {sales && direct && (
        <Card title="Sales by salesperson">
          <small>
            Orders booked in the selected period, including tax. Received amounts
            include advances. Select a name to see that salesperson’s results.
          </small>
          <Table
            columns={["Salesperson", "Direct Business", "Orders", "Order total", "Advances", "Received", "To collect"]}
            rows={selected.map((person) => {
              const sum = sales.sellers.get(person.id) ?? emptyOrderTotals();
              return [
                <Link key={person.id} href={sellerLink(person.id)}>{person.displayName}</Link>,
                <Link key="direct" href={directHref(range, person.id)}>
                  {direct.bySeller.get(person.id) ?? 0}
                </Link>,
                sum.count,
                money(sum.value),
                money(sum.advances),
                money(sum.received),
                money(sum.due),
              ];
            })}
          />
        </Card>
      )}
      {cycles && (
        <Card title="Subscriptions">
          <div className="between">
            <small>Recurring items sold in the selected period. Values include tax and discounts.</small>
            {can(member, "contracts.view") && <Link href={recordPath("contracts")}>View all contracts</Link>}
          </div>
          {cycles.length ? (
            <Table
              className="subscription-sales"
              columns={["Billing cycle", "Units sold", "Booked value", "Monthly equivalent"]}
              rows={[
                ...cycles.map(({ label, units, value, monthly }) => [
                  label, units.toString(), money(value), money(monthly),
                ]),
                [
                  <strong key="total">Total</strong>,
                  Amount.sum(...cycles.map(row => row.units)).toString(),
                  money(Amount.sum(...cycles.map(row => row.value))),
                  money(Amount.sum(...cycles.map(row => row.monthly))),
                ],
              ]}
            />
          ) : <p>No subscriptions sold in this period.</p>}
        </Card>
      )}
      {renewals && (
        <Card title="Renewals">
          <div className="between">
            <small>Current status and contract value for renewals due in the selected period.</small>
            <Link href={recordPath("renewals")}>View all renewals</Link>
          </div>
          {renewals.length ? (
            <Table
              columns={["Status", "Renewals", "Value"]}
              rows={[
                ...renewals.map(({ status, _count, _sum }) => [
                  <Badge key={status} status={status} />, _count, money(_sum.amount ?? 0),
                ]),
                [
                  <strong key="total">Total</strong>,
                  renewals.reduce((sum, row) => sum + row._count, 0),
                  money(Amount.sum(...renewals.map(row => row._sum.amount?.toString() ?? 0))),
                ],
              ]}
            />
          ) : <p>No renewals due in this period.</p>}
        </Card>
      )}
      <Card title="Introduced sales">
        <small>
          Sales booked and renewals invoiced in the selected period. Outstanding
          balances are current through today.
        </small>
        <Bars rows={financeRows} />
        {finance.length > 0 && (
          <div className="row">
            {can(member, "reports.view") && can(member, "invoices.view") && (
              <Link href="/collections">Collections</Link>
            )}
            {finance.map((kind) => (
              <Link key={kind} href={recordPath(kind)}>
                {modules[kind].label}
              </Link>
            ))}
          </div>
        )}
      </Card>
      <div className="grid2">
        {statusFilters.map(({ kind, selected }) => (
          <StatusRing
            key={kind}
            kind={kind}
            groups={groups.filter(
              (g) => g.kind === kind && (!selected || selected === g.status),
            )}
          />
        ))}
      </div>
      <Card title="Accepted and completed projects">
        <small>
          Projects that Operations accepted or completed during the selected period.
        </small>
        <Table
          columns={[
            "Project",
            ...(admin ? ["Salesperson"] : []),
            "Order",
            "Current status",
            "Accepted",
            "Completed",
          ]}
          rows={projects.map((p) => {
            const milestoneDate = (status: string) =>
              date(
                p.events.find((e) => e.toStatus === status)?.occurredAt ?? null,
                member.organization.timezone,
              );
            return [
              p.number + " - " + p.title,
              ...(admin ? [selected.find((person) => person.id === p.source?.ownerId)?.displayName] : []),
              p.source && (
                <Link key={p.number} href={recordPath("orders", p.source.id)}>
                  {p.source.number}
                </Link>
              ),
              p.status === "closed"
                ? "Completed"
                : p.status.replaceAll("_", " "),
              milestoneDate("active"),
              milestoneDate("closed"),
            ];
          })}
        />
        {projectCount > pageSize(params) && (
          <Pager params={params} total={projectCount} />
        )}
      </Card>
    </>
  );
}
