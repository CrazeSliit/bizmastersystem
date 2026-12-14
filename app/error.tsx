"use client";
import { Brand } from "./brand";
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="access">
      <div className="auth-card stack">
        <Brand />
        <h1>Unable to load this page</h1>
        <p>{error.digest ? "Reference " + error.digest : "Please try again."}</p>
        <button className="primary" onClick={reset}>
          Try again
        </button>
      </div>
    </main>
  );
}
