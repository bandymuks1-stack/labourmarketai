"use client";

/**
 * The per-account marker of the `signup_completed` later-visit repair, on
 * this device (lib/telemetry/signup-completed-actions.ts; Codex P1/P2
 * 2026-12-04). Browser-only; every function is a no-op without a window.
 *
 * The key is hashed from the account id (`lm.funnel.signup_repair.<hash>`),
 * so the id itself is never stored, and it lives under `lm.funnel.`, so a
 * refusal of analytics removes it with every other analytics item
 * (lib/consent/analytics-consent.ts).
 *
 * Two values:
 *   - "1"       SETTLED: the server answered "done" for this account (recorded,
 *               already counted, a final refusal, outside the window); the
 *               repair is not asked again on this device;
 *   - "pending" the repair MUST be asked: written by the onboarding wizard
 *               right before it submits with a yes, because the onboarding
 *               write's outcome cannot reach the browser (the action ends in
 *               a redirect). A pending (or absent) marker never stops the
 *               repair; only "1" does.
 */
import { hasAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { createClient } from "@/lib/supabase/client";

/** The retired device-wide marker (one marker for every account). */
export const LEGACY_SIGNUP_REPAIR_KEY = "lm.funnel.signup_repair";
/** Per-account marker prefix; the suffix is a hash of the account id. */
export const SIGNUP_REPAIR_KEY_PREFIX = "lm.funnel.signup_repair.";
export const SIGNUP_REPAIR_SETTLED = "1";
export const SIGNUP_REPAIR_PENDING = "pending";

/** Pure: does this stored value end the repair on this device? */
export function isSignupRepairSettled(value: string | null | undefined): boolean {
  return value === SIGNUP_REPAIR_SETTLED;
}

/** The marker key for an account id, or null without hashing. */
export async function signupRepairKeyFor(accountId: string | null | undefined): Promise<string | null> {
  try {
    if (!accountId || typeof window === "undefined" || !window.crypto?.subtle) return null;
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`lm.signup_repair:${accountId}`),
    );
    const hex = Array.from(new Uint8Array(digest).slice(0, 12))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `${SIGNUP_REPAIR_KEY_PREFIX}${hex}`;
  } catch {
    return null;
  }
}

/** Write a marker value; storage unavailable is silent. */
export function writeSignupRepairMarker(key: string | null, value: string): void {
  if (!key) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage unavailable */
  }
}

/** The marker key for the signed-in account, or null when the session or
 *  hashing is unavailable (then the repair simply asks the server). */
export async function signupRepairKey(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    return await signupRepairKeyFor(data.session?.user?.id);
  } catch {
    return null;
  }
}

/** Mark this account's repair PENDING on this device (only with a yes):
 *  the onboarding wizard calls it right before it submits, so the repair is
 *  asked at the next authenticated surface whatever the onboarding write's
 *  outcome was (it cannot reach the browser through the redirect). */
export async function markSignupRepairPending(): Promise<void> {
  if (typeof window === "undefined" || !hasAnalyticsConsent()) return;
  writeSignupRepairMarker(await signupRepairKey(), SIGNUP_REPAIR_PENDING);
}
