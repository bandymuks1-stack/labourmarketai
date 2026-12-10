/**
 * The LATER-VISIT REPAIR of `signup_completed` (Codex P2, 2026-12-04).
 *
 * Onboarding records the row once, right after `complete_onboarding`
 * (lib/auth/actions.ts). If both of its attempts failed, or the person gave
 * analytics consent only after onboarding, nothing would ever record it: a
 * re-submit is (correctly) not a new registration. SessionTelemetry in every
 * SIGNED-IN product layout (after onboarding is complete, never on the onboarding or auth
 * pages), only after an explicit yes, asks for this once per account on each
 * device until it is settled (on mount, and when consent is given later),
 * with the device's first-touch record as the attribution fallback.
 *
 * TRANSPORT (Codex P2, round 15): this is NOT a Server Action (no
 * "use server"). The browser reaches it through the route handler
 * app/api/telemetry/signup-repair/route.ts with a plain fetch, so it can
 * never occupy the page's Server Action queue ahead of a registration or
 * onboarding form action.
 *
 * It reuses {@link recordSignupCompleted} (the same write, the same consent
 * rule, the same retry and timeout) and adds only the window: the account's
 * onboarding completed within SIGNUP_RECORD_WINDOW_DAYS. The database holds
 * the same window and refuses any second row, so calling this again (another
 * device, consent withdrawn and given again) can never add a count.
 *
 * ENVIRONMENT (coordinator decision 2026-12-05). Every deployment shares one
 * database, so this server cannot know where the onboarding happened; the
 * row takes the environment of THIS request, decided on the server. No
 * stored pilot_events row (client-writable) is read as evidence. The
 * recorder writes a repair only from a PRODUCTION request: from a preview
 * or local one it answers "skipped" and writes nothing, so a preview visit
 * can never create the account's one row. RESIDUAL: an onboarding finished
 * on a preview whose immediate write failed, repaired later by a production
 * request, is recorded as production.
 *
 * Returns `result` "done" when there is nothing more to do on this device
 * (recorded, refused, outside the window, no consent, synthetic), "retry"
 * when a later visit should ask again (not onboarded yet, or a transport
 * failure), "retry_later" inside the grace after onboarding
 * (SIGNUP_REPAIR_GRACE_MS: the completing request's own write may not have
 * run yet; nothing is written and the device keeps its marker pending); and
 * `account`, the marker key part of the account THIS call
 * authenticated and settled (signupRepairAccountKey; null when no account
 * was read). The browser marks THAT account, never the one it derived
 * before the call: the session may switch in another tab meanwhile (Codex
 * P2, round 11).
 *
 * The row it writes is marked `repaired`, with locale "unknown" and no app
 * version: the return visit's are not the registration's (Codex P3).
 */
import "server-only";

import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import {
  firstTouchWithinSignupWindow,
  isSignupRepairTooEarly,
  isWithinSignupRecordWindow,
  parseAnalyticsConsent,
  parseFirstTouchField,
  recordSignupCompleted,
  signupRepairAccountKey,
  signupRepairGraceRemainingMs,
} from "./signup-completed";

export type SignupRepairResult = "done" | "retry" | "retry_later";
/** `retryAfterMs` comes only with `retry_later`: the time left in the grace,
 *  so the device schedules one retry at its end (Codex P2, 2026-12-05). */
export type SignupRepairAnswer = { result: SignupRepairResult; account: string | null; retryAfterMs?: number };

/** The session the route handler already authenticated (Codex P2, round
 *  16: the route checks the session BEFORE it reads the body), so the
 *  repair does not ask the auth server a second time. */
export type SignupRepairSession = {
  readonly supabase: Awaited<ReturnType<typeof createClient>>;
  readonly user: User;
};

export async function repairSignupCompleted(
  consentValue: unknown,
  firstTouchValue: unknown = null,
  firstTouchCapturedAtValue: unknown = null,
  session: SignupRepairSession | null = null,
): Promise<SignupRepairAnswer> {
  // No yes: nothing is read and nothing is written.
  const consent = parseAnalyticsConsent(consentValue);
  if (consent !== "granted") return { result: "done", account: null };
  let account: string | null = null;
  const answer = (result: SignupRepairResult): SignupRepairAnswer => ({ result, account });
  try {
    const supabase = session?.supabase ?? (await createClient());
    const user = session ? session.user : (await supabase.auth.getUser()).data.user;
    if (!user) return answer("retry");
    account = signupRepairAccountKey(user.id);
    const { data, error } = await supabase
      .from("profiles")
      .select("onboarded_at")
      .eq("id", user.id)
      .maybeSingle();
    if (error) return answer("retry");
    const onboardedAt = (data as { onboarded_at?: string | null } | null)?.onboarded_at ?? null;
    if (!onboardedAt) return answer("retry");
    // ELIGIBILITY FIRST (Codex P3, 2026-12-05, round 26): a time outside the
    // record window (too old, or dated in the future beyond the clock
    // tolerance) is settled at once, before the grace is consulted, so a
    // future-dated profile never makes the device ask again every 5 minutes.
    if (!isWithinSignupRecordWindow(onboardedAt)) return answer("done");
    // The completing request's own write runs after its response (Codex P2,
    // round 23): inside the grace the repair never competes with it. Nothing
    // is written; the device keeps its marker pending and asks again later.
    if (isSignupRepairTooEarly(onboardedAt)) {
      return { ...answer("retry_later"), retryAfterMs: signupRepairGraceRemainingMs(onboardedAt) };
    }
    // The device's first-touch record is only a fallback: the recorder adds
    // it to a new row without a campaign, or to an existing canonical row
    // that has none; a row with a campaign is never changed. It is sent only
    // when the device captured it INSIDE this account's registration window
    // (Codex P2): at or after the account's creation (auth.users.created_at,
    // from the server's own session, never the browser) and at or before its
    // onboarding. A campaign first seen later did not bring the account; one
    // captured before the account existed may be another person's click on
    // a shared browser. RESIDUAL: another person's click on the same browser
    // inside that window is still credited.
    const accountCreatedAt = typeof user.created_at === "string" ? user.created_at : null;
    const firstTouch = firstTouchWithinSignupWindow(firstTouchCapturedAtValue, accountCreatedAt, onboardedAt)
      ? parseFirstTouchField(firstTouchValue)
      : null;
    // The capture time travels with it: the recorder checks the same window
    // and, on a repair, never reads the account metadata (Codex P2, round 21).
    const outcome = await recordSignupCompleted(user, false, consent, {
      firstTouch,
      firstTouchCapturedAt: firstTouch ? (firstTouchCapturedAtValue as string) : null,
      repaired: true,
    });
    return answer(outcome === "failed" ? "retry" : "done");
  } catch {
    return answer("retry");
  }
}
