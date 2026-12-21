"use client";

import { useId, useRef, useState } from "react";
import { Search } from "lucide-react";

type Seller = { id: string; displayName: string; normalizedEmail: string };

export function SellerFilter({
  people,
  initialId,
  label = "Salesperson",
  allLabel = "All staff",
  name = "seller",
}: {
  people: Seller[];
  initialId?: string;
  label?: string;
  allLabel?: string;
  name?: "owner" | "seller";
}) {
  const all = { id: "", displayName: allLabel, normalizedEmail: "" };
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(people.find((p) => p.id === initialId) ?? all);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const search = query?.trim().toLowerCase() ?? "";
  const options = [all, ...people].filter((p) => p.displayName.toLowerCase().includes(search));
  const current =
    query === null ? selected : search ? (options.length === 1 ? options[0] : null) : all;

  function choose(person: Seller) {
    input.current?.setCustomValidity("");
    setSelected(person);
    setQuery(null);
    setIndex(0);
    setOpen(false);
  }

  return (
    <div className="seller-filter">
      <label htmlFor={id}>{label}</label>
      {current?.id === "mine" ? (
        <input type="hidden" name="mine" value="on" />
      ) : (
        <input type="hidden" name={name} value={current?.id ?? ""} />
      )}
      <div className="seller-input">
        <Search size={16} aria-hidden="true" />
        <input
          id={id}
          ref={input}
          type="search"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id + "-options"}
          aria-activedescendant={open && options[index] ? id + "-" + index : undefined}
          placeholder="Search by name"
          value={query ?? selected.displayName}
          onFocus={(e) => {
            e.target.select();
            setOpen(true);
          }}
          onClick={(e) => {
            if (query === null) e.currentTarget.select();
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            const text = e.target.value.trim().toLowerCase();
            const matches = [all, ...people].filter((p) =>
              p.displayName.toLowerCase().includes(text),
            );
            e.target.setCustomValidity(
              text && matches.length !== 1 ? "Choose a salesperson from the list." : "",
            );
            setQuery(e.target.value);
            setIndex(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              choose(selected);
            } else if (e.key === "Enter" && open && options[index]) {
              e.preventDefault();
              choose(options[index]);
            } else if (["ArrowDown", "ArrowUp"].includes(e.key) && options.length) {
              e.preventDefault();
              const next = open
                ? (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
                : 0;
              setOpen(true);
              setIndex(next);
              requestAnimationFrame(() =>
                document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
      </div>
      <div role="listbox" id={id + "-options"} aria-label="Salespeople" hidden={!open}>
        {!options.length && <span role="status">No matching salesperson</span>}
        {options.map((person, i) => (
          <div
            role="option"
            key={person.id}
            id={id + "-" + i}
            aria-selected={current?.id === person.id}
            data-active={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(person)}
          >
            {person.displayName}
            {person.normalizedEmail && <small>{person.normalizedEmail}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}
