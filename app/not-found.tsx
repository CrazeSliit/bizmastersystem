import Link from "next/link";
export default function NotFound() {
  return (
    <main className="access">
      <div className="auth-card">
        <h1>Page unavailable</h1>
        <p>Check the address or return to your workspace.</p>
        <Link href="/dashboard">Back to dashboard</Link>
      </div>
    </main>
  );
}
