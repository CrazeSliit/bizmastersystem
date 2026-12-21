"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Eye, EyeOff, ArrowRight, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import QRCode from "qrcode";

const labels: Record<string, string> = {
  login: "Sign in",
  "first-login": "Set your own password",
  "activate-account": "Activate account",
  "forgot-password": "Reset your password",
  "reset-password": "Set a new password",
  mfa: "Two-step verification",
  "session-expired": "Session expired",
};
export async function post(path: string, body: object) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 403) {
    const details = await response.json().catch(() => null);
    if (details?.code === "SITE_URL_MISMATCH")
      throw new Error("This address is not configured for sign-in. Ask your administrator to check APP_BASE_URL.");
  }
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? "Too many attempts. Try again later."
        : path === "/api/activate"
          ? "This invitation has expired or has already been used."
          : "Check your details and try again.",
    );
  return response.json();
}
export function AccessForm({ mode, enroll }: { mode: string; enroll: boolean }) {
  const [visible, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [factor, setFactor] = useState<{ qr: string; key: string; codes: string[] } | null>(null);
  const login = mode === "login",
    forgot = mode === "forgot-password",
    mfa = mode === "mfa",
    setup = mfa && enroll && !factor;
  const first = mode === "first-login";
  const change = first || mode === "activate-account" || mode === "reset-password";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    const data = new FormData(e.currentTarget);
    const password = String(data.get("password") || "");
    const email = String(data.get("email") || "").trim();
    const token = location.hash.slice(1);
    try {
      if (change && password !== data.get("confirm")) throw new Error("The passwords must match.");
      if (login) {
        const result = await post("/api/auth/sign-in/email", {
          email,
          password,
          rememberMe: false,
        });
        location.replace(result.twoFactorRedirect ? "/mfa" : "/dashboard");
        return;
      }
      if (forgot) {
        await post("/api/auth/request-password-reset", { email });
        setDone("If your account is active, check your email for a reset link.");
      } else if (first) {
        const result = await post("/api/auth/first-password", { password });
        if (result.reused)
          throw new Error("Choose a password different from your temporary password.");
        location.replace("/dashboard");
        return;
      } else if (change) {
        if (!token) throw new Error("Open the full link from your invitation or reset email.");
        if (mode === "activate-account") await post("/api/activate", { token, password });
        else await post("/api/auth/reset-password", { token, newPassword: password });
        history.replaceState(null, "", location.pathname);
        setDone("Your password has been saved. Sign in to continue.");
      } else if (setup) {
        const result = await post("/api/auth/two-factor/enable", { password });
        setFactor({
          qr: await QRCode.toDataURL(result.totpURI),
          key: new URL(result.totpURI).searchParams.get("secret") || "",
          codes: result.backupCodes,
        });
      } else {
        await post("/api/auth/two-factor/" + (recovery ? "verify-backup-code" : "verify-totp"), {
          code: data.get("code"),
        });
        location.replace("/dashboard");
        return;
      }
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Connection interrupted. Try again."
          : err instanceof Error
            ? err.message
            : "Please try again.",
      );
    }
    setBusy(false);
  }
  if (done || mode === "session-expired")
    return (
      <>
        <h1>{done ? "Check your account" : "Session expired"}</h1>
        <p>{done || "Sign in again to continue."}</p>
        <Link href="/login">Return to sign in</Link>
      </>
    );
  return (
    <>
      <h1>{login ? "Welcome back" : labels[mode]}</h1>
      <p>
        {login
          ? "Sign in to your sales workspace."
          : forgot
            ? "Enter your work email to request a reset link."
            : first
              ? "Replace your temporary password with a new one of at least 12 characters."
              : change
                ? "Choose a password with at least 12 characters."
                : setup
                  ? "Confirm your password to set up an authenticator."
                  : factor
                    ? "Scan this code with your authenticator and save your recovery codes."
                    : recovery
                      ? "Enter a single-use recovery code."
                      : "Enter the six-digit code from your authenticator."}
      </p>
      <form onSubmit={submit} className="stack">
        {(login || forgot) && (
          <div className="label">
            <label htmlFor="work-email">Work email</label>
            <div className="auth-field">
              <Mail aria-hidden="true" />
              <input
                id="work-email"
                name="email"
                autoComplete="email"
                type="email"
                placeholder="you@company.com"
                required
                maxLength={254}
              />
            </div>
          </div>
        )}
        {(login || change || setup) && (
          <div className="label">
            <div className="between">
              <label htmlFor="password">{change ? "New password" : "Password"}</label>
              {login && <Link href="/forgot-password">Forgot password?</Link>}
            </div>
            <div className="auth-field">
              <LockKeyhole aria-hidden="true" />
              <input
                id="password"
                name="password"
                required
                minLength={change ? 12 : 1}
                maxLength={128}
                type={visible ? "text" : "password"}
                autoComplete={change ? "new-password" : "current-password"}
                placeholder={change ? "At least 12 characters" : "Enter your password"}
              />
              <button
                className="icon"
                type="button"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => show(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </div>
        )}
        {change && (
          <div className="label">
            <label htmlFor="confirm">Confirm password</label>
            <div className="auth-field">
              <LockKeyhole aria-hidden="true" />
              <input
                id="confirm"
                type={visible ? "text" : "password"}
                name="confirm"
                required
                autoComplete="new-password"
              />
            </div>
          </div>
        )}
        {factor && (
          <>
            <div
              className="qr"
              role="img"
              aria-label="Authenticator enrollment code"
              style={{ backgroundImage: "url(" + factor.qr + ")" }}
            />
            <code>{factor.key}</code>
            <details>
              <summary>Recovery codes</summary>
              <code>{factor.codes.join(" ")}</code>
            </details>
            <label className="check">
              <input type="checkbox" required />I saved my recovery codes
            </label>
          </>
        )}
        {mfa && !setup && (
          <label>
            {recovery ? "Recovery code" : "Verification code"}
            <input
              name="code"
              autoComplete="one-time-code"
              inputMode={recovery ? "text" : "numeric"}
              pattern={recovery ? undefined : "[0-9]{6}"}
              required
            />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {forgot
            ? "Send reset link"
            : mfa
              ? setup
                ? "Set up authenticator"
                : "Verify code"
              : labels[mode]}
          {busy ? <LoaderCircle className="spin" /> : <ArrowRight />}
        </button>
        {mfa && !enroll && (
          <button type="button" className="link" onClick={() => setRecovery(!recovery)}>
            {recovery ? "Use authenticator" : "Use a recovery code"}
          </button>
        )}
        {first ? (
          <button
            type="button"
            className="link"
            onClick={async () => {
              await post("/api/auth/sign-out", {});
              location.replace("/login");
            }}
          >
            Sign out
          </button>
        ) : (
          !login && <Link href="/login">Back to sign in</Link>
        )}
      </form>
    </>
  );
}
