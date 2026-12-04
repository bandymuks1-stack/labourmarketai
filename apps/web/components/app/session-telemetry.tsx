"use client";

import { useEffect, useRef } from "react";
import { clearLegacySignupMarker, trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  ANALYTICS_CONSENT_EVENT,
  ANALYTICS_CONSENT_KEY,
  hasAnalyticsConsent,
  readAnalyticsConsent,
} from "@/lib/consent/analytics-consent";
import { clearAccountCampaign } from "@/lib/consent/account-campaign";
import { repairSignupCompleted } from "@/lib/telemetry/signup-completed-actions";
import { getFirstTouchAttribution, getFirstTouchCapturedAt } from "@/lib/telemetry/attribution";
import {
  LEGACY_SIGNUP_REPAIR_KEY,
  SIGNUP_REPAIR_SETTLED,
  isSignupRepairSettled,
  signupRepairKey,
  writeSignupRepairMarker,
} from "@/lib/telemetry/signup-repair-marker";

/** Ask the server once per account on this device (Codex P2, 2026-12-04):
 *  a second account in the same browser still gets its own repair, and a
 *  consent withdrawn while the call was in flight leaves no marker. Only a
 *  SETTLED marker ("1") stops it; a "pending" one (written by the onboarding
 *  wizard before it submits, lib/telemetry/signup-repair-marker.ts) or none
 *  asks the server. */
async function repairSignupOncePerAccount(): Promise<void> {
  try {
    window.localStorage.removeItem(LEGACY_SIGNUP_REPAIR_KEY);
  } catch {
    /* localStorage unavailable */
  }
  const key = await signupRepairKey();
  try {
    if (key && isSignupRepairSettled(window.localStorage.getItem(key))) return;
  } catch {
    /* localStorage unavailable — ask the server; the database keeps it once */
  }
  if (!hasAnalyticsConsent()) return;
  let result: Awaited<ReturnType<typeof repairSignupCompleted>>;
  try {
    // The campaign rides with its capture time: the server credits it only
    // when it was captured at or before this account's onboarding (Codex P2).
    result = await repairSignupCompleted("granted", getFirstTouchAttribution(), getFirstTouchCapturedAt());
  } catch {
    return;
  }
  // Re-checked AFTER the response: a refusal given meanwhile wins.
  if (result !== "done" || !key || !hasAnalyticsConsent()) return;
  writeSignupRepairMarker(key, SIGNUP_REPAIR_SETTLED);
}

/** One repair at a time on this page (mount and a consent change may meet). */
let signupRepairInFlight: Promise<void> | null = null;
function runSignupRepair(): void {
  if (signupRepairInFlight) return;
  signupRepairInFlight = repairSignupOncePerAccount().finally(() => {
    signupRepairInFlight = null;
  });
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
 * The beacons run once on mount. The repair ALSO runs when analytics consent
 * is given later on this page or in another tab (Codex P1): it listens to the
 * consent-change event and to the storage event of the consent key, and does
 * nothing while the answer is not an explicit yes.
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
    runSignupRepair();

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

  // Consent given AFTER mount (the banner here, or another tab): ask for the
  // repair then, not only at the next full page load (Codex P1). Its own
  // effect, so a development double-mount keeps the listeners.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onConsentChange = () => {
      if (hasAnalyticsConsent()) runSignupRepair();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === ANALYTICS_CONSENT_KEY) onConsentChange();
    };
    window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}
