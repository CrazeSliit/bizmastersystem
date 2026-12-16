import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, ChartNoAxesCombined, ArrowLeft } from "lucide-react";
import { can, type Member } from "@/lib/access";
import { isSalesperson } from "@/lib/permissions";
import { modules, recordLabel, recordPath, displayStage } from "@/lib/modules";
import { metrics, periods, periodReceivables } from "@/lib/metrics";
import { getDb } from "@/lib/db";
import { scope } from "@/lib/records";
import {
  Heading,
  Card,
  Table,
  Pager,
  date,
  pageSize,
  skip,
  type Params,
} from "./shared";
import { Bars } from "./monitoring";
import { money } from "@/lib/pricing";
import { dashboardFilters, personalFilters } from "./dashboard-filters";
import { PeriodFields } from "./period-fields";
import { StatusRing } from "./charts";
import { ProspectPie, prospectSourceFilters } from "./prospect-sources";

const home = "/dashboard/business-performance";

export async function BusinessPerformance({
  member,
  params,
}: {
  member: Member;
  params: Params;
}) {
  if (!isSalesperson(member)) redirect("/403");

  const back = (
    <Link className="secondary" href={home}>
      <ArrowLeft /> Business Performance
    </Link>
  );

  if (params.view !== "activity" && params.view !== "performance") {
    return (
      <>
        <Heading title="Business Performance">
          <Link className="secondary" href="/dashboard">
            <ArrowLeft /> Dashboard
          </Link>
        </Heading>
        <section
          className="panel business-frame"
          aria-label="Business Performance"
        >
          <Link href={home + "?view=activity"}>
            <Activity /> Sales Activities
          </Link>
          <Link href={home + "?view=performance"}>
            <ChartNoAxesCombined /> Sales Performance
          </Link>
        </section>
      </>
    );
  }
  const { period, range } = dashboardFilters(
    params,
    member.organization.timezone,
  );

  const db = getDb();
  const { organizationId, id: ownerId } = member;

  const periodQuery = new URLSearchParams({ period });
  if (period === "custom") {
    periodQuery.set("from", range.start);
    periodQuery.set("to", range.end);
  }
  const activity = params.view === "activity";
  const heading = (
    <Heading title={activity ? "Sales Activities" : "Sales Performance"}>
      <Link
        className="secondary"
        href={
          home +
          "?view=" +
          (activity ? "performance" : "activity") +
          "&" +
          periodQuery
        }
      >
        {activity ? "Sales Performance" : "Sales Activities"}
      </Link>
      {back}
    </Heading>
  );
  const periodFields = (
    <PeriodFields
      periods={periods}
      period={period}
      start={range.start}
      end={range.end}
    />
  );
  if (activity) {
    const kinds = [
      "prospects",
      "leads",
      "quotes",
      "orders",
      "followups",
      "activities",
    ].filter((kind) => can(member, kind + ".view"));
    const sourceFilters = prospectSourceFilters({
      ...scope(member, "prospects"),
      status: { not: "converted" },
      ownerId,
      createdAt: range.window,
    });

    const [groups, sourceCounts] = await Promise.all([
      db.workRecord.groupBy({
        by: ["kind", "status"],
        where: {
          organizationId,
          ownerId,
          kind: { in: kinds },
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
    ]);
    const dates = new URLSearchParams({ from: range.start, to: range.end });
    const activityRows = kinds.map((kind) => ({
      label: recordLabel(kind, true),
      value: groups
        .filter((g) => g.kind === kind)
        .reduce((sum, g) => sum + g._count, 0),
      href:
        recordPath(kind) +
        (kind === "activities"
          ? "?period=custom&" + dates
          : ["quotes", "prospects"].includes(kind)
            ? "?" + dates
            : ""),
    }));

    const leads = groups.filter((g) => g.kind === "leads");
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
        <nav className="panel stats" aria-label="Sales Activities">
          {["prospects", "leads", "quotes", "orders", "followups"]
            .filter((kind) => can(member, kind + ".view"))
            .map((kind) => (
              <Link className="secondary" key={kind} href={recordPath(kind)}>
                {recordLabel(kind, true)}
              </Link>
            ))}
        </nav>

        {kinds.includes("prospects") && <ProspectPie counts={sourceCounts} />}
        <div className="grid2">
          <Card title="Records created">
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
  const [cards, totals, groups, projects, projectCount] = await Promise.all([
    metrics(member, period, range),
    periodReceivables(member, range.window),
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
        source: { select: { id: true, number: true } },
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
  ]);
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
          period,
          range.start,
          range.end,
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
          Showing {range.start} to {range.end}. Status filters apply to the
          quotation and order charts.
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
      </div>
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
          Projects from your orders that Operations accepted or completed during
          the selected period.
        </small>
        <Table
          columns={[
            "Project",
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
