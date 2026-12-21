import Link from "next/link";
import { Avatar, staffPhotos } from "./avatar";
import { ArrowLeft, ArrowRight, History } from "lucide-react";
import { can, orgAccess, type Member } from "@/lib/access";
import { getDb } from "@/lib/db";
import { dateRange, periods } from "@/lib/metrics";
import { modules, recordPath, displayStage } from "@/lib/modules";
import { isSalesperson } from "@/lib/permissions";
import { money } from "@/lib/pricing";
import { visible } from "@/lib/records";
import { Badge, Card, Heading, Pager, date, pageSize, skip, type Params } from "./shared";
import { PeriodFields } from "./period-fields";
import { canMonitor, dashboardTeam } from "./monitoring";
import { notFound } from "next/navigation";
import styles from "./activity-history.module.css";

const actions: Record<string, string> = {
  "prospects.converted": "Converted prospect to lead",
  "quotes.accepted": "Customer accepted quotation",
  "quotes.sent": "Sent quotation",
  "orders.handed_over": "Handed order to Operations",
  "orders.payment": "Recorded balance payment",
  "payments.posted": "Posted payment",
  "payments.reversed": "Reversed payment",
  "followups.completed": "Completed follow-up",
  "projects.closed": "Completed project",
};

function describe(action: string, kind: string, fields: Record<string, string>) {
  const verb = action.split(".").at(-1);
  if (action === "orders.handed_over" && fields.advanceReceipt)
    return (
      "Received advance of " + money(fields.advanceReceived) + " and handed order to Operations"
    );
  if (actions[action]) return actions[action];
  if (verb === "create") return "Created " + modules[kind].singular;
  if (verb === "update") return "Updated " + modules[kind].singular;
  if (verb === "assign") return "Changed owner";
  return kind === "leads" ? "Changed sales stage" : "Changed " + modules[kind].singular + " status";
}

