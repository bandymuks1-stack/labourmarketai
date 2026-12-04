"use client";

import { useEffect, useRef } from "react";
import {
  claimSignupCompletion,
  consumeSignupPending,
  trackFunnel,
  type SignupSurface,
} from "@/lib/telemetry/task";
import { getFirstTouchAttribution } from "@/lib/telemetry/attribution";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { hasAnalyticsConsent, readAnalyticsConsent } from "@/lib/consent/analytics-consent";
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
   *  (lib/telemetry/signup-completion.ts): the account's first sign-in, with
   *  its closed surface label and an opaque per-account claim key. Null on
   *  every other visit. Only the onboarding surface reads it. */
  signupCompletion?: { surface: SignupSurface; claimKey: string } | null;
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

    // signup_completed — fires exactly once per account, only on the
    // onboarding surface (the one a brand-new account reaches first) and only
    // when the SERVER decided this visit is the account's first sign-in
    // (lib/telemetry/signup-completion.ts, 2026-12-04). The press-time marker
    // is still read-and-cleared everywhere, but it no longer decides: with
    // "Confirm email" ON the e-mail form never set it (0 e-mail signups were
    // ever counted), and a returning Google press re-set it (18 accounts
    // counted 2-4 times). `claimSignupCompletion` keeps a reload or a second
    // tab from counting the same signup again. Bounded label, no PII.
    // First-touch campaign attribution rides UNDER the explicit `surface`
    // (2026-09-20). Allowlisted utm_*/referrer_host/landing_path only; the
    // helper returns {} when storage is unavailable.
    consumeSignupPending();
    const signupSurface = surface === "onboarding" ? signupCompletion?.surface ?? null : null;
    const claimKey = signupCompletion?.claimKey ?? "";
    if (signupSurface && surface === "onboarding" && claimSignupCompletion(claimKey)) {
      trackFunnel(FUNNEL_EVENTS.signupCompleted, {
        ...getFirstTouchAttribution(),
        surface: signupSurface,
      });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs exactly once on mount; the server decision is fixed for the page
  }, []);
  return null;
}
