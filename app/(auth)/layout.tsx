import { Brand } from "../brand";
export default function AccessLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="access">
      <div className="auth-wrap">
        <Brand />
        <section className="auth-card">{children}</section>
      </div>
    </main>
  );
}
