import "server-only";

import { cache } from "react";

/**
 * PUBLIC VACANCY PREVIEW — the anonymous read path.
 *
 * This is deliberately NOT `vacancy-read.ts`. That module selects `*` from
 * `public_vacancies` and is correct for a MEMBER, who is allowed the whole ad.
 * An anonymous visitor is not, so the two paths are separate by construction:
 *
 *   anonymous → search_public_vacancy_previews_v1 / get_public_vacancy_preview_v1
 *   member    → vacancy-read.ts (select *)
 *
 * The restriction lives in the DATABASE, not here. Those functions enumerate the
 * safe columns in their RETURNS TABLE clause and the `public_vacancies` grant to
 * `anon` does not exist — proven in production 2026-08-18: a direct anon read
 * fails with `42501 permission denied for table public_vacancies`.
 *
 * That matters more than it looks. Because the projection is enforced one layer
 * below this file, a future component cannot accidentally widen it by selecting
 * another column, and a restricted field cannot leak through RSC payloads,
 * JSON-LD, OpenGraph, the sitemap or an error response. Widening the public
 * surface requires a migration — a deliberate act with a review.
 *
 * NOT_PROVISIONED is preserved as a first-class outcome, matching the sibling
 * member path: "the feature is not switched on" and "there are no jobs" are
 * opposite statements and must not render the same screen.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { anonClient } from "@/lib/supabase/anon";
import { withTimeout } from "@/lib/async/with-timeout";

/**
 * These three functions were applied to production on 2026-08-18 but are not in
 * the checked-in generated types yet, so `rpc()` cannot name them. Same idiom as
 * the sibling timesheets/lifecycle modules.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** PostgreSQL undefined_function / PostgREST unknown-RPC. */
const UNDEFINED_FUNCTION = "42883";
const POSTGREST_UNKNOWN_RPC = "PGRST202";
/**
 * PostgreSQL query_canceled — the `anon` role's 3 s statement_timeout fired.
 *
 * THE CAUSE IS FIXED. `search_public_vacancy_previews_v1` computed its
 * `total_count` with `count(*) over ()`, walking every live row on every call.
 * Production logs for the 24 h to 2026-09-08 carried 1,595 `canceling
 * statement due to statement timeout` lines and EVERY ONE of them was
 * `SQL function "search_public_vacancy_previews_v1" statement 1`, from
 * `postgrest`/`authenticator` — real anonymous traffic, ~66/hour. The board
 * answered HTTP 500 because this module re-threw into the page. The body was
 * replaced on 2026-09-08 (ledger 20260908110702); the last organic timeout was
 * 10:49:51, seventeen minutes before the apply, and the unfiltered read now
 * measures 2.7 ms under the real `anon` role.
 *
 * THIS HANDLER STAYS ANYWAY, and that is the point. A statement timeout is
 * always possible — a slower filter, a colder cache, a bigger table next year.
 * What must never happen again is the SHAPE of the failure: a read that did not
 * answer became either a 500 or, worse, "0 vacancies found". Those are three
 * different facts and the product owes the person the true one. `unavailable`
 * is a named state distinct from `not provisioned` and from an empty result —
 * unknown is not zero.
 */
const QUERY_CANCELED = "57014";
/** A timeout is retried only when no other search timed out this recently:
 *  an ISOLATED timeout is a cold cache; several in a row are an overloaded
 *  database, where a retry would only double the work (cooldown instead). */
const ISOLATED_TIMEOUT_WINDOW_MS = 30_000;
let lastTimeoutAt = 0;

export const PUBLIC_VACANCY_PAGE_SIZE = 20;
/** Mirrors the hard cap inside the SQL function. */
export const PUBLIC_VACANCY_MAX_LIMIT = 50;

export type PublicVacancyPreviewStatus = "ok" | "not_provisioned";

