/**
 * WHEN DOES A SIGNUP COUNT AS COMPLETED? Decided on the SERVER (2026-12-04).
 *
 * `signup_completed` used to fire only from a one-shot browser marker the
 * account-creating surfaces set at press time (lib/telemetry/task.ts,
 * `markSignupPending`). Production (pilot_events, 60 days) measured both
 * failure modes of that design:
 *
 *   - E-MAIL SIGNUPS WERE NEVER COUNTED (0 rows with surface "email"). With
 *     "Confirm email" ON, `signUp` returns no session, the form shows the
 *     check-your-email state and returns BEFORE marking (pinned by
 *     lib/guards/worker-launch-readiness.test.ts), and the confirmation link
 *     is often opened in another browser or on a phone, where no marker could
 *     ever exist.
 *   - GOOGLE SIGNUPS WERE COUNTED MORE THAN ONCE (18 accounts with 2-4 rows).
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
 *     link (single-use) and says so with the bounded `signup=email` marker on
 *     the onboarding redirect, and this session's sign-in is that fresh one.
 *
 * The confirmation TIME is deliberately not read: confirmation fields are
 * never used by app code (lib/guards/email-verified-boundary.test.ts). The
 * browser claims the emission per account (`claimKey`), so a reload or a
 * second tab does not repeat it.
 *
 * PURE and bounded: the result is a closed surface label plus an opaque,
 * non-reversible claim key (never the id, the address or a name).
 */
import { createHash } from "node:crypto";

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
  /** Opaque per-account claim key for the browser's one-shot dedupe. */
  readonly claimKey: string;
};

/** The bounded marker the auth callback puts on the onboarding redirect after
 *  verifying a mailed signup link. Never a secret, never an identity. */
export const SIGNUP_CONFIRMED_PARAM = "signup";
export const SIGNUP_CONFIRMED_VALUE = "email";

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

/** Opaque claim key: a truncated SHA-256 of the account id. */
export function signupClaimKey(userId: string): string {
  return createHash("sha256").update(`signup_completed:${userId}`).digest("hex").slice(0, 16);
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
  return firstSignIn || confirmedNow ? { surface, claimKey: signupClaimKey(user.id) } : null;
}
