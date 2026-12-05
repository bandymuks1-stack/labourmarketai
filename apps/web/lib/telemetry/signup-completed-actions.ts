"use server";

/**
 * The LATER-VISIT REPAIR of `signup_completed` (Codex P2, 2026-12-04).
 *
 * Onboarding records the row once, right after `complete_onboarding`
 * (lib/auth/actions.ts). If both of its attempts failed, or the person gave
 * analytics consent only after onboarding, nothing would ever record it: a
 * re-submit is (correctly) not a new registration. SessionTelemetry, which
 * runs on every authenticated surface and only after an explicit yes, calls
 * this once per account on each device until it is settled (on mount, and
 * when consent is given later), with the device's first-touch record as the
 * attribution fallback.
 *
 * It reuses {@link recordSignupCompleted} (the same write, the same consent
 * rule, the same retry and timeout) and adds only the window: the account's
 * onboarding completed within SIGNUP_RECORD_WINDOW_DAYS. The database holds
 * the same window and refuses any second row, so calling this again (another
 * device, consent withdrawn and given again) can never add a count.
 *
 * ENVIRONMENT (Codex P2, round 10). Every deployment shares one database, so
 * this server cannot know where the onboarding happened; the row takes the
 * environment of THIS request. The recorder checks the account's own
 * onboarding evidence (registration_started / onboarding_* rows, each
 * stamped with its request's environment): when it is preview-only, a
 * production call answers "skipped" and writes nothing. RESIDUAL: no
 * evidence (analytics refused in the wizard) → recorded as this request's
 * environment.
 *
 * Returns "done" when there is nothing more to do on this device (recorded,
 * refused, outside the window, no consent, synthetic), "retry" when a later
 * visit should ask again (not onboarded yet, or a transport failure).
 */
import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  firstTouchWithinSignupWindow,
  isWithinSignupRecordWindow,
  parseAnalyticsConsent,
  parseFirstTouchField,
  recordSignupCompleted,
} from "./signup-completed";

export type SignupRepairResult = "done" | "retry";

export async function repairSignupCompleted(
  consentValue: unknown,
  firstTouchValue: unknown = null,
  firstTouchCapturedAtValue: unknown = null,
): Promise<SignupRepairResult> {
  // No yes: nothing is read and nothing is written.
  const consent = parseAnalyticsConsent(consentValue);
  if (consent !== "granted") return "done";
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return "retry";
    const { data, error } = await supabase
      .from("profiles")
      .select("onboarded_at")
      .eq("id", user.id)
      .maybeSingle();
    if (error) return "retry";
    const onboardedAt = (data as { onboarded_at?: string | null } | null)?.onboarded_at ?? null;
    if (!onboardedAt) return "retry";
    if (!isWithinSignupRecordWindow(onboardedAt)) return "done";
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
    const outcome = await recordSignupCompleted(user, false, consent, { firstTouch });
    return outcome === "failed" ? "retry" : "done";
  } catch {
    return "retry";
  }
}