/**
 * Exactly the fields an anonymous caller may receive. There is intentionally no
 * employerName, country, region, city, lat, lng, applicationUrl or description:
 * those are member-only and the SQL function never returns them. Raw titles
 * remain withheld. Owner approval 2026-11-27 permits only the recorded NAV or
 * Arbetsförmedlingen source label; this also identifies the source country.
 */
export interface PublicVacancyPreview {
  readonly id: string;
  /** ALWAYS NULL on the anonymous path since 2026-08-24: the publisher's
   *  free-text title routinely embeds the employer name and the workplace
   *  location ("Väktare till Lunds Universitet"), so the SQL functions return
   *  NULL here for anonymous callers. The member read path
   *  (`vacancy-read.ts`) still supplies the real title. */
  readonly title: string | null;
  readonly professionSlug: string | null;
  readonly occupation: string | null;
  readonly employmentForm: string | null;
  readonly workingTime: string | null;
  readonly positions: number | null;
  readonly compensationCurrency: string | null;
  readonly compensationMin: number | null;
  readonly compensationMax: number | null;
  readonly sourceLanguage: string | null;
  /** Owner-approved known source label only (2026-11-27). Unknown source
   *  codes remain null; no source is inferred from language or location. */
  readonly attributionCode: string | null;
  readonly publishedAt: string | null;
}

