/**
 * THE CANONICAL `signup_completed` READING (owner requirement 2026-12-04):
 * one completed registration counts EXACTLY ONCE, so every reader counts ONE
 * completion per ACCOUNT — the account's EARLIEST `signup_completed` row.
 *
 * From migration 20261204150000 on, the database writes at most one row per
 * (account, environment) (`record_signup_completed_v1`), so the earliest row
 * IS that canonical row. Before it, the browser path could write the same
 * registration several times (two tabs, a reload, another device): those
 * later rows are duplicates and are never counted. A row without an account
 * cannot be attributed to a registration and is not counted.
 *
 * The SQL reader (`ops_product_metrics_v1.signup_completed_7d`) holds the
 * same definition. PURE: no IO, so the rule is pinned by unit tests.
 */
import { FUNNEL_EVENTS } from "./funnel-events";

export type SignupCompletedRowLike = {
  event_name: string;
  profile_id?: string | null;
  created_at?: string | null;
  id?: string | null;
};

/**
 * The rows that count, out of rows already filtered to one population and
 * one window. `countedBefore` holds accounts whose earliest row lies BEFORE
 * the window: their in-window rows are duplicates and do not count.
 */
export function canonicalSignupCompletedRows<T extends SignupCompletedRowLike>(
  rows: readonly T[],
  countedBefore: ReadonlySet<string> = new Set<string>(),
): Set<T> {
  const first = new Map<string, T>();
  for (const r of rows) {
    if (r.event_name !== FUNNEL_EVENTS.signupCompleted) continue;
    const account = r.profile_id;
    if (!account || countedBefore.has(account)) continue;
    const held = first.get(account);
    if (!held || isEarlier(r, held)) first.set(account, r);
  }
  return new Set(first.values());
}

function isEarlier(a: SignupCompletedRowLike, b: SignupCompletedRowLike): boolean {
  const ta = a.created_at ? Date.parse(a.created_at) : Number.POSITIVE_INFINITY;
  const tb = b.created_at ? Date.parse(b.created_at) : Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta < tb;
  return (a.id ?? "") < (b.id ?? "");
}
