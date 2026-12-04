/**
 * WHEN DOES A SIGNUP COUNT AS COMPLETED? Decided on the SERVER (2026-12-04).
 *
 * `signup_completed` used to fire only from a one-shot browser marker the
 * account-creating surfaces set at press time (lib/telemetry/task.ts,
 * `markSignupPending`). Production telemetry showed both failure modes of
 * that design:
 *
 *   - E-MAIL SIGNUPS WERE NEVER COUNTED. With
 *     "Confirm email" ON, `signUp` returns no session, the form shows the
 *     check-your-email state and returns BEFORE marking (pinned by
 *     lib/guards/worker-launch-readiness.test.ts), and the confirmation link
 *     is often opened in another browser or on a phone, where no marker could
 *     ever exist.
 *   - GOOGLE SIGNUPS WERE COUNTED MORE THAN ONCE.
 *     The login page's Google button marks optimistically, so a person who
 *     never finished onboarding and signed in again landed on /onboarding
 *     with a fresh marker and was counted again.
 *
 * The rule now: the onboarding page asks this function whether THIS visit
 * completes the account's signup, from two server facts only:
 *
 *   - FIRST SIGN-IN: the account's latest sign-in happened within the window
 *     after it was created (a social identity, a live-session signup, or an
 *     e-mail link opened within the window); every later sign-in moves
 *     `last_sign_in_at` away, so a returning person is never counted again;
 *   - E-MAIL CONFIRMED NOW: the auth callback just verified the mailed signup
 *     link (single-use) and says so with a short-lived httpOnly cookie
 *     (SIGNUP_CONFIRMED_COOKIE) on the onboarding redirect, and this
 *     session's sign-in is that fresh one. A cookie, not a URL marker: a
 *     saved onboarding URL replayed days later after a password sign-in
 *     carries nothing, and the cookie dies with the window.
 *
 * The confirmation TIME is deliberately not read: confirmation fields are
 * never used by app code (lib/guards/email-verified-boundary.test.ts).
 *
 * ONCE: the browser keeps a device claim (lib/telemetry/task.ts,
 * `trackSignupCompleted`) saved only after the row was accepted, so a reload
 * or a second tab does not repeat it. Residual, accepted and documented: the
 * same account opening onboarding in a SECOND browser inside the window is
 * counted again. A server-side once-per-account check would need to read
 * pilot_events, which is admin-read only, and the telemetry write path never
 * uses the service role (lib/guards/pilot-events-migration-0020.test.ts);
 * closing it means a SECURITY DEFINER insert check, an owner-gated change.
 *
 * PURE and bounded: the result is a closed surface label only (no id, no
 * address, no account-derived key reaches the browser).
 */
import type { SignupSurface } from "@/lib/telemetry/task";

/** How fresh "first" and "now" are. */
export const SIGNUP_COMPLETION_WINDOW_MS = 30 * 60 * 1000;

/** Clock skew between the auth server's timestamps. */
const SKEW_MS = 5 * 1000;

const SURFACES: readonly SignupSurface[] = ["email", "google", "linkedin_oidc", "facebook"];

export type SignupCompletionUser = {
  readonly id: string;
  readonly created_at?: string | null;
  readonly last_sign_in_at?: string | null;
  readonly app_metadata?: Record<string, unknown> | null;
};

export type SignupCompletion = {
  readonly surface: SignupSurface;
};

/** The httpOnly cookie the auth callback sets on the onboarding redirect
 *  after verifying a mailed signup link. Bounded value, never a secret, never
 *  an identity; it lives only as long as the completion window. */
export const SIGNUP_CONFIRMED_COOKIE = "lm_signup_email_confirmed";
export const SIGNUP_CONFIRMED_VALUE = "1";
export const SIGNUP_CONFIRMED_MAX_AGE_S = 30 * 60;

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/** The account's signup surface from its FIRST provider, or null when the
 *  provider is outside the closed set. */
export function signupSurfaceOf(user: SignupCompletionUser): SignupSurface | null {
  const provider = user.app_metadata?.provider;
  return typeof provider === "string" && (SURFACES as readonly string[]).includes(provider)
    ? (provider as SignupSurface)
    : null;
}

const within = (delta: number) => delta >= -SKEW_MS && delta <= SIGNUP_COMPLETION_WINDOW_MS;

/**
 * The signup this onboarding visit completes, or null. Never for an
 * onboarded account; an unreadable timestamp counts as no.
 */
export function decideSignupCompletion(
  user: SignupCompletionUser | null | undefined,
  opts: { readonly onboarded: boolean; readonly emailConfirmedNow?: boolean; readonly now?: number },
): SignupCompletion | null {
  if (!user || opts.onboarded) return null;
  const surface = signupSurfaceOf(user);
  if (!surface) return null;
  const created = ms(user.created_at);
  const lastSignIn = ms(user.last_sign_in_at);
  if (created === null || lastSignIn === null) return null;
  const firstSignIn = within(lastSignIn - created);
  const confirmedNow =
    surface === "email" && opts.emailConfirmedNow === true && within((opts.now ?? Date.now()) - lastSignIn);
  return firstSignIn || confirmedNow ? { surface } : null;
}
