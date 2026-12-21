import { Suspense } from "react";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import Image from "next/image";
import { currentMember } from "@/lib/access";
import { AccessForm } from "./form";
async function Account({ mode }: { mode: string }) {
  const current = await currentMember();
  if (current?.member.mustChangePassword && (mode === "login" || mode === "mfa"))
    redirect("/first-login");
  if (mode === "first-login") {
    if (!current) redirect("/login");
    if (!current.member.mustChangePassword) redirect("/dashboard");
  }
  if (current && mode === "login") redirect(current.needsMfa ? "/mfa" : "/dashboard");
  const photo = mode !== "mfa" ? null : current
    ? current.session.user.image
    : await auth().api.mfaPhoto({ headers: await headers() });
  return (
    <>
      {photo?.startsWith("data:image/webp;base64,") && (
        <Image className="mfa-photo" src={photo} width={72} height={72}
          alt="Your profile photo" unoptimized loading="eager" />
      )}
      <AccessForm mode={mode} enroll={!!current && !current.session.user.twoFactorEnabled} />
    </>
  );
}
export function Access({ mode }: { mode: string }) {
  return (
    <Suspense fallback={<p>Loading account…</p>}>
      <Account mode={mode} />
    </Suspense>
  );
}
