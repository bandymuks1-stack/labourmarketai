"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useUrlQuery } from "@/lib/auth/use-url-query";
import { companyNeedPasswordLink } from "@/lib/staffing/company-need-auth-return";

import { AuthCarriedIntent } from "@/components/app/auth-carried-intent";
import { Button } from "@/components/ui/Button";
import { AuthLegalNotice } from "@/components/app/auth-legal-notice";
import { InAppBrowserNotice } from "@/components/app/in-app-browser-notice";
import {
  FacebookButton,
  GoogleButton,
  LinkedInButton,
} from "@/components/app/google-button";
import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { authErrorMessage, mapAuthError } from "@/lib/auth-errors";
import { bindWorkerIntakeDraft } from "@/lib/staffing/worker-intake-draft";
import { isWorkerProfileDoorNext } from "@/lib/marketing/worker-profile-door";
import { getSafeReturnPath } from "@/lib/auth/redirect";
import { buildEmailConfirmRedirectTo } from "@/lib/auth/email-confirm";
import { retryInvitationAcceptanceAtSignIn } from "@/lib/invitations/signup-accept-action";
import {
  needsOnboardingCheck,
  postLoginDestination,
} from "@/lib/auth/post-login-destination";
import { isVercelPreviewHost } from "@/lib/auth/oauth-trace";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";
import { pruneExpiredSends } from "@/lib/auth/mail-link-guard";

/** Map of callback-route `?error=…` codes to a translation key under
 *  `auth.errors.oauth.*`. Any code not listed here falls through to the
 *  generic copy. The codes themselves match what `/[locale]/auth/callback`
 *  sets. */
const OAUTH_ERROR_KEYS: Record<string, string> = {
  missing_code: "oauth.missing_code",
  exchange_failed: "oauth.exchange_failed",
  no_user: "oauth.no_user",
  callback: "oauth.callback",
  // The person pressed Cancel/Deny at the provider — a deliberate choice,
  // rendered as a NEUTRAL status, never as a system fault.
  cancelled: "oauth.cancelled",
  // E-mail confirmation outcomes (Train A slice 1, 2026-09-02): a dead /
  // already-used link (a fresh one can be requested right here), and a link
  // opened on a device that did not start the signup (the address IS
  // confirmed — sign in here).
  link_expired: "oauth.link_expired",
  confirmed_sign_in: "oauth.confirmed_sign_in",
  // A confirmation link that came back with nothing the server can read: a
  // re-sent link does that. The address is most likely confirmed — sign in,
  // or ask for a new link right here.
  confirm_link_opened: "oauth.confirm_link_opened",
  // The provider (or the auth server behind it) refused or failed: a retry
  // rarely changes that, so the copy names the ways that do work.
  provider_error: "oauth.provider_error",
};

/** Outcomes that are a person's own choice or a normal cross-device return,
 *  rendered as a neutral status line — never as a red system-fault alert. */
const NEUTRAL_OAUTH_OUTCOMES = new Set(["cancelled", "confirmed_sign_in", "confirm_link_opened"]);

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Login form. Social OAuth (shared same-tab buttons) + email/password
 *  (`signInWithPassword`). Magic link was removed in the M1 auth refactor.
 *  On success the session is set and we route to /dashboard — middleware
 *  bounces not-yet-onboarded users on to /onboarding.
 *
 *  `linkedinEnabled` / `facebookEnabled` come from the SERVER page component
 *  (lib/auth/enabled-providers.ts — the auth server's own `/settings`
 *  answer). Default FALSE = fail-closed: a provider button never renders
 *  unless the auth server confirmed it can complete the flow (§18 honesty —
 *  and never as a disabled/greyed decoration either). */
