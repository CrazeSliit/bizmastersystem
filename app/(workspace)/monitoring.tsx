import { dashboardTasks, TaskPanel } from "./dashboard-tasks";
import { DirectBusinessCard, directCounts, directHref } from "./direct-card";
import { directSaleCounts, periodReceivables, totalSales } from "@/lib/metrics";
import { cashSeries, StatusRing, Trend } from "./charts";
import { SellerFilter } from "./seller-filter";
import { SalesTeam } from "./sales-team";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Banknote, CircleDollarSign, ClipboardList, ReceiptText } from "lucide-react";
import { can, orgAccess, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { currentGrant } from "@/lib/member";
import { businessQuery, dashboardFilters, DashboardFilters } from "./dashboard-filters";
import { modules, recordPath, displayStage } from "@/lib/modules";
import { Amount, money } from "@/lib/pricing";
import { scope, visible } from "@/lib/records";
import { Badge, Card, Heading, Pager, Table, date, pageSize, skip, type Params } from "./shared";

const stages = ["prospects", "leads", "quotes", "orders"];
const finance = ["invoices", "payments", "credit-notes", "commissions", "payouts"];
const domains = [
  ...stages,
  ...finance,
  "activities",
  "followups",
  "projects",
  "customers",
  "contracts",
  "renewals",
  "targets",
  "evaluations",
];

export function canMonitor(member: Member) {
  const admins = member.assignments.filter(
    (a) => a.role.isSystem && a.role.name === "System administrator" && a.scopeType === "org",
  );
  return (
    admins.length > 0 &&
    [...domains, "users", "reports"].every((kind) =>
      orgAccess({ ...member, assignments: admins }, kind + ".view"),
    )
  );
}

export function Bars({
  rows,
}: {
  rows: { id?: string; label: string; value: number; text?: string; href?: string }[];
}) {
  const max = Math.max(1, ...rows.map((row) => Math.abs(row.value)));
  return (
    <div className="monitor-bars">
      {rows.map(({ id, label, value, text, href }) => (
        <div key={id ?? label}>
          {href ? <Link href={href}>{label}</Link> : <span>{label}</span>}
          <strong>{text ?? value}</strong>
          <div aria-hidden="true">
            <i style={{ width: (Math.abs(value) / max) * 100 + "%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export async function dashboardSalespeople(organizationId: string) {
  return getDb().user.findMany({
    where: {
      organizationId,
      assignments: {
        some: {
          ...currentGrant(),
          role: {
            isSystem: true,
            name: "Salesperson",
            status: "active",
            archivedAt: null,
          },
        },
      },
    },
    select: { id: true, displayName: true, normalizedEmail: true },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
}

// Resolve the roster on the server for both the overview and its record lists.
// An unknown ID must never fall back to an unfiltered organization-wide list.
export async function dashboardTeam(member: Member, id?: string) {
  if (!canMonitor(member)) notFound();
  const people = await dashboardSalespeople(member.organizationId);
  const seller = people.find((person) => person.id === id);
  if (id && id !== "all" && !seller) notFound();
  const ownerId = seller?.id ?? { in: people.map((person) => person.id) };
  return { people, seller, ownerId, label: seller?.displayName ?? "All salespeople" };
}

export async function AdminDashboard({ member, params }: { member: Member; params: Params }) {
  const db = getDb();
  const {
    organizationId,
    organization: { timezone },
  } = member;
  const filters = dashboardFilters(params, timezone);
  const { window } = filters.range;
  const kind = domains.find((k) => k === params.activity);
  const query = params.search?.trim().slice(0, 100) || "";
  const retained = new URLSearchParams();
  for (const key of ["seller", "period", "from", "to", "stage", "due"])
    if (params[key]) retained.set(key, params[key]!);
  const allFilters = new URLSearchParams(retained);
  if (kind) allFilters.set("activity", kind);
  if (query) allFilters.set("search", query);
  const people = await dashboardSalespeople(organizationId);
  const ownerId = people.find((p) => p.id === params.seller)?.id;
  const businessFilters = params.period || ownerId ? "?" + businessQuery(filters, ownerId) : "";
  const selected = people.filter((p) => !ownerId || p.id === ownerId);
  const quoteWhere = { ...scope(member, "quotes"), createdBy: ownerId, createdAt: window };
  const quoteList = (seller?: string) =>
    "/quotes?" +
    new URLSearchParams({
      from: filters.range.start,
      to: filters.range.end,
      ...(seller ? { seller } : {}),
    });
  const history = {
    organizationId,
    actorId: ownerId,
    occurredAt: window,
    record: {
      AND: [
        visible(member, kind ? [kind] : domains),
        query
          ? {
              OR: [
                { title: { contains: query, mode: "insensitive" as const } },
                { number: { contains: query, mode: "insensitive" as const } },
              ],
            }
          : {},
      ],
    },
  };
  const [
    ownedCounts,
    quoteCounts,
    direct,
    directSales,
    quotes,
    series,
    salesTotal,
    { gross, receipts, due },
    followups,
    events,
    total,
    leads,
    activeStaff,
    commissions,
  ] = await Promise.all([
    db.workRecord.groupBy({
      by: ["ownerId", "kind", "status"],
      where: {
        organizationId,
        ownerId,
        kind: { in: [...stages.filter((k) => k !== "quotes"), "followups", "activities"] },
        NOT: { kind: "prospects", status: "converted" },
        createdAt: window,
      },
      _count: true,
      _sum: { amount: true },
    }),
    db.workRecord.groupBy({
      by: ["createdBy", "status"],
      where: quoteWhere,
      _count: true,
      _sum: { amount: true },
    }),
    directCounts(member, { ownerId, createdAt: window }),
    directSaleCounts(member, window, ownerId),
    db.workRecord.findMany({
      where: quoteWhere,
      select: {
        id: true,
        number: true,
        title: true,
        status: true,
        fields: true,
        amount: true,
        createdAt: true,
        creator: { select: { displayName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
    }),
    cashSeries(organizationId, timezone, ownerId, filters.range),
    totalSales(member, window, ownerId),
    periodReceivables(member, window, ownerId),
    dashboardTasks(member, filters, ownerId),
    db.recordEvent.findMany({
      where: history,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      skip: skip(params),
      take: pageSize(params),
      select: {
        id: true,
        occurredAt: true,
        action: true,
        fromStatus: true,
        toStatus: true,
        actor: { select: { displayName: true } },
        record: { select: { id: true, number: true, title: true, kind: true } },
      },
    }),
    db.recordEvent.count({ where: history }),
    db.workRecord.groupBy({
      by: ["status"],
      where: {
        ...scope(member, "leads"),
        ownerId,
        createdAt: window,
        status: { in: filters.statuses },
      },
      _count: true,
    }),
    db.user.count({ where: { organizationId, status: "active" } }),
    db.workRecord.groupBy({
      by: ["status"],
      where: {
        ...scope(member, "commissions"),
        ownerId,
        createdAt: window,
        status: { not: "rejected" },
      },
      _sum: { amount: true },
    }),
  ]);
  const counts = [
    ...ownedCounts,
    ...quoteCounts.map((g) => ({
      ...g,
      ownerId: g.createdBy,
      kind: "quotes",
    })),
  ];
  const count = (kind: string, id?: string) => {
    const sales = id ? directSales.bySeller.get(id) ?? 0 : directSales.total;
    const extra = kind === "prospects" || kind === "leads" ? sales : 0;
    return counts.reduce((n, g) => (g.kind === kind && (!id || id === g.ownerId) ? n + g._count : n), extra);
  };
  const orderTotals = selected
    .map((p) => ({
      ...p,
      amount: counts
        .filter((g) => g.ownerId === p.id && g.kind === "orders" && g.status !== "cancelled")
        .reduce((sum, g) => sum.plus(String(g._sum.amount ?? 0)), new Amount(0)),
      href:
        "/dashboard?" + new URLSearchParams({ ...Object.fromEntries(allFilters), seller: p.id }),
    }))
    .sort((a, b) => b.amount.cmp(a.amount));
  const grouped = (kind: string) => {
    const totals = new Map<string, number>();
    for (const g of counts)
      if (g.kind === kind) totals.set(g.status, (totals.get(g.status) ?? 0) + g._count);
    return Array.from(totals, ([status, _count]) => ({ status, _count })).sort((a, b) =>
      a.status.localeCompare(b.status),
    );
  };
  const cards = [
    { label: "New prospects", value: count("prospects"), icon: ClipboardList,
      note: directSales.total ? "Includes direct sales" : undefined },
    { label: "Total sales", value: salesTotal, icon: CircleDollarSign, note: "Including tax" },
    {
      label: "Net collections",
      value: money(series.collected),
      icon: Banknote,
    },
    { label: "Outstanding on period sales", value: money(due), icon: ReceiptText },
  ];
  return (
    <>
      <Heading title={"Welcome, " + member.displayName.split(" ")[0]}>
        <Link
          className="secondary"
          href={"/dashboard/business-performance" + businessFilters}
        >
          Business Performance
        </Link>
        {can(member, "prospects.create") && (
          <Link className="primary" href="/sales/prospects/new">
            New prospect
          </Link>
        )}
        <Link href="/admin/users">Active staff ({activeStaff})</Link>
        <Link className="secondary" href="/reports">
          Reports
        </Link>
      </Heading>
      <DashboardFilters filters={filters}>
        <SellerFilter key={ownerId || "all"} people={people} initialId={ownerId} />
        {kind && <input type="hidden" name="activity" value={kind} />}
        {query && <input type="hidden" name="search" value={query} />}
      </DashboardFilters>
      <SalesTeam people={people} filters={filters} />
      <div className="stats dashboard-stats">
        <DirectBusinessCard member={member} range={filters.range} ownerId={ownerId} total={direct.total} />
        {cards.map(({ label, value, icon: Icon, note }) => (
          <div key={label} className="panel metric">
            <span>
              {label}
              <Icon aria-hidden="true" />
            </span>
            <strong>{value}</strong>
            {note && <small>{note}</small>}
          </div>
        ))}
      </div>
      <div className="dashboard-focus">
        <Trend points={series.points} />
        <TaskPanel data={followups} params={params} />
      </div>
      <div className="grid2">
        <Card title="Sales activity">
          <small>Each direct sale booked in this period counts as one prospect and one won lead.</small>
          <Bars
            rows={[...stages, "followups", "activities"].map((kind) => ({
              label: modules[kind].label,
              value: count(kind),
              href: kind === "quotes" ? quoteList(ownerId) : recordPath(kind),
            }))}
          />
        </Card>
        <Card title="Accounts receivable">
          <small>
            Sales booked and renewals invoiced in the selected period. Outstanding balances are current through today.
          </small>
          <Bars
            rows={[
              ["Invoiced", gross],
              ["Payments less reversals", receipts],
              ["Outstanding", due],
            ].map(([label, value]) => ({
              label: String(label),
              value: Number(value),
              text: money(value),
            }))}
          />
          <div className="row">
            <Link href="/collections">Collections</Link>
            {finance.map((k) => (
              <Link key={k} href={recordPath(k)}>
                {modules[k].label}
              </Link>
            ))}
          </div>
        </Card>
      </div>
      <div className="grid2">
        <StatusRing kind="quotes" groups={grouped("quotes")} />
        <StatusRing kind="orders" groups={grouped("orders")} />
      </div>
      <Card title="Recent quotations">
        <div className="between">
          <small>Latest five quotations created in the selected period, including drafts.</small>
          <Link href={quoteList(ownerId)}>View all matching quotations ({count("quotes")})</Link>
        </div>
        <Table
          columns={[
            "Quotation",
            "Customer",
            "Created by",
            "Status",
            "Total",
            "Created",
            "Document",
          ]}
          rows={quotes.map((q) => [
            <Link key={q.id} href={recordPath("quotes", q.id)}>
              {q.number} · {q.title}
            </Link>,
            (q.fields as Record<string, string>).customer || "—",
            q.creator.displayName,
            <Badge key={q.id} status={displayStage("quotes", q.status)} />,
            money(q.amount),
            date(q.createdAt, timezone),
            <Link key={q.id} href={recordPath("quotes", q.id) + "/preview"}>
              Preview
            </Link>,
          ])}
        />
      </Card>
      <Card title="Salesperson performance">
        <small>
          Quotes are counted by creator. Other records use the current owner. Order totals include
          tax and exclude cancellations.
        </small>
        {orderTotals.length > 0 && (
          <Bars
            rows={orderTotals.map((p) => ({
              id: p.id,
              label: p.displayName,
              href: p.href,
              value: p.amount.toNumber(),
              text: money(p.amount),
            }))}
          />
        )}
        <Table
          columns={[
            "Salesperson",
            "Prospects",
            "Leads",
            "Quotes",
            "Orders",
            "Follow-ups",
            "Direct Business",
            "Order total",
          ]}
          rows={orderTotals.map((p) => [
            <Link key={p.id} href={p.href}>
              {p.displayName}
            </Link>,
            ...[...stages, "followups"].map((k) =>
              k === "quotes" ? (
                <Link key={k} href={quoteList(p.id)}>
                  {count(k, p.id)}
                </Link>
              ) : (
                count(k, p.id)
              ),
            ),
            <Link key="direct" href={directHref(filters.range, p.id)}>
              {direct.bySeller.get(p.id) ?? 0}
            </Link>,
            money(p.amount),
          ])}
        />
      </Card>
      <div className="grid2">
        <Card title="Stages of leads created in this period">
          <Bars
            rows={filters.statuses.map((status) => ({
              label: status[0].toUpperCase() + status.slice(1),
              value: (leads.find((g) => g.status === status)?._count ?? 0)
                + (status === "won" ? directSales.total : 0),
            }))}
          />
          <Link href="/sales/pipeline">View sales stages</Link>
        </Card>
        <Card title="Commissions created in this period">
          <div className="row">
            {["eligible", "pending_approval", "approved", "allocated_to_batch", "paid"].map(
              (status) => (
                <div className="panel" key={status}>
                  <Badge status={status} />
                  <p>{money(commissions.find((c) => c.status === status)?._sum.amount ?? 0)}</p>
                </div>
              ),
            )}
          </div>
        </Card>
      </div>
      <Card title="Activity history">
        <form
          id="history"
          action="/dashboard#history"
          className="row monitor-filter"
          key={allFilters.toString()}
        >
          {Array.from(retained, ([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
          <label>
            Record type
            <select name="activity" defaultValue={kind || ""}>
              <option value="">All record types</option>
              {domains.map((k) => (
                <option key={k} value={k}>
                  {modules[k].label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Find a record
            <input
              type="search"
              name="search"
              placeholder="Name or number"
              maxLength={100}
              defaultValue={query}
            />
          </label>
          <button className="secondary">Filter history</button>
          {(kind || query) && (
            <Link href={"/dashboard?" + retained + "#history"}>Clear history filters</Link>
          )}
        </form>
        <small>Actions are listed by the staff member who made the change.</small>
        <Table
          columns={["Time", "Staff", "Record", "Action", "From", "To"]}
          rows={events.map((e) => [
            date(e.occurredAt, timezone),
            e.actor.displayName,
            <Link key={e.id} href={recordPath(e.record.kind, e.record.id)}>
              {e.record.number} · {e.record.title}
            </Link>,
            e.action.split(".").at(-1)?.replaceAll("_", " "),
            e.fromStatus && <Badge key="from" status={displayStage(e.record.kind, e.fromStatus)} />,
            e.toStatus && <Badge key="to" status={displayStage(e.record.kind, e.toStatus)} />,
          ])}
        />
        <Pager total={total} params={params} />
      </Card>
    </>
  );
}
