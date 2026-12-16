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

export function ProspectPie({ counts }: { counts: number[] }) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const slices = sources.map(({ key, color, name }, index) => {
    const count = counts[index];
    const before = counts.slice(0, index).reduce((sum, n) => sum + n, 0);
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
        <h2>Prospects by source</h2>
        <small>
          {total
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
      />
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
