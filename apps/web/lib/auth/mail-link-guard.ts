/**
 * Keeps the link the person was already mailed usable in THIS browser by not
 * asking for a second one moments later.
 *
 * The browser Supabase client runs the PKCE flow: every `signUp`, `resend` and
 * `resetPasswordForEmail` keeps a new code verifier, and the mailed link can be
 * completed here only with the verifier of the request that sent it. A repeat
 * request (a reload, the back button, a second tap) would replace it.
 *
 * So within the resend window a repeat submit for an address this browser was
 * just mailed does not call Supabase again; the form shows its sent screen
 * with the remaining wait. The app never reads or writes the auth library's
 * own stored state: this module keeps only its own record (a hash of the
 * address and the send time), removed once it has expired.
 */

export type MailFlow = "signup" | "recovery";

const SENT_KEY_PREFIX = "lm.auth.mail-sent.v1.";

/** FNV-1a, 32 bit. Only so the address itself is not kept in the browser's
 *  storage; this is not a security boundary. */
function hashKey(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function mailAddressKey(flow: MailFlow, address: string): string {
  return hashKey(`${flow}:${address.trim().toLowerCase()}`);
}

/** The stored record of the last successful send of `flow`. */
export function sentRecord(flow: MailFlow, address: string, nowMs: number): string {
  return JSON.stringify({ k: mailAddressKey(flow, address), at: nowMs });
}

/** Seconds left of the resend window for `address`, 0 when there was no
 *  recent successful send for it (or the record is unreadable). */
export function secondsLeftForRecentSend(
  raw: string | null,
  flow: MailFlow,
  address: string,
  nowMs: number,
  windowSeconds: number,
): number {
  if (!address.trim()) return 0;
  const rec = parseRecord(raw);
  if (!rec || rec.pending || rec.k !== mailAddressKey(flow, address)) return 0;
  return secondsLeft(rec.at, nowMs, windowSeconds);
}

/** Whether the stored record should be removed: unreadable, expired, or from
 *  a clock that went backwards. A live record for ANOTHER address is kept (it
 *  still protects that address's link). */
export function isStaleRecord(raw: string | null, nowMs: number, windowSeconds: number): boolean {
  if (raw === null) return false;
  const rec = parseRecord(raw);
  return !rec || secondsLeft(rec.at, nowMs, windowSeconds) === 0;
}

/** What a send attempt ended as, and whether it counts as a send to remember. */
export type SendOutcome =
  | "sent" // a mail went out for this address
  | "already_registered" // Supabase answered without sending anything
  | "signed_in" // no confirmation needed (local stack): nothing was mailed
  | "failed";

/** Only a send that actually mailed a link is remembered: a failure, an
 *  "already registered" answer (no mail) or a direct sign-in never is. */
export function shouldRememberSend(outcome: SendOutcome): boolean {
  return outcome === "sent";
}

/** The outcome of a `signUp` answer. With "Confirm email" ON an address that
 *  already has an account gets no error but a user with no identities and no
 *  mail. */
export function signUpOutcome(
  data: { session?: unknown; user?: { identities?: unknown[] | null } | null } | null,
  error: unknown,
): SendOutcome {
  if (error) return "failed";
  if (data?.session) return "signed_in";
  if (data?.user && data.user.identities?.length === 0) return "already_registered";
  return "sent";
}

/** The forgot-password form shows the same "sent" screen for a real send and
 *  for EVERY rate-limited answer (lib/auth-errors.ts forgotPasswordOutcome),
 *  so it must also remember the send the same way for each of them: otherwise
 *  the next submit's countdown (shown only after a remembered send) would say
 *  whether the address has an account. */
export function shouldRememberRecovery(outcome: { kind: "sent" | "error" }): boolean {
  return outcome.kind === "sent";
}

/** Milliseconds after a send at which its record has expired, so a timer can
 *  remove it even when no later submit reads it. */
export function recordExpiryDelayMs(windowSeconds: number): number {
  return windowSeconds * 1000 + 1000;
}

/** How long a second tab waits on another tab's in-flight (pending) send
 *  before it sends its own request. */
export const PENDING_WAIT_MS = 10_000;
/** How often the waiting tab reads the record again. */
export const PENDING_POLL_MS = 500;

/** What a submit should do about the stored record for its address.
 *  - `proceed`: nothing usable is stored, send a request;
 *  - `wait`: another tab's request for this address is still in flight; a
 *    pending record is NOT a completed send (it may still fail), so wait for
 *    it to become sent or disappear;
 *  - `sent`: a link was mailed moments ago; show the sent screen with the
 *    seconds left.
 *  - `unresolved`: a pending record older than PENDING_WAIT_MS, still inside
 *    the resend window: its request never reported back (a reload or a closed
 *    tab aborted it), so a link may or may not have been mailed. Sending again
 *    on the person's behalf would replace the verifier such a link needs, so
 *    the form shows its sent screen with the "send again" control and the
 *    person chooses. */
export type RecentSendDecision =
  | { kind: "proceed" }
  | { kind: "wait" }
  | { kind: "unresolved" }
  | { kind: "sent"; secondsLeft: number };

export function recentSendDecision(
  raw: string | null,
  flow: MailFlow,
  address: string,
  nowMs: number,
  windowSeconds: number,
): RecentSendDecision {
  if (!address.trim()) return { kind: "proceed" };
  const rec = parseRecord(raw);
  if (!rec || rec.k !== mailAddressKey(flow, address)) return { kind: "proceed" };
  if (rec.pending) {
    const age = nowMs - rec.at;
    if (age < 0) return { kind: "proceed" };
    return age < PENDING_WAIT_MS ? { kind: "wait" } : { kind: "unresolved" };
  }
  const left = secondsLeft(rec.at, nowMs, windowSeconds);
  return left > 0 ? { kind: "sent", secondsLeft: left } : { kind: "proceed" };
}

type StoredRecord = { k: string; at: number; pending: boolean };

function parseRecord(raw: string | null): StoredRecord | null {
  if (!raw) return null;
  let rec: unknown;
  try {
    rec = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!rec || typeof rec !== "object") return null;
  const { k, at, p } = rec as { k?: unknown; at?: unknown; p?: unknown };
  if (typeof k !== "string" || typeof at !== "number") return null;
  return { k, at, pending: p === 1 };
}

function secondsLeft(at: number, nowMs: number, windowSeconds: number): number {
  const elapsed = nowMs - at;
  if (elapsed < 0) return 0;
  const left = Math.ceil(windowSeconds - elapsed / 1000);
  return left > 0 ? Math.min(left, windowSeconds) : 0;
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Seconds left for `address`; removes the record once it has expired so no
 *  hash lingers in the browser. */
export function readRecentSend(flow: MailFlow, address: string, windowSeconds: number): number {
  try {
    const store = storage();
    if (!store) return 0;
    const raw = store.getItem(SENT_KEY_PREFIX + flow);
    const now = Date.now();
    if (isStaleRecord(raw, now, windowSeconds)) {
      store.removeItem(SENT_KEY_PREFIX + flow);
      return 0;
    }
    return secondsLeftForRecentSend(raw, flow, address, now, windowSeconds);
  } catch {
    return 0;
  }
}

/** What a submit should do once any in-flight send of another tab is over.
 *  - `proceed`: send a request;
 *  - `sent`: a link was mailed moments ago, show the sent screen with the wait;
 *  - `unresolved`: an earlier request never reported back (see
 *    `recentSendDecision`); show the sent screen with "send again" and do NOT
 *    send on the person's behalf;
 *  - `aborted`: the form went away (unmounted) while waiting; do nothing. */
export type RecentSendWait =
  | { kind: "proceed" }
  | { kind: "sent"; secondsLeft: number }
  | { kind: "unresolved" }
  | { kind: "aborted" };

/**
 * The submit's view of this browser's record for `address`. When another
 * tab's request is still in flight it waits, reading the record again every
 * PENDING_POLL_MS, until that request was sent (`sent`), failed (its record
 * disappears: `proceed`) or PENDING_WAIT_MS passed without an outcome
 * (`unresolved`). `onWaiting` runs once when the wait starts, so the form can
 * say it is sending; `signal` stops the wait when the form unmounts, so no
 * request is made for a form that is gone.
 */
export async function awaitRecentSend(
  flow: MailFlow,
  address: string,
  windowSeconds: number,
  opts: { onWaiting?: () => void; signal?: AbortSignal } = {},
): Promise<RecentSendWait> {
  const { onWaiting, signal } = opts;
  const started = Date.now();
  let announced = false;
  for (;;) {
    if (signal?.aborted) return { kind: "aborted" };
    let raw: string | null = null;
    try {
      const store = storage();
      if (!store) return { kind: "proceed" };
      raw = store.getItem(SENT_KEY_PREFIX + flow);
      if (isStaleRecord(raw, Date.now(), windowSeconds)) {
        store.removeItem(SENT_KEY_PREFIX + flow);
        return { kind: "proceed" };
      }
    } catch {
      return { kind: "proceed" };
    }
    const decision = recentSendDecision(raw, flow, address, Date.now(), windowSeconds);
    if (decision.kind !== "wait") return decision;
    if (Date.now() - started >= PENDING_WAIT_MS) return { kind: "unresolved" };
    if (!announced) {
      announced = true;
      onWaiting?.();
    }
    await new Promise((resolve) => setTimeout(resolve, PENDING_POLL_MS));
  }
}

/**
 * What "send again" does on the check-your-email screen when it repeats the
 * signUp itself (the earlier request never reported back). It goes through
 * the same guard as a submit:
 * - `stop`: the form went away while waiting;
 * - `show_wait`: a link was mailed moments ago (another tab, or the earlier
 *   request finally answered): show the remaining wait, send nothing, and keep
 *   "send again" repeating the signUp once the wait is over;
 * - `send`: nothing was mailed (`proceed`), or the earlier request is still
 *   unresolved. Unresolved alone never sends on the person's behalf (a submit
 *   stops on it), but here the person pressed "send again" for exactly that
 *   case: the press is their explicit choice.
 */
export type RetryBySignUpStep = "stop" | "show_wait" | "send";

export function retryBySignUpStep(recent: RecentSendWait): RetryBySignUpStep {
  if (recent.kind === "aborted") return "stop";
  if (recent.kind === "sent") return "show_wait";
  return "send";
}

/** Remember a completed send. `secondsLeft` (a throttle that named its wait:
 *  the earlier mail is in the inbox) dates the record so exactly that wait is
 *  left of the window. */
export function rememberSend(
  flow: MailFlow,
  address: string,
  windowSeconds: number,
  secondsLeft?: number,
): void {
  try {
    storage()?.setItem(SENT_KEY_PREFIX + flow, sentRecord(flow, address, sentAtFor(Date.now(), windowSeconds, secondsLeft)));
  } catch {
    // Private mode or blocked storage: the guard is a convenience only.
    return;
  }
  scheduleExpiry(flow, windowSeconds);
}

/** The send time that leaves `secondsLeft` of the window at `nowMs` (now
 *  when no wait was named, or it is out of range). */
export function sentAtFor(nowMs: number, windowSeconds: number, secondsLeft?: number): number {
  if (secondsLeft === undefined || !(secondsLeft > 0) || secondsLeft >= windowSeconds) return nowMs;
  return nowMs - (windowSeconds - secondsLeft) * 1000;
}

/** Remove the record once the window is over, even if nothing reads it again
 *  (an open tab). Only an expired record is removed: a newer send keeps its own. */
function scheduleExpiry(flow: MailFlow, windowSeconds: number): void {
  try {
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        try {
          const store = storage();
          if (store && isStaleRecord(store.getItem(SENT_KEY_PREFIX + flow), Date.now(), windowSeconds)) {
            store.removeItem(SENT_KEY_PREFIX + flow);
          }
        } catch {
          // Nothing to do.
        }
      }, recordExpiryDelayMs(windowSeconds));
    }
  } catch {
    // Nothing to do.
  }
}

