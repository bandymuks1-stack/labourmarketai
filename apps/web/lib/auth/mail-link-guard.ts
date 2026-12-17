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
 * own stored state: this module keeps only its own records, one per address
 * (a hash of the address, salted per browser, and the send time), each removed
 * once its own window is over. One key per flow holds at most MAX_RECORDS of
 * them, so a send to one address never replaces or clears another address's
 * record. Expired records are removed whenever this module loads or reads
 * them, so none outlives the next visit to an auth page even when the tab
 * that wrote it closed before its timer ran.
 */

import { RESEND_COOLDOWN_SECONDS } from "@/lib/auth/email-confirm";

export type MailFlow = "signup" | "recovery";

const FLOWS: readonly MailFlow[] = ["signup", "recovery"];
const SENT_KEY_PREFIX = "lm.auth.mail-sent.v1.";
/** A random value per browser, mixed into every address hash, so a stored
 *  hash cannot be matched against known addresses hashed elsewhere. */
const SALT_KEY = "lm.auth.mail-sent.salt.v1";
/** The most recent addresses whose records one flow keeps. */
export const MAX_RECORDS = 5;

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

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** This browser's salt, created on first use; "" where storage is
 *  unavailable (no record is kept there either). */
export function browserSalt(): string {
  try {
    const store = storage();
    if (!store) return "";
    const kept = store.getItem(SALT_KEY);
    if (kept && /^[0-9a-f]{32}$/.test(kept)) return kept;
    const salt = randomSalt();
    store.setItem(SALT_KEY, salt);
    return salt;
  } catch {
    return "";
  }
}

export function mailAddressKey(flow: MailFlow, address: string, salt: string = browserSalt()): string {
  return hashKey(`${salt}:${flow}:${address.trim().toLowerCase()}`);
}

/** What the signup guard keys on: the address (or invitation) AND the safe
 *  return path the mailed link carries, so a send for one destination (an
 *  ordinary signup) never suppresses a send for another (an assistant's
 *  authorization link) within the window. */
export function signupGuardAddress(address: string, returnPath: string | null): string {
  return returnPath ? `${address}|next:${hashKey(returnPath)}` : address;
}

/** The stored form of one successful send of `flow` to `address`. */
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
  const rec = findRecord(raw, flow, address);
  if (!rec || rec.pending) return 0;
  return secondsLeft(rec.at, nowMs, windowSeconds);
}

/** Whether the whole stored value can be removed: unreadable, or no record in
 *  it is still inside its window (each expires by its own send time; a clock
 *  that went backwards counts as expired). A live record for ANY address keeps
 *  the value (it still protects that address's link). */
export function isStaleRecord(raw: string | null, nowMs: number, windowSeconds: number): boolean {
  if (raw === null) return false;
  return liveRecords(raw, nowMs, windowSeconds).length === 0;
}

/** The stored value with only the records still inside their window; null
 *  when none is left (the key is then removed). */
export function prunedRecords(raw: string | null, nowMs: number, windowSeconds: number): string | null {
  const live = liveRecords(raw, nowMs, windowSeconds);
  return live.length ? serializeRecords(live) : null;
}

/** The stored value after `rec` replaced the record for its own address:
 *  expired records dropped, the most recent MAX_RECORDS kept. */
export function withRecord(raw: string | null, rec: string, nowMs: number, windowSeconds: number): string {
  const next = parseRecords(rec)?.[0];
  const live = liveRecords(raw, nowMs, windowSeconds).filter((r) => !next || r.k !== next.k);
  if (next) live.push(next);
  return serializeRecords(live.slice(-MAX_RECORDS));
}

/** The stored value without the record for `address` (other addresses kept);
 *  null when nothing is left. */
export function withoutRecord(raw: string | null, flow: MailFlow, address: string): string | null {
  const key = mailAddressKey(flow, address);
  const rest = (parseRecords(raw) ?? []).filter((r) => r.k !== key);
  return rest.length ? serializeRecords(rest) : null;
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
  const rec = findRecord(raw, flow, address);
  if (!rec) return { kind: "proceed" };
  if (rec.pending) {
    const age = nowMs - rec.at;
    if (age < 0) return { kind: "proceed" };
    return age < PENDING_WAIT_MS ? { kind: "wait" } : { kind: "unresolved" };
  }
  const left = secondsLeft(rec.at, nowMs, windowSeconds);
  return left > 0 ? { kind: "sent", secondsLeft: left } : { kind: "proceed" };
}

type StoredRecord = { k: string; at: number; pending: boolean };

function parseOne(rec: unknown): StoredRecord | null {
  if (!rec || typeof rec !== "object") return null;
  const { k, at, p } = rec as { k?: unknown; at?: unknown; p?: unknown };
  if (typeof k !== "string" || typeof at !== "number") return null;
  return { k, at, pending: p === 1 };
}

