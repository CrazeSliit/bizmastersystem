import { Brand } from "../brand";

export default function AccessLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="access auth-layout">
      <section className="auth-wrap">
        <Brand />
        {children}
      </section>
    </main>
  );
}
