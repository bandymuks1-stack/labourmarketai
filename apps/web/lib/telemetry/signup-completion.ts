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
 * The rule now: the onboarding page asks this function, from the signed-in
 * user's own auth record, whether THIS session is the account's FIRST sign-in
 * — the moment the account became usable (created, for a social identity or
 * a live-session signup; confirmed, for an e-mail signup). Only then does the
 * onboarding surface emit, and the browser claims the emission per account
 * (`claimKey`), so a reload or a second tab does not repeat it.
 *
 * PURE and bounded: the result is a closed surface label plus an opaque,
 * non-reversible claim key (never the id, the address or a name).
 */
import { createHash } from "node:crypto";

import type { SignupSurface } from "@/lib/telemetry/task";

/** A first sign-in this long after the account became usable still counts —
 *  the person confirmed their address and signed in with the password a few
 *  minutes later on another device (the confirmation link's own session
 *  could not be exchanged there). Every later sign-in moves
 *  `last_sign_in_at` further away, so it never counts again. */
export const SIGNUP_COMPLETION_WINDOW_MS = 30 * 60 * 1000;

/** Clock skew between the auth server's timestamps. */
const SKEW_MS = 5 * 1000;

const SURFACES: readonly SignupSurface[] = ["email", "google", "linkedin_oidc", "facebook"];

export type SignupCompletionUser = {
  readonly id: string;
  readonly created_at?: string | null;
  readonly email_confirmed_at?: string | null;
  readonly last_sign_in_at?: string | null;
  readonly app_metadata?: Record<string, unknown> | null;
};

export type SignupCompletion = {
  readonly surface: SignupSurface;
  /** Opaque per-account claim key for the browser's one-shot dedupe. */
  readonly claimKey: string;
};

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

/**
 * The signup this onboarding visit completes, or null.
 *
 * Counts only when the account is not onboarded yet AND its latest sign-in
 * happened within SIGNUP_COMPLETION_WINDOW_MS after the account became
 * usable: `email_confirmed_at` when present (an e-mail signup becomes usable
 * at confirmation; a social identity is confirmed at creation), else
 * `created_at`. An unreadable timestamp counts as no.
 */
export function decideSignupCompletion(
  user: SignupCompletionUser | null | undefined,
  opts: { readonly onboarded: boolean },
): SignupCompletion | null {
  if (!user || opts.onboarded) return null;
  const surface = signupSurfaceOf(user);
  if (!surface) return null;
  const created = ms(user.created_at);
  const confirmed = ms(user.email_confirmed_at);
  const lastSignIn = ms(user.last_sign_in_at);
  if (created === null || lastSignIn === null) return null;
  const usableAt = confirmed !== null && confirmed > created ? confirmed : created;
  const delta = lastSignIn - usableAt;
  if (delta < -SKEW_MS || delta > SIGNUP_COMPLETION_WINDOW_MS) return null;
  return { surface, claimKey: signupClaimKey(user.id) };
}
