import { isStatedPayFigure, statedPayOf, type StatedPayBasis, type StatedPayUnit } from "@/lib/worker/stated-pay";
import { resolveCountryCode, resolveCountryList } from "@/lib/location/country-model";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { DomainCaller } from "@/lib/domain/caller";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import { MAX_PREFERRED_COUNTRIES, WORK_CARD_PARTIAL_STAMP_AVAILABLE } from "@/lib/worker/work-card-state";
import { forgetJobAlertEvaluation } from "@/lib/notifications/job-alert-throttle";

/**
 * THE work-card save DOMAIN core (G4 tail wagon 2) — the same operation as an
 * explicit caller, so the web form, the chat executor, and the MCP capability
 * run ONE implementation. Extracted from `work-card-actions.ts`; the write
 * stays the SECURITY DEFINER RPC `save_worker_card` (migration 20260608120000),
 * which updates ONLY the whitelisted card fields WHERE profile_id = auth.uid()
 * — the core re-implements no authority, RLS + the RPC decide.
 *
 * Partial saves are the domain rule: `null` for a provided-but-empty field,
 * `undefined`/absent keeps the existing value (the RPC treats null params as
 * "keep"), and the system fields (trust_score, profile_completeness) are never
 * touched — no fake score.
 */

const RPC_NOT_FOUND_CODE = "42883";
const SCHEMA_CACHE_MISS_CODE = "PGRST202";
const UNDEFINED_COLUMN_CODE = "42703";
const RELATION_NOT_FOUND_CODE = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

function isMigrationMissing(code?: string): boolean {
  return (
    code === RPC_NOT_FOUND_CODE ||
    code === SCHEMA_CACHE_MISS_CODE ||
    code === UNDEFINED_COLUMN_CODE ||
    code === RELATION_NOT_FOUND_CODE
  );
}

export const WORK_CARD_AVAILABILITY_STATUSES = [
  "available",
  "busy",
  "unavailable",
] as const;

export type WorkCardCoreInput = {
  availabilityStatus?: string | null;
  /** YYYY-MM-DD */
  availableFrom?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  /** With a unit the pay is ONE whole statement: from and to replace what is
   *  stored, both empty clear it. Without one the figures are a month's pay and
   *  an omitted figure keeps its value. */
  payUnit?: StatedPayUnit | null;
  /** Before or after taxes; "unspecified" takes it back, absent keeps it. */
  payBasis?: StatedPayBasis | "unspecified" | null;
  /** ISO-3166 alpha-2 */
  locationCountry?: string | null;
  preferredCountries?: string[] | null;
  /** The whole country list sent AS GIVEN, never normalized: a caller that
   *  adds one country keeps every stored entry, also one that no longer
   *  resolves (owner 2026-12-02, "neprarasti anksčiau įrašytų šalių").
   *  Wins over `preferredCountries`. */
  preferredCountriesVerbatim?: readonly string[] | null;
  /** false: a PARTIAL confirmation — `work_card_confirmed_at` is not
   *  stamped (owner 2026-12-02, variant 1; migration 20261223102300). */
  stampConfirmed?: boolean;
  /** `workers.updated_at` as the caller read it: the save is refused as
   *  `stale` when the row changed since. */
  expectedUpdatedAt?: string | null;
};

export type WorkCardCoreResult =
  | { ok: true }
  | { ok: false; code: "needs_migration" | "invalid" | "error" | "stale"; message?: string };


/** The RPC's "row changed since you read it" (HTTP 409). Not 40001: PostgREST
 *  repeats a call that fails with that one, and this refusal never changes. */
const WORK_CARD_CHANGED_CODE = "PT409";
const MAX_VERBATIM_COUNTRIES = 40;

/**
 * Save one or more card fields as the caller. Only validated values reach the
 * RPC; omitted fields keep their existing values. Stamps the confirmation
 * time (the RPC's own behavior) — which is exactly why the capability
 * fingerprint below moves on every successful save.
 */
