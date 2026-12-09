"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { clearLegacySignupMarker, trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  ANALYTICS_CONSENT_EVENT,
  ANALYTICS_CONSENT_KEY,
  hasAnalyticsConsent,
  readAnalyticsConsent,
} from "@/lib/consent/analytics-consent";
import { clearAccountCampaign } from "@/lib/consent/account-campaign";
import { getSignupRepairFirstTouch } from "@/lib/telemetry/attribution";
import {
  askSignupRepairOverHttp,
  createSignupRepairRetry,
  isRegistrationRoute,
  repairSignupOncePerAccount,
  signupRepairKey,
} from "@/lib/telemetry/signup-repair-marker";

/** The repair, once per account on this device (lib/telemetry/
 *  signup-repair-marker.ts repairSignupOncePerAccount): the settled marker
 *  goes to the account the server answered about, not the one derived here. */
function repairSignupForThisDevice(): Promise<void> {
  return repairSignupOncePerAccount({
    readKey: signupRepairKey,
    consent: hasAnalyticsConsent,
    storage: () => window.localStorage,
    // The campaign rides with its capture time: the server credits it only
    // when it was captured inside this account's registration window. It is
    // validated and templated HERE, before it leaves the device; a record
    // without a capture time sends nothing (Codex P2, round 12).
    // A plain fetch to the route handler, never a Server Action (Codex P2,
    // round 15): it can never queue ahead of a form action.
    ask: () => {
      const { firstTouch, capturedAt } = getSignupRepairFirstTouch();
      return askSignupRepairOverHttp({ consent: "granted", firstTouch, capturedAt });
    },
    // `retry_later`: ONE retry at the grace end while this page stays
    // mounted (Codex P2, 2026-12-05).
    scheduleRetry: (delayMs) => signupRepairRetry.schedule(delayMs),
  });
}

/** The one scheduled retry of the repair on this page; it re-runs the
 *  ordinary repair (consent and the settled marker checked again). */
const signupRepairRetry = createSignupRepairRetry(() => {
  if (hasAnalyticsConsent()) runSignupRepair();
});

/** One repair at a time on this page (mount and a consent change may meet). */
let signupRepairInFlight: Promise<void> | null = null;
function runSignupRepair(): void {
  // Never on a registration / onboarding / auth page (Codex P2, round 15),
  // whoever mounted this: the repair waits until onboarding is complete.
  if (isRegistrationRoute(window.location.pathname)) return;
  if (signupRepairInFlight) return;
  signupRepairInFlight = repairSignupForThisDevice().finally(() => {
    signupRepairInFlight = null;
  });
}

/**
 * Session-level activation beacon (P0-A). Mounted once in each signed-in
 * product layout (dashboard, CV) so it covers every authenticated surface.
 * Renders nothing.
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
 * repair a row that was lost or waited for consent (app/api/telemetry/signup-repair;
 * the database keeps it to one row per account, within 30 days of
 * onboarding). The device remembers only that it asked, under a key hashed
 * from the account id (`lm.funnel.signup_repair.<hash>`, removed with every
 * other analytics item on a refusal); the marker is written only if consent
 * still holds when the answer arrives.
 *
 * THE REPAIR RUNS ONLY WHERE `signupRepair` IS SET: every signed-in product
 * layout (the dashboard tree and the CV tree; Codex P2, round 23), after
 * onboarding is complete. Inside the grace after onboarding the server
 * answers `retry_later` (the completing request's own write may still be
 * running) and the marker stays pending. The onboarding page mounts this WITHOUT it,
 * and a registration / onboarding / auth path never runs it whatever the
 * prop (Codex P2, round 15: the repair must never compete with the
 * registration's own form action). It goes over a plain fetch to its route
 * handler, not a Server Action.
 *
 * The beacons run once on mount. The repair ALSO runs when analytics consent
 * is given later on this page or in another tab (Codex P1): it listens to the
 * consent-change event and to the storage event of the consent key, and does
 * nothing while the answer is not an explicit yes.
 */
export function SessionTelemetry({ signupRepair = false }: { signupRepair?: boolean } = {}) {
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
    if (signupRepair) runSignupRepair();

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
    // Once per mount (`ran`); the prop is read at that mount.
  }, [signupRepair]);

  // Consent given AFTER mount (the banner here, or another tab): ask for the
  // repair then, not only at the next full page load (Codex P1). Its own
  // effect, so a development double-mount keeps the listeners.
  useEffect(() => {
    if (typeof window === "undefined" || !signupRepair) return;
    const onConsentChange = () => {
      if (hasAnalyticsConsent()) runSignupRepair();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === ANALYTICS_CONSENT_KEY) onConsentChange();
    };
    // A scheduled retry whose time has come runs when the page becomes
    // visible again (a background tab's timer may be throttled).
    const onVisibility = () => {
      if (document.visibilityState === "visible") signupRepairRetry.runIfDue();
    };
    // The retry exists only while this surface is mounted (Codex P3, round
    // 26): an answer that arrives after the unmount schedules nothing.
    const detachRetry = signupRepairRetry.attach();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      // Scheduled only while the page stays mounted.
      detachRetry();
      signupRepairRetry.cancel();
    };
  }, [signupRepair]);

  // ... and at the next navigation inside this layout.
  const pathname = usePathname();
  useEffect(() => {
    if (signupRepair) signupRepairRetry.runIfDue();
  }, [pathname, signupRepair]);
  return null;
}
