/**
 * Keeps the link the person was already mailed working in THIS browser.
 *
 * The browser Supabase client runs the PKCE flow: every `signUp`, `resend` and
 * `resetPasswordForEmail` stores a new code verifier under the fixed key
 * `<storageKey>-code-verifier`, and the mailed link can be completed only with
 * the verifier of the request that sent it (our links carry no per-flow id, so
 * the exchange reads that fixed key). With the pinned auth-js (2.119.x):
 *
 * - a repeat request that SUCCEEDS replaces the verifier, so the earlier link
 *   stops working here (the new mail carries the working one);
 * - a repeat request that FAILS (for example the per-address throttle, which
 *   the forms show as "check your e-mail") deletes the fixed key, so the
 *   earlier link stops working here and no new mail is coming.
 *
 * Two client-side guards, no change to any server call:
 * 1. `secondsLeftForRecentSend` / `rememberSend`: within the resend window a
 *    repeat submit for an address this browser was just mailed does not call
 *    Supabase again; the form shows its sent screen with the remaining wait.
 * 2. `keepVerifierOnFailure`: a call that is still made and fails puts the
 *    earlier verifier back.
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
  if (!raw || !address.trim()) return 0;
  let rec: unknown;
  try {
    rec = JSON.parse(raw);
  } catch {
    return 0;
  }
  if (!rec || typeof rec !== "object") return 0;
  const { k, at } = rec as { k?: unknown; at?: unknown };
  if (k !== mailAddressKey(flow, address) || typeof at !== "number") return 0;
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

export function readRecentSend(flow: MailFlow, address: string, windowSeconds: number): number {
  try {
    const raw = storage()?.getItem(SENT_KEY_PREFIX + flow) ?? null;
    return secondsLeftForRecentSend(raw, flow, address, Date.now(), windowSeconds);
  } catch {
    return 0;
  }
}

export function rememberSend(flow: MailFlow, address: string): void {
  try {
    storage()?.setItem(SENT_KEY_PREFIX + flow, sentRecord(flow, address, Date.now()));
  } catch {
    // Private mode or blocked storage: the guard is a convenience only.
  }
}

/** The part of a storage adapter this guard uses (auth-js `SupportedStorage`). */
export type VerifierStore = {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
};

/**
 * Runs `call`; when it fails (`failed(result)` or a throw) and the fixed
 * verifier key no longer holds what it held before the call, the earlier value
 * is written back. A missing store or key runs `call` unchanged.
 */
export async function keepVerifierOnFailure<T>(
  store: VerifierStore | null,
  key: string | null,
  call: () => Promise<T>,
  failed: (result: T) => boolean,
): Promise<T> {
  if (!store || !key) return call();
  let before: string | null = null;
  try {
    before = await store.getItem(key);
  } catch {
    return call();
  }
  const restore = async () => {
    if (before === null) return;
    try {
      if ((await store.getItem(key)) !== before) await store.setItem(key, before);
    } catch {
      // Nothing more can be done in this browser; the server call is unaffected.
    }
  };
  let result: T;
  try {
    result = await call();
  } catch (e) {
    await restore();
    throw e;
  }
  if (failed(result)) await restore();
  return result;
}

/** The browser client's own storage adapter and fixed verifier key, read from
 *  the auth client instance (so the cookie encoding stays the library's). */
export function verifierStoreOf(auth: unknown): { store: VerifierStore | null; key: string | null } {
  const a = auth as { storage?: unknown; storageKey?: unknown } | null;
  const store = a?.storage as Partial<VerifierStore> | undefined;
  if (
    !store ||
    typeof store.getItem !== "function" ||
    typeof store.setItem !== "function" ||
    typeof a?.storageKey !== "string"
  ) {
    return { store: null, key: null };
  }
  return { store: store as VerifierStore, key: `${a.storageKey}-code-verifier` };
}
