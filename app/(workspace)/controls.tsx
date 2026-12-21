"use client";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  PanelLeft,
  Search,
  ArrowUpRight,
  FileText,
  Menu,
  X,
  LogOut,
  Printer,
  LoaderCircle,
  Check,
} from "lucide-react";
import { post } from "../(auth)/form";
import { modules, recordPath } from "@/lib/modules";
import { mutate } from "./mutate";

type SearchMatch = { id: string; kind: string; title: string; number: string };

function SearchMatches({ term }: { term: string }) {
  const [matches, setMatches] = useState<SearchMatch[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term, pageSize: "5", sort: "updatedAt" });
        const response = await fetch("/api/v1/search?" + params, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const { data } = await response.json();
        if (!controller.signal.aborted) setMatches(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term]);

  return (
    <div className="search-matches">
      <p role="status">
        {failed ? "Suggestions unavailable. Press Enter to search."
          : !matches ? "Searching…"
          : matches.length ? "Matching records" : "No matching records"}
      </p>
      {matches?.map((row) => (
        <Link key={row.id} prefetch={false} href={recordPath(row.kind, row.id)}>
          <FileText aria-hidden="true" />
          <span>
            <strong>{row.title}</strong>
            <small>{modules[row.kind].singular} · {row.number}</small>
          </span>
          <ArrowUpRight aria-hidden="true" />
        </Link>
      ))}
      {!!matches?.length && (
        <Link prefetch={false} href={"/search?" + new URLSearchParams({ q: term })}>
          View search results <ArrowUpRight aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

export function WorkspaceSearch({ query = "" }: { query?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "k" ||
        document.querySelector("dialog[open], aside.open")
      )
        return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <form
      className="global-search"
      action="/search"
      role="search"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTerm("");
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          (event.target as HTMLElement).blur();
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const links = Array.from(event.currentTarget.querySelectorAll("a"));
        if (!links.length) return;
        event.preventDefault();
        const items: HTMLElement[] = [input.current!, ...links];
        const index = items.indexOf(event.target as HTMLElement);
        const next = index + (event.key === "ArrowDown" ? 1 : -1);
        items[(next + items.length) % items.length].focus();
      }}
    >
      <Search size={19} aria-hidden="true" />
      <input
        key={query}
        ref={input}
        type="search"
        name="q"
        minLength={2}
        maxLength={100}
        autoComplete="off"
        placeholder="Search by name or record number"
        aria-label="Search workspace"
        aria-keyshortcuts="Control+k Meta+k"
        defaultValue={query}
        onFocus={(event) => setTerm(event.currentTarget.value.trim())}
        onChange={(event) => setTerm(event.currentTarget.value.trim())}
      />
      <kbd aria-hidden="true">Ctrl K</kbd>
      <button
        type="button"
        className="link"
        onClick={(event) => {
          input.current?.blur();
          event.currentTarget.blur();
        }}
      >
        Cancel
      </button>
      {term.length >= 2 && <SearchMatches key={term} term={term} />}
    </form>
  );
}

