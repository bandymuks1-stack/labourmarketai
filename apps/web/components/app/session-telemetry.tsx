"use client";

import { useEffect, useRef } from "react";
import { clearLegacySignupMarker, trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { hasAnalyticsConsent, readAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { clearAccountCampaign } from "@/lib/consent/account-campaign";
import { repairSignupCompleted } from "@/lib/telemetry/signup-completed-actions";
import { getFirstTouchAttribution } from "@/lib/telemetry/attribution";
import { createClient } from "@/lib/supabase/client";

/** The retired device-wide marker (one marker for every account). */
const LEGACY_SIGNUP_REPAIR_KEY = "lm.funnel.signup_repair";
/** Per-account marker prefix; the suffix is a hash of the account id, so the
 *  id itself is never stored. Under `lm.funnel.`, so a refusal removes it. */
const SIGNUP_REPAIR_KEY_PREFIX = "lm.funnel.signup_repair.";

/** The marker key for the signed-in account, or null when the session or
 *  hashing is unavailable (then the repair simply asks the server). */
async function signupRepairKey(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    const id = data.session?.user?.id;
    if (!id || !window.crypto?.subtle) return null;
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`lm.signup_repair:${id}`),
    );
    const hex = Array.from(new Uint8Array(digest).slice(0, 12))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `${SIGNUP_REPAIR_KEY_PREFIX}${hex}`;
  } catch {
    return null;
  }
}

/** Ask the server once per account on this device (Codex P2, 2026-12-04):
 *  a second account in the same browser still gets its own repair, and a
 *  consent withdrawn while the call was in flight leaves no marker. */
async function repairSignupOncePerAccount(): Promise<void> {
  try {
    window.localStorage.removeItem(LEGACY_SIGNUP_REPAIR_KEY);
  } catch {
    /* localStorage unavailable */
  }
  const key = await signupRepairKey();
  try {
    if (key && window.localStorage.getItem(key)) return;
  } catch {
    /* localStorage unavailable — ask the server; the database keeps it once */
  }
  if (!hasAnalyticsConsent()) return;
  let result: Awaited<ReturnType<typeof repairSignupCompleted>>;
  try {
    result = await repairSignupCompleted("granted", getFirstTouchAttribution());
  } catch {
    return;
  }
  // Re-checked AFTER the response: a refusal given meanwhile wins.
  if (result !== "done" || !key || !hasAnalyticsConsent()) return;
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* localStorage unavailable */
  }
}

/**
 * Session-level activation beacon (P0-A). Mounted once in the dashboard
 * layout so it covers every authenticated surface. Renders nothing.
 *
 * Fires two funnel events through the existing fire-and-forget pipe:
 *   - `login_succeeded` — once per browser tab session (the user reached an
 *     authenticated surface). De-duplicated via sessionStorage.
 *   - `return_visit_detected` — when the last-seen calendar day differs from
 *     today (a genuine return on a later day). Uses localStorage to remember
 *     only a coarse YYYY-MM-DD string — no identity, no history.
 *
 * `signup_completed` is NOT emitted here (2026-12-04): the server records it
 * once per account when onboarding completes (lib/telemetry/signup-completed.ts).
 * With consent, this asks the server ONCE PER ACCOUNT on this device to
 * repair a row that was lost or waited for consent (repairSignupCompleted;
 * the database keeps it to one row per account, within 30 days of
 * onboarding). The device remembers only that it asked, under a key hashed
 * from the account id (`lm.funnel.signup_repair.<hash>`, removed with every
 * other analytics item on a refusal); the marker is written only if consent
 * still holds when the answer arrives.
 *
 * No continuous listeners; runs exactly once on mount.
 */
export function SessionTelemetry() {
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (typeof window === "undefined") return;
    // The retired press-time signup marker is removed whatever the consent.
    clearLegacySignupMarker();
    // A refusal made on this device (perhaps before signing in) also covers
    // the account: its stored campaign is cleared, so the server stops
    // stamping it (lib/consent/account-campaign.ts). No-op without one.
    if (readAnalyticsConsent()?.choice === "refused") void clearAccountCampaign();
    // No analytics item (markers or events) without an explicit yes.
    if (!hasAnalyticsConsent()) return;

    // signup_completed repair — once per ACCOUNT on this device until settled.
    void repairSignupOncePerAccount();

    // login_succeeded — once per tab session.
    try {
      const key = "lm.funnel.login_succeeded";
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, "1");
        trackFunnel(FUNNEL_EVENTS.loginSucceeded);
      }
    } catch {
      /* sessionStorage unavailable — skip silently */
    }

    // return_visit_detected — last-seen day differs from today.
    try {
      const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
      const seenKey = "lm.funnel.last_seen_day";
      const last = window.localStorage.getItem(seenKey);
      if (last && last !== today) {
        trackFunnel(FUNNEL_EVENTS.returnVisitDetected);
      }
      window.localStorage.setItem(seenKey, today);
    } catch {
      /* localStorage unavailable — skip silently */
    }
  }, []);
  return null;
}