export async function ActivityHistory({
  member,
  params,
  staffId,
}: {
  member: Member;
  params: Params;
  staffId?: string;
}) {
  const db = getDb();
  const {
    organizationId,
    organization: { timezone },
  } = member;
  const personal = isSalesperson(member);
  const browseStaff =
    !personal && orgAccess(member, "users.view") && orgAccess(member, "activities.view");
  if (staffId && (!browseStaff || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(staffId)))
    notFound();
  const selected = staffId
    ? await db.user.findFirst({
        where: { organizationId, id: staffId },
        select: { id: true, displayName: true, normalizedEmail: true },
      })
    : null;
  if (staffId && !selected) notFound();
  const actorId = personal ? member.id : selected?.id;
  const directory = browseStaff && !selected;
  const team = directory && params.owner === "all" && canMonitor(member)
    ? await dashboardTeam(member) : null;
  const staffSearch = params.staff?.trim().slice(0, 128) ?? "";
  const root = "/sales/activities";
  const path = selected ? root + "/staff/" + selected.id : root;
  const retained = new URLSearchParams();
  if (team || (selected && params.owner === "all")) retained.set("owner", "all");
  for (const key of ["period", "from", "to", "activity", "q", "staff", "size"])
    if (params[key]) retained.set(key, params[key]);
  const suffix = retained.size ? "?" + retained : "";
  const kinds = Object.keys(modules).filter((k) => can(member, k + ".view"));
  const kind = kinds.find((k) => k === params.activity);
  const q = params.q?.trim().slice(0, 128) ?? "";
  const period =
    params.period && (params.period === "custom" || Object.hasOwn(periods, params.period))
      ? params.period
      : "all";
  const range = dateRange(timezone, period, params.from, params.to);
  const where = {
    organizationId,
    actorId: team?.ownerId ?? actorId,
    occurredAt: period === "all" ? undefined : range.window,
    record: {
      AND: [visible(member, kind ? [kind] : kinds)],
      ownerId: personal ? member.id : undefined,
      OR: q
        ? [
            { number: { contains: q, mode: "insensitive" as const } },
            { title: { contains: q, mode: "insensitive" as const } },
          ]
        : undefined,
    },
  };
  const filters = (
    <>
      {" "}
      <form className="row monitor-filter" key={JSON.stringify(params)} action={path}>
        {retained.has("owner") && <input type="hidden" name="owner" value="all" />}
        {directory ? (
          <label>
            Staff member
            <input
              type="search"
              name="staff"
              placeholder="Name or email"
              defaultValue={staffSearch}
              maxLength={128}
            />
          </label>
        ) : selected && staffSearch ? (
          <input type="hidden" name="staff" value={staffSearch} />
        ) : null}
        <PeriodFields
          periods={{ all: "All time", ...periods }}
          period={period}
          start={range.start}
          end={range.end}
        />
        <label>
          Record type
          <select name="activity" defaultValue={kind ?? ""}>
            <option value="">All record types</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k === "activities" ? "Activity logs" : modules[k].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Find a record
          <input
            name="q"
            type="search"
            placeholder="Title or number"
            maxLength={128}
            defaultValue={q}
          />
        </label>
        <button className="primary">Apply</button>
        <Link className="secondary" href={path}>
          Reset
        </Link>
      </form>
      {range.error && (
        <p role="alert" className="error">
          {range.error}
        </p>
      )}
    </>
  );
  if (directory) {
    const [people, groups] = await Promise.all([
      db.user.findMany({
        where: {
          organizationId,
          id: team?.ownerId,
          OR: staffSearch
            ? [
                { displayName: { contains: staffSearch, mode: "insensitive" } },
                { normalizedEmail: { contains: staffSearch, mode: "insensitive" } },
              ]
            : undefined,
        },
        select: { id: true, displayName: true, normalizedEmail: true },
        orderBy: { displayName: "asc" },
      }),
      db.recordEvent.groupBy({ by: ["actorId"], where, _count: true }),
    ]);
    const counts = new Map(groups.map((g) => [g.actorId, g._count]));
    const photos = await staffPhotos(organizationId, people);
    const staff = people
      .map((person) => ({ ...person, count: counts.get(person.id) ?? 0 }))
      .sort((a, b) => b.count - a.count);
    return (
      <>
        <Heading title="Activities" />
        <Card title={team ? "Activities by salesperson" : "Activities by staff member"}>
          {filters}
          <small>Select a staff member to view their activity history.</small>
          <section className={styles.byStaff}>
            <nav aria-label="Staff activity">
              {staff.map((person) => (
                <Link key={person.id} href={root + "/staff/" + person.id + suffix} prefetch={false}>
                  <span aria-hidden="true">
                    <Avatar name={person.displayName} photo={photos.get(person.id)} />
                  </span>
                  <div>
                    <strong>{person.displayName}</strong>
                    <small>{person.normalizedEmail}</small>
                  </div>
                  <b>{person.count}</b>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              ))}
            </nav>
            {!staff.length && <p>No matching staff members.</p>}
          </section>
        </Card>
      </>
    );
  }
  const [total, events] = await Promise.all([
    db.recordEvent.count({ where }),
    db.recordEvent.findMany({
      where,
      orderBy: [{ occurredAt: "desc" }, { version: "desc" }, { id: "desc" }],
      skip: skip(params),
      take: pageSize(params),
      select: {
        id: true,
        occurredAt: true,
        action: true,
        fromStatus: true,
        toStatus: true,
        snapshot: true,
        actor: { select: { displayName: true } },
        record: { select: { id: true, kind: true, title: true, number: true } },
      },
    }),
  ]);
  return (
    <>
      <Heading title={selected ? selected.displayName : "Activities"}>
        {selected && (
          <Link className="secondary" href={root + suffix}>
            <ArrowLeft />
            Back to staff
          </Link>
        )}
      </Heading>
      <Card title={personal ? "My activity history" : "Activity history"}>
        {selected && <small>{selected.normalizedEmail}</small>}
        {filters}
        <div className={styles.summary}>
          <small>
            {total} {total === 1 ? "event" : "events"} · Newest first · {timezone}
          </small>
        </div>
        {!events.length && (
          <p>No activity matches this selection. Record changes appear here automatically.</p>
        )}
        <ol className={styles.timeline} aria-label="Activity events">
          {events.map((e) => {
            const r = e.record;
            const fields = (e.snapshot as { fields?: Record<string, string> })?.fields ?? {};
            const receipt =
              e.action === "orders.payment"
                ? fields.lastReceipt
                : e.action === "orders.handed_over"
                  ? fields.advanceReceipt
                  : null;
            return (
              <li key={e.id}>
                <History aria-hidden="true" />
                <div>
                  <strong>{describe(e.action, r.kind, fields)}</strong>
                  <Link href={recordPath(r.kind, r.id)}>
                    {r.number} · {r.title}
                  </Link>
                  {receipt && <small>Receipt {receipt}</small>}
                  {e.fromStatus !== e.toStatus && e.toStatus && (
                    <div className="row">
                      {e.fromStatus && (
                        <>
                          <Badge status={displayStage(r.kind, e.fromStatus)} />
                          <ArrowRight size={14} aria-label="to" />
                        </>
                      )}
                      <Badge status={displayStage(r.kind, e.toStatus)} />
                    </div>
                  )}
                </div>
                <div>
                  <time dateTime={e.occurredAt.toISOString()}>{date(e.occurredAt, timezone)}</time>
                  <small>{e.actor.displayName}</small>
                </div>
              </li>
            );
          })}
        </ol>
        <Pager params={params} total={total} />
      </Card>
    </>
  );
}
