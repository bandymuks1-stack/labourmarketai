"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { forgotPasswordOutcome, mapAuthError } from "@/lib/auth-errors";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/auth/email-confirm";
import { ResendWaitAnnouncer } from "@/components/app/resend-wait-announcer";
import {
  claimRecentSend,
  clearPendingSend,
  rememberSend,
  shouldRememberRecovery,
} from "@/lib/auth/mail-link-guard";

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Forgot-password request. Sends a Supabase recovery email whose link lands
 *  on /[locale]/auth/reset-password. We always show the same confirmation
 *  (even if the email isn't registered) so we don't leak account existence. */
export function ForgotPasswordForm({
  expiredNotice = null,
  backHref = "/auth/login",
}: {
  /** Shown when an expired reset link brought the person here. */
  expiredNotice?: string | null;
  backHref?: string;
} = {}) {
  const t = useTranslations("auth.forgotPassword");
  const tErr = useTranslations("auth.errors");
  // The same "request another link in N s" line the signup screen shows.
  const tSignup = useTranslations("auth.signup");
  const locale = useLocale();
  const [email, setEmail] = useState("");
  // The address the sent screen is about: captured at submit, so "send
  // again" goes to exactly the address the first link went to.
  const [sentTo, setSentTo] = useState("");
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
  // Aborted when the form unmounts: a submit still waiting on another tab's
  // request then makes no auth call for a form that is gone.
  const lifeRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life;
    return () => life.abort();
  }, []);

  /** Every "sent" screen remembers the send identically, so the next submit
   *  behaves the same whether or not the address has an account. */
  function showSent(address: string, outcome: { kind: "sent" }) {
    if (shouldRememberRecovery(outcome)) rememberSend("recovery", address, RESEND_COOLDOWN_SECONDS);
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
    const address = email.trim();
    setSentTo(address);
    setStatus("sending");
    // A link for this address was sent from this browser moments ago: asking
    // again would replace the verifier that link needs here
    // (lib/auth/mail-link-guard.ts). Another tab's request still in flight is
    // not a send: wait for its outcome, and send our own if it failed. An
    // earlier request that never reported back (a reload aborted it) may have
    // mailed a link: the sent screen offers "send again" instead of sending.
    // The check and the pending mark are one step across tabs
    // (`claimRecentSend`, under Web Locks where the browser has them).
    const recent = await claimRecentSend("recovery", address, RESEND_COOLDOWN_SECONDS, {
      signal: lifeRef.current?.signal,
    });
    if (recent.kind === "aborted") return;
    if (recent.kind === "sent" || recent.kind === "unresolved") {
      setCooldown(recent.kind === "sent" ? recent.secondsLeft : 0);
      setStatus("sent");
      return;
    }
    if (recent.kind !== "claimed") return;
    await send(address, recent.pendingAt);
  }

  /** "Send again" on the sent screen, offered only once the wait is over: the
   *  person asked for a new link explicitly (the first may have been opened on
   *  another device). It goes to the address the screen is about. Only a send
   *  another tab made in the meantime holds it back: its link would lose the
   *  verifier it needs, so that tab's wait is shown instead. */
  async function sendAgain() {
    const address = sentTo;
    setStatus("sending");
    const recent = await claimRecentSend("recovery", address, RESEND_COOLDOWN_SECONDS, {
      signal: lifeRef.current?.signal,
      claimUnresolved: true,
    });
    if (recent.kind === "aborted") return;
    if (recent.kind === "sent") {
      setCooldown(recent.secondsLeft);
      setStatus("sent");
      return;
    }
    if (recent.kind !== "claimed") return;
    await send(address, recent.pendingAt);
  }

  /** The request itself, once `claimRecentSend` claimed the address. Its
   *  pending record was written BEFORE the call (a submit in another tab
   *  meanwhile waits for this outcome; removed below when the call fails),
   *  and the records of other addresses, whose links this request makes
   *  unusable here (one verifier per browser), were dropped. */
  async function send(address: string, pendingAt: number | null) {
    try {
      const supabase = createClient();
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const { error: err } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: `${origin}/${locale}/auth/reset-password`,
      });
      if (err) throw err;
      showSent(address, { kind: "sent" });
    } catch (e) {
      console.error("[forgot-password] resetPasswordForEmail failed:", e);
      // Every rate limit shows the same screen as a send: the project-wide
      // e-mail limit is reached only by registered addresses, so naming it
      // would say whether an address has an account (lib/auth-errors.ts).
      const outcome = forgotPasswordOutcome(mapAuthError(e));
      if (outcome.kind === "sent") {
        showSent(address, outcome);
        return;
      }
      clearPendingSend("recovery", address, pendingAt);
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
          {t("success_body", { email: sentTo })}
        </p>
        <ResendWaitAnnouncer
          cooldown={cooldown}
          waitText={(seconds) => tSignup("resend_wait", { seconds })}
        />
        {cooldown > 0 ? (
          <p className="mt-2 text-xs text-text-muted" aria-hidden="true">
            {tSignup("resend_wait", { seconds: cooldown })}
          </p>
        ) : (
          <button
            type="button"
            onClick={sendAgain}
            className="mt-3 block min-h-11 rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10"
            data-testid="forgot-password-send-again"
          >
            {tSignup("resend_label")}
          </button>
        )}
        <Link
          href="/auth/login"
          className="mt-4 inline-flex min-h-11 items-center text-sm text-brand-blue underline underline-offset-2 hover:text-brand-champagne"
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
        {expiredNotice && (
          <p className="mt-3 text-sm text-state-danger" role="status">
            {expiredNotice}
          </p>
        )}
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

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Button type="submit" disabled={disabled}>
          {disabled ? t("sending") : t("submit_label")}
        </Button>
        <Link
          href={status === "idle" && !sentTo && !error ? backHref : "/auth/login"}
          className="inline-flex min-h-11 items-center text-xs text-brand-blue underline underline-offset-2 hover:text-brand-champagne"
        >
          {t("back_to_login")}
        </Link>
      </div>
    </form>
  );
}