/**
 * Two tabs racing: the record is written BEFORE the auth call (a "pending"
 * send), so a second tab submitting meanwhile sees it and waits for its
 * outcome (`awaitRecentSend`) instead of treating it as a completed send. Returns the record's time, the handle
 * `clearPendingSend` needs when the call then fails (null when storage is
 * unavailable). A successful send rewrites it with `rememberSend`.
 */
export function markPendingSend(flow: MailFlow, address: string, windowSeconds: number): number | null {
  const at = Date.now();
  try {
    const store = storage();
    if (!store) return null;
    store.setItem(SENT_KEY_PREFIX + flow, pendingRecord(flow, address, at));
  } catch {
    return null;
  }
  scheduleExpiry(flow, windowSeconds);
  return at;
}

/** The stored form of a pending send: the same record, marked pending. */
export function pendingRecord(flow: MailFlow, address: string, at: number): string {
  return JSON.stringify({ k: mailAddressKey(flow, address), at, p: 1 });
}

/** Whether `raw` is still exactly the pending record this tab wrote (same
 *  address, same time): only then may a failed call remove it. A record a
 *  later send (this or another tab) wrote is kept. */
export function isOwnPendingRecord(raw: string | null, flow: MailFlow, address: string, at: number): boolean {
  const rec = parseRecord(raw);
  return !!rec && rec.k === mailAddressKey(flow, address) && rec.at === at;
}

/** The auth call that was marked pending did not mail a link: remove the
 *  pending record so the person can retry at once. */
export function clearPendingSend(flow: MailFlow, address: string, at: number | null): void {
  if (at === null) return;
  try {
    const store = storage();
    if (store && isOwnPendingRecord(store.getItem(SENT_KEY_PREFIX + flow), flow, address, at)) {
      store.removeItem(SENT_KEY_PREFIX + flow);
    }
  } catch {
    // Nothing to do.
  }
}

/** Removes the record once the flow is finished (for example the new password
 *  was saved). */
export function forgetSend(flow: MailFlow): void {
  try {
    storage()?.removeItem(SENT_KEY_PREFIX + flow);
  } catch {
    // Nothing to do.
  }
}