export async function saveWorkerCardCore(
  caller: DomainCaller,
  input: WorkCardCoreInput,
): Promise<WorkCardCoreResult> {
  const availability = input.availabilityStatus?.trim() || null;
  if (
    availability !== null &&
    !WORK_CARD_AVAILABILITY_STATUSES.includes(
      availability as (typeof WORK_CARD_AVAILABILITY_STATUSES)[number],
    )
  ) {
    return { ok: false, code: "invalid", message: "availability" };
  }

  const availableFrom = input.availableFrom?.trim() || null;
  const salaryMin = input.salaryMin ?? null;
  const salaryMax = input.salaryMax ?? null;
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) {
    return { ok: false, code: "invalid", message: "salary_range" };
  }
  const payUnit = input.payUnit ?? null;
  const payBasis = input.payBasis ?? null;
  if (payBasis && !payUnit && (salaryMin !== null || salaryMax !== null)) {
    return { ok: false, code: "invalid", message: "salary_unit" };
  }
  if (![salaryMin, salaryMax].every((n) => isStatedPayFigure(n, payUnit ?? "month"))) {
    return { ok: false, code: "invalid", message: "salary_figure" };
  }

  // "Vietnam", "vn" and "VN" are one country; a name that does not resolve is REFUSED with
  // its own code (the person sees it), never truncated to its first two letters ("VI" for
  // Vietnam was the old behaviour — the Virgin Islands).
  const locationRaw = input.locationCountry?.trim() ?? "";
  const locationCountry = locationRaw === "" ? null : normalizeCountry(locationRaw);
  if (locationRaw !== "" && locationCountry === null) {
    return { ok: false, code: "invalid", message: "location_country" };
  }
  const verbatim = input.preferredCountriesVerbatim ?? null;
  if (
    verbatim !== null &&
    (verbatim.length > MAX_VERBATIM_COUNTRIES || verbatim.some((c) => typeof c !== "string" || c.length > 80))
  ) {
    return { ok: false, code: "invalid", message: "preferred_countries" };
  }
  const preferredCountries = verbatim !== null ? [...verbatim] : normalizeCountryList(input.preferredCountries);

  const partial = input.stampConfirmed === false;
  const expected = input.expectedUpdatedAt ?? null;
  if ((partial || expected !== null) && !WORK_CARD_PARTIAL_STAMP_AVAILABLE) {
    return { ok: false, code: "needs_migration" };
  }
  // `save_worker_card_v2` (pay by the hour or day, before or after taxes) has
  // neither parameter: it would stamp the card and check nothing.
  if ((partial || expected !== null) && (payUnit || payBasis)) {
    return { ok: false, code: "invalid", message: "partial_pay" };
  }

  // Partial saves merge a snapshot with one reviewed field. Without a row
  // version, re-read through the existing stale path rather than sending an
  // unconditional write. Full card submissions keep their existing defaults.
  if (partial && (typeof expected !== "string" || !expected.trim())) {
    return { ok: false, code: "stale" };
  }

  const card = {
    p_availability_status: availability,
    p_available_from: availableFrom,
    p_location_country: locationCountry,
    p_preferred_countries: preferredCountries,
  };
  const { error } = payUnit || payBasis
    ? await asAny(caller.supabase).rpc("save_worker_card_v2", {
        ...card,
        p_pay_unit: payUnit,
        p_pay_min: salaryMin,
        p_pay_max: salaryMax,
        p_pay_basis: payBasis,
      })
    : await asAny(caller.supabase).rpc("save_worker_card", {
        ...card,
        p_salary_min: salaryMin,
        p_salary_max: salaryMax,
        // Sent only when asked for: every other caller makes exactly the call
        // it made before.
        ...(partial ? { p_stamp_confirmed: false } : {}),
        ...(expected !== null ? { p_expected_updated_at: expected } : {}),
      });

  if (error) {
    if (error.code === WORK_CARD_CHANGED_CODE) return { ok: false, code: "stale" };
    if (isMigrationMissing(error.code)) return { ok: false, code: "needs_migration" };
    console.error("[work-card] save failed:", error.message);
    return { ok: false, code: "error", message: error.message };
  }
  // The card is what a job alert is computed from: the next visit re-asks.
  forgetJobAlertEvaluation(caller.userId);
  return { ok: true };
}

/** ISO codes OR country names ("LT, Vietnam, viet nam"), max 12 — resolved through the
 *  canonical `resolveCountryCode`, so a person who types the name of their country is
 *  not silently narrowed (global-access rule, 2026-09-22). `null`/absent is null (= keep,
 *  the RPC coalesces); an EXPLICIT `[]` stays `[]` (= clear, W6) — the one way a person
 *  can empty the list; a list whose every entry is unresolvable is null (= keep), never a
 *  silent clear. */
export function normalizeCountryList(raw: string[] | null | undefined): string[] | null {
  if (!raw) return null;
  if (raw.length === 0) return [];
  const codes = resolveCountryList(raw).codes.slice(0, MAX_PREFERRED_COUNTRIES);
  return codes.length > 0 ? codes : null;
}

/** One typed country (code or name) → ISO code; anything unresolvable is null (= keep). */
export function normalizeCountry(raw: string | null | undefined): string | null {
  return resolveCountryCode(raw);
}

/**
 * THE work-card state fingerprint — the current card facts a confirmation
 * token binds to. A successful save re-stamps `work_card_confirmed_at`
 * (RPC behavior), so a token minted before the write dies as stale_state on
 * replay: genuinely one-time, same mechanism as the journal chain head.
 */
export async function workCardStateFingerprint(caller: DomainCaller): Promise<string> {
  const read = await readWorkerCoreRow(caller);
  if (!read.ok) return "work-card:unreadable";
  if (!read.value) return "work-card:no-worker";
  const w = read.value;
  return `work-card:${JSON.stringify([
    w.availability_status ?? null,
    w.available_from ?? null,
    w.current_location_country ?? null,
    w.preferred_countries ?? null,
    statedPayOf(w),
    w.pay_basis_preference ?? null,
    w.work_card_confirmed_at ?? null,
  ])}`;
}
