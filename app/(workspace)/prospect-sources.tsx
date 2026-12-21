import { ContactRound, Eye, Handshake } from "lucide-react";
import type { Prisma } from "@/lib/generated/prisma/client";

const sources = [
  { key: "observation", name: "Observation", Icon: Eye, color: "#8755c9" },
  { key: "referral", name: "Referral", Icon: Handshake, color: "#2480cc" },
  { key: "contact", name: "Contact", Icon: ContactRound, color: "#0d9983" },
];

export function prospectSourceFilters(where: Prisma.WorkRecordWhereInput) {
  return sources.map((source) => ({
    ...source,
    filter: { AND: [where, { fields: { path: ["source"], equals: source.key } }] },
  }));
}

export function ProspectPie({ counts, lifetimeTotal }: { counts: number[]; lifetimeTotal?: number }) {
  const known = counts.reduce((sum, count) => sum + count, 0);
  const total = lifetimeTotal ?? known;
  const categories = sources.map((source, index) => ({ ...source, count: counts[index] }));
  const breakdown = lifetimeTotal === undefined ? categories : [
    ...categories,
    { key: "other", name: "Other", color: "#e49334", count: total - known },
  ];
  const slices = breakdown.map(({ key, color, name, count }, index) => {
    const before = breakdown.slice(0, index).reduce((sum, item) => sum + item.count, 0);
    const percent = (n: number) => (total ? (100 * n) / total : 0);
    return {
      key,
      name,
      count,
      color,
      share:
        percent(count).toLocaleString("en", { maximumFractionDigits: 1 }) + "%",
      stop:
        color + " " + percent(before) + "% " + percent(before + count) + "%",
    };
  });
  return (
    <section className="panel prospect-pie" aria-label="Prospects by source">
      <div>
        <div className="between">
          <h2>Prospects by source</h2>
          <span className="prospect-total">
            {lifetimeTotal === undefined ? "Total" : "All-time total"}{" "}
            <b>{total.toLocaleString("en")}</b>
          </span>
        </div>
        <small>
          {lifetimeTotal !== undefined
            ? "All dates and sources, including converted prospects. Other includes missing sources."
            : total
            ? "Share of prospects across these three sources"
            : "No prospects from these sources"}
        </small>
      </div>
      <div
        aria-hidden="true"
        className="prospect-disc"
        style={{
          background: total
            ? "conic-gradient(" + slices.map((s) => s.stop).join(",") + ")"
            : "var(--edge)",
        }}
      >
        {lifetimeTotal !== undefined && (
          <div className="prospect-center">
            <b>{total.toLocaleString("en")}</b>
            <small>All time</small>
          </div>
        )}
      </div>
      <div className="prospect-legend">
        {slices.map(({ key, name, color, count, share }) => (
          <div key={key}>
            <i style={{ background: color }} />
            <span>{name}</span>
            <strong>{count}</strong>
            <small>{share}</small>
          </div>
        ))}
      </div>
    </section>
  );
}
