"use client";

import { useEffect, useRef } from "react";
import { clearLegacySignupMarker, trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { hasAnalyticsConsent, readAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { clearAccountCampaign } from "@/lib/consent/account-campaign";
import { repairSignupCompleted } from "@/lib/telemetry/signup-completed-actions";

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
 * With consent, this asks the server ONCE per device to repair a row that was
 * lost or waited for consent (repairSignupCompleted; the database keeps it to
 * one row per account, within 7 days of onboarding). The device remembers
 * only that it asked (`lm.funnel.signup_repair`, removed with every other
 * analytics item on a refusal).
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

    // signup_completed repair — once per device until settled.
    try {
      const repairKey = "lm.funnel.signup_repair";
      if (!window.localStorage.getItem(repairKey)) {
        void repairSignupCompleted("granted")
          .then((r) => {
            if (r !== "done") return;
            try {
              window.localStorage.setItem(repairKey, "1");
            } catch {
              /* localStorage unavailable */
            }
          })
          .catch(() => undefined);
      }
    } catch {
      /* localStorage unavailable — skip silently */
    }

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
