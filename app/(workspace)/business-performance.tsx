import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  ChartNoAxesCombined,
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
import { isSalesperson, showModuleLink } from "@/lib/permissions";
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
import { Bars, canMonitor, dashboardTeam } from "./monitoring";
import { SalesTeam, teamDashboardHref } from "./sales-team";
import { finance as financeKinds } from "@/lib/sales-team";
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
  const team = admin ? await dashboardTeam(member, params.seller) : null;
  const people = team?.people ?? [];
  const seller = team?.seller;
  const selected = seller ? [seller] : people;
  const ownerId = team?.ownerId ?? member.id;
  const teamId = seller?.id ?? "all";
  const periodQuery = businessQuery(filters, seller?.id);
  const retained = admin && (params.period || seller) ? "?" + periodQuery : "";
  const db = getDb();
  const sellerLink = (id: string) => teamDashboardHref(filters, id, params);
  const teamHref = (href: string) =>
    team ? href + (href.includes("?") ? "&" : "?") + "owner=" + teamId : href;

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
  const kinds = [...Object.keys(activityShortcuts), "activities"].filter((kind) =>
    can(member, kind + ".view"),
  );
  const allProspects = { ...scope(member, "prospects"), ownerId };
  const sourceFilters = prospectSourceFilters(allProspects);

  const showFollowups = kinds.includes("followups");
  const directFilters = { ownerId, createdAt: range.window };

  const [
    counts, sourceSummary, followupRows, openTabs, direct, directOrders, directSales,
    cards, totals, sales, projects, projectCount, renewals, subscriptions,
  ] = await Promise.all([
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

    // Read all counts from one snapshot so new prospects cannot skew the Other slice.
    kinds.includes("prospects") ? db.$transaction([
      db.workRecord.count({ where: allProspects }),
      ...sourceFilters.map(({ filter }) => db.workRecord.count({ where: filter })),
    ], { isolationLevel: "RepeatableRead" }) : null,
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
    metrics(member, period, range, { ownerId, receivables }),
    receivables,
    bookedOrders ? orderTotals(db, organizationId, bookedOrders) : null,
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
  function activityPath(kind: string, chart = false) {
    let path = recordPath(kind);
    const query = new URLSearchParams();
    if (team) {
      if (kind === "followups") query.set("seller", teamId);
      else if (seller && (kind === "orders" || kind === "activities"))
        path += "/staff/" + seller.id;
      else {
        if (kind === "orders") path += "/all";
        query.set("owner", teamId);
      }
    }
    // Follow-up dates on the destination refer to due dates, not creation.
    if (chart && kind !== "followups" && (kind !== "orders" || team)) {
      if (kind === "activities") query.set("period", "custom");
      query.set("from", range.start);
      query.set("to", range.end);
    }
    return path + (query.size ? "?" + query : "");
  }
  const activityRows = kinds.map((kind) => ({
    label: recordLabel(kind, !admin),
    value: groups(kind).reduce((sum, g) => sum + g._count, 0),
    href: admin && kind === "activities" ? undefined : activityPath(kind, true),
  }));

  const leads = groups("leads");
  const followups = groups("followups");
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
  const finance = financeKinds.filter((kind) => showModuleLink(member, kind) && can(member, kind + ".view"));
  return (
    <>
      <Heading title="Business Performance">
        {can(member, "quotes.view") && (
          <Link className="secondary" href={team ? directHref(range, teamId) : directPath}>
            Direct Business
          </Link>
        )}
        <Link className="secondary" href={"/dashboard" + retained}>
          <ArrowLeft /> Dashboard
        </Link>
      </Heading>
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
        {admin && (
          <SellerFilter people={people} initialId={seller?.id} allLabel="All salespeople" />
        )}
        <PeriodFields periods={periods} period={period} start={range.start} end={range.end} />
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
        <Link className="secondary" href={home}>Reset</Link>
        <small>
          {range.start} to {range.end} · Payments include receipts through today for orders booked in this period.
          Status filters apply to the quotation and order charts.
        </small>
        {range.error && <p role="alert" className="error">{range.error}</p>}
      </form>

      {team && <SalesTeam organizationId={organizationId} people={people} filters={filters} params={params} />}
      <div className={styles.board} role="region" aria-label="Business Performance">
        <nav className={styles.jumps} aria-label="Jump to section">
          <a href="#sales-activities"><Activity aria-hidden="true" />Sales Activities</a>
          <a href="#sales-performance"><ChartNoAxesCombined aria-hidden="true" />Sales Performance</a>
        </nav>
        <div className={styles.columns}>
          <div className={styles.column} role="region" aria-labelledby="sales-activities">
            <h2 id="sales-activities" className={styles.title}>
              <Activity aria-hidden="true" /> Sales Activities
            </h2>
            {admin && direct && (
              <Card>
                <div className="between">
                  <h2>Activity by salesperson</h2>
                  <span className={styles.teamCount}>{selected.length} {selected.length === 1 ? "person" : "people"}</span>
                </div>
                <small>Records by current owner. Select a name to filter the charts.</small>
                <Table
                  className={styles.activityTable}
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
            {sourceSummary && (
              <ProspectPie counts={sourceSummary.slice(1)} lifetimeTotal={sourceSummary[0]} />
            )}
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
                  filters={admin ? { seller: teamId } : undefined}
                />
              </div>
            )}
          </div>
          <div className={styles.column} role="region" aria-labelledby="sales-performance">
            <h2 id="sales-performance" className={styles.title}>
              <ChartNoAxesCombined aria-hidden="true" /> Sales Performance
            </h2>
            {admin && sales && direct && (
              <Card>
                <div className="between">
                  <h2>Sales by salesperson</h2>
                  <span className={styles.teamCount}>{selected.length} {selected.length === 1 ? "person" : "people"}</span>
                </div>
                <small>
                  Orders booked in the selected period, including tax. Received amounts
                  include advances. Select a name to see that salesperson’s results.
                </small>
                <Table
                  className={styles.salesTable}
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
            <div className="stats dashboard-stats">
              {cards.map((card) => (
                <Link className="panel metric" key={card.name} href={teamHref(card.href)}>
                  <span>{card.name}</span>
                  <strong>{card.value}</strong>
                  <small>{card.explanation}</small>
                </Link>
              ))}
            </div>
            {sales && <PaymentCards totals={sales.all} />}
            {cycles && (
              <Card title="Subscriptions">
                <div className="between">
                  <small>Recurring items sold in the selected period. Values include tax and discounts.</small>
                  {can(member, "contracts.view") && <Link href={teamHref(recordPath("contracts"))}>View all contracts</Link>}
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
                  <Link href={teamHref(recordPath("renewals"))}>View all renewals</Link>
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
                    <Link href={teamHref("/collections")}>Collections</Link>
                  )}
                  {finance.map((kind) => (
                    <Link key={kind} href={teamHref(recordPath(kind))}>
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
                  groups={groups(kind).filter((g) => !selected || selected === g.status)}
                />
              ))}
            </div>
            <Card title="Accepted and completed projects">
              <small>
                Projects that Operations accepted or completed during the selected period.
              </small>
              <Table
                className={styles.details}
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
          </div>
        </div>
      </div>
    </>
  );
}
