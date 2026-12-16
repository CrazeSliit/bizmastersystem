import Link from "next/link";
import { ArrowUpRight, CalendarDays, CheckCircle2, Clock3, Sunrise } from "lucide-react";
import { getDb } from "@/lib/db";
import type { Member } from "@/lib/access";
import { scope } from "@/lib/records";
import { scheduledSection } from "@/lib/followups";
import { recordPath } from "@/lib/modules";
import { dashboardFilters, type personalFilters } from "./dashboard-filters";
import { date, type Params } from "./shared";

export async function dashboardTasks(
  member: Member,
  filters: ReturnType<typeof dashboardFilters>,
  ownerId?: string,
  section?: ReturnType<typeof personalFilters>["section"],
) {
  const records = getDb().workRecord;
  const where = {
    AND: [scope(member, "followups"), ...(section ? [scheduledSection(section)] : [])],
    ownerId,
    status: { in: ["open", "in_progress"] },
  };
  const { now, today } = filters;
  const [tasks, overdue, dueToday, upcoming] = await Promise.all([
    records.findMany({
      where: { ...where, dueAt: filters.dueAt },
      select: { id: true, title: true, dueAt: true, owner: { select: { displayName: true } } },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      take: 6,
    }),
    records.count({ where: { ...where, dueAt: { lt: now } } }),
    records.count({ where: { ...where, dueAt: today } }),
    records.count({ where: { ...where, dueAt: { gte: today.lt } } }),
  ]);
  return {
    tasks,
    overdue,
    dueToday,
    upcoming,
    section,
    now,
    due: filters.due,
    timezone: member.organization.timezone,
  };
}

export function TaskPanel({
  data,
  params,
}: {
  data: Awaited<ReturnType<typeof dashboardTasks>>;
  params: Params;
}) {
  const { tasks, overdue, dueToday, upcoming, section, now, due, timezone } = data;
  const tabs = [
    { key: "overdue", label: "Overdue", count: overdue, Icon: Clock3 },
    { key: "today", label: "Due today", count: dueToday, Icon: Sunrise },
    { key: "upcoming", label: "After today", count: upcoming, Icon: CalendarDays },
  ];
  const href = (value: string) => {
    const query = new URLSearchParams();
    for (const [key, v] of Object.entries(params)) if (v) query.set(key, v);
    if (value) query.set("due", value);
    else query.delete("due");
    return "/dashboard?" + query + "#open-tasks";
  };
  return (
    <section className="panel stack task-panel" id="open-tasks">
      <div className="between">
        <h2>Open follow-ups</h2>
        <Link href={href("")} aria-current={!due ? "page" : undefined}>
          All open
        </Link>
      </div>
      <nav aria-label="Follow-up deadlines" className="deadline-tabs">
        {tabs.map(({ key, label, count, Icon }) => (
          <Link key={key} href={href(key)} aria-current={due === key ? "page" : undefined}>
            <span>
              <Icon aria-hidden="true" />
              {label}
            </span>
            <strong>{count}</strong>
          </Link>
        ))}
      </nav>
      <small>
        {section?.label ?? "All categories"} ·{" "}
        {tabs.find((t) => t.key === due)?.label ??
          (due === "period" ? "Due in selected period" : "Earliest due first")}
      </small>
      {tasks.length ? (
        <div className="task-list">
          {tasks.map((t) => (
            <Link key={t.id} href={recordPath("followups", t.id)}>
              <span>
                {t.title}
                <small>{t.owner.displayName}</small>
              </span>
              <time
                className={t.dueAt && t.dueAt < now ? "past-due" : undefined}
                dateTime={t.dueAt?.toISOString()}
              >
                {t.dueAt && t.dueAt < now && "Overdue · "}
                {date(t.dueAt, timezone)}
              </time>
            </Link>
          ))}
        </div>
      ) : (
        <div className="tasks-empty">
          <CheckCircle2 aria-hidden="true" />
          No open follow-ups for this selection.
        </div>
      )}
      <Link
        className="task-link"
        href={section ? "/followups?section=" + section.key : "/followups"}
      >
        {section ? "View " + section.label.toLowerCase() + " follow-ups" : "View follow-ups"}{" "}
        <ArrowUpRight aria-hidden="true" />
      </Link>
    </section>
  );
}
