/**
 * THE CANONICAL `signup_completed` READING (owner requirement 2026-12-04):
 * one completed registration counts EXACTLY ONCE, so every reader counts ONE
 * completion per ACCOUNT.
 *
 * ONLY an account whose onboarding is complete (`profiles.onboarded_at` set)
 * counts at all, and never a synthetic QA identity (isSyntheticViewer).
 *
 * WHICH ROW (migration 20261208190000, Codex P2):
 *   - an account WITH a CANONICAL row (`session_id = 'server:signup'`,
 *     written by the database recorder `record_signup_completed_v1` when
 *     onboarding completed, dated at `profiles.onboarded_at`) counts at THAT
 *     row. Its legacy rows are ignored: the old browser path fired when the
 *     person ARRIVED at onboarding, so an earlier legacy row must never hide
 *     or move the real completion;
 *   - an account WITHOUT a canonical row counts at its earliest LEGACY row
 *     (the old browser path, any other session id; none can be written after
 *     the migration), ONLY when its onboarding completed BEFORE THE CUTOVER
 *     (`profiles.onboarded_at` < the cutover the migration recorded,
 *     `signup_completed_cutover_v1()`; Codex P2). For accounts that did
 *     finish before it, it keeps past weeks as they were (no canonical row
 *     can be written for a past completion: its consent is not known
 *     server-side). A legacy row is an ARRIVAL, so for a completion AFTER
 *     the cutover only the recorder's consented row counts: an arrival
 *     before it never counts a later completion with analytics refused.
 * NEVER countable: a relabelled duplicate (`server:signup:dup`), a
 * pre-cutover client claim of the canonical label (`server:signup:untrusted`,
 * Codex P1: the old insert policy let a client choose its session id), a row
 * without an account.
 *
 * WHEN (Codex P3 2026-12-05): an account counts at its COMPLETION. The
 * canonical row is dated at `onboarded_at`; a legacy-only account is dated at
 * its `onboarded_at`, never at the arrival row's own time. The SQL reader
 * (`ops_product_metrics_v1.signup_completed_7d`) and the admin funnel
 * (a reader given `window` and `completedAt`) bucket the same way: inside
 * the window when `start < t <= end` (the SQL `> now() - interval`), UTC
 * instants. PURE: no IO, so the rule is pinned by unit tests.
 */
import { FUNNEL_EVENTS } from "./funnel-events";

/** The canonical row's session label (SIGNUP_COMPLETED_SOURCE = "signup"). */
export const CANONICAL_SIGNUP_SESSION = "server:signup";

/** Metadata keys never sent with `signup_completed`. A registration is the
 *  person's own, so no caller-supplied organization attribution rides on it
 *  (Codex P2); if an organization is ever attributed to a registration, the
 *  server derives it. `utm_term` is outside the documented campaign keys (a
 *  search campaign can fill it with the visitor's own typed query), so it
 *  never rides in the general metadata either (Codex P2, 2026-12-05). The
 *  database recorder drops them too (its allowlist is the app's minus
 *  these). */
export const SIGNUP_COMPLETED_DROPPED_KEYS: readonly string[] = [
  "organization_id",
  "org_role",
  "billing_subject",
  "utm_term",
  // What a sent company inquiry asked for, never a fact about a registration.
  "need_country",
  "need_profession",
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
   *  only their rows, canonical or legacy, are countable. */
  onboarded: ReadonlySet<string>;
  /** Synthetic QA identities (isSyntheticViewer): never countable. */
  synthetic?: ReadonlySet<string>;
  /** Accounts known to have a canonical row OUTSIDE the rows passed (before
   *  the window). Their legacy rows never count. Canonical rows among the
   *  rows passed are seen directly. */
  canonical?: ReadonlySet<string>;
  /** Accounts whose onboarding completed BEFORE the recorded cutover: only
   *  their legacy rows may count (Codex P2). Absent = no cutover known (the
   *  reading before the migration): every onboarded account's legacy row. */
  legacyEligible?: ReadonlySet<string>;
  /** The reader's window (ISO instants): a completion counts in it when
   *  `start < t <= end`, the SQL KPI's `> now() - interval`. Absent: every
   *  row passed is inside (the reading before 2026-12-05). */
  window?: { readonly start: string; readonly end: string };
  /** `profiles.onboarded_at` per account. With `window`, a LEGACY-only
   *  account counts in the window only when its completion is inside it
   *  (Codex P3, 2026-12-05): an arrival row inside the window of a completion
   *  before it counts nothing; the credited row may lie before the window. */
  completedAt?: ReadonlyMap<string, string>;
};

