"use client";

import { useEffect } from "react";

import { VOICE_TRANSCRIPT_DRAFT_KEY } from "@/lib/voice/constants";
import { clearAllTabDrafts } from "@/lib/drafts/tab-draft";
import { clearQuickRecordDraft } from "@/lib/journal/quick-record-draft";
import { clearWorkerIntakeDraft } from "@/lib/staffing/worker-intake-draft";
import { mayHoldPushSubscription, releaseThisDevicePush, type PushDeviceNavigator } from "@/lib/notifications/web-push-device";

function clearVoiceHandoff() {
  try {
    window.sessionStorage.removeItem(VOICE_TRANSCRIPT_DRAFT_KEY);
  } catch {
    // Storage may be disabled. Sign-out must still complete.
  }
}

function pushNavigator(): PushDeviceNavigator | null {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator
    ? (navigator.serviceWorker as unknown as PushDeviceNavigator)
    : null;
}

/** A sign-out entry point: a form posting to, or a link opening, `/<locale>/auth/logout`. */
export function isSignOutTarget(urlOrPath: string | null | undefined): boolean {
  if (!urlOrPath) return false;
  try {
    return /^\/[a-z]{2}(?:-[A-Za-z]{2,4})?\/auth\/logout\/?$/.test(new URL(urlOrPath, "https://x.invalid").pathname);
  } catch {
    return false;
  }
}

/**
 * Every sign-out removes the intake draft, the journal's started entry and
 * every unsent tab draft (`lib/drafts/tab-draft.ts`) from this browser (decision 0024, `lib/staffing/worker-intake-draft.ts`,
 * `lib/journal/quick-record-draft.ts`). The sign-out route itself is auth
 * core and is not touched: this listens, in the capture phase, for any form
 * submitted to it or any link opening it (the account menu, the account page,
 * the invitation page's switch-account link, and any added later).
 *
 * It also releases THIS device's push subscription (`web-push-device.ts`), so
 * a shared device stops receiving the signed-out person's notifications. Only
 * when a push service worker controls the page does the sign-out wait for it,
 * at most 1.5 s, and then continues exactly as it would have.
 */
export function IntakeDraftSignOutClear() {
  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target;
      if (form instanceof HTMLFormElement && isSignOutTarget(form.getAttribute("action"))) {
        clearWorkerIntakeDraft();
        clearQuickRecordDraft();
        clearAllTabDrafts();
        clearVoiceHandoff();
        const sw = pushNavigator();
        if (mayHoldPushSubscription(sw)) {
          e.preventDefault();
          void releaseThisDevicePush(sw).finally(() => form.submit());
        }
      }
    };
    const onClick = (e: Event) => {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (link && isSignOutTarget(link.getAttribute("href"))) {
        clearWorkerIntakeDraft();
        clearQuickRecordDraft();
        clearAllTabDrafts();
        clearVoiceHandoff();
        const sw = pushNavigator();
        const plain = e instanceof MouseEvent && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
        if (plain && !link.target && mayHoldPushSubscription(sw)) {
          e.preventDefault();
          const href = link.href;
          void releaseThisDevicePush(sw).finally(() => window.location.assign(href));
        }
      }
    };
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
