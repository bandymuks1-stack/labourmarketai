"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { forgotPasswordOutcome, mapAuthError } from "@/lib/auth-errors";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/auth/email-confirm";
import {
  awaitRecentSend,
  clearPendingSend,
  forgetSend,
  markPendingSend,
  rememberSend,
  shouldRememberRecovery,
} from "@/lib/auth/mail-link-guard";

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Forgot-password request. Sends a Supabase recovery email whose link lands
 *  on /[locale]/auth/reset-password. We always show the same confirmation
 *  (even if the email isn't registered) so we don't leak account existence. */
export function ForgotPasswordForm() {
  const t = useTranslations("auth.forgotPassword");
  const tErr = useTranslations("auth.errors");
  // The same "request another link in N s" line the signup screen shows.
  const tSignup = useTranslations("auth.signup");
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  // The sent screen says when another link can be requested; once the wait is
  // over it offers to send one (the first link may have been opened, and so
  // used up, on another device).
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  /** Every "sent" screen remembers the send identically, so the next submit
   *  behaves the same whether or not the address has an account. */
  function showSent(outcome: { kind: "sent" }) {
    if (shouldRememberRecovery(outcome)) rememberSend("recovery", email, RESEND_COOLDOWN_SECONDS);
    setCooldown(RESEND_COOLDOWN_SECONDS);
    setStatus("sent");
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!isValidEmail(email)) {
      setError(t("error_email"));
      return;
    }
    setStatus("sending");
    // A link for this address was sent from this browser moments ago: asking
    // again would replace the verifier that link needs here
    // (lib/auth/mail-link-guard.ts). Another tab's request still in flight is
    // not a send: wait for its outcome, and send our own if it failed.
    const recentWait = await awaitRecentSend("recovery", email, RESEND_COOLDOWN_SECONDS);
    if (recentWait > 0) {
      setCooldown(recentWait);
      setStatus("sent");
      return;
    }
    await send();
  }

  /** "Send again" on the sent screen, offered only once the wait is over: the
   *  person asked for a new link explicitly (the first may have been opened on
   *  another device), so no stored record holds it back. */
  async function sendAgain() {
    forgetSend("recovery");
    setStatus("sending");
    await send();
  }

  async function send() {
    // Written BEFORE the call, so a submit in another tab meanwhile waits for
    // this outcome; removed again below when the call fails.
    const pendingAt = markPendingSend("recovery", email, RESEND_COOLDOWN_SECONDS);
    try {
      const supabase = createClient();
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${origin}/${locale}/auth/reset-password`,
      });
      if (err) throw err;
      showSent({ kind: "sent" });
    } catch (e) {
      console.error("[forgot-password] resetPasswordForEmail failed:", e);
      // Every rate limit shows the same screen as a send: the project-wide
      // e-mail limit is reached only by registered addresses, so naming it
      // would say whether an address has an account (lib/auth-errors.ts).
      const outcome = forgotPasswordOutcome(mapAuthError(e));
      if (outcome.kind === "sent") {
        showSent(outcome);
        return;
      }
      clearPendingSend("recovery", email, pendingAt);
      setStatus("idle");
      setCooldown(0);
      setError(outcome.key === "invalidEmail" ? tErr("invalidEmail") : t("error_generic"));
    }
  }

  if (status === "sent") {
    return (
      <div className="card-border bg-card-glow p-8">
        <p className="font-mono text-meta uppercase tracking-label text-state-live">
          ✓
        </p>
        <h2 className="mt-3 font-display text-2xl font-bold tracking-tightest text-text-primary">
          {t("success_title")}
        </h2>
        <p className="mt-3 text-sm text-text-secondary">
          {t("success_body", { email: email.trim() })}
        </p>
        {cooldown > 0 ? (
          <p className="mt-2 text-xs text-text-muted" aria-live="polite">
            {tSignup("resend_wait", { seconds: cooldown })}
          </p>
        ) : (
          <button
            type="button"
            onClick={sendAgain}
            className="mt-3 block rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10"
            data-testid="forgot-password-send-again"
          >
            {tSignup("resend_label")}
          </button>
        )}
        <Link
          href="/auth/login"
          className="mt-4 inline-block text-sm text-brand-blue hover:text-brand-champagne"
        >
          {t("back_to_login")}
        </Link>
      </div>
    );
  }

  const disabled = status === "sending";

  return (
    /* `method="post"` — pre-hydration fallback only. See login-form.tsx: without
       it an early submit GETs the address into the URL. */
    <form onSubmit={onSubmit} method="post" className="flex flex-col gap-6" noValidate>
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {t("headline")}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-text-secondary">
          {t("subcopy")}
        </p>
      </header>

      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        {t("email_label")}
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={AUTH_INPUT_CLASS}
        />
      </label>

      {error && (
        <p className="text-xs text-state-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between">
        <Button type="submit" disabled={disabled}>
          {disabled ? t("sending") : t("submit_label")}
        </Button>
        <Link
          href="/auth/login"
          className="text-xs text-text-muted hover:text-text-secondary"
        >
          {t("back_to_login")}
        </Link>
      </div>
    </form>
  );
}
