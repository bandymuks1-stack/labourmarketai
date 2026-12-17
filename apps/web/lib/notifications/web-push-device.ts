/**
 * THIS DEVICE STOPS RECEIVING PUSH WHEN ITS PERSON SIGNS OUT (COM-3, owner
 * decision 2026-11-30 #23: no wrong recipient).
 *
 * Sign-out ends only this browser's session (`scope: "local"`), and the
 * device's push subscription row stays bound to the account that made it. On
 * a shared phone or computer the next person would therefore see the previous
 * person's notification titles until someone else turned push on. The browser
 * side of that binding is the subscription itself: unsubscribing it makes the
 * endpoint answer 404/410, and the dispatcher deletes the row on its next
 * attempt (`web-push-dispatch.ts`). The person's account-level opt-in stays as
 * it is, so their other devices keep receiving.
 *
 * Bounded: sign-out never waits longer than `timeoutMs` for the browser, and
 * any failure still signs out.
 */

/** The part of `navigator.serviceWorker` this needs (injectable for tests). */
export type PushDeviceNavigator = {
  readonly controller: unknown;
  getRegistration(scope?: string): Promise<
    | { readonly pushManager: { getSubscription(): Promise<{ unsubscribe(): Promise<boolean> } | null> } }
    | undefined
  >;
};

/** True when a push service worker controls this page, so a subscription may exist. */
export function mayHoldPushSubscription(sw: PushDeviceNavigator | undefined | null): boolean {
  return Boolean(sw && sw.controller);
}

/** Unsubscribes this device's push subscription, if any; resolves within `timeoutMs`. */
export async function releaseThisDevicePush(
  sw: PushDeviceNavigator | undefined | null,
  timeoutMs = 1500,
): Promise<"released" | "none" | "failed" | "timeout"> {
  if (!mayHoldPushSubscription(sw)) return "none";
  const work = (async (): Promise<"released" | "none" | "failed"> => {
    try {
      const reg = await sw!.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!sub) return "none";
      return (await sub.unsubscribe()) ? "released" : "failed";
    } catch {
      return "failed";
    }
  })();
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), timeoutMs));
  return Promise.race([work, timeout]);
}
