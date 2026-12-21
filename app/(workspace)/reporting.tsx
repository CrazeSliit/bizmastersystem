import { dashboardTasks, TaskPanel } from "./dashboard-tasks";
import { DirectBusinessCard } from "./direct-card";
import { CollectionProgress } from "./collection-progress";
import { Breakdown, InvoiceSplit } from "./finance";
import { salespersonProgress, targetProgress } from "@/lib/performance";
import { SalesProgress } from "./sales-progress";
import { StatusRing } from "./charts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import { directSaleCounts, metrics } from "@/lib/metrics";
import { DashboardFilters, dashboardFilters, personalFilters } from "./dashboard-filters";
import { scheduledSection } from "@/lib/followups";
import { getDb } from "@/lib/db";
import { displayStage, modules, recordPath } from "@/lib/modules";
import { scope, visible } from "@/lib/records";
import { allowed, report, reports, sumColumn } from "@/lib/reports";
import { can, orgAccess, type Member } from "@/lib/access";
import { isOrgAdmin, isSalesperson } from "@/lib/permissions";
import { InputError } from "@/lib/admin";
import { Card, Table, Heading, Badge, Pager, skip, pageSize, date, type Params } from "./shared";
import { RecordLink } from "./records";
import { Print } from "./controls";
import { PrintSheet } from "./print-sheet";
import {
  ContactRound,
  CalendarDays,
  ChartNoAxesCombined,
  CircleDollarSign,
  FileText,
  Plus,
  Wallet,
  ReceiptText,
  Target,
  UsersRound,
} from "lucide-react";
import { z } from "zod";
import { AdminDashboard, canMonitor } from "./monitoring";

const metricIcons = new Map([
  ["Net collections", Wallet],
  ["Receivables", ReceiptText],
  ["Total sales", CircleDollarSign],
  ["Prospects", ContactRound],
  ["Quotations", FileText],
]);

