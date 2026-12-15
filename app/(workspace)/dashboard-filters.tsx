import { dateRange, periods } from "@/lib/metrics";
import { PeriodFields } from "./period-fields";
import type { Params } from "./shared";
import type { ReactNode } from "react";

const stages = ["qualified", "discovery", "proposal", "negotiation", "won", "lost"];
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
  const statuses =
    stage === "open"
      ? stages.slice(0, 4)
      : stage === "closed"
        ? stages.slice(4)
        : stage
          ? [stage]
          : stages;
  const today = dateRange(timezone, "today").window;
  const dueAt =
    due === "overdue"
      ? { lt: new Date() }
      : due === "today"
        ? today
        : due === "upcoming"
          ? { gte: today.lt }
          : due === "period"
            ? range.window
            : undefined;
  return { period, range, statuses, stage, due, dueAt };
}

export function DashboardFilters({
  filters,
  children,
  showLeads = true,
  showTasks = true,
}: {
  filters: ReturnType<typeof dashboardFilters>;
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
      <form id="reset-dashboard" action="/dashboard" hidden />
      <form
        className="row monitor-filter"
        action="/dashboard"
        key={[period, start, end, stage, due].join("/")}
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
              <option value="">All open tasks</option>
              {Object.entries(dueOptions).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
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
        Showing {start} to {end}.{showLeads && " Sales stages show leads created in this period."}
        {showTasks && " Due dates filter open follow-ups."}
      </small>
    </>
  );
}
