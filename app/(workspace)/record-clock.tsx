"use client";

import { Timer } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const Clock = createContext(0);

// Keep all rows in sync with a single timer, even after the tab has slept.
export function RecordClock({ start, children }: { start?: number; children: ReactNode }) {
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (start === undefined) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  return <Clock.Provider value={now ?? start ?? 0}>{children}</Clock.Provider>;
}

export function ProspectAge({ createdAt }: { createdAt: number }) {
  const elapsed = Math.max(0, Math.floor((useContext(Clock) - createdAt) / 1000));
  return <Duration seconds={elapsed} />;
}

export function FollowupStatus({ dueAt, children }: { dueAt: number; children: ReactNode }) {
  return useContext(Clock) > dueAt
    ? <span className="badge" data-state="overdue">Overdue</span>
    : children;
}

export function TimeRemaining({ dueAt }: { dueAt: number }) {
  const diff = dueAt - useContext(Clock);
  return <Duration seconds={Math.ceil(Math.abs(diff) / 1000)} state={diff < 0 ? "Overdue" : "Remaining"} />;
}

function Duration({ seconds: elapsed, state = "Elapsed" }: { seconds: number; state?: string }) {
  const days = Math.floor(elapsed / 86400);
  const time = [Math.floor(elapsed / 3600) % 24, Math.floor(elapsed / 60) % 60, elapsed % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  return (
    <span className="prospect-age" data-time={state} role="timer" title={state + " days, hours, minutes and seconds"}>
      <Timer size={16} aria-hidden="true" />
      {state === "Overdue" && "Overdue"}
      <strong>{days} {days === 1 ? "day" : "days"}</strong>
      <span>{time}</span>
    </span>
  );
}
