"use client";

import { useEffect, useRef } from "react";
import {
  consumeSignupPending,
  trackFunnel,
  trackSignupCompleted,
  type SignupSurface,
} from "@/lib/telemetry/task";
import { getFirstTouchAttribution } from "@/lib/telemetry/attribution";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  hasAnalyticsConsent,
  readAnalyticsConsent,
  whenAnalyticsConsentGranted,
} from "@/lib/consent/analytics-consent";
import { clearAccountCampaign } from "@/lib/consent/account-campaign";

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
 * No continuous listeners; runs exactly once on mount.
 */
type SessionTelemetryProps = {
  /** Which authed surface mounts this beacon. Every genuinely NEW account is
   *  routed through /onboarding by the auth callback (and the middleware)
   *  BEFORE any dashboard mounts, so ONLY the onboarding surface may EMIT
   *  `signup_completed`. Both auth surfaces are account-creating for a new
   *  Google identity and both optimistically mark a pending signup at press
   *  time — so a marker that first reaches the dashboard belongs to a
   *  RETURNING login whose signup never was: it is cleared silently, never
   *  emitted. Default "dashboard" (the non-emitting surface) so a future
   *  mount point cannot overcount by omission. */
  surface?: "onboarding" | "dashboard";
  /** The SERVER's decision that this onboarding visit completes a signup
   *  (lib/telemetry/signup-completion.ts): the account's first sign-in, as
   *  its closed surface label only. Null on every other visit. Only the
   *  onboarding surface reads it. */
  signupCompletion?: { surface: SignupSurface } | null;
};

export function SessionTelemetry({
  surface = "dashboard",
  signupCompletion = null,
}: SessionTelemetryProps) {
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (typeof window === "undefined") return;
    // A refusal made on this device (perhaps before signing in) also covers
    // the account: its stored campaign is cleared, so the server stops
    // stamping it (lib/consent/account-campaign.ts). No-op without one.
    if (readAnalyticsConsent()?.choice === "refused") void clearAccountCampaign();
    // No analytics item (markers or events) without an explicit yes.
    if (!hasAnalyticsConsent()) return;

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

    // The press-time pending marker no longer decides `signup_completed`
    // (the server does, below); it is still read-and-cleared so a stale one
    // never lingers on the device.
    consumeSignupPending();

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

  // signup_completed — only on the onboarding surface (the one a brand-new
  // account reaches first) and only when the SERVER decided this visit is the
  // account's first sign-in (lib/telemetry/signup-completion.ts, 2026-12-04).
  // `trackSignupCompleted` keeps a reload or a second tab from counting it
  // again, saving its device claim only after the row was accepted; nothing
  // account-derived reaches the browser. Consent given on this page AFTER it
  // mounted (the banner sits over onboarding) still sends it: the emission
  // waits for the yes.
  // First-touch campaign attribution rides UNDER the explicit `surface`
  // (2026-09-20). Allowlisted utm_*/referrer_host/landing_path only; the
  // helper returns {} when storage is unavailable.
  const signupSurface = surface === "onboarding" ? signupCompletion?.surface ?? null : null;
  useEffect(() => {
    if (!(signupSurface && surface === "onboarding")) return;
    let sent = false;
    return whenAnalyticsConsentGranted(() => {
      if (sent) return;
      sent = true;
      void trackSignupCompleted(FUNNEL_EVENTS.signupCompleted, {
        ...getFirstTouchAttribution(),
        surface: signupSurface,
      });
    });
  }, [signupSurface, surface]);
  return null;
}
