import { dateRange, periods } from "@/lib/metrics";
import { PeriodFields } from "./period-fields";
import type { Params } from "./shared";
import type { ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { displayStage, modules, recordLabel } from "@/lib/modules";
import { followupSections } from "@/lib/followups";
import { can, type Member } from "@/lib/access";

const stages = ["qualified", "discovery", "proposal", "negotiation", "won", "lost"];
export function leadStages(stage?: string) {
  if (stage === "open") return stages.slice(0, 4);
  if (stage === "closed") return stages.slice(4);
  return stage ? [stage] : stages;
}

const stageOptions = {
  open: "Open leads",
  closed: "Closed leads",
  ...Object.fromEntries(stages.map((s) => [s, s[0].toUpperCase() + s.slice(1)])),
};
const dueOptions = {
  overdue: "Overdue",
  today: "Due today",
  upcoming: "After today",
  period: "Due in selected period",
};

export function dashboardFilters(params: Params, timezone: string) {
  const period =
    params.period && (params.period === "custom" || Object.hasOwn(periods, params.period))
      ? params.period
      : "month";
  const range = dateRange(timezone, period, params.from, params.to);
  const stage = params.stage && Object.hasOwn(stageOptions, params.stage) ? params.stage : "";
  const due = params.due && Object.hasOwn(dueOptions, params.due) ? params.due : "";
  const statuses = leadStages(stage);
  const today = dateRange(timezone, "today").window;
  const now = new Date();
  const dueAt =
    due === "overdue"
      ? { lt: now }
      : due === "today"
        ? today
        : due === "upcoming"
          ? { gte: today.lt }
          : due === "period"
            ? range.window
            : undefined;
  return { period, range, statuses, stage, due, dueAt, now, today };
}

export function businessQuery({ period, range }: ReturnType<typeof dashboardFilters>, seller?: string) {
  const query = new URLSearchParams({ period });
  if (period === "custom") {
    query.set("from", range.start);
    query.set("to", range.end);
  }
  if (seller) query.set("seller", seller);
  return query;
}

export function personalFilters(member: Member, params: Params) {
  const charts = [
    { kind: "prospects", label: "Prospect status" },
    { kind: "quotes", label: "Quotation status" },
    { kind: "orders", label: "Order status" },
  ]
    .filter(({ kind }) => can(member, kind + ".view"))
    .map(({ kind, label }) => {
      const { initial, states } = modules[kind];
      const options = [
        ...new Set([initial, ...Object.keys(states), ...Object.values(states).flat()]),
      ];
      const selected = options.find((s) => s === params[kind]);
      return { kind, label, options, selected };
    });
  const section = followupSections.find((s) => s.key === params.category);
  const kinds = [
    "prospects",
    "leads",
    "quotes",
    "orders",
    "customers",
    "followups",
    "renewals",
    "activities",
  ].filter((k) => can(member, k + ".view"));
  const record = kinds.find((k) => k === params.record);
  const search = params.search?.trim().slice(0, 128) || "";
  return { charts, section, kinds, record, search };
}

export function DashboardFilters({
  filters,
  personal,
  children,
  showLeads = true,
  showTasks = true,
}: {
  filters: ReturnType<typeof dashboardFilters>;
  personal?: ReturnType<typeof personalFilters>;
  children?: ReactNode;
  showLeads?: boolean;
  showTasks?: boolean;
}) {
  const {
    period,
    stage,
    due,
    range: { start, end, error },
  } = filters;
  return (
    <>
      <details className="panel dashboard-controls" open>
        <summary>
          <SlidersHorizontal size={16} aria-hidden="true" />
          Filters
          <small>Showing {start} to {end}</small>
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <form id="reset-dashboard" action="/dashboard" hidden />
        <form
          className="row monitor-filter"
          action="/dashboard"
          key={JSON.stringify([period, start, end, stage, due, personal])}
        >
          {children}
          <PeriodFields periods={periods} period={period} start={start} end={end} />
          {showLeads && (
            <label>
              Sales stage
              <select name="stage" defaultValue={stage}>
                <option value="">All stages</option>
                {Object.entries(stageOptions).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {showTasks && (
            <label>
              Follow-ups
              <select name="due" defaultValue={due}>
                <option value="">All open</option>
                {Object.entries(dueOptions).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {personal && showTasks && (
            <label>
              Follow-up category
              <select name="category" defaultValue={personal.section?.key ?? ""}>
                <option value="">All categories</option>
                {followupSections.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {personal?.charts.map(({ kind, label, options, selected }) => (
            <label key={kind}>
              {label}
              <select name={kind} defaultValue={selected ?? ""}>
                <option value="">All {kind}</option>
                {options.map((s) => (
                  <option key={s} value={s}>
                    {kind === "prospects" && s === "converted" ? "Converted (history)" : displayStage(kind, s)
                      .replaceAll("_", " ")
                      .replace(/^./, (c) => c.toUpperCase())}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {personal && (
            <>
              <label>
                Recent record type
                <select name="record" defaultValue={personal.record ?? ""}>
                  <option value="">All records</option>
                  {personal.kinds.map((k) => (
                    <option key={k} value={k}>
                      {recordLabel(k, true)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Search recent records
                <input
                  name="search"
                  type="search"
                  placeholder="Title or number"
                  maxLength={128}
                  defaultValue={personal.search}
                />
              </label>
            </>
          )}
          <button className="primary">Apply</button>
          <button form="reset-dashboard" type="submit" className="secondary">
            Reset
          </button>
        </form>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <small>
          {showLeads && "Sales stages show leads created in this period."}
          {showTasks && " Due dates apply to open follow-ups."}
          {personal &&
            " Status filters apply to their charts and recent records. Sales totals use the period only."}
        </small>
      </details>
    </>
  );
}
