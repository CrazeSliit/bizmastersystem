import Link from "next/link";
import { Plus, Search, Inbox } from "lucide-react";
import type { ReactNode } from "react";
export type Params = Record<string, string | undefined>;
export function Heading({
  title,
  children,
  create,
}: {
  title: string;
  children?: ReactNode;
  create?: [string, string];
}) {
  return (
    <div className="between heading">
      <h1>{title}</h1>
      <div className="row">
        {children}
        {create && (
          <Link href={create[0]} className="primary">
            <Plus />
            {create[1]}
          </Link>
        )}
      </div>
    </div>
  );
}
export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="panel stack">
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Inbox />
      <p>{children}</p>
    </div>
  );
}
export function Badge({ status }: { status: string }) {
  return (
    <span className="badge" data-state={status}>
      {status.replaceAll("_", " ")}
    </span>
  );
}
export function Table({ columns, rows, className }: { columns: string[]; rows: ReactNode[][]; className?: string }) {
  return rows.length ? (
    <div className="table-wrap">
      <table className={className}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} data-label={className ? columns[j] : undefined}>{cell ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>No matching records.</Empty>
  );
}
export function Field({
  name,
  label,
  type = "text",
  value,
  required = false,
  options,
  placeholder,
}: {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  options?: [string, string][];
  placeholder?: string;
}) {
  return (
    <label>
      {label}
      {options ? (
        <select name={name} defaultValue={value} required={required}>
          <option value="">{required ? "Choose…" : "None"}</option>
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      ) : type === "textarea" ? (
        <textarea rows={3} name={name} defaultValue={value} required={required} maxLength={3000} />
      ) : (
        <input
          name={name}
          type={type}
          defaultValue={value}
          placeholder={placeholder}
          maxLength={255}
          required={required}
          step={type === "number" ? "0.0001" : undefined}
        />
      )}
    </label>
  );
}
export function Filter({
  params,
  children,
  clearHref = "?",
}: {
  params: Params;
  children?: ReactNode;
  clearHref?: string;
}) {
  return (
    <form className="filters row">
      <input name="q" aria-label="Search records" placeholder="Search records" defaultValue={params.q} />
      {children}
      <button className="secondary">
        <Search />
        Search
      </button>
      <Link href={clearHref}>Clear</Link>
    </form>
  );
}
export function pageSize(params: Params) {
  return [25, 50, 100].includes(Number(params.size)) ? Number(params.size) : 25;
}
export function skip(params: Params) {
  return Math.max(0, Math.min(100000, Number.parseInt(params.page || "1") || 1) - 1) * pageSize(params);
}
export function Pager({ params, total }: { params: Params; total: number }) {
  const size = pageSize(params);
  const offset = skip(params);
  const link = (page: number) => "?" + new URLSearchParams({ ...params, page: String(page) }).toString();
  if (offset > 0 && offset >= total) {
    return (
      <div className="between">
        <p>No records on this page.</p>
        <Link href={link(1)}>First page</Link>
      </div>
    );
  }
  return (
    <div className="between">
      <p>
        {total ? offset + 1 : 0}–{Math.min(offset + size, total)} of {total}
      </p>
      <div className="row">
        {offset > 0 && <Link href={link(offset / size)}>Previous</Link>}
        {offset + size < total && <Link href={link(2 + offset / size)}>Next</Link>}
      </div>
    </div>
  );
}
export function date(value: Date | null, zone = "Asia/Colombo") {
  return (
    value?.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }) ?? "—"
  );
}
