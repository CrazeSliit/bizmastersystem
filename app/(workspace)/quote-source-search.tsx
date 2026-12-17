"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { QuoteSource } from "@/lib/quote-sources";

const label = (record: QuoteSource) => record.number + " · " + record.title;

export function QuoteSourceSearch({ initial }: { initial?: QuoteSource }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<QuoteSource[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(
            "/api/v1/quotes/sources?q=" +
              encodeURIComponent(query?.trim() ?? ""),
            {
              signal: controller.signal,
            },
          );
          if (!response.ok) throw new Error();
          const { data } = await response.json();
          if (!controller.signal.aborted) setResults(data);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
      },
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  function search() {
    setIndex(0);
    setFailed(false);
    setResults(undefined);
    setOpen(true);
  }

  function choose(record?: QuoteSource) {
    input.current?.setCustomValidity("");
    setSelected(record);
    setQuery(null);
    setOpen(false);
  }

  const current = query === null ? selected : undefined;
  return (
    <div className="seller-filter quote-source">
      <label htmlFor={id}>Related record</label>
      <input type="hidden" name="sourceId" value={current?.id ?? ""} />
      <div className="seller-input">
        <Search size={16} aria-hidden="true" />
        <input
          id={id}
          ref={input}
          type="search"
          role="combobox"
          autoComplete="off"
          required
          maxLength={150}
          placeholder="Search by name, customer or number"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id + "-options"}
          aria-activedescendant={
            open && results?.[index] ? id + "-" + index : undefined
          }
          value={query ?? (selected ? label(selected) : "")}
          onFocus={(event) => {
            event.currentTarget.select();
            search();
          }}
          onClick={(event) => {
            if (current) event.currentTarget.select();
            if (!open) search();
          }}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            event.target.setCustomValidity(
              event.target.value
                ? "Choose a related record from the list."
                : "",
            );
            setQuery(event.target.value);
            search();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              choose(selected);
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (results?.[index]) choose(results[index]);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) return search();
              if (!results?.length) return;
              const next =
                (index +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  results.length) %
                results.length;
              setIndex(next);
              document
                .getElementById(id + "-" + next)
                ?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
      </div>
      <div
        id={id + "-options"}
        role="listbox"
        aria-label="Leads and renewals"
        hidden={!open}
      >
        {failed ? (
          <span role="alert">Could not load records. Try searching again.</span>
        ) : !results ? (
          <span role="status">Searching…</span>
        ) : !results.length ? (
          <span role="status">No matching leads or renewals</span>
        ) : (
          results.map((record, i) => (
            <div
              role="option"
              key={record.id}
              id={id + "-" + i}
              data-active={index === i}
              aria-selected={record.id === current?.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(record)}
            >
              {label(record)}
              <small>{record.kind === "leads" ? "Lead" : "Renewal"}</small>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