/** The records in a stored value (a list, or one record); null when the value
 *  is unreadable. Unreadable entries are dropped. */
function parseRecords(raw: string | null): StoredRecord[] | null {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = Array.isArray(value) ? value : [value];
  return list.map(parseOne).filter((r): r is StoredRecord => r !== null);
}

function findRecord(raw: string | null, flow: MailFlow, address: string): StoredRecord | null {
  const key = mailAddressKey(flow, address);
  return parseRecords(raw)?.find((r) => r.k === key) ?? null;
}

function liveRecords(raw: string | null, nowMs: number, windowSeconds: number): StoredRecord[] {
  return (parseRecords(raw) ?? []).filter((r) => secondsLeft(r.at, nowMs, windowSeconds) > 0);
}

function serializeRecords(recs: StoredRecord[]): string {
  return JSON.stringify(recs.map((r) => (r.pending ? { k: r.k, at: r.at, p: 1 } : { k: r.k, at: r.at })));
}

/** Writes `value` under the flow's key, or removes the key for null. */
function putRecords(store: Storage, flow: MailFlow, value: string | null): void {
  if (value === null) store.removeItem(SENT_KEY_PREFIX + flow);
  else store.setItem(SENT_KEY_PREFIX + flow, value);
}

/** Drops every flow's expired records from storage (and an unreadable
 *  value). Runs when the module loads and before every read or write. */
export function pruneExpiredSends(windowSeconds: number = RESEND_COOLDOWN_SECONDS): void {
  try {
    const store = storage();
    if (!store) return;
    const now = Date.now();
    for (const flow of FLOWS) pruneStored(store, flow, now, windowSeconds);
  } catch {
    // Nothing to do.
  }
}