export function LoginForm({
  linkedinEnabled = false,
  facebookEnabled = false,
}: {
  linkedinEnabled?: boolean;
  facebookEnabled?: boolean;
} = {}) {
  const t = useTranslations("auth.login");
  const tSocial = useTranslations("auth.social");
  const tErr = useTranslations("auth.errors");
  const locale = useLocale();
  // Honour the `?next=…` the middleware sets when it bounces an
  // unauthenticated user from a protected route to login. Sanitised via
  // `getSafeReturnPath` so an open-redirect query can't survive.
  // Read with `useUrlQuery`, not `useSearchParams()`: the latter keeps this
  // whole form out of the server HTML (see lib/auth/use-url-query.ts).
  const { searchParams, ready: queryReady } = useUrlQuery();
  const nextParam = searchParams.get("next");
  const nextPath = getSafeReturnPath(nextParam, locale);
  const forgotHref = companyNeedPasswordLink("/auth/forgot-password", locale, searchParams.size === 1 ? nextParam : null);
  const oauthErrorCode = searchParams.get("error");
  const oauthTrace = searchParams.get("trace");
  // `reset-password` routes here with `?reset=1` after `updateUser` succeeded.
  // Nothing read it, so the one moment a person most needs confirmation — they
  // just typed a new password twice — showed them a bare login screen with no
  // sign it had worked. They cannot tell "saved" from "silently failed".
  const passwordWasReset = searchParams.get("reset") === "1";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"idle" | "signing" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  // True after a failed email/password attempt — the most common cause is a
  // Google-only account (no password), so we point the user back to Google.
  const [passwordFailed, setPasswordFailed] = useState(false);
  const [isPreviewHost, setIsPreviewHost] = useState(false);
  // "Confirm email" is ON in production: a password attempt before the link
  // was opened comes back `email_not_confirmed`. That, and a dead link from
  // the callback (`?error=link_expired`), both get a one-click "send a new
  // link" — a registration must never dead-end on a single e-mail.
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [resendState, setResendState] = useState<
    "idle" | "sending" | "sent" | "error"
  >("idle");
  const [resendError, setResendError] = useState<string | null>(null);
  // Sent-link records this browser kept (lib/auth/mail-link-guard.ts) whose
  // window is over go on every auth page, this one included.
  useEffect(() => pruneExpiredSends(), []);

  // The form is in the server HTML, so a person (or a password manager) can
  // fill it before React attaches. React keeps that text in the field but its
  // state is still "", and the re-render with the real query would write ""
  // back. Take what is already in the fields before that re-render.
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const typedEmail = emailRef.current?.value;
    if (typedEmail) setEmail(typedEmail);
    const typedPassword = passwordRef.current?.value;
    if (typedPassword) setPassword(typedPassword);
  }, []);

  // Detect Vercel preview host (e.g. labourmarketai-<sha>.vercel.app)
  // client-side only — the host is window-bound. Production
  // (`labourmarket.ai`) and the Vercel-managed prod alias
  // (`labourmarket-ai.vercel.app`) are NOT flagged.
  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsPreviewHost(isVercelPreviewHost(window.location.host));
    }
  }, []);

  // Surface the callback-route's `?error=…` so the user sees a precise
  // reason instead of a silent re-render. The trace id is exposed too —
  // it's not a secret and lets the user quote it back in a bug report.
  const oauthError = oauthErrorCode
    ? tErr(OAUTH_ERROR_KEYS[oauthErrorCode] ?? "oauth.unknown")
    : null;
  // A cancel — or "confirmed on another device, sign in here" — is not a
  // failure: neutral styling, `role="status"` (below).
  const oauthNeutral =
    oauthErrorCode !== null && NEUTRAL_OAUTH_OUTCOMES.has(oauthErrorCode);
  const offerResend =
    needsConfirmation || oauthErrorCode === "link_expired" || oauthErrorCode === "confirm_link_opened";

  async function resendConfirmation() {
    if (!queryReady) return;
    if (!isValidEmail(email)) {
      setResendError(t("error_email"));
      setResendState("error");
      return;
    }
    setResendState("sending");
    setResendError(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        options: {
          // Same return target as the signup form — the pending `next` (an
          // assistant's authorization, a deep link) rides along again.
          emailRedirectTo: buildEmailConfirmRedirectTo(
            window.location.origin,
            locale,
            nextParam ? nextPath : null,
          ),
        },
      });
      if (err) throw err;
      setResendState("sent");
    } catch (e) {
      console.error("[login] resend confirmation failed:", e);
      const info = mapAuthError(e);
      setResendError(authErrorMessage(tErr, info));
      setResendState("error");
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A replayed submit must use the same return target as the enabled controls.
    if (!queryReady) return;
    setError(null);
    setPasswordFailed(false);
    setNeedsConfirmation(false);
    if (!isValidEmail(email)) {
      setError(t("error_email"));
      return;
    }
    if (!password) {
      setError(t("error_password_required"));
      return;
    }
    // The intake draft, if this tab has one, is bound to this email only
    // (decision 0024; lib/staffing/worker-intake-draft.ts).
    if (nextParam && isWorkerProfileDoorNext(nextPath)) bindWorkerIntakeDraft(email);
    setStatus("signing");
    trackFunnel(FUNNEL_EVENTS.loginStarted, { surface: "password" });
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (err) throw err;
      // A destination is at stake (`?next=` — the landing sentence, an
      // invitation, a pending authorization): a person who has not finished
      // onboarding must reach the wizard WITH it, exactly as the OAuth /
      // e-mail-link callback already does. Without this read the dashboard
      // layout bounced to a bare /onboarding and the sentence was lost
      // (measured on production 2026-09-06). Own row under RLS; a failed
      // read falls back to today's navigation (lib/auth/post-login-destination).
      let onboardedAt: string | null | undefined;
      const userId = data.user?.id;
      if (needsOnboardingCheck(nextParam) && userId) {
        const { data: prof, error: profErr } = await supabase
          .from("profiles")
          .select("onboarded_at")
          .eq("id", userId)
          .maybeSingle();
        if (!profErr && prof) onboardedAt = prof.onboarded_at ?? null;
      }
      // The retry of a still-pending partner invitation (P1): same server
      // helper as the auth callback; best effort, never blocks the sign-in.
      if (onboardedAt !== null) {
        try {
          // A sign-in from an invitation link considers only that link.
          await retryInvitationAcceptanceAtSignIn({ locale, next: nextParam ? nextPath : null });
        } catch {
          // The next sign-in retries again.
        }
      }
      // `next` already includes the locale prefix (or got one from
      // `getSafeReturnPath`), so use the raw `window.location` navigation
      // route instead of the locale-aware Link.
      window.location.assign(
        postLoginDestination({ locale, nextParam, nextPath, onboardedAt }),
      );
    } catch (e) {
      console.error("[login] signInWithPassword failed:", e);
      setStatus("error");
      const info = mapAuthError(e);
      setError(authErrorMessage(tErr, info));
      if (info.key === "emailNotConfirmed") {
        // Not a wrong password and not a Google account: the person simply
        // has not opened the confirmation link yet. Offer a fresh one.
        setNeedsConfirmation(true);
        setResendState("idle");
        return;
      }
      // Password sign-in failed — surface the Google path. A Google-created
      // account has no password, so "invalid credentials" here usually means
      // "you signed up with Google", not "wrong password".
      setPasswordFailed(true);
    }
  }

  const signing = status === "signing";
  const actionsDisabled = !queryReady || signing;

  return (
    /* `method="post"` is the PRE-HYDRATION fallback, not a real endpoint.
       Without it a submit issued before React attaches `onSubmit` falls back to
       the browser default — a GET to this URL with every field as a query
       parameter — which put the password in the address bar, the history, the
       server access log and any Referer:
         /lt/auth/login?email=…&password=…
       Reproduced in a real browser on 2026-08-07. POST keeps the values in a
       request body that nothing here reads. */
    <form onSubmit={onSubmit} method="post" className="flex flex-col gap-5 sm:gap-6" noValidate>
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {t("headline")}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-text-secondary">
          {t("subcopy")}
        </p>
      </header>

      {/* Owner window 11 §21 — the sentence the visitor typed on the
          landing travels in `?next=`; this is where they can see that it did. */}
      <AuthCarriedIntent next={nextParam} />

      {passwordWasReset && (
        // Confirms the reset actually saved, in the place the reset flow
        // sends people. Carries no account information, so it is safe to
        // render from a query param alone.
        <div
          role="status"
          className="rounded-md border border-state-live/40 bg-state-live/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          data-testid="login-reset-success"
        >
          {t("reset_success")}
        </div>
      )}
      {oauthError && (
        // Surfaced when the callback redirected back here with `?error=…`.
        // The trace id (also a URL param) is shown so the user can quote
        // it in support. NEVER includes the auth code, tokens, or cookies.
        // A CANCEL at the provider is a deliberate choice, not a fault —
        // it renders as a neutral status line, not a red alert.
        <div
          role={oauthNeutral ? "status" : "alert"}
          className={
            oauthNeutral
              ? "rounded-md border border-ink-600/60 bg-ink-500/10 px-3 py-2 text-xs leading-relaxed text-text-secondary"
              : "rounded-md border border-state-danger/40 bg-state-danger/5 px-3 py-2 text-xs leading-relaxed text-state-danger"
          }
          data-testid="login-oauth-error"
        >
          <p>{oauthError}</p>
          {oauthTrace && (
            <p className="mt-1 font-mono text-meta text-text-muted">
              trace: {oauthTrace}
            </p>
          )}
        </div>
      )}
      {isPreviewHost && (
        // Honest framing for testers who land on a preview deployment.
        // The Vercel preview is gated by SSO BEFORE the page reaches
        // Supabase, and the Supabase project's Site URL + redirect
        // allowlist target the production origin, not per-deployment
        // preview URLs. So Google login WILL bounce back here from
        // Supabase even after the SSO gate. Surfacing this up-front
        // saves the tester from blaming the product.
        <div
          role="status"
          className="rounded-md border border-state-warning/30 bg-state-warning/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          data-testid="login-preview-notice"
        >
          {t("preview_host_notice")}
        </div>
      )}

      {/* One social group (UX friction batch 2026-10-28): the notice and the
          provider buttons sit tight together (gap-3) instead of each taking
          the form's gap-6, so the e-mail form and its one primary action
          move up on a phone. The notice still precedes every account-creating
          button in document order. */}
      <div className="flex flex-col gap-3" data-testid="auth-social-group">
        {/* The Google button on LOGIN also creates an account for a new Google
            identity, so the same pre-collection notice must appear here — the
            OAuth path may not bypass it. Email/password login below creates no
            account and needs no notice. */}
        <AuthLegalNotice variant="googleLogin" />
        <InAppBrowserNotice text={tSocial("inAppBrowser")} />

        {/* `context="signup"` because this button is ACCOUNT-CREATING for a new
            Google identity (see the notice above) — the press mirrors the signup
            form exactly: first-touch attribution + `registration_started`.
            A returning login is never mis-counted as a signup: the server
            records `signup_completed` once per account, when onboarding
            completes (lib/telemetry/signup-completed.ts).
            `registrationStep="login_page"` (2026-09-22) names THIS page on the
            event, so the admin funnel can keep the raw count and stop counting
            a returning user's login-page press as a registration conversion. */}
        <GoogleButton
          label={t("google_label")}
          redirectingLabel={t("google_redirecting")}
          errorLabel={t("error_generic")}
          disabled={actionsDisabled}
          nextPath={nextPath}
          context="signup"
          registrationStep="login_page"
        />

        {/* LinkedIn/Facebook render ONLY when the auth server reports the
            provider enabled — same account-creating same-tab flow as Google,
            so `context="signup"` for the same attribution reasons. */}
        {linkedinEnabled && (
          <LinkedInButton
            label={tSocial("continueWithLinkedIn")}
            redirectingLabel={t("google_redirecting")}
            errorLabel={t("error_generic")}
            disabled={actionsDisabled}
            nextPath={nextPath}
            context="signup"
            registrationStep="login_page"
          />
        )}
        {facebookEnabled && (
          <FacebookButton
            label={tSocial("continueWithFacebook")}
            redirectingLabel={t("google_redirecting")}
            errorLabel={t("error_generic")}
            disabled={actionsDisabled}
            nextPath={nextPath}
            context="signup"
            registrationStep="login_page"
          />
        )}
      </div>

      <div className="flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-ink-500" />
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("divider")}
        </span>
        <span className="h-px flex-1 bg-ink-500" />
      </div>

      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        {t("email_label")}
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          ref={emailRef}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (passwordFailed) setPasswordFailed(false);
          }}
          className={AUTH_INPUT_CLASS}
        />
      </label>

      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        <span className="flex items-center justify-between">
          {t("password_label")}
          {queryReady ? (
            <Link href={forgotHref} className="inline-flex min-h-11 items-center text-brand-blue hover:text-brand-champagne">
              {t("forgot_password")}
            </Link>
          ) : (
            <span role="link" aria-disabled="true" className="inline-flex min-h-11 items-center">{t("forgot_password")}</span>
          )}
        </span>
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          ref={passwordRef}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={AUTH_INPUT_CLASS}
        />
      </label>

      {error && (
        <p className="text-xs text-state-danger" role="alert">
          {error}
        </p>
      )}
      {offerResend && (
        // Unconfirmed address (password refused) or a dead link from the
        // callback: the way forward is a fresh confirmation mail, sent to the
        // address typed above. Uses the auth server's own resend (single
        // pending token per address, server-side rate limit) — no custom
        // mailer, no token handled here.
        <div
          className="flex flex-col gap-2 rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          data-testid="login-resend-confirmation"
        >
          {resendState === "sent" ? (
            <p role="status">{t("resend_sent", { email: email.trim() })}</p>
          ) : (
            <>
              <button
                type="button"
                onClick={resendConfirmation}
                disabled={!queryReady || resendState === "sending" || !isValidEmail(email)}
                className="self-start rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("resend_confirmation")}
              </button>
              {resendError && (
                <p className="text-state-danger" role="alert">
                  {resendError}
                </p>
              )}
            </>
          )}
        </div>
      )}
      {passwordFailed && (
        // The most common reason an email/password attempt fails for this
        // product is that the account was created with Google (no password).
        // Point the user back up to the Google button instead of leaving them
        // stuck on a password they never set.
        <p
          className="rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          role="status"
          data-testid="login-google-hint"
        >
          ↑ {t("google_hint")}
        </p>
      )}

      {/* One primary action: full width on a phone (the sign-in/sign-up
          link drops beneath it instead of squeezing it), inline from sm up. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button type="submit" className="w-full sm:w-auto" disabled={actionsDisabled} loading={signing}>
          {signing ? t("signing") : t("submit_label")}
        </Button>
        <span className="text-xs text-text-muted">
          {t("no_account")}{" "}
          {/* A bare signup URL would discard a pending invitation or request. */}
          {queryReady ? (
            <Link
              href={nextParam ? `/auth/signup?next=${encodeURIComponent(nextPath)}` : "/auth/signup"}
              className="text-brand-blue underline underline-offset-2 hover:text-brand-champagne"
              data-testid="login-signup-link"
            >
              {t("signup_link")}
            </Link>
          ) : (
            <span role="link" aria-disabled="true">{t("signup_link")}</span>
          )}
        </span>
      </div>

      {/* Prominent, mobile-clear password recovery — the inline link above is
          easy to miss on a phone. No old password is needed; a reset link is
          emailed. */}
      <div
        className="flex flex-col items-center gap-1 border-t border-ink-600/60 pt-4 text-center"
        data-testid="login-recover"
      >
        {queryReady ? (
          <Link
            href={forgotHref}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-blue hover:text-brand-champagne"
            data-testid="login-recover-link"
          >
            {t("reset_password_cta")}
          </Link>
        ) : (
          <span role="link" aria-disabled="true" className="inline-flex min-h-11 items-center text-sm font-semibold">
            {t("reset_password_cta")}
          </span>
        )}
        <p className="text-meta leading-relaxed text-text-muted">
          {t("reset_password_help")}
        </p>
      </div>
    </form>
  );
}
