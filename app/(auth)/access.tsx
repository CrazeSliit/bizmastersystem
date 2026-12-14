import { Suspense } from "react";
import { redirect } from "next/navigation";
import { currentMember } from "@/lib/access";
import { AccessForm } from "./form";
async function Account({ mode }: { mode: string }) {
  const current = await currentMember();
  if (current && mode === "login") redirect(current.needsMfa ? "/mfa" : "/dashboard");
  return <AccessForm mode={mode} enroll={!!current && !current.session.user.twoFactorEnabled} />;
}
export function Access({ mode }: { mode: string }) {
  return (
    <Suspense fallback={<p>Loading account…</p>}>
      <Account mode={mode} />
    </Suspense>
  );
}