export function PaymentAmount({ due, advance }: { due: string; advance: boolean }) {
  const [amount, setAmount] = useState("");
  return (
    <div>
      <label>
        {advance ? "Advance received (LKR)" : "Payment received (LKR)"}
        <input
          name="amount"
          type="number"
          min="0.01"
          max={due}
          step="0.01"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>
      <button type="button" className="link" onClick={() => setAmount(due)}>
        Use full balance
      </button>
    </div>
  );
}
export function Sidebar({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const nav = sidebar.current;
    if (open) nav?.querySelector<HTMLButtonElement>(".mobile")?.focus();
    nav?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [open, children]);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <>
      <button
        type="button"
        aria-label="Open navigation"
        ref={trigger}
        aria-expanded={open}
        className="mobile icon"
        onClick={() => setOpen(true)}
      >
        <Menu />
      </button>
      {open && (
        <button aria-label="Dismiss navigation" className="shade" onClick={dismiss} />
      )}
      <aside
        ref={sidebar}
        className={(open ? "open " : "") + (collapsed && !open ? "collapsed" : "")}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (open && event.key === "Escape") dismiss();
        }}
      >
        <button aria-label="Close navigation" className="mobile icon" onClick={dismiss}>
          <X />
        </button>
        {children}
        <button
          className="collapse-link"
          onClick={() => setCollapsed(!collapsed)}
          aria-label="Toggle navigation"
          aria-expanded={!collapsed}
        >
          <PanelLeft />
          <span>{collapsed ? "Expand" : "Collapse"}</span>
        </button>
      </aside>
    </>
  );
}
export function SignOut() {
  const [error, setError] = useState(false);
  return (
    <button
      className="icon"
      title="Sign out"
      aria-label="Sign out"
      onClick={async () => {
        try {
          await post("/api/auth/sign-out", {});
          location.replace("/login");
        } catch {
          setError(true);
        }
      }}
    >
      {error ? "Retry" : <LogOut />}
    </button>
  );
}
export function Print() {
  return (
    <button className="secondary no-print" onClick={() => window.print()}>
      <Printer />
      Print or save PDF
    </button>
  );
}
export function Form({
  action,
  children,
  label = "Save",
  back,
  confirm,
  id,
  version,
}: {
  action: string;
  children?: ReactNode;
  label?: string;
  back?: string;
  confirm?: string;
  id?: string;
  version?: number;
}) {
  const [state, submit, busy] = useActionState(mutate, { error: "" });
  const submission = useRef<{ version?: number; id?: string; key: string } | null>(null);
  const dirty = useRef(false);
  useEffect(() => {
    function leave(event: BeforeUnloadEvent) {
      if (dirty.current && !busy) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [busy]);
  return (
    <form
      className="stack"
      onChange={() => {
        dirty.current = true;
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || (confirm && !window.confirm(confirm))) return;
        const data = new FormData(e.currentTarget);
        if (
          !submission.current ||
          submission.current.version !== version ||
          submission.current.id !== id
        )
          submission.current = { version, id, key: globalThis.crypto.randomUUID() };
        data.set("request", submission.current.key);
        startTransition(() => submit(data));
      }}
    >
      <input type="hidden" name="action" value={action} />
      {id && <input type="hidden" name="id" value={id} />}
      {version !== undefined && <input type="hidden" name="version" value={version} />}
      {children}
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {"duplicatePath" in state && typeof state.duplicatePath === "string" && (
        <>
          <Link href={state.duplicatePath}>Open existing prospect</Link>
          <label>
            Reason to keep both prospects
            <input name="reason" maxLength={255} />
          </label>
        </>
      )}
      <div className="row">
        <button disabled={busy} className={confirm ? "danger" : "primary"}>
          {busy ? <LoaderCircle className="spin" /> : <Check />}
          {label}
        </button>
        {back && (
          <Link className="secondary" href={back}>
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}
export function PasswordChange() {
  const [message, setMessage] = useState("");
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        if (fields.get("newPassword") !== fields.get("confirm"))
          return setMessage("Passwords must match.");
        try {
          await post("/api/auth/change-password", {
            currentPassword: fields.get("password"),
            newPassword: fields.get("newPassword"),
            revokeOtherSessions: true,
          });
          setMessage("Password changed. Other sessions have ended.");
        } catch {
          setMessage("Could not change password. Check your current password.");
        }
      }}
    >
      <label>
        Current password
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      <label>
        New password
        <input name="newPassword" type="password" minLength={12} autoComplete="new-password" required />
      </label>
      <label>
        Confirm password
        <input type="password" name="confirm" autoComplete="new-password" required />
      </label>
      <button className="primary">Change password</button>
      <p role="status">{message}</p>
    </form>
  );
}
