"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";

import { AuthCarriedIntent } from "@/components/app/auth-carried-intent";
import { Button } from "@/components/ui/Button";
import { AuthLegalNotice } from "@/components/app/auth-legal-notice";
import { InAppBrowserNotice } from "@/components/app/in-app-browser-notice";
import {
  FacebookButton,
  GoogleButton,
  LinkedInButton,
} from "@/components/app/google-button";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { authErrorMessage, mapAuthError, signupThrottleOutcome } from "@/lib/auth-errors";
import {
  resendAddressedInviteConfirmationAction,
  signUpAddressedInviteAction,
} from "@/lib/invitations/signup-accept-action";
import { REVIEW_NOTICE_VERSION } from "@/lib/operations/auto-review-model";
import { StaffReviewNotice } from "@/components/app/staff-review-notice";
import { bindWorkerIntakeDraft } from "@/lib/staffing/worker-intake-draft";
import { isWorkerProfileDoorNext } from "@/lib/marketing/worker-profile-door";
import { getSafeReturnPath } from "@/lib/auth/redirect";
import {
  RESEND_COOLDOWN_SECONDS,
  buildEmailConfirmRedirectTo,
} from "@/lib/auth/email-confirm";
import { cn } from "@/lib/utils";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { trackFunnel } from "@/lib/telemetry/task";
import {
  captureFirstTouchAttribution,
  getFirstTouchAttribution,
} from "@/lib/telemetry/attribution";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";
import { ResendWaitAnnouncer } from "@/components/app/resend-wait-announcer";

import { MIN_PASSWORD, PASSWORD_PROBLEM_KEY, passwordRuleProblem } from "@/lib/auth/password-rules";
import { useTypedEarly } from "@/lib/auth/use-typed-early";
import {
  claimRecentSend,
  clearPendingSend,
  rememberSend,
  retryBySignUpStep,
  shouldRememberSend,
  signUpOutcome,
  signupGuardAddress,
} from "@/lib/auth/mail-link-guard";

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Signup form. Social OAuth (shared same-tab buttons) + email/password/
 *  confirm (`signUp`). Role is no longer picked here — it moves to
 *  /onboarding. CURRENT PRODUCTION FLOW (verified 2026-10-21 from auth.users):
 *  Supabase "Confirm email" is ON (since 2026-09-02), so `signUp` returns NO
 *  session, the form shows the `check_email` state, and the mailed link
 *  finishes the signup through the auth callback. That is the normal path for
 *  every email signup today, not a fallback. The session branch below is what
 *  the local stack (Confirm email OFF) takes.
 *
 *  PREPARED, NOT EXECUTED: the frictionless flow (owner requirement
 *  WORKER_REGISTRATION_FRICTION_REMOVAL; docs/runbooks/frictionless-invite-cutover-v1.md,
 *  docs/human-gates/worker-registration-friction-gate.md, state
 *  AWAITING_OWNER_APPLY) would flip "Confirm email" OFF so signUp returns a live
 *  session and routes straight to /onboarding. That session would prove nothing
 *  about the mailbox: the SEPARATE verified-email state (migration
 *  20261003151000) gates only trust-sensitive actions and is requested
 *  progressively where they happen (see lib/auth/email-verification.ts). After
 *  that flip the `check_email` branch remains the rollback path. Magic link was
 *  removed in M1.
 *
 *  `linkedinEnabled` / `facebookEnabled` come from the SERVER page component
 *  (lib/auth/enabled-providers.ts). Default FALSE = fail-closed: a provider
 *  button never renders unless the auth server confirmed it can complete the
 *  flow (§18 honesty — and never as a disabled/greyed decoration either). */
