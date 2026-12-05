"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { authErrorMessage, mapAuthError } from "@/lib/auth-errors";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";

import { MIN_PASSWORD, PASSWORD_PROBLEM_KEY, passwordRuleProblem } from "@/lib/auth/password-rules";
import { forgetSend } from "@/lib/auth/mail-link-guard";

/** Reset-password screen reached from the recovery email link. The link
 *  carries a PKCE `?code=` which we exchange for a (recovery) session, then
 *  let the user set a new password via `updateUser`. On success → login.
 *
 *  Note: PKCE requires the link be opened in the same browser that requested
 *  the reset (the code verifier lives there). If no session can be
 *  established we show an "invalid/expired link" state. */
export function ResetPasswordForm() {
  const t = useTranslations("auth.resetPassword");
  const tErr = useTranslations("auth.errors");
  // The rule and its words are the sign-up form's own (lib/auth/password-rules).
  const tRules = useTranslations("auth.signup");
  const router = useRouter();
  const [ready, setReady] = useState<"checking" | "ok" | "invalid">(
    "checking",
  );
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    (async () => {
      const code = new URLSearchParams(window.location.search).get("code");
      if (code) {
        // May fail if the client auto-detected and already exchanged it —
        // that's fine, getSession below is the source of truth.
        await supabase.auth.exchangeCodeForSession(code).catch(() => {});
      }
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!active) return;
      // A link that did not work here leaves this browser's sent-link records
      // alone: the page does not know which address it was for, and another
      // address's live link may still need its record. An explicit "send
      // again" on the forgot-password screen already handles a retry.
      setReady(session ? "ok" : "invalid");
    })();
    return () => {
      active = false;
    };
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const problem = passwordRuleProblem(password);
    if (problem) {
      setError(tRules(PASSWORD_PROBLEM_KEY[problem], { min: MIN_PASSWORD }));
      return;
    }
    if (password !== confirm) {
      setError(t("error_password_mismatch"));
      return;
    }
    setStatus("saving");
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.auth.updateUser({ password });
      if (err) throw err;
      // The recovery is finished: drop this browser's sent-link record for
      // this account's address only.
      if (data.user?.email) forgetSend("recovery", data.user.email);
      router.replace("/auth/login?reset=1");
    } catch (e) {
      console.error("[reset-password] updateUser failed:", e);
      setStatus("idle");
      const info = mapAuthError(e);
      setError(info.key === "generic" ? t("error_generic") : authErrorMessage(tErr, info));
    }
  }


  if (ready === "checking") {
    return (
      <p className="text-sm text-text-secondary" role="status">
        {t("checking")}
      </p>
    );
  }

  if (ready === "invalid") {
    return (
      <div className="card-border p-8">
        <h2 className="font-display text-2xl font-bold tracking-tightest text-text-primary">
          {t("invalid_title")}
        </h2>
        <p className="mt-3 text-sm text-text-secondary">{t("invalid_body")}</p>
        <Link
          href="/auth/forgot-password"
          className="mt-4 inline-block text-sm text-brand-blue hover:text-brand-champagne"
        >
          {t("request_new")}
        </Link>
      </div>
    );
  }

  const disabled = status === "saving";

  return (
    /* `method="post"` — pre-hydration fallback only. See login-form.tsx: without
       it an early submit GETs the new password into the URL. */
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
        {t("password_label")}
        <input
          type="password"
          name="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby="reset-password-help"
          className={AUTH_INPUT_CLASS}
        />
        <span id="reset-password-help" className="text-text-muted">
          {tRules("password_help")}
        </span>
      </label>

      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        {t("confirm_password_label")}
        <input
          type="password"
          name="confirm_password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={AUTH_INPUT_CLASS}
        />
      </label>

      {error && (
        <p className="text-xs text-state-danger" role="alert">
          {error}
        </p>
      )}

      <Button type="submit" disabled={disabled}>
        {disabled ? t("saving") : t("submit_label")}
      </Button>
    </form>
  );
}
