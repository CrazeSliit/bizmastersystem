import { Intl, Temporal } from "@js-temporal/polyfill";
import { ChartNoAxesCombined, Flag, Target } from "lucide-react";
import type { salespersonProgress } from "@/lib/performance";
import { money } from "@/lib/pricing";
import type { Params } from "./shared";
import styles from "./sales-progress.module.css";

const metrics: Record<string, string> = {
  orders: "Sales before tax",
  invoices: "Invoiced before tax",
  payments: "Payments less reversals",
};

function remaining(gap: string) {
  return gap === "0.00" ? "Reached" : money(gap) + " to go";
}

function targetPeriod(start: string, due: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).formatRange(
    Temporal.PlainDate.from(start),
    Temporal.PlainDate.from(due).subtract({ days: 1 }),
  );
}

export function SalesProgress({
  progress,
  params,
}: {
  progress: NonNullable<Awaited<ReturnType<typeof salespersonProgress>>>;
  params: Params;
}) {
  const { targets, target, actual, fields, attainment, targetGap, goalGap } = progress;
  const percent = Number.parseFloat(attainment ?? "");
  const width = Math.max(0, Math.min(100, percent));
  const achievement = Number.isFinite(percent) ? attainment + " of target" : "Unavailable";
  return (
    <section className={`panel ${styles.progress}`} aria-labelledby="my-progress">
      <div className={styles.heading}>
        <div>
          <h2 id="my-progress">My progress</h2>
          {target && fields ? (
            <p>
              {targets.length === 1 && <>{target.title} · </>}
              {metrics[fields.metric]} · {targetPeriod(fields.start, fields.due)}
              {target.status === "locked" && " · Final"}
            </p>
          ) : (
            <p>No target assigned for this period.</p>
          )}
        </div>
        {target && targets.length > 1 && (
          <form action="/dashboard" className={styles.switcher} key={target.id}>
            {Object.entries(params).map(([key, value]) =>
              key !== "target" && value !== undefined
                ? <input key={key} name={key} value={value} type="hidden" />
                : null,
            )}
            <select name="target" aria-label="Choose target" defaultValue={target.id}>
              {targets.map((row) => (
                <option value={row.id} key={row.id}>{row.title} · {row.number}</option>
              ))}
            </select>
            <button type="submit" className="secondary">View</button>
          </form>
        )}
      </div>
      <div className={styles.values}>
        <div>
          <span><Target aria-hidden="true" />Target</span>
          <strong>{target ? money(target.amount) : "Not set"}</strong>
          {targetGap && <small>{remaining(targetGap)}</small>}
        </div>
        <div className={styles.achievement}>
          <span><ChartNoAxesCombined aria-hidden="true" />Achievement</span>
          <strong>{money(actual)}</strong>
          <small>{target ? achievement : metrics.orders}</small>
        </div>
        <div>
          <span><Flag aria-hidden="true" />Goal</span>
          <strong>{fields?.goal ? money(fields.goal) : "Not set"}</strong>
          {goalGap && <small>{remaining(goalGap)}</small>}
        </div>
      </div>
      {Number.isFinite(percent) && (
        <div
          className={styles.track}
          role="progressbar"
          aria-label="Target achievement"
          aria-valuenow={width}
          aria-valuetext={achievement}
        >
          <div style={{ width: width + "%" }} />
        </div>
      )}
    </section>
  );
}
