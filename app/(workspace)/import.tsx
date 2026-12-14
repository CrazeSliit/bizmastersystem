"use client";
import { useState, useSyncExternalStore } from "react";
import { parse } from "csv-parse/browser/esm/sync";
import { Form } from "./controls";
const columns = ["name", "contact", "email", "phone", "industry", "website"];
const subscribe = () => () => {};
export function ImportCustomers() {
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [data, setData] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [review, showReview] = useState(false);
  const rows = data.slice(1).map((row, index) => {
    const fields = Object.fromEntries(columns.map((key) => [key, row[mapping[key]]?.trim() || ""]));
    const problem = !fields.name
      ? "Missing name"
      : fields.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email)
        ? "Check email"
        : Object.values(fields).some((v) => v.length > 255)
          ? "Value too long"
          : "";
    return { fields, problem, line: index + 2 };
  });
  const valid = rows.filter((r) => !r.problem);
  return (
    <div className="stack">
      <p>
        Upload a UTF-8 CSV with a header row and up to 200 customers. Existing customers are skipped.
      </p>
      <a
        download="customers.csv"
        href={"data:text/csv;charset=utf-8," + encodeURIComponent(columns.join(",") + "\n")}
      >
        Download CSV template
      </a>
      <label>
        Customer file
        <input
          type="file"
          disabled={!ready}
          accept=".csv"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            setData([]);
            showReview(false);
            setError("");
            if (!file) return;
            try {
              if (!file.name.toLowerCase().endsWith(".csv") || file.size > 256000) throw Error();
              const values: string[][] = parse(await file.text(), {
                bom: true,
                skip_empty_lines: true,
                trim: true,
                max_record_size: 10000,
              });
              if (values.length < 2 || values.length > 201 || values[0].length > 40) throw Error();
              setData(values);
              setMapping(
                Object.fromEntries(
                  columns.map((key) => [key, values[0].findIndex((h) => h.toLowerCase() === key)]),
                ),
              );
            } catch {
              setError("Use a valid CSV up to 250 KB with 1–200 rows and at most 40 columns.");
            }
          }}
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!!data.length && (
        <>
          <div className="grid2">
            {columns.map((key) => (
              <label key={key}>
                {key}
                <select
                  value={mapping[key]}
                  onChange={(e) => {
                    showReview(false);
                    setMapping({ ...mapping, [key]: Number(e.target.value) });
                  }}
                >
                  <option value={-1}>Skip</option>
                  {data[0].map((header, i) => (
                    <option key={i} value={i}>
                      {header}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!review ? (
            <button className="secondary" disabled={mapping.name < 0} onClick={() => showReview(true)}>
              Review import
            </button>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.line}>
                        <td>{r.line}</td>
                        <td>{r.fields.name}</td>
                        <td>{r.fields.email}</td>
                        <td>{r.problem || "Ready"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!!valid.length && (
                <Form
                  action="import"
                  label={"Import " + valid.length + " valid rows"}
                  confirm="Add these customers and skip duplicates?"
                  back="/customers"
                >
                  <input type="hidden" name="kind" value="customers" />
                  <input type="hidden" name="rows" value={JSON.stringify(valid.map((r) => r.fields))} />
                </Form>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