export interface PublicVacancySearchResult {
  /** `unavailable`: the read did not answer in time (statement timeout) —
   *  distinct from "not switched on" and from "no jobs". */
  readonly status: PublicVacancyPreviewStatus | "unavailable";
  readonly vacancies: readonly PublicVacancyPreview[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

export interface PublicVacancySupplyCounts {
  readonly status: PublicVacancyPreviewStatus;
  readonly activeVacancies: number;
  readonly distinctEmployers: number;
  readonly lastRefreshedAt: string | null;
}

interface PreviewRow {
  id: string;
  title_raw: string | null;
  profession_slug: string | null;
  occupation_raw: string | null;
  employment_form: string | null;
  working_time: string | null;
  positions: number | null;
  compensation_currency: string | null;
  compensation_min: number | string | null;
  compensation_max: number | string | null;
  source_language: string | null;
  attribution_code: string | null;
  published_at: string | null;
  /** Not in the anonymous projection today; honoured by the preview cache when present. */
  expires_at?: string | null;
  total_count?: number | string | null;
}

function isNotProvisioned(code: string | undefined): boolean {
  return code === UNDEFINED_FUNCTION || code === POSTGREST_UNKNOWN_RPC;
}

function toNumber(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function toPreview(row: PreviewRow): PublicVacancyPreview {
  return {
    id: row.id,
    // Defense-in-depth for the anonymous boundary (owner directive
    // 2026-08-24): even if the SQL projection ever regressed and returned the
    // raw title again, this module — the ONLY anonymous read path — drops
    // it before it can reach a component,
    // an RSC payload or generated metadata.
    title: null,
    professionSlug: row.profession_slug,
    occupation: row.occupation_raw,
    employmentForm: row.employment_form,
    workingTime: row.working_time,
    positions: row.positions,
    compensationCurrency: row.compensation_currency,
    compensationMin: toNumber(row.compensation_min),
    compensationMax: toNumber(row.compensation_max),
    sourceLanguage: row.source_language,
    attributionCode: row.attribution_code === "vacancySources.attribution.nav" ||
      row.attribution_code === "vacancySources.attribution.arbetsformedlingen"
      ? row.attribution_code : null,
    publishedAt: row.published_at,
  };
}

/**
 * IDENTICAL ANONYMOUS READS ARE ANSWERED ONCE — the thundering-herd fix.
 *
 * ── WHAT PRODUCTION ACTUALLY DOES (measured 2026-09-08) ────────────────────
 * Every call to this RPC arrives with `user_agent = "node"`: it is the Next.js
 * server rendering `/jobs`, never a browser. `/jobs` is `force-dynamic` and
 * calls this exactly once per render, so N concurrent renders are N database
 * queries.
 *
 * The failures are not slow queries. Ten DISTINCT postgres sessions timed out
 * within 135 ms of each other, and the SAME ten timed out again 3.03 s later —
 * which is why every timeout count in the logs is an exact multiple of 10 or
 * 20, never 3, 7 or 13. At 12:42 the edge log carried 60 HTTP requests to this
 * one RPC in a single minute (40 × 200, 20 × 500), so the second wave is a new
 * batch of HTTP requests, not an internal retry. Measured individually the same
 * calls take 1–144 ms; ten at once against a 377 MB table exceed the `anon`
 * role's 3 s statement_timeout together.
 *
 * ── WHY THE CACHE LIVES HERE AND NOT ON THE PAGE ───────────────────────────
 * `/jobs` renders SESSION-DEPENDENT content — it reads `hasSessionCookie` and a
 * worker's PRIVATE saved-bookmark list — and `/jobs/[id]` is `force-dynamic`
 * for exactly this reason, written down there: a member's full ad must never be
 * replayed to an anonymous visitor from a shared cache. So page/ISR/CDN caching
 * is NOT available and is not attempted.
 *
 * What IS shareable is this RPC's RESULT. `search_public_vacancy_previews_v1`
 * consults no `auth.uid()`, no `auth.jwt()` and no `current_setting` — verified
 * against the live function — so its output depends ONLY on its four
 * parameters. Two callers passing the same parameters are entitled to
 * byte-identical bytes, whoever they are. That is the whole justification, and
 * it is why the key below is the parameter tuple and nothing else.
 *
 * ── THREE MECHANISMS, EACH BOUNDED ─────────────────────────────────────────
 *   COALESCE   concurrent identical calls share ONE in-flight promise, so a
 *              burst of ten renders becomes one query.
 *   CACHE      a successful result is reused for FRESH_MS. Only `ok` is cached:
 *              `not_provisioned` is an environment fact and `unavailable` is a
 *              failure, and neither may be served as though it were data.
 *   COOLDOWN   after a timeout the next identical call is answered `unavailable`
 *              for COOLDOWN_MS instead of re-issuing. This module adds no
 *              retries of its own; the cooldown exists so somebody else's retry
 *              wave cannot re-hammer a database that just failed.
 *
 * FRESH_MS is deliberately far shorter than the staleness this endpoint already
 * accepts: `total_count` comes from a cron singleton refreshed every 10 minutes
 * and may already be that old by design. Nothing here makes a freshness claim
 * to a person, so no "stale" badge is owed at this scale.
 */
const FRESH_MS = 30_000;
const COOLDOWN_MS = 3_000;
/** Bounded so a crawler walking pages cannot grow this without limit. */
const MAX_ENTRIES = 64;

type CacheEntry =
  | { readonly kind: "fresh"; readonly at: number; readonly value: PublicVacancySearchResult }
  | { readonly kind: "cooldown"; readonly at: number };

const resultCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<PublicVacancySearchResult>>();

/** The parameter tuple, and ONLY the parameter tuple. Anything caller-specific
 *  appearing in this key would mean the cached value is not shareable. */
function cacheKey(query: string | null, professionSlug: string | null, offset: number): string {
  return JSON.stringify([query, professionSlug, offset, PUBLIC_VACANCY_PAGE_SIZE]);
}

function remember(key: string, entry: CacheEntry): void {
  if (resultCache.size >= MAX_ENTRIES) {
    const oldest = resultCache.keys().next();
    if (!oldest.done) resultCache.delete(oldest.value);
  }
  resultCache.set(key, entry);
}

/** Exported for the guard and for tests: a fresh process must behave like a
 *  fresh process, and a test must not inherit another test's cache. */
export function __resetPublicVacancyCache(): void {
  resultCache.clear();
  inFlight.clear();
  previewCache.clear();
  previewInFlight.clear();
  lastTimeoutAt = 0;
}

export async function searchPublicVacancyPreviews(
  input: {
    query?: string | null;
    professionSlug?: string | null;
    page?: number;
  },
  suppliedClient?: SupabaseClient,
): Promise<PublicVacancySearchResult> {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const limit = PUBLIC_VACANCY_PAGE_SIZE;
  const offset = (page - 1) * limit;
  const queryParam = input.query?.trim() || null;
  const slugParam = input.professionSlug?.trim() || null;
  const key = cacheKey(queryParam, slugParam, offset);
  const now = Date.now();

  const cached = resultCache.get(key);
  if (cached) {
    if (cached.kind === "fresh" && now - cached.at < FRESH_MS) return cached.value;
    if (cached.kind === "cooldown" && now - cached.at < COOLDOWN_MS) {
      // Somebody's retry arriving inside the cooldown. Answer honestly rather
      // than re-issuing into a database that just failed this exact query.
      return { status: "unavailable", vacancies: [], totalCount: 0, hasMore: false };
    }
    resultCache.delete(key);
  }

  const pending = inFlight.get(key);
  if (pending) return pending;

  const run = (async (): Promise<PublicVacancySearchResult> => {
    const result = await runSearch({ queryParam, slugParam, limit, offset }, suppliedClient);
    if (result.status === "ok") remember(key, { kind: "fresh", at: Date.now(), value: result });
    else if (result.status === "unavailable") remember(key, { kind: "cooldown", at: Date.now() });
    return result;
  })();

  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

async function runSearch(
  params: {
    queryParam: string | null;
    slugParam: string | null;
    limit: number;
    offset: number;
  },
  suppliedClient?: SupabaseClient,
): Promise<PublicVacancySearchResult> {
  const { queryParam, slugParam, limit, offset } = params;

  const supabase = suppliedClient ?? (await createClient());
  const call = () =>
    asAny(supabase).rpc("search_public_vacancy_previews_v1", {
      p_query: queryParam,
      p_profession_slug: slugParam,
      p_limit: limit,
      p_offset: offset,
    }) as Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
  // ONE retry on a statement timeout (57014). A free-text search that is fast
  // on a warm cache can pass the anonymous statement timeout on a cold one —
  // the first visitor after a quiet spell got "jobs unavailable", and the
  // cooldown below then blanked that search for everyone after them. The
  // retry meets a warm cache. Only an ISOLATED timeout is retried: when
  // another search timed out within the window the database is overloaded,
  // and the cooldown — not a second query — is the right answer. Any other
  // error, or a second timeout, is reported as before.
  let { data, error } = await call();
  if (error?.code === QUERY_CANCELED) {
    const now = Date.now();
    const isolated = now - lastTimeoutAt > ISOLATED_TIMEOUT_WINDOW_MS;
    lastTimeoutAt = now;
    if (isolated) ({ data, error } = await call());
  }

  if (error) {
    if (isNotProvisioned(error.code)) {
      return {
        status: "not_provisioned",
        vacancies: [],
        totalCount: 0,
        hasMore: false,
      };
    }
    if (error.code === QUERY_CANCELED) {
      return {
        status: "unavailable",
        vacancies: [],
        totalCount: 0,
        hasMore: false,
      };
    }
    throw error;
  }

  const rows = (data ?? []) as PreviewRow[];
  const totalCount = toNumber(rows[0]?.total_count ?? null) ?? 0;

  return {
    status: "ok",
    vacancies: rows.map(toPreview),
    totalCount,
    hasMore: offset + rows.length < totalCount,
  };
}

/**
 * React-`cache()`d per request: the job page calls this from
 * `generateMetadata` AND from the page body, and the RPC is a POST that
 * Next's fetch dedupe never sees — without this every crawl of a job page
 * cost two identical database calls.
 */
export const getPublicVacancyPreview = cache(async function getPublicVacancyPreview(
  id: string,
): Promise<PublicVacancyPreview | null | "not_provisioned"> {
  // One entry per ad: the upper- and lower-case spellings of the same UUID
  // share the cache entry and the in-flight read (previewKey).
  const key = previewKey(id);
  const hit = previewCache.get(key);
  if (hit) {
    // Read-time check: an entry is a miss once its window has passed; a kept
    // entry's window never reaches past the ad's own expiry (rememberPreview).
    if (Date.now() < hit.until) return hit.value;
    previewCache.delete(key);
  }
  let shared = previewInFlight.get(key);
  if (!shared) {
    shared = readSharedPreview(key).finally(() => previewInFlight.delete(key));
    previewInFlight.set(key, shared);
  }
  const preview = await shared;
  if (preview === "not_provisioned") throw new Error("Vacancy preview unavailable");
  return preview;
});

async function readSharedPreview(key: string) {
  try {
    const { value, remember } = await readAnonymousPreview(key);
    remember();
    return value;
  } catch (error) {
    if (!isSharedReadTimeout(error)) throw error;
    // All waiters share one bounded retry. Only a fresh first read is cached.
    return (await readAnonymousPreview(key)).value;
  }
}

/**
 * One anonymous read. The cookie-less anon client: the read is shared by every
 * waiter, so it must not ride one caller's session (an expired token would
 * fail them all). `remember` keeps a found, live ad; "not found" and "not
 * provisioned" are re-asked every time, so a new or reopened ad is never
 * hidden by a cache. Freshness counts from before the read, not from its answer.
 */
async function readAnonymousPreview(key: string): Promise<{
  readonly value: PublicVacancyPreview | null | "not_provisioned";
  readonly remember: () => void;
}> {
  const askedAt = Date.now();
  const controller = new AbortController();
  const read = await withTimeout(
    readPreviewRowWith(anonClient(), key, controller.signal),
    PREVIEW_SHARED_READ_MS,
    PREVIEW_TIMEOUT_LABEL,
  ).catch((error: unknown) => {
    controller.abort();
    throw error;
  });
  if (!read || read === "not_provisioned") return { value: read, remember: () => {} };
  return {
    value: read.preview,
    remember: () => rememberPreview(key, read.preview, read.expiresAt, askedAt),
  };
}

/**
 * ── THE ANONYMOUS PREVIEW, SHARED ACROSS REQUESTS (DB load, 2026-12-02) ────
 * Job pages are rendered mostly for crawlers, and each render asked the
 * database for the same preview (measured in production; evidence in the
 * private record). The page itself is `force-dynamic`, and stays so: a
 * member's full ad must never be replayed from a shared cache.
 *
 * What IS shareable is this RPC's RESULT, for the same reason as the search
 * cache above: `get_public_vacancy_preview_v1` reads no `auth.uid()`, no
 * `auth.jwt()` and no `current_setting` (verified against the live function
 * 2026-12-02); it depends on `p_id` and `now()` only, and returns the
 * anonymous projection (no employer, no place, no apply URL; `title_raw` is
 * NULL). Two callers asking for the same id are entitled to identical bytes.
 *
 * FRESHNESS. Only a source on PREVIEW_CACHEABLE_SOURCES is kept, for at most
 * PREVIEW_FRESH_MS (the window the search cache above already uses), and never
 * past the ad's own `expires_at` when the row carries it.
 *   NAV is NOT on that list: its terms, accepted by the company, require an ad
 *   to disappear immediately when NAV removes it
 *   (docs/human-gates/nav-activation-gate.md, obligation 1). Every NAV render
 *   asks the database, whose own filter drops withdrawn and expired ads.
 *   An UNLABELLED source is not kept either: it cannot be shown not to be NAV.
 * Simultaneous renders still share one read, whatever the source; that read is
 * bounded by PREVIEW_SHARED_READ_MS, so it never serves an older answer and a
 * hung one never holds the visitors behind it.
 * Bounded: at most PREVIEW_MAX_ENTRIES ids (small records), oldest out first.
 */
const PREVIEW_FRESH_MS = FRESH_MS;
/** Just past the `anon` role's 3 s statement timeout: the database has given
 *  up by then, so a shared read still pending is hung, not slow. */
const PREVIEW_SHARED_READ_MS = 4_000;
/** The label `withTimeout` is given, so its rejection is recognisable. */
const PREVIEW_TIMEOUT_LABEL = "public-vacancy-preview";
function isSharedReadTimeout(error: unknown): boolean {
  return error instanceof Error && error.message === `${PREVIEW_TIMEOUT_LABEL}-timeout`;
}
/** The sources whose terms allow a short-lived copy. An allow-list: a source
 *  added later is not cached until its terms are read. */
const PREVIEW_CACHEABLE_SOURCES: ReadonlySet<string> = new Set([
  "vacancySources.attribution.arbetsformedlingen",
]);
const PREVIEW_MAX_ENTRIES = 2_000;
const previewCache = new Map<string, { readonly until: number; readonly value: PublicVacancyPreview }>();
const previewInFlight = new Map<string, Promise<PublicVacancyPreview | null | "not_provisioned">>();

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The cache and in-flight key: a well-formed UUID in lower case, so the
 * spellings of one id cannot hold separate entries (and push other ads out of
 * the bounded cache). Anything else is passed through unchanged: the RPC
 * answers it as before (an invalid uuid is "not found", never kept).
 */
export function previewKey(id: string): string {
  if (UUID_SHAPE.test(id)) return id.toLowerCase();
  // PostgreSQL permits paired braces and a hyphen after any group of four hex digits.
  const unwrapped = id.startsWith("{") && id.endsWith("}") ? id.slice(1, -1) : id;
  if (!/^(?:[0-9a-f]{4}-?){7}[0-9a-f]{4}$/i.test(unwrapped)) return id;
  const hex = unwrapped.replaceAll("-", "").toLowerCase();
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function rememberPreview(
  id: string,
  value: PublicVacancyPreview,
  expiresAt: string | null,
  askedAt: number,
): void {
  if (!value.attributionCode || !PREVIEW_CACHEABLE_SOURCES.has(value.attributionCode)) return;
  const until = askedAt + PREVIEW_FRESH_MS;
  if (expiresAt) {
    const expiry = Date.parse(expiresAt);
    // An unreadable expiry is not trusted to be far away: do not keep it.
    if (!Number.isFinite(expiry)) return;
    // An ad expiring inside the window is not cached: every render re-asks,
    // so the RPC's own expiry check answers the moment it lapses.
    if (expiry <= until) return;
  }
  if (previewCache.size >= PREVIEW_MAX_ENTRIES) {
    const oldest = previewCache.keys().next();
    if (!oldest.done) previewCache.delete(oldest.value);
  }
  previewCache.set(id, { until, value });
}

/**
 * The same single-preview read over a SUPPLIED client — the capability door
 * (`jobs.get`) hands in the bearer caller's own RLS-scoped client instead of
 * the cookie one. Same RPC, same anonymous projection, same `toPreview`
 * defence; not request-cached because the client is part of the call.
 */
export async function readPublicVacancyPreviewWith(
  supabase: SupabaseClient,
  id: string,
): Promise<PublicVacancyPreview | null | "not_provisioned"> {
  const read = await readPreviewRowWith(supabase, id);
  return read && read !== "not_provisioned" ? read.preview : read;
}

/** The one RPC read; also hands back the row's own expiry when it carries one. */
async function readPreviewRowWith(
  supabase: SupabaseClient,
  id: string,
  signal?: AbortSignal,
): Promise<{ preview: PublicVacancyPreview; expiresAt: string | null } | null | "not_provisioned"> {
  const requestedId = previewKey(id);
  const query = asAny(supabase).rpc("get_public_vacancy_preview_v1", { p_id: requestedId });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);

  if (error) {
    if (isNotProvisioned(error.code)) return "not_provisioned";
    // An invalid uuid is a bad URL, not a server fault.
    if (error.code === "22P02" && !UUID_SHAPE.test(requestedId)) return null;
    throw error;
  }

  if (!Array.isArray(data)) throw new Error("Invalid vacancy preview response");
  if (data.length === 0) return null;
  const row = data[0] as PreviewRow | null;
  if (data.length !== 1 || !row || typeof row.id !== "string" ||
      !UUID_SHAPE.test(row.id) || row.id.toLowerCase() !== requestedId) {
    throw new Error("Invalid vacancy preview response");
  }
  return { preview: toPreview(row), expiresAt: row.expires_at ?? null };
}

const supplyCountRpc = "count_public_vacancies_v1";

function readSupplyCountRows(client: SupabaseClient) {
  return asAny(client).rpc(supplyCountRpc);
}

/**
 * Live governed supply counts. Replaces the pinned landing constant: a number
 * a visitor reads should be the number the database currently holds.
 */
export async function readPublicVacancySupplyCounts(
  suppliedClient?: SupabaseClient,
): Promise<PublicVacancySupplyCounts> {
  const supabase = suppliedClient ?? (await createClient());
  const { data, error } = await readSupplyCountRows(supabase);

  if (error) {
    if (isNotProvisioned(error.code)) {
      return {
        status: "not_provisioned",
        activeVacancies: 0,
        distinctEmployers: 0,
        lastRefreshedAt: null,
      };
    }
    throw error;
  }

  const row = (data ?? [])[0] as
    | {
        active_vacancies: number | string | null;
        distinct_employers: number | string | null;
        last_refreshed_at: string | null;
      }
    | undefined;

  return {
    status: "ok",
    activeVacancies: toNumber(row?.active_vacancies ?? null) ?? 0,
    distinctEmployers: toNumber(row?.distinct_employers ?? null) ?? 0,
    lastRefreshedAt: row?.last_refreshed_at ?? null,
  };
}

/**
 * SITEMAP PROJECTION — the crawler-discovery path.
 *
 * Deliberately separate from the two preview readers above, and narrower than
 * both: a sitemap may contain a URL and a date, so this returns exactly `id`
 * and `lastModified` and nothing else. `lastModified` is the publisher's own
 * `published_at`, never an ingestion timestamp — `updated_at` / `last_seen_at`
 * move when the importer re-reads an ad, so publishing either as <lastmod>
 * would claim 39k pages changed on six days when their content did not.
 */
export interface PublicVacancySitemapEntry {
  readonly id: string;
  /** ISO timestamp of the publisher's own publication date, or null. */
  readonly lastModified: string | null;
}

export interface PublicVacancySitemapPage {
  readonly status: PublicVacancyPreviewStatus;
  readonly entries: readonly PublicVacancySitemapEntry[];
}

/** PostgREST page size. Each legacy OFFSET shard consists of one such page. */
export const PUBLIC_VACANCY_SITEMAP_SHARD_SIZE = 1000;

// PostgREST resolves the requested endpoint before running SQL. In contrast,
// SQLSTATE 42883 can also mean the endpoint called a missing SQL dependency.
function isMissingSitemapRpc(error: { code?: string; message?: string }, name: string): boolean {
  if (error.code === POSTGREST_UNKNOWN_RPC) {
    // When the provider includes an endpoint name, it must be this request.
    if (error.message === undefined) return true;
    const reported = /^could not find the function (?:public\.)?([a-z0-9_]+)(?:\(|\s|$)/i.exec(error.message);
    return reported?.[1] === name;
  }
  if (error.code !== UNDEFINED_FUNCTION) return false;
  const absent = /^function (?:public\.)?([a-z0-9_]+)\([^()]*\) does not exist$/i.exec(error.message ?? "");
  return absent?.[1] === name;
}

/** The sitemap can publish an empty index only for a proven zero or an absent feature. */
export async function readSitemapActiveVacancyCount(client: SupabaseClient): Promise<number | null> {
  const { data, error } = await readSupplyCountRows(client);
  if (error) {
    if (isMissingSitemapRpc(error, supplyCountRpc)) return null;
    throw error;
  }
  if (!Array.isArray(data) || data.length !== 1) throw new Error("Invalid sitemap supply count");
  const raw = data[0]?.active_vacancies;
  const count = typeof raw === "string" && /^(?:0|[1-9]\d*)$/.test(raw) ? Number(raw) : raw;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid sitemap supply count");
  return count;
}

export async function listPublicVacancySitemapEntries(
  input: { shard: number },
  suppliedClient?: SupabaseClient,
): Promise<PublicVacancySitemapPage> {
  const shard = Math.max(0, Math.floor(input.shard));
  const limit = PUBLIC_VACANCY_SITEMAP_SHARD_SIZE;
  const offset = shard * limit;

  const supabase = suppliedClient ?? (await createClient());
  const { data, error } = await asAny(supabase).rpc(
    "list_public_vacancy_sitemap_v1",
    { p_limit: limit, p_offset: offset },
  );

  if (error) {
    if (isMissingSitemapRpc(error, "list_public_vacancy_sitemap_v1")) return { status: "not_provisioned", entries: [] };
    throw error;
  }
  const entries = sitemapEntries(data, limit, true);
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) throw new Error("Duplicate legacy sitemap ID");
  return { status: "ok", entries };
}

export const SITEMAP_BUCKET_COUNT = 64;
const sitemapUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const publicationTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function sitemapEntries(data: unknown, limit: number, allowNullDate: boolean): PublicVacancySitemapEntry[] {
  if (!Array.isArray(data) || data.length > limit) throw new Error("Invalid sitemap page");
  return data.map((row) => {
    if (typeof row?.id !== "string" || !sitemapUuid.test(row.id)) throw new Error("Invalid sitemap UUID");
    const timestamp = row.last_modified;
    if (timestamp === null && allowNullDate) return { id: row.id, lastModified: null };
    if (typeof timestamp !== "string" || !publicationTimestamp.test(timestamp) || !Number.isFinite(Date.parse(timestamp))) {
      throw new Error("Invalid sitemap publication time");
    }
    return { id: row.id, lastModified: timestamp };
  });
}

/** The first six bits of a PostgreSQL UUID are independent of publication time. */
export function sitemapBucket(id: string): number {
  return Number.parseInt(id.slice(0, 2), 16) >>> 2;
}

/** Shard -1 returns the first visible ID in each nonempty bucket. */
export async function listPublicVacancySitemapAfter(
  shard: number,
  afterId: string | null,
  suppliedClient?: SupabaseClient,
): Promise<PublicVacancySitemapPage> {
  const supabase = suppliedClient ?? (await createClient());
  const limit = shard === -1 ? SITEMAP_BUCKET_COUNT : PUBLIC_VACANCY_SITEMAP_SHARD_SIZE;
  const { data, error } = await asAny(supabase).rpc("list_public_vacancy_sitemap_after_v1", {
    p_shard: shard, p_after_id: afterId, p_limit: limit,
  });
  if (error) {
    if (isMissingSitemapRpc(error, "list_public_vacancy_sitemap_after_v1")) return { status: "not_provisioned", entries: [] };
    throw error;
  }
  const entries = sitemapEntries(data, limit, false);
  let previous = afterId;
  let previousBucket = -1;
  for (const { id } of entries) {
    if (previous !== null && id <= previous) throw new Error("Invalid sitemap UUID sequence");
    const bucket = sitemapBucket(id);
    if (shard === -1 ? bucket <= previousBucket : bucket !== shard) throw new Error("Invalid sitemap bucket");
    previous = id;
    previousBucket = bucket;
  }
  return { status: "ok", entries };
}