export function SignupForm({
  linkedinEnabled = false,
  facebookEnabled = false,
  invitation,
  inviteLines,
}: {
  linkedinEnabled?: boolean;
  facebookEnabled?: boolean;
  /** An ADDRESSED invitation resolved server-side from `?next=`: the form shows
   *  only the MASKED address (locked); the full address never reaches the
   *  browser. A server action signs up with it (the e-mail binding still
   *  compares the session to exactly that address), no confirm-password field
   *  is asked, and the canonical acceptance continues once the session exists. */
  /** Who invited the person, to which organization, and what happens next —
   *  already localized on the server from the invitation's own preview. Shown
   *  in place of the generic sub-copy (owner P0 2026-11-22). */
  inviteLines?: readonly string[];
  invitation?: {
    token: string;
    maskedEmail: string;
    /** The review sentence, already localized, when accepting this invitation
     *  makes the person an employee of a named organization (owner decision 1).
     *  Signing up here also accepts, so the person reads it HERE. */
    reviewNoticeText?: string | null;
  };
} = {}) {
  const t = useTranslations("auth.signup");
  const tSocial = useTranslations("auth.social");
  const tErr = useTranslations("auth.errors");
  const locale = useLocale();
  const router = useRouter();
  // Honour the `?next=…` the middleware sets when it bounces an
  // unauthenticated user from a protected route to login → signup.
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next");
  const nextPath = getSafeReturnPath(nextParam, locale);
  const [email, setEmail] = useState(invitation?.maskedEmail ?? "");
  // The address the request went to, captured at submit: the check-your-email
  // screen, the sent-link guard and "send again" use it, never the field's
  // later value.
  const [sentTo, setSentTo] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<
    "idle" | "signing" | "error" | "check_email"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  // Which field a CLIENT-side validation error belongs to: that input is
  // marked invalid, points at the message and takes focus, so a phone user
  // lands on the field to fix instead of hunting for it (P0-1 2026-11-03).
  const [errorField, setErrorField] = useState<"email" | "password" | "confirm" | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  // Filled in before React attached: kept, as on the sign-in form.
  useTypedEarly([emailRef, setEmail], [passwordRef, setPassword], [confirmRef, setConfirm]);
  // The message renders directly under its field; server errors keep the
  // alert above the action.
  const fieldMessage = (field: "email" | "password" | "confirm") =>
    error && errorField === field ? (
      <span id="signup-error" role="alert" className="text-xs text-state-danger">
        {error}
      </span>
    ) : null;
  function fieldError(field: "email" | "password" | "confirm", message: string) {
    setError(message);
    setErrorField(field);
    ({ email: emailRef, password: passwordRef, confirm: confirmRef })[field].current?.focus();
  }
  // When a returning user lands on /signup by mistake, Supabase returns
  // `user_already_exists`. We surface a one-click "Login instead" CTA
  // next to the error so they aren't stuck reading body text.
  const [errorKind, setErrorKind] = useState<"generic" | "alreadyRegistered" | "throttled">(
    "generic",
  );
  // The normal production state today: Supabase withholds the session while
  // "Confirm email" is ON (production since 2026-09-02; the frictionless flip
  // is prepared, not executed). The check-your-email
  // state offers ONE way forward when the mail is slow or lost: a resend,
  // throttled to the auth server's own per-address limit so the button never
  // offers what the server would refuse.
  const [resendState, setResendState] = useState<
    "idle" | "sending" | "sent" | "error"
  >("idle");
  const [resendError, setResendError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);
  // An earlier request for this address never reported back (a reload or a
  // closed tab aborted it): a link may or may not have been mailed, so nothing
  // is sent on the person's behalf. The check-your-email screen offers "send
  // again", which then repeats the signUp itself (a resend would reach no one
  // if that request never created the account).
  const [retryBySignUp, setRetryBySignUp] = useState(false);
  // Aborted when the form unmounts: a submit still waiting on another tab's
  // request then makes no auth call for a form that is gone.
  const lifeRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life;
    return () => life.abort();
  }, []);

  /** The return target for BOTH the first mail and a resend: our callback
   *  with the e-mail-flow marker and, when the signup was reached with a
   *  destination (an assistant's pending authorization, a deep link), that
   *  destination as `next` — so it survives the round trip through the inbox. */
  function emailRedirectTo(): string {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return buildEmailConfirmRedirectTo(
      origin,
      locale,
      nextParam ? nextPath : null,
    );
  }

  /** Which address the sent-link guard keys on: the submitted one, or for an
   *  addressed invitation (whose address the browser never holds) its token,
   *  together with the return path the link carries, so a link for another
   *  destination (an assistant's authorization) is not held back by this one. */
  function mailAddress(address: string): string {
    return signupGuardAddress(invitation ? `invite:${invitation.token}` : address, nextParam ? nextPath : null);
  }

  // ONE signUp at a time, on every path (the form's submit and "send again").
  // `disabled` follows a re-render, so a double tap or a double Enter could
  // start a second signUp before it applied; the second came back "too many
  // attempts" and replaced the check-your-email screen of the first, which had
  // worked. `sendSignUp` holds it for its own request; a caller holds it while
  // it waits on the sent-link guard before that.
  const submittingRef = useRef(false);

  async function resendConfirmation() {
    if (cooldown > 0 || resendState === "sending") return;
    const address = sentTo;
    if (retryBySignUp) {
      // "Send again" repeats the signUp: the same guard as a submit first, so
      // a link another tab (or the earlier request) mailed meanwhile is not
      // replaced. See `retryBySignUpStep` for why `unresolved` sends here.
      if (submittingRef.current) return;
      submittingRef.current = true;
      setResendState("sending");
      setResendError(null);
      const recent = await claimRecentSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS, {
        signal: lifeRef.current?.signal,
        claimUnresolved: true,
      });
      const step = recent.kind === "claimed" ? "send" : retryBySignUpStep(recent);
      // Released and taken again by `sendSignUp` with no await in between.
      submittingRef.current = false;
      if (step === "stop") return;
      setResendState("idle");
      if (step === "show_wait" && recent.kind === "sent") {
        // Keep `retryBySignUp`: once the wait is over, "send again" still
        // repeats the signUp.
        setCooldown(recent.secondsLeft);
        return;
      }
      if (recent.kind !== "claimed") return;
      setRetryBySignUp(false);
      await sendSignUp(address, recent.pendingAt);
      return;
    }
    setResendState("sending");
    setResendError(null);
    // Another tab mailed this address moments ago: show its wait instead of
    // replacing the verifier its link needs. Anything else is the person's
    // explicit choice to send again.
    // The check and the pending mark are one step across tabs; the claim also
    // drops other addresses' records, whose links this request makes unusable
    // here (`claimRecentSend`).
    const recent = await claimRecentSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS, {
      signal: lifeRef.current?.signal,
      claimUnresolved: true,
    });
    if (recent.kind === "aborted") return;
    if (recent.kind === "sent") {
      setResendState("idle");
      setCooldown(recent.secondsLeft);
      return;
    }
    if (recent.kind !== "claimed") return;
    // Pending BEFORE the call (another tab waits for its outcome); removed on
    // failure. An addressed invitation is keyed by its token.
    const resendPendingAt = recent.pendingAt;
    try {
      if (invitation) {
        // The form holds only the masked address; the server resolves the
        // invited one from the token (a browser resend to "x***@…" reached nobody).
        const res = await resendAddressedInviteConfirmationAction({
          token: invitation.token,
          emailRedirectTo: emailRedirectTo(),
        });
        if (res.status === "error") throw { code: res.code, message: res.message, status: res.httpStatus };
        if (res.status === "unavailable") {
          clearPendingSend("signup", mailAddress(address), resendPendingAt);
          window.location.assign(`/${locale}/auth/signup`);
          return;
        }
      } else {
        const supabase = createClient();
        const { error: err } = await supabase.auth.resend({
          type: "signup",
          email: address,
          options: { emailRedirectTo: emailRedirectTo() },
        });
        if (err) throw err;
      }
      rememberSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS);
      setResendState("sent");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (e) {
      console.error("[signup] resend confirmation failed:", e);
      const info = mapAuthError(e);
      if (info.key === "rateLimited" && info.retryAfterSeconds) {
        // The per-address throttle: a mail went to this address moments ago.
        // That is the wait, not a failure: the pending record becomes a sent
        // one with exactly that wait, so a reload does not ask again.
        rememberSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS, info.retryAfterSeconds);
        setResendState("idle");
        setCooldown(info.retryAfterSeconds);
        return;
      }
      clearPendingSend("signup", mailAddress(address), resendPendingAt);
      setResendError(authErrorMessage(tErr, info));
      setResendState("error");
      if (info.key === "rateLimited") setCooldown(RESEND_COOLDOWN_SECONDS);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    setErrorField(null);
    if (!invitation && !isValidEmail(email)) {
      fieldError("email", t("error_email"));
      return;
    }
    const passwordProblem = passwordRuleProblem(password);
    if (passwordProblem) {
      fieldError("password", t(PASSWORD_PROBLEM_KEY[passwordProblem], { min: MIN_PASSWORD }));
      return;
    }
    if (!invitation && password !== confirm) {
      fieldError("confirm", t("error_password_mismatch"));
      return;
    }
    // The intake draft, if this tab has one, is bound to this email only
    // (decision 0024; lib/staffing/worker-intake-draft.ts).
    if (!invitation && nextParam && isWorkerProfileDoorNext(nextPath)) bindWorkerIntakeDraft(email);
    submittingRef.current = true;
    const address = email.trim();
    setSentTo(address);
    // This browser was mailed a link for this address moments ago (a reload,
    // the back button, a second tab): a new request would replace the
    // verifier that link needs here (lib/auth/mail-link-guard.ts). Show the
    // sent screen with the wait. Another tab's request still in flight is not
    // a send: this one shows "sending" and waits for its outcome, then sends
    // its own request if that one failed. The same for an addressed
    // invitation, keyed by its token. The check and the pending mark are one
    // step across tabs (Web Locks where the browser has them), and the claim
    // drops other addresses' signup records: this request replaces the one
    // verifier the browser keeps, so their links no longer work here.
    const recent = await claimRecentSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS, {
      onWaiting: () => setStatus("signing"),
      signal: lifeRef.current?.signal,
    });
    if (recent.kind === "aborted") {
      submittingRef.current = false;
      return;
    }
    if (recent.kind === "sent" || recent.kind === "unresolved") {
      // `unresolved`: the earlier request may have mailed a link; the person
      // chooses whether to send again (the screen's own control).
      submittingRef.current = false;
      setRetryBySignUp(recent.kind === "unresolved");
      setStatus("check_email");
      setCooldown(recent.kind === "sent" ? recent.secondsLeft : 0);
      return;
    }
    // Released and taken again by `sendSignUp` with no await in between.
    submittingRef.current = false;
    if (recent.kind !== "claimed") return;
    await sendSignUp(address, recent.pendingAt);
  }

  /** The signUp request itself (an addressed invitation through its server
   *  action), after the sent-link guard let it through or the person chose
   *  "send again" for a request that never reported back. */
  async function sendSignUp(address: string, pendingAt: number | null) {
    if (submittingRef.current) {
      clearPendingSend("signup", mailAddress(address), pendingAt);
      return;
    }
    submittingRef.current = true;
    try {
      await sendSignUpRequest(address, pendingAt);
    } finally {
      submittingRef.current = false;
    }
  }

  /** `pendingAt`: the pending record `claimRecentSend` wrote BEFORE the call,
   *  so a submit in another tab meanwhile waits for this outcome; removed
   *  below when no link was mailed. */
  async function sendSignUpRequest(address: string, pendingAt: number | null) {
    setStatus("signing");
    // Registration-started conversion signal (Pre-Advertising Launch
    // Readiness v1) with first-touch campaign attribution. Fires only after
    // client validation passes, so it maps to a genuine signup attempt.
    // Idempotent capture handles a direct ad landing on /auth/signup.
    captureFirstTouchAttribution();
    trackFunnel(FUNNEL_EVENTS.registrationStarted, {
      surface: "email",
      // The bounded page step (2026-09-22): the admin funnel counts a
      // registration CONVERSION only for `signup_page`, because the login
      // page's OAuth buttons emit the same event for returning users.
      step: "signup_page",
      ...getFirstTouchAttribution(),
    });
    try {
      if (invitation) {
        const res = await signUpAddressedInviteAction({
          token: invitation.token,
          password,
          locale,
          emailRedirectTo: emailRedirectTo(),
          metadata: { ...getFirstTouchAttribution() },
          // Only when the sentence was on screen (rendered below).
          reviewNotice: invitation.reviewNoticeText ? REVIEW_NOTICE_VERSION : null,
        });
        if (res.status === "error") {
          throw { code: res.code, message: res.message, status: res.httpStatus };
        }
        if (res.status === "unavailable") {
          // Used / expired / revoked since the page rendered: reload as an
          // ordinary signup (nothing is prefilled for an unusable invitation).
          clearPendingSend("signup", mailAddress(address), pendingAt);
          window.location.assign(`/${locale}/auth/signup`);
          return;
        }
        if (res.status === "check_email") {
          rememberSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS);
          setStatus("check_email");
          setCooldown(RESEND_COOLDOWN_SECONDS);
          return;
        }
        clearPendingSend("signup", mailAddress(address), pendingAt);
        // One full navigation lands the person on the profile step (the
        // acceptance revalidates; a soft router.replace would be superseded).
        window.location.assign(
          `/${locale}${nextParam ? `/onboarding?next=${encodeURIComponent(nextPath)}` : "/onboarding"}`,
        );
        return;
      }
      const supabase = createClient();
      const { data, error: err } = await supabase.auth.signUp({
        email: address,
        password,
        options: {
          // Production requires e-mail confirmation: the link returns to our
          // callback with the flow marker and the pending `next` (see
          // lib/auth/email-confirm.ts for the cross-device + resume rules).
          emailRedirectTo: emailRedirectTo(),
          // Durable first-touch attribution (social-acquisition readiness
          // v1): localStorage lives on ONE device/browser only, so the
          // bounded first-touch fields also ride the signup into
          // auth.users.raw_user_meta_data — no schema change, no cookie.
          // Every value passed here has already been through the attribution
          // sanitizer (control chars stripped, angle brackets removed,
          // 120-char cap); when nothing was captured the spread adds nothing.
          data: { locale, ...getFirstTouchAttribution() },
        },
      });
      if (err) throw err;
      // With "Confirm email" ON, an address that already has an account gets
      // NO error either: Supabase returns a user with an empty identities
      // list and sends nothing. Treat it as "already registered" so the
      // person sees the sign-in door instead of waiting for a mail that never
      // comes.
      const outcome = signUpOutcome(data, err);
      if (outcome === "already_registered") {
        throw { code: "user_already_exists", message: "", status: undefined };
      }
      // "Confirm email" ON (production since 2026-09-02): signUp returns NO
      // session and no error. Show the explicit "check your email" state —
      // the callback finishes the signup when the link is opened. Without
      // this branch the form would redirect to /onboarding, which bounces an
      // unauthenticated user back to /login with no message.
      if (!data.session) {
        // Remembered only when a link was mailed (lib/auth/mail-link-guard.ts).
        if (shouldRememberSend(outcome)) rememberSend("signup", mailAddress(address), RESEND_COOLDOWN_SECONDS);
        else clearPendingSend("signup", mailAddress(address), pendingAt);
        setStatus("check_email");
        setCooldown(RESEND_COOLDOWN_SECONDS);
        return;
      }
      clearPendingSend("signup", mailAddress(address), pendingAt);
      // Confirm email OFF (local stack) → session is live. Land on the
      // unified onboarding, propagating `next` so onboarding completion can
      // fall back to the user's original destination. `signup_completed` is
      // recorded by the server when onboarding completes
      // (lib/telemetry/signup-completed.ts), never from this browser.
      const onboardingPath = nextParam
        ? `/onboarding?next=${encodeURIComponent(nextPath)}`
        : "/onboarding";
      router.replace(onboardingPath);
    } catch (e) {
      console.error("[signup] signUp failed:", e);
      const info = mapAuthError(e);
      // The auth server throttles PER ADDRESS only after it mailed this
      // address under a minute ago. That mail may carry ANOTHER return path
      // (a plain signup before an assistant's authorization, or another
      // browser), so nothing was sent for THIS one: no record is kept for it
      // and no "sent" screen is shown. The form says a link went out moments
      // ago, with the server's wait.
      const throttled = signupThrottleOutcome(info);
      if (throttled) {
        clearPendingSend("signup", mailAddress(address), pendingAt);
        setStatus("error");
        setError(t("throttled_body"));
        setErrorKind(throttled.kind);
        setCooldown(throttled.cooldownSeconds);
        return;
      }
      clearPendingSend("signup", mailAddress(address), pendingAt);
      setStatus("error");
      setError(authErrorMessage(tErr, info));
      setErrorKind(
        info.key === "userAlreadyRegistered" ? "alreadyRegistered" : "generic",
      );
    }
  }

  const disabled = status === "signing";
  const passwordOk = passwordRuleProblem(password) === null;

  // Confirm-email state: signUp returned no session (Supabase "Confirm email"
  // is ON). Tell the user to verify instead of silently bouncing to login.
  if (status === "check_email") {
    return (
      <div className="flex flex-col gap-4" role="status" data-testid="signup-check-email">
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {t("check_email_title")}
        </h1>
        <p className="text-sm leading-relaxed text-text-secondary">
          {retryBySignUp
            ? t("check_email_body_unresolved")
            : t("check_email_body", { email: sentTo })}
        </p>
        <div className="flex flex-col gap-2 text-xs text-text-secondary">
          {resendState === "sent" && (
            <p role="status" data-testid="signup-resend-sent">
              {t("resend_sent")}
            </p>
          )}
          {resendError && (
            <p className="text-state-danger" role="alert">
              {resendError}
            </p>
          )}
          <ResendWaitAnnouncer
            cooldown={cooldown}
            waitText={(seconds) => t("resend_wait", { seconds })}
          />
          {cooldown > 0 ? (
            <p aria-hidden="true" className="text-text-muted" data-testid="signup-resend-wait">
              {t("resend_wait", { seconds: cooldown })}
            </p>
          ) : (
            <button
              type="button"
              onClick={resendConfirmation}
              disabled={resendState === "sending"}
              className="min-h-11 self-start rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10 disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="signup-resend"
            >
              {t("resend_label")}
            </button>
          )}
        </div>
        <Link
          href={
            nextParam
              ? `/auth/login?next=${encodeURIComponent(nextPath)}`
              : "/auth/login"
          }
          className="inline-flex min-h-11 items-center text-sm text-brand-blue hover:text-brand-champagne"
        >
          {t("login_link")} →
        </Link>
      </div>
    );
  }

  return (
    /* `method="post"` — pre-hydration fallback only. See login-form.tsx: without
       it an early submit GETs the password into the URL. */
    <form onSubmit={onSubmit} method="post" className="flex flex-col gap-3 sm:gap-6" noValidate>
      <header>
        <h1 className="font-display text-2xl font-bold tracking-tightest text-text-primary sm:text-3xl">
          {t("headline")}
        </h1>
        {inviteLines && inviteLines.length > 0 ? (
          <div className="mt-2 flex flex-col gap-1 text-sm leading-relaxed text-text-secondary sm:mt-3" data-testid="signup-invite-context">
            {inviteLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-text-secondary sm:mt-3">
            {t("subcopy")}
          </p>
        )}
      </header>

      {/* Owner window 11 §21 — the sentence the visitor typed on the
          landing travels in `?next=`; this is where they can see that it did. */}
      <AuthCarriedIntent next={nextParam} />

      {/* One social group (UX friction batch 2026-10-28): the notice and the
          provider buttons sit tight together (gap-3) instead of each taking
          the form's gap-6, so the e-mail form and its one primary action
          move up on a phone. The notice still precedes every account-creating
          button in document order. */}
      <div className="flex flex-col gap-2 sm:gap-3" data-testid="auth-social-group">
        {/* GDPR Art. 13 first-layer notice, rendered ONCE and before the first
            account-creating control (the Google path collects account data
            too); the e-mail form below is read past it in document order. A
            second copy above the submit used to render — a real person read the
            same paragraph twice on one short form (window 6 walk, 2026-09-06). */}
        <AuthLegalNotice variant="signup" />
        <InAppBrowserNotice text={tSocial("inAppBrowser")} />

        {/* ONE provider row on a phone (P0-1b, 360×740): Google keeps its
            words and the room; LinkedIn and Facebook are 48 px logo squares
            beside it (full accessible names). From sm up each provider has
            its own full-width row. The notice above still precedes them all. */}
        <div className="flex gap-2 sm:flex-col sm:gap-3">
          <GoogleButton
            label={t("google_label")}
            wrapperClassName="min-w-0 flex-1"
            redirectingLabel={t("google_redirecting")}
            errorLabel={t("error_generic")}
            disabled={disabled}
            nextPath={nextPath}
            context="signup"
            registrationStep="signup_page"
          />

          {/* LinkedIn/Facebook render ONLY when the auth server reports the
              provider enabled — the same account-creating same-tab flow, behind
              the same GDPR notice above. */}
          {linkedinEnabled && (
            <LinkedInButton
              label={tSocial("continueWithLinkedIn")}
              compactLabel=""
              wrapperClassName="w-12 flex-none sm:w-auto"
              redirectingLabel={t("google_redirecting")}
              errorLabel={t("error_generic")}
              disabled={disabled}
              nextPath={nextPath}
              context="signup"
              registrationStep="signup_page"
            />
          )}
          {facebookEnabled && (
            <FacebookButton
              label={tSocial("continueWithFacebook")}
              compactLabel=""
              wrapperClassName="w-12 flex-none sm:w-auto"
              redirectingLabel={t("google_redirecting")}
              errorLabel={t("error_generic")}
              disabled={disabled}
              nextPath={nextPath}
              context="signup"
              registrationStep="signup_page"
            />
          )}
        </div>
      </div>

      <div className="flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-ink-500" />
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("divider")}
        </span>
        <span className="h-px flex-1 bg-ink-500" />
      </div>

      <label className="flex flex-col gap-1 text-xs text-text-secondary sm:gap-1.5">
        {t("email_label")}
        <input
          type={invitation ? "text" : "email"}
          name={invitation ? "invited-address" : "email"}
          autoComplete={invitation ? "off" : "email"}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t("email_placeholder")}
          readOnly={Boolean(invitation)}
          ref={emailRef}
          aria-invalid={errorField === "email" || undefined}
          aria-describedby={
            errorField === "email" ? "signup-error" : invitation ? "invited-email-note" : undefined
          }
          data-testid={invitation ? "signup-invited-email" : undefined}
          className={AUTH_INPUT_CLASS}
        />
        {fieldMessage("email")}
        {invitation && (
          <span id="invited-email-note" className="text-text-muted">
            {t("invited_email_note")}
          </span>
        )}
      </label>

      {invitation?.reviewNoticeText ? (
        <StaffReviewNotice text={invitation.reviewNoticeText} testId="signup-review-notice" />
      ) : null}

      <label className="flex flex-col gap-1 text-xs text-text-secondary sm:gap-1.5">
        {t("password_label")}
        <input
          type={invitation && showPw ? "text" : "password"}
          name="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          ref={passwordRef}
          className={AUTH_INPUT_CLASS}
          aria-invalid={errorField === "password" || undefined}
          aria-describedby={errorField === "password" ? "password-help signup-error" : "password-help"}
        />
        <span
          id="password-help"
          className={cn(
            "flex items-center gap-1 text-text-muted",
            passwordOk && "text-state-live",
          )}
        >
          {passwordOk && <span aria-hidden>✓</span>}
          {t("password_help")}
        </span>
        {fieldMessage("password")}
      </label>

      {invitation ? (
        <button
          type="button"
          onClick={() => setShowPw((v) => !v)}
          aria-pressed={showPw}
          data-tap-floor="off"
          className="inline-flex min-h-11 items-center self-start text-xs text-brand-blue hover:underline"
        >
          {t("show_password")}
        </button>
      ) : (
        <label className="flex flex-col gap-1 text-xs text-text-secondary sm:gap-1.5">
          {t("confirm_password_label")}
          <input
            type="password"
            name="confirm_password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            ref={confirmRef}
            aria-invalid={errorField === "confirm" || undefined}
            aria-describedby={errorField === "confirm" ? "signup-error" : undefined}
            className={AUTH_INPUT_CLASS}
          />
          {fieldMessage("confirm")}
        </label>
      )}

      {error && !errorField && (
        // The already-registered case is the most common reason an owner
        // bounces back here ("I registered yesterday — why am I not in?").
        // Surface a one-tap "Login instead" CTA right next to the error
        // text so the user isn't stuck searching for the footer link.
        <div className="flex flex-col gap-2" role="alert">
          <p className="text-xs text-state-danger">{error}</p>
          {errorKind === "throttled" && (
            <>
              <ResendWaitAnnouncer
                cooldown={cooldown}
                waitText={(seconds) => t("resend_wait", { seconds })}
              />
              {cooldown > 0 && (
                <p aria-hidden="true" className="text-xs text-text-muted" data-testid="signup-throttled-wait">
                  {t("resend_wait", { seconds: cooldown })}
                </p>
              )}
            </>
          )}
          {errorKind === "alreadyRegistered" && (
            <Link
              data-testid="signup-login-instead"
              href={
                nextParam
                  ? `/auth/login?next=${encodeURIComponent(nextPath)}`
                  : "/auth/login"
              }
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-1.5 text-xs font-semibold text-brand-blue hover:border-brand-blue"
            >
              {t("login_link")} →
            </Link>
          )}
        </div>
      )}

      {/* One primary action: full width on a phone (the sign-in/sign-up
          link drops beneath it instead of squeezing it), inline from sm up. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button type="submit" className="w-full sm:w-auto" disabled={disabled}>
          {disabled ? t("signing") : t("submit_label")}
        </Button>
        <span className="text-xs text-text-muted">
          {t("has_account")}{" "}
          <Link
            href={
              nextParam
                ? `/auth/login?next=${encodeURIComponent(nextPath)}`
                : "/auth/login"
            }
            // Underlined: inside a sentence the gold link is 1.3:1 against the
            // muted text around it, so colour alone does not mark it as a link
            // (WCAG 1.4.1, axe link-in-text-block, 390 px audit).
            className="inline-flex min-h-11 min-w-11 items-center justify-center align-middle text-brand-blue underline underline-offset-2 hover:text-brand-champagne"
          >
            {t("login_link")}
          </Link>
        </span>
      </div>

    </form>
  );
}
