"use client";
import { useState } from "react";

export function PeriodFields({
  label = "Period",
  periods,
  period,
  start,
  end,
}: {
  label?: string;
  periods: Record<string, string>;
  period: string;
  start: string;
  end: string;
}) {
  const [selection, setSelection] = useState(period);
  const [from, setFrom] = useState(start);
  return (
    <>
      <label>
        {label}
        <select name="period" value={selection} onChange={(e) => setSelection(e.target.value)}>
          {Object.entries(periods).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
          <option value="custom">Custom dates</option>
        </select>
      </label>
      {selection === "custom" && (
        <>
          <label>
            From
            <input
              name="from"
              type="date"
              required
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To
            <input name="to" type="date" required defaultValue={end} min={from} />
          </label>
        </>
      )}
    </>
  );
}