/** Drops this flow's expired records from storage; returns what is left. */
function pruneStored(store: Storage, flow: MailFlow, nowMs: number, windowSeconds: number): string | null {
  const raw = store.getItem(SENT_KEY_PREFIX + flow);
  const next = prunedRecords(raw, nowMs, windowSeconds);
  if (next !== raw) putRecords(store, flow, next);
  return next;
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

/** Seconds left for `address`; removes expired records so no hash lingers in
 *  the browser. */
export function readRecentSend(flow: MailFlow, address: string, windowSeconds: number): number {
  try {
    const store = storage();
    if (!store) return 0;
    pruneExpiredSends(windowSeconds);
    const now = Date.now();
    return secondsLeftForRecentSend(pruneStored(store, flow, now, windowSeconds), flow, address, now, windowSeconds);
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
  pruneExpiredSends(windowSeconds);
  for (;;) {
    if (signal?.aborted) return { kind: "aborted" };
    let raw: string | null = null;
    try {
      const store = storage();
      if (!store) return { kind: "proceed" };
      raw = pruneStored(store, flow, Date.now(), windowSeconds);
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

/** The Web Locks name every tab of this origin takes around "check the record,
 *  then mark this send pending", so two tabs cannot both see no record and
 *  both send (the second would replace the verifier the first link needs). */
export const SEND_LOCK_NAME = "lm-auth-mail-send";

type LockRequester = { request: (name: string, cb: () => unknown) => Promise<unknown> };

/** Runs `fn` while holding SEND_LOCK_NAME when the browser has the Web Locks
 *  API; otherwise runs it directly (the earlier, unlocked behaviour). */
export async function withSendLock<T>(fn: () => T | Promise<T>): Promise<T> {
  let locks: LockRequester | undefined;
  try {
    const nav = typeof navigator !== "undefined" ? (navigator as unknown as { locks?: LockRequester }) : undefined;
    locks = nav?.locks && typeof nav.locks.request === "function" ? nav.locks : undefined;
  } catch {
    locks = undefined;
  }
  if (!locks) return fn();
  return (await locks.request(SEND_LOCK_NAME, () => fn())) as T;
}

/** A send this tab may make now: its pending record is written (`pendingAt`,
 *  null when storage is unavailable), and every other record of both flows is
 *  dropped (`forgetOtherAddresses`). */
export type ClaimedSend = { kind: "claimed"; pendingAt: number | null };

/**
 * `awaitRecentSend`, and when it lets a send through, the check and the
 * pending mark again as ONE step under SEND_LOCK_NAME: a tab that claimed the
 * address between this tab's check and its mark is then seen (its pending
 * record), and this tab waits for its outcome instead of sending a second
 * request. With `claimUnresolved` an `unresolved` record is claimed too (the
 * person pressed "send again" for exactly that case).
 *
 * The request replaces the one verifier this browser keeps for every flow, so
 * any other link mailed from here (another address, or the other flow) no
 * longer works here: those records are dropped before the mark, so retrying
 * such an address sends a fresh link instead of showing a wait for a dead one.
 */
export async function claimRecentSend(
  flow: MailFlow,
  address: string,
  windowSeconds: number,
  opts: { onWaiting?: () => void; signal?: AbortSignal; claimUnresolved?: boolean } = {},
): Promise<RecentSendWait | ClaimedSend> {
  const { claimUnresolved = false, ...waitOpts } = opts;
  const mayClaim = (kind: string): boolean => kind === "proceed" || (claimUnresolved && kind === "unresolved");
  for (;;) {
    const recent = await awaitRecentSend(flow, address, windowSeconds, waitOpts);
    if (!mayClaim(recent.kind)) return recent;
    const claimed = await withSendLock((): ClaimedSend | null => {
      if (opts.signal?.aborted) return null;
      let raw: string | null = null;
      try {
        const store = storage();
        raw = store ? pruneStored(store, flow, Date.now(), windowSeconds) : null;
      } catch {
        raw = null;
      }
      const decision = recentSendDecision(raw, flow, address, Date.now(), windowSeconds);
      if (!mayClaim(decision.kind)) return null;
      forgetOtherAddresses(flow, address);
      return { kind: "claimed", pendingAt: markPendingSend(flow, address, windowSeconds) };
    });
    if (opts.signal?.aborted) {
      // The form went away: no request follows, so its mark must not hold
      // another tab back.
      if (claimed) clearPendingSend(flow, address, claimed.pendingAt);
      return { kind: "aborted" };
    }
    if (claimed) return claimed;
    // Another tab claimed the address meanwhile: wait for its outcome.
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
    const now = Date.now();
    writeRecord(flow, sentRecord(flow, address, sentAtFor(now, windowSeconds, secondsLeft)), now, windowSeconds);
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

/** Replaces the record for its own address in the flow's stored list. */
function writeRecord(flow: MailFlow, rec: string, nowMs: number, windowSeconds: number): void {
  const store = storage();
  if (!store) throw new Error("no storage");
  pruneExpiredSends(windowSeconds);
  store.setItem(SENT_KEY_PREFIX + flow, withRecord(store.getItem(SENT_KEY_PREFIX + flow), rec, nowMs, windowSeconds));
}

/** Remove expired records once the window is over, even if nothing reads them
 *  again (an open tab). Only expired records are removed: a newer send, or
 *  another address's, keeps its own. */
function scheduleExpiry(flow: MailFlow, windowSeconds: number): void {
  try {
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        try {
          const store = storage();
          if (store) pruneStored(store, flow, Date.now(), windowSeconds);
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
    writeRecord(flow, pendingRecord(flow, address, at), at, windowSeconds);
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

/** Whether the record for `address` in `raw` is still exactly the pending
 *  record this tab wrote (same time): only then may a failed call remove it.
 *  A record a later send (this or another tab) wrote is kept. */
export function isOwnPendingRecord(raw: string | null, flow: MailFlow, address: string, at: number): boolean {
  const rec = findRecord(raw, flow, address);
  return !!rec && rec.at === at;
}

/** The auth call that was marked pending did not mail a link: remove its
 *  pending record (only that address's) so the person can retry at once. */
export function clearPendingSend(flow: MailFlow, address: string, at: number | null): void {
  if (at === null) return;
  try {
    const store = storage();
    const raw = store?.getItem(SENT_KEY_PREFIX + flow) ?? null;
    if (store && isOwnPendingRecord(raw, flow, address, at)) {
      putRecords(store, flow, withoutRecord(raw, flow, address));
    }
  } catch {
    // Nothing to do.
  }
}

/**
 * A request for `address` in `flow` is about to go out. The auth library keeps
 * ONE code verifier per browser, shared by signup, resend AND password
 * recovery, so that request makes every earlier link mailed from here unusable
 * here, whichever flow sent it and whichever address it went to. Every other
 * record of BOTH flows is dropped, so retrying such an address sends a fresh
 * link (one more mail) instead of pointing at a dead one. Only the record for
 * `address` in `flow` itself is kept.
 */
export function forgetOtherAddresses(flow: MailFlow, address: string): void {
  try {
    const store = storage();
    if (!store) return;
    const key = mailAddressKey(flow, address);
    for (const f of FLOWS) {
      const raw = store.getItem(SENT_KEY_PREFIX + f);
      const kept = f === flow ? (parseRecords(raw) ?? []).filter((r) => r.k === key) : [];
      const next = kept.length ? serializeRecords(kept) : null;
      if (next !== raw) putRecords(store, f, next);
    }
  } catch {
    // Nothing to do.
  }
}

/** Removes the record for `address` once its flow is finished (for example
 *  the new password was saved); other addresses' records are kept. */
export function forgetSend(flow: MailFlow, address: string): void {
  try {
    const store = storage();
    if (store) putRecords(store, flow, withoutRecord(store.getItem(SENT_KEY_PREFIX + flow), flow, address));
  } catch {
    // Nothing to do.
  }
}

// Expired records go as soon as any page that uses the guard loads.
if (typeof window !== "undefined") pruneExpiredSends();