const MICROS_PER_MS = BigInt(1000);
const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/**
 * Pure: an instant as MICROSECONDS since the epoch (BigInt), or null when
 * unreadable (Codex P3, 2026-12-05). `timestamptz` keeps microseconds;
 * `Date.parse` keeps milliseconds, so `.123400Z` and `.123900Z` were the same
 * instant here and ordered differently from SQL. The fraction is read to six
 * digits (as Postgres stores it; more digits are cut), the offset applied;
 * a value with no offset is read as `Date.parse` reads it.
 */
export function instantMicros(at: string | null | undefined): bigint | null {
  if (typeof at !== "string") return null;
  const m = ISO_INSTANT.exec(at.trim());
  if (!m) {
    const ms = Date.parse(at);
    return Number.isFinite(ms) ? BigInt(ms) * MICROS_PER_MS : null;
  }
  const head = m[1]!.replace(" ", "T");
  let offset = m[3] ?? "";
  if (/^[+-]\d{2}$/.test(offset)) offset = `${offset}:00`;
  else if (/^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
  const whole = Date.parse(`${head}${offset}`);
  if (!Number.isFinite(whole)) return null;
  const fraction = BigInt(((m[2] ?? "") + "000000").slice(0, 6));
  return BigInt(whole) * MICROS_PER_MS + fraction;
}

/** Pure: is the instant `at` at or before `bound`, to the microsecond? An
 *  unreadable instant is never. */
export function isAtOrBefore(at: string | null | undefined, bound: string): boolean {
  const t = instantMicros(at);
  const b = instantMicros(bound);
  return t !== null && b !== null && t <= b;
}

/** Pure: is the instant `at` inside the window, `start < at <= end` (the
 *  SQL `> now() - interval '7 days'`)? Any offset is read as its UTC
 *  instant, to the microsecond; an unreadable instant is never inside. */
export function isInSignupWindow(
  at: string | null | undefined,
  window: { readonly start: string; readonly end: string },
): boolean {
  if (!at) return false;
  const t = instantMicros(at);
  const start = instantMicros(window.start);
  const end = instantMicros(window.end);
  if (t === null || start === null || end === null) return false;
  return t > start && t <= end;
}

export const EMPTY_SIGNUP_CONTEXT: SignupCompletedReadContext = {
  countedBefore: new Set<string>(),
  onboarded: new Set<string>(),
  canonical: new Set<string>(),
  synthetic: new Set<string>(),
};

/** Pure: the row's kind by its shape. "duplicate" covers every relabelled
 *  row (`server:signup:dup`, `server:signup:untrusted`): never counted. */
export function signupCompletedRowKind(
  sessionId: string | null | undefined,
): "canonical" | "duplicate" | "legacy" {
  if (sessionId === CANONICAL_SIGNUP_SESSION) return "canonical";
  if (typeof sessionId === "string" && sessionId.startsWith(CANONICAL_SIGNUP_SESSION)) return "duplicate";
  return "legacy";
}

/** Pure: may this row count at all (before the once-per-account rule)?
 *  Only rows of an ONBOARDED account count, the canonical row included
 *  (Codex P1). `canonical` = accounts that have a canonical row: their legacy
 *  rows never count. `legacyEligible` = accounts onboarded before the
 *  cutover: only their legacy rows count (absent: no cutover known). */
export function isCountableSignupCompletedRow(
  r: SignupCompletedRowLike,
  onboarded: ReadonlySet<string>,
  canonical: ReadonlySet<string> = new Set<string>(),
  legacyEligible?: ReadonlySet<string>,
): boolean {
  if (r.event_name !== FUNNEL_EVENTS.signupCompleted) return false;
  const account = r.profile_id;
  if (!account) return false;
  if (!onboarded.has(account)) return false;
  const kind = signupCompletedRowKind(r.session_id);
  if (kind === "canonical") return true;
  if (kind === "duplicate") return false;
  if (legacyEligible && !legacyEligible.has(account)) return false;
  return !canonical.has(account);
}

/** Pure: the accounts whose onboarding completed BEFORE the cutover (their
 *  legacy rows may count). `onboardedAt` maps an onboarded account to its
 *  `profiles.onboarded_at`. An unreadable date never qualifies. */
export function accountsOnboardedBeforeCutover(
  onboardedAt: ReadonlyMap<string, string>,
  cutoverAt: string,
): Set<string> {
  // Microseconds, as SQL compares `onboarded_at < cutover_at` (Codex P3).
  const cutover = instantMicros(cutoverAt);
  const out = new Set<string>();
  if (cutover === null) return out;
  for (const [account, at] of onboardedAt) {
    const t = instantMicros(at);
    if (t !== null && t < cutover) out.add(account);
  }
  return out;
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
 * account counted before the window. With `ctx.window`, a canonical row
 * counts only when it is inside the window, and a legacy-only account only
 * when its completion (`ctx.completedAt`) is: the date that decides is the
 * completion, the legacy row only carries the campaign.
 */
export function canonicalSignupCompletedRows<T extends SignupCompletedRowLike>(
  rows: readonly T[],
  ctx: SignupCompletedReadContext = EMPTY_SIGNUP_CONTEXT,
): Set<T> {
  const canonical = new Set<string>([...(ctx.canonical ?? []), ...accountsWithCanonicalSignupRow(rows)]);
  const first = new Map<string, T>();
  for (const r of rows) {
    if (!isCountableSignupCompletedRow(r, ctx.onboarded, canonical, ctx.legacyEligible)) continue;
    const account = r.profile_id as string;
    if (ctx.synthetic?.has(account)) continue;
    if (ctx.countedBefore.has(account)) continue;
    if (ctx.window) {
      const when = signupCompletedRowKind(r.session_id) === "canonical" ? r.created_at : ctx.completedAt?.get(account);
      if (!isInSignupWindow(when, ctx.window)) continue;
    }
    const held = first.get(account);
    if (!held || isEarlier(r, held)) first.set(account, r);
  }
  return new Set(first.values());
}

function isEarlier(a: SignupCompletedRowLike, b: SignupCompletedRowLike): boolean {
  const ta = instantMicros(a.created_at);
  const tb = instantMicros(b.created_at);
  if (ta !== tb) {
    if (ta === null) return false;
    if (tb === null) return true;
    return ta < tb;
  }
  return (a.id ?? "") < (b.id ?? "");
}

/**
 * Pure: the stored route of a `signup_completed` row (Codex P2: a full
 * invitation URL must not leak its token). Path only: a URL loses its
 * scheme and its authority (user info, host, port), also when it is
 * scheme-relative ("//user:pass@host/..."; a backslash counts as a slash),
 * the query string and the fragment are cut; a segment holding "@" becomes
 * "[token]" and ends the path; the
 * segment after /invite/ (and anything after it) and a token-looking segment
 * under /auth/ (not a route word: lowercase letters and hyphens) become
 * "[token]". Bounded to 240. The database applies the same rule
 * (`pilot_event_route_template_v1`, migration 20261208190000), pinned by
 * the same cases.
 */
export function signupRouteTemplate(route: string | null | undefined): string {
  let path = (route ?? "").split("#")[0]!.split("?")[0]!;
  // A browser reads "\" as "/" in a URL: "/\\host" is scheme-relative.
  path = path.replace(/\\/g, "/");
  // No scheme and no authority (Codex P2, 2026-12-05): after a scheme, the
  // authority (user info, host, port) follows any number of slashes; without
  // one, "//authority" is scheme-relative. Only the path is kept.
  path = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)
    ? path.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/*[^/]*/, "")
    : path.replace(/^\/\/+[^/]*/, "");
  const out: string[] = [];
  let prev = "";
  let underAuth = false;
  for (const seg of path.split("/")) {
    if (seg === "") continue;
    if (prev === "invite") {
      out.push("[token]");
      break;
    }
    if (underAuth && !/^[a-z]+(-[a-z]+)*$/.test(seg)) {
      out.push("[token]");
      break;
    }
    // A segment with "@" may be user info or an address: never stored.
    if (seg.includes("@")) {
      out.push("[token]");
      break;
    }
    out.push(seg);
    underAuth = underAuth || seg === "auth";
    prev = seg;
  }
  return `/${out.join("/")}`.slice(0, 240);
}

