import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

/**
 * REQUEST-SCOPED MEMOS THAT ALSO HOLD INSIDE SERVER ACTIONS (DB load,
 * 2026-12-02).
 *
 * React `cache()` memoises only while React RENDERS. A server action runs
 * outside the render, so there every `createClient()` built a new client and
 * every reader validated the user again (`/auth/v1/user`) and resolved the
 * workspace again. Production edge logs: one home render cost 25–49 user
 * validations and ~10 repeated workspace resolutions, almost all from the
 * home's mount-time loader actions.
 *
 * Two mechanisms, both bounded to ONE request and NEVER module-wide data:
 *
 *  1. `memoOnRequest(store, …)` — keyed on the request's own `cookies()`
 *     store object through a WeakMap. Next returns the SAME store object for
 *     every `await cookies()` within one request phase (Next 15.5,
 *     `next/dist/server/request/cookies.js`: `case 'request'` picks
 *     `workUnitStore.userspaceMutableCookies` in an action / `.cookies` in a
 *     render, and `makeUntracked(Exotic)Cookies` resolves to that same
 *     object, cached per object in `CachedCookies`). A different request has
 *     a different store, so nothing is ever shared across requests or users;
 *     the WeakMap lets the entry go with the request. The key also carries a
 *     hash of the session cookies AS THEY STAND NOW: a sign-in, sign-out or
 *     token refresh inside the request rewrites them, so the next lookup
 *     misses and builds afresh.
 *
 *  2. `withReadOnlyScope(fn)` / `readOnlyScoped(name, fn)` — an explicit,
 *     opt-in scope for loader actions that do not change WHO the caller acts
 *     as. Inside it, the workspace, employer-company and session-profile
 *     resolutions run once. "Read-only" is about those three facts: a loader
 *     may still write elsewhere (the employer brief produces its learning
 *     review queue rows), but nothing in it switches the workspace, the role
 *     or the session. Defence in depth: the three writers that DO change
 *     those facts (`setActiveRoleCore`, `switchActiveWorkspaceCore`, the
 *     workspace-pointer cookie writes) call `forgetReadOnlyScope()`, which
 *     empties the current scope and turns its memo off for the rest of the
 *     run, so even a future loader that reached one of them could not serve
 *     a pre-write answer. Outside a scope that call does nothing. The
 *     AsyncLocalStorage instance holds no data; each run gets its own state.
 */

/** The session cookies of `@supabase/ssr` (`sb-<ref>-auth-token[.N]`). */
export function isSessionCookie(name: string): boolean {
  return name.startsWith("sb-") && name.includes("auth-token");
}

type CookieStoreLike = { getAll(): { name: string; value: string }[] };

/** A hash of the session cookies as they stand now. Never the tokens themselves. */
export function sessionFingerprint(store: CookieStoreLike): string {
  const session = store
    .getAll()
    .filter((c) => isSessionCookie(c.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}=${c.value}`)
    .join(";");
  return createHash("sha256").update(session).digest("hex").slice(0, 32);
}

const perRequest = new WeakMap<object, Map<string, unknown>>();

/**
 * The value `make()` produced for `name` in THIS request with THESE session
 * cookies; built once. `store` is the request's `cookies()` store.
 */
export function memoOnRequest<T>(store: CookieStoreLike & object, name: string, make: () => T): T {
  let entries = perRequest.get(store);
  if (!entries) {
    entries = new Map();
    perRequest.set(store, entries);
  }
  const key = `${name}|${sessionFingerprint(store)}`;
  if (entries.has(key)) return entries.get(key) as T;
  const value = make();
  entries.set(key, value);
  return value;
}

type ScopeState = { memo: Map<string, Promise<unknown>>; off: boolean };
const readOnlyScope = new AsyncLocalStorage<ScopeState>();

/** Runs a loader action with request-scoped workspace / session resolutions. */
export function withReadOnlyScope<T>(fn: () => Promise<T>): Promise<T> {
  return readOnlyScope.run({ memo: new Map(), off: false }, fn);
}

/**
 * Called by every writer of the workspace, the active role or the workspace
 * pointer: inside a scope, forget every memoised resolution and stop
 * memoising for the rest of this run. Outside a scope it does nothing.
 */
export function forgetReadOnlyScope(): void {
  const state = readOnlyScope.getStore();
  if (!state) return;
  state.memo.clear();
  state.off = true;
}

/** True inside `withReadOnlyScope` (for tests and diagnostics). */
export function inReadOnlyScope(): boolean {
  return readOnlyScope.getStore() !== undefined;
}

/**
 * `fn`, answered once per read-only scope (per argument list). Outside a
 * scope it is `fn` itself, unchanged. A rejected read is not kept.
 */
export function readOnlyScoped<A extends unknown[], T>(
  name: string,
  fn: (...args: A) => Promise<T>,
): (...args: A) => Promise<T> {
  return (...args: A) => {
    const state = readOnlyScope.getStore();
    if (!state || state.off) return fn(...args);
    const memo = state.memo;
    const key = `${name}|${JSON.stringify(args)}`;
    const hit = memo.get(key) as Promise<T> | undefined;
    if (hit) return hit;
    const run = fn(...args);
    memo.set(key, run);
    run.catch(() => memo.delete(key));
    return run;
  };
}
