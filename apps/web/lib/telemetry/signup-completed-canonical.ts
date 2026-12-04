/**
 * THE CANONICAL `signup_completed` READING (owner requirement 2026-12-04):
 * one completed registration counts EXACTLY ONCE, so every reader counts ONE
 * completion per ACCOUNT.
 *
 * WHICH ROW (migration 20261204150000, Codex P2):
 *   - an account WITH a CANONICAL row (`session_id = 'server:signup'`,
 *     written by the database recorder `record_signup_completed_v1` when
 *     onboarding completed, dated at `profiles.onboarded_at`) counts at THAT
 *     row. Its legacy rows are ignored: the old browser path fired when the
 *     person ARRIVED at onboarding, so an earlier legacy row must never hide
 *     or move the real completion;
 *   - an account WITHOUT a canonical row counts at its earliest LEGACY row
 *     (the old browser path, any other session id; none can be written after
 *     the migration), and ONLY when its onboarding is complete. For accounts
 *     that did finish it keeps past weeks as they were (no canonical row can
 *     be written for a past completion: its consent is not known
 *     server-side).
 * NEVER countable: a relabelled duplicate (`server:signup:dup`), a row
 * without an account.
 *
 * The SQL reader (`ops_product_metrics_v1.signup_completed_7d`) holds the
 * same definition. PURE: no IO, so the rule is pinned by unit tests.
 */
import { FUNNEL_EVENTS } from "./funnel-events";

/** The canonical row's session label (SIGNUP_COMPLETED_SOURCE = "signup"). */
export const CANONICAL_SIGNUP_SESSION = "server:signup";

/** Metadata keys never sent with `signup_completed` (Codex P2): a
 *  registration is the person's own, so no caller-supplied organization
 *  attribution rides on it. The database recorder drops them too (its
 *  allowlist is the app's minus these); if an organization is ever
 *  attributed to a registration, the server derives it. */
export const SIGNUP_COMPLETED_DROPPED_KEYS: readonly string[] = [
  "organization_id",
  "org_role",
  "billing_subject",
];

export type SignupCompletedRowLike = {
  event_name: string;
  profile_id?: string | null;
  session_id?: string | null;
  created_at?: string | null;
  id?: string | null;
};

/** What a reader must know beyond the rows themselves. */
export type SignupCompletedReadContext = {
  /** Accounts whose COUNTED completion lies BEFORE the window: counted then,
   *  so their in-window rows are not counted again. */
  countedBefore: ReadonlySet<string>;
  /** Accounts whose onboarding is complete (`profiles.onboarded_at` set):
   *  only their legacy rows are countable. */
  onboarded: ReadonlySet<string>;
  /** Accounts known to have a canonical row OUTSIDE the rows passed (before
   *  the window). Their legacy rows never count. Canonical rows among the
   *  rows passed are seen directly. */
  canonical?: ReadonlySet<string>;
};

export const EMPTY_SIGNUP_CONTEXT: SignupCompletedReadContext = {
  countedBefore: new Set<string>(),
  onboarded: new Set<string>(),
  canonical: new Set<string>(),
};

/** Pure: the row's kind by its shape. */
export function signupCompletedRowKind(
  sessionId: string | null | undefined,
): "canonical" | "duplicate" | "legacy" {
  if (sessionId === CANONICAL_SIGNUP_SESSION) return "canonical";
  if (typeof sessionId === "string" && sessionId.startsWith(CANONICAL_SIGNUP_SESSION)) return "duplicate";
  return "legacy";
}

/** Pure: may this row count at all (before the once-per-account rule)?
 *  `canonical` = accounts that have a canonical row: their legacy rows never
 *  count. */
export function isCountableSignupCompletedRow(
  r: SignupCompletedRowLike,
  onboarded: ReadonlySet<string>,
  canonical: ReadonlySet<string> = new Set<string>(),
): boolean {
  if (r.event_name !== FUNNEL_EVENTS.signupCompleted) return false;
  const account = r.profile_id;
  if (!account) return false;
  const kind = signupCompletedRowKind(r.session_id);
  if (kind === "canonical") return true;
  if (kind === "duplicate") return false;
  return onboarded.has(account) && !canonical.has(account);
}

/** Pure: the accounts with a canonical row among `rows`. */
export function accountsWithCanonicalSignupRow(rows: readonly SignupCompletedRowLike[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (
      r.event_name === FUNNEL_EVENTS.signupCompleted &&
      r.profile_id &&
      signupCompletedRowKind(r.session_id) === "canonical"
    ) {
      out.add(r.profile_id);
    }
  }
  return out;
}

/**
 * The rows that count, out of rows already filtered to one population and
 * one window: per account, its canonical row when it has one (here or in
 * `ctx.canonical`), else its earliest countable legacy row; nothing for an
 * account counted before the window.
 */
export function canonicalSignupCompletedRows<T extends SignupCompletedRowLike>(
  rows: readonly T[],
  ctx: SignupCompletedReadContext = EMPTY_SIGNUP_CONTEXT,
): Set<T> {
  const canonical = new Set<string>([...(ctx.canonical ?? []), ...accountsWithCanonicalSignupRow(rows)]);
  const first = new Map<string, T>();
  for (const r of rows) {
    if (!isCountableSignupCompletedRow(r, ctx.onboarded, canonical)) continue;
    const account = r.profile_id as string;
    if (ctx.countedBefore.has(account)) continue;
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