/**
 * Pure: the stored route of ANY event (owner verification 2026-12-05). A
 * route that could carry a secret (a scheme or "//" authority, a query
 * string or fragment, "@" or a backslash, an /invite/ or /auth/ segment)
 * is reduced to its
 * {@link signupRouteTemplate}; every other route is kept exactly as given,
 * so ordinary routes and their readers are unchanged.
 */
export function redactRouteTokens(route: string): string {
  if (!/[?#@\\]|(^|\/)(invite|auth)(\/|$)|^[A-Za-z][A-Za-z0-9+.-]*:|^\/\//.test(route)) return route;
  return signupRouteTemplate(route);
}

/** Attribution keys that hold a PATH (Codex P2): stored as their template
 *  ({@link signupRouteTemplate}), never as supplied, so a first landing on an
 *  invitation link cannot carry its token into a row. `referrer_host` is a
 *  host, not a path. The database recorder applies the same rule to the
 *  same keys (`pilot_event_route_template_v1`, migration 20261208190000). */
export const PATH_LIKE_ATTRIBUTION_KEYS: readonly string[] = ["landing_path"];

/** A bare host, optionally with a port: no scheme, path, query, user info
 *  or spaces. The recorder applies the same pattern
 *  (`^[a-z0-9.-]+(:[0-9]+)?$`, migration 20261208190000). */
const BARE_HOST = /^[a-z0-9.-]+(:[0-9]+)?$/;

/** Pure (Codex P2, 2026-12-05): `referrer_host` lower-cased and trimmed when
 *  it is a bare host, else null (dropped, never stored). */
export function bareReferrerHost(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim().toLowerCase();
  return host.length > 0 && BARE_HOST.test(host) ? host : null;
}

/** Pure: a signup row's attribution: path-like keys as their template
 *  ({@link templatePathAttribution}) and `referrer_host` only as a bare host
 *  ({@link bareReferrerHost}; dropped otherwise). */
export function signupAttribution<T extends Record<string, unknown>>(metadata: T): T {
  const out: Record<string, unknown> = templatePathAttribution(metadata);
  if ("referrer_host" in out) {
    const host = bareReferrerHost(out.referrer_host);
    if (host) out.referrer_host = host;
    else delete out.referrer_host;
  }
  return out as T;
}

/** Pure: `metadata` with every path-like attribution key reduced to its
 *  template; every other key, and a non-string value, untouched. */
export function templatePathAttribution<T extends Record<string, unknown>>(metadata: T): T {
  const out: Record<string, unknown> = { ...metadata };
  for (const key of PATH_LIKE_ATTRIBUTION_KEYS) {
    const value = out[key];
    if (typeof value === "string") out[key] = signupRouteTemplate(value);
  }
  return out as T;
}