export async function Analytics({
  member,
  slug,
  params,
}: {
  member: Member;
  slug: string[];
  params: Params;
}) {
  const db = getDb();
  const [base, sub, id] = slug;
  if (base === "approvals") {
    const kinds = Object.keys(modules).filter((k) => k !== "quotes" && can(member, k + ".approve"));
    const where = {
      AND: [visible(member, kinds), { OR: kinds.map((k) => scope(member, k, "approve")) }],
      status: "pending_approval",
    };
    if (sub) {
      if (!z.uuid().safeParse(sub).success) notFound();
      const row = await db.workRecord.findFirst({ where: { ...where, id: sub } });
      if (!row) notFound();
      redirect(recordPath(row.kind, row.id));
    }
    const rows = await db.workRecord.findMany({
      where,
      include: { creator: true },
      skip: skip(params),
      take: pageSize(params),
      orderBy: { updatedAt: "asc" },
    });
    return (
      <>
        <Heading title="Approvals" />
        <Card title="Awaiting a decision">
          <Table
            columns={["Record", "Created by", "Submitted", "Version"]}
            rows={rows.map((r) => [
              <RecordLink key={r.id} row={r} />,
              r.creator.displayName,
              date(r.updatedAt, member.organization.timezone),
              r.version,
            ])}
          />
          <Pager params={params} total={await db.workRecord.count({ where })} />
        </Card>
      </>
    );
  }
  if (base === "performance" && (!sub || sub === "employees")) {
    if (id && !z.uuid().safeParse(id).success) notFound();
    if (!can(member, "targets.view")) redirect("/403");
    const where = { ...scope(member, "targets"), ownerId: id || undefined };
    const targets = await db.workRecord.findMany({
      where,
      include: { owner: true },
      skip: skip(params),
      take: pageSize(params),
      orderBy: { createdAt: "desc" },
    });
    const results = await Promise.all(targets.map((row) => targetProgress(db, member, row)));
    return (
      <>
        <Heading title="Performance">
          <Link href="/performance/targets">Targets</Link>
          <Link href="/performance/evaluations">Evaluations</Link>
        </Heading>
        <CollectionProgress member={member} kind="performance" employee={id} />
        <Card title="Target progress">
          <Table
            columns={["Employee", "Target", "Status", "Value", "Actual", "Attainment"]}
            rows={targets.map((r, index) => {
              const fields = results[index];
              return [
                <Link key={r.id} href={"/performance/employees/" + r.ownerId}>
                  {r.owner.displayName}
                </Link>,
                <RecordLink key={r.id} row={r} />,
                r.status,
                String(r.amount),
                fields.actual,
                fields.attainment,
              ];
            })}
          />
          <Pager params={params} total={await db.workRecord.count({ where })} />
        </Card>
      </>
    );
  }
  const type = base === "collections" ? "receivable-aging" : sub;
  if (type === "exports") {
    const jobs = await db.auditEvent.findMany({
      where: {
        organizationId: member.organizationId,
        actorId: member.id,
        action: { startsWith: "export." },
      },
      take: 100,
      orderBy: { occurredAt: "desc" },
    });
    return (
      <>
        <Heading title="Export history" />
        <Card>
          <Table
            columns={["Report", "Time", "Result"]}
            rows={jobs.map((e) => [e.action.slice(7), date(e.occurredAt), e.outcome])}
          />
        </Card>
      </>
    );
  }
  if (!type)
    return (
      <>
        <Heading title="Reports">
          <Link href="/reports/exports">Export history</Link>
        </Heading>
        <div className="grid2">
          {Object.entries(reports)
            .filter(([key]) => allowed(member, key))
            .map(([key, [name, , columns]]) => (
              <Card key={key}>
                <Link href={"/reports/" + key}>
                  <h2>{name}</h2>
                </Link>
                <p>{columns.join(" · ")}</p>
              </Card>
            ))}
        </div>
      </>
    );
  if (!Object.hasOwn(reports, type)) notFound();
  if (!allowed(member, type)) redirect("/403");
  const args = new URLSearchParams();
  for (const field of ["start", "issuedFrom", "end", "mine", "owner"])
    if (params[field]) args.set(field, params[field]!);
  let result;
  try {
    result = await report(member, type, params);
  } catch (e) {
    if (!(e instanceof InputError || e instanceof RangeError)) throw e;
    return (
      <Card title="Check the reporting period">
        <p>{e instanceof InputError ? e.message : "Use valid dates."}</p>
        <Link href={base === "collections" ? "/collections" : "/reports/" + type}>Reset dates</Link>
      </Card>
    );
  }
  const { title, rows, columns } = result;
  const sellerLabel = "sellerLabel" in result ? result.sellerLabel : undefined;
  const heading = base === "collections" ? "Collections" : title;
  const start = type === "receivable-aging" ? params.issuedFrom : params.start;
  const end = params.end || Temporal.Now.plainDateISO(member.organization.timezone).toString();
  const data = rows.slice(skip(params), skip(params) + pageSize(params));
  const buckets = new Map<string, number>();
  for (const r of rows) {
    const key = r.cells[type === "receivable-aging" ? 7 : 3];
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  return (
    <>
      <Heading title={heading}>
        <Print />
        {allowed(member, type, "export") &&
          ["csv", "xlsx"].map((format) => (
            <a
              key={format}
              href={"/api/v1/reports/" + type + "?" + args + "&format=" + format}
              className="secondary"
            >
              {format.toUpperCase()}
            </a>
          ))}
      </Heading>
      <PrintSheet
        report
        title={heading}
        reference={<>
          <strong>{start ? start + " – " + end : "Through " + end}</strong>
          <p>{sellerLabel ?? (params.mine ? member.displayName : member.organization.legalName)}</p>
          {rows.length > data.length && <p>Page {skip(params) / pageSize(params) + 1} of {Math.ceil(rows.length / pageSize(params))}</p>}
        </>}
      >
        <Card>
          <form className="row no-print" key={JSON.stringify(params)}>
            {type === "receivable-aging" && (
              <label>
                Invoices issued from
                <input type="date" name="issuedFrom" defaultValue={params.issuedFrom} />
              </label>
            )}
            {type !== "receivable-aging" && (
              <label>
                Start
                <input type="date" name="start" defaultValue={params.start} />
              </label>
            )}
            <label>
              Through
              <input type="date" name="end" defaultValue={end} />
            </label>
            {sellerLabel ? (
              <>
                <input type="hidden" name="owner" value={params.owner} />
                <strong>Salesperson · {sellerLabel}</strong>
                <Link href={"?" + new URLSearchParams([...args].filter(([key]) => key !== "owner"))}>
                  Clear salesperson filter
                </Link>
              </>
            ) : (
              <label className="check">
                <input type="checkbox" name="mine" defaultChecked={!!params.mine} />
                My records
              </label>
            )}
            <button className="primary">Run report</button>
            {type === "receivable-aging" && (
              <Link href={base === "collections" ? "/collections" : "/reports/receivable-aging"}>
                Clear
              </Link>
            )}
          </form>
          {"summary" in result && result.summary && (
            <>
              <InvoiceSplit {...result.summary} />
              <Breakdown
                title="Outstanding by days past due"
                items={["Current", "1–30", "31–60", "61–90", "90+"].map((bucket, i) => [
                  bucket,
                  sumColumn(
                    rows.filter((row) => row.cells[7] === bucket),
                    5,
                  ),
                  ["#0d9488", "#4786df", "#e99a24", "#e07532", "#db6372"][i],
                ])}
              />
            </>
          )}
          <p>
            {member.organization.timezone} · {rows.length} rows{" "}
            {type === "receivable-aging" && " · Outstanding LKR " + sumColumn(rows, 5)}
          </p>
          {type !== "receivable-aging" && (
            <div className="bars">
              {[...buckets].map(([key, n]) => (
                <div key={key}>
                  <Badge status={key} />
                  <meter value={n} max={rows.length} aria-label={key} />
                  <strong>{n}</strong>
                </div>
              ))}
            </div>
          )}
          <Table
            columns={columns}
            rows={data.map((r) =>
              r.cells.map((v, i) =>
                i === 0 && r.href ? (
                  <Link href={r.href} key={r.href}>
                    {v}
                  </Link>
                ) : (
                  v
                ),
              ),
            )}
          />
          <div className="no-print"><Pager params={params} total={rows.length} /></div>
        </Card>
      </PrintSheet>
    </>
  );
}

export async function Dashboard({ member, params }: { member: Member; params: Params }) {
  if (canMonitor(member)) return <AdminDashboard member={member} params={params} />;
  const db = getDb();
  const filters = dashboardFilters(params, member.organization.timezone);
  const personal = isSalesperson(member) ? personalFilters(member, params) : undefined;
  const ownerId = personal ? member.id : undefined;
  const taskCategory = personal?.section ? scheduledSection(personal.section) : {};
  const [cards, directSales, progress] = await Promise.all([
    metrics(member, filters.period, filters.range, "dashboard"),
    personal ? directSaleCounts(member, filters.range.window, ownerId) : null,
    personal ? salespersonProgress(db, member, filters.range, params.target) : null,
  ]);
  const statuses = await Promise.all(
    (personal ? [...personal.charts.map((c) => c.kind), "leads"] : ["quotes", "orders"])
      .filter((kind) => can(member, kind + ".view"))
      .map(async (kind) => ({
        kind,
        groups: await db.workRecord.groupBy({
          by: ["status"],
          where: {
            ...scope(member, kind),
            ownerId,
            createdAt: filters.range.window,
            status: personal?.charts.find((c) => c.kind === kind)?.selected ??
              (kind === "prospects" ? { not: "converted" } :
                kind === "leads" ? { in: filters.statuses } : undefined),
          },
          _count: true,
          orderBy: { status: "asc" },
        }),
      })),
  );
  const tasks = can(member, "followups.view")
    ? await dashboardTasks(member, filters, ownerId, personal?.section)
    : null;
  if (personal) {
    for (const { kind, groups } of statuses) {
      if (kind === "orders") continue;
      const status = kind === "leads"
        ? filters.stage
        : personal.charts.find((c) => c.kind === kind)?.selected;
      const directStatus = kind === "prospects" && (!status || status === "converted")
        ? "converted"
        : kind === "leads" && filters.statuses.includes("won") ? "won" : undefined;
      if (directStatus && directSales?.total) {
        const match = groups.find(g => g.status === directStatus);
        if (match) match._count += directSales.total;
        else groups.push({ status: directStatus, _count: directSales.total });
      }
      cards.push({
        name: kind === "quotes" ? "Quotations" : modules[kind].label,
        value: String(groups.reduce((sum, g) => sum + g._count, 0)),
        explanation: directStatus && directSales?.total
          ? `Includes ${directSales.total} direct ${directSales.total === 1 ? "sale" : "sales"}`
          : status
          ? "Created in period · " + displayStage(kind,status).replaceAll("_", " ")
          : "Created in selected period",
        href:
          recordPath(kind) + "?" + new URLSearchParams({
            from: filters.range.start, to: filters.range.end, ...(status ? {status} : {}),
          }),
      });
    }
  }
  const recent = await db.workRecord.findMany({
    where: personal
      ? {
          AND: [
            visible(member),
            ...(!personal.charts.some(c => c.kind === "prospects" && c.selected === "converted")
              ? [{ NOT: { kind: "prospects", status: "converted" } }]
              : []),
            ...personal.charts
              .filter((c) => c.selected)
              .map((c) => ({
                OR: [{ kind: { not: c.kind } }, { status: c.selected }],
              })),
            ...(filters.stage
              ? [{ OR: [{ kind: { not: "leads" } }, { status: { in: filters.statuses } }] }]
              : []),
            ...(personal.section ? [{ OR: [{ kind: { not: "followups" } }, taskCategory] }] : []),
          ],
          ownerId,
          kind: personal.record,
          updatedAt: filters.range.window,
          OR: personal.search
            ? [
                { title: { contains: personal.search, mode: "insensitive" } },
                { number: { contains: personal.search, mode: "insensitive" } },
              ]
            : undefined,
        }
      : visible(member),
    take: 6,
    orderBy: { updatedAt: "desc" },
  });
  const staff = orgAccess(member, "users.view")
    ? await db.user.count({ where: { organizationId: member.organizationId, status: "active" } })
    : null;
  const pipeline = !personal && can(member, "leads.view")
    ? await db.workRecord.groupBy({
        by: ["status"],
        where: {
          ...scope(member, "leads"),
          ownerId,
          createdAt: filters.range.window,
          status: { in: filters.statuses },
        },
        _count: true,
        _sum: { amount: true },
      })
    : [];
  return (
    <>
      <Heading title={"Welcome, " + member.displayName.split(" ")[0]}>
        {personal && (
          <Link className="secondary" href="/dashboard/business-performance">
            <ChartNoAxesCombined aria-hidden="true" /> Business Performance
          </Link>
        )}
        {personal && (
          <Link className="secondary" href="/followups/calendar">
            <CalendarDays aria-hidden="true" /> View calendar
          </Link>
        )}
        {can(member, "prospects.create") && (
          <Link href="/sales/prospects/new" className="primary">
            <Plus aria-hidden="true" /> New prospect
          </Link>
        )}
      </Heading>
      <p>
        {member.organization.name} ·{" "}
        {member.assignments.map((a) => a.role.name).join(", ") || "Waiting for a role assignment"}
      </p>
      {(cards.length > 0 || can(member, "followups.view")) && (
        <DashboardFilters
          filters={filters}
          personal={personal}
          showTasks={can(member, "followups.view")}
          showLeads={can(member, "leads.view")}
        >
          {progress?.target && <input type="hidden" name="target" value={progress.target.id} />}
        </DashboardFilters>
      )}
      {progress && <SalesProgress progress={progress} params={params} />}
      <div className="stats dashboard-stats">
        {cards.map((card) => {
          const Icon = metricIcons.get(card.name) ?? Target;
          return (
            <Link className="panel metric" href={card.href} key={card.name}>
              <span>
                {card.name}
                <Icon aria-hidden="true" />
              </span>
              <strong>{card.value}</strong>
              <small>{card.explanation}</small>
            </Link>
          );
        })}
        <DirectBusinessCard member={member} range={filters.range} />
        {staff !== null && (
          <Link className="panel metric" href="/admin/users">
            <span>
              Active staff
              <UsersRound aria-hidden="true" />
            </span>
            <strong>{staff}</strong>
            <small>Manage staff</small>
          </Link>
        )}
      </div>
      <div className="grid2 dashboard-work">
        {tasks && <TaskPanel data={tasks} params={params} />}
        {!personal && !isOrgAdmin(member) && can(member, "leads.view") && (
          <Card title="Sales Stages">
            {!pipeline.length && <p>No leads in these stages.</p>}
            <div className="bars">
              {pipeline.map((g) => (
                <div key={g.status}>
                  <Badge status={g.status} />
                  <meter
                    aria-label={g.status}
                    value={g._count}
                    max={pipeline.reduce((n, s) => n + s._count, 0)}
                  />
                  <strong>{g._count}</strong>
                </div>
              ))}
            </div>
            <Link href="/sales/pipeline">View Sales Stages</Link>
          </Card>
        )}
        {statuses.map((s) => (
          <StatusRing key={s.kind} {...s} />
        ))}
        <Card title="Recent records">
          {personal && <small>Last updated in the selected period</small>}
          {recent.map((r) => (
            <div className="between" key={r.id}>
              <RecordLink row={r} />
              <Badge status={r.status} />
            </div>
          ))}
          {!recent.length && <p>No recent records.</p>}
        </Card>
      </div>
    </>
  );
}
