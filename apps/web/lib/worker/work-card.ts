import { STATED_PAY_COLUMNS, isStatedPayBasis, statedPayOf, type StatedPay, type StatedPayBasis, type StatedPayRow } from "@/lib/worker/stated-pay";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import type {
  WorkCardNext,
  WorkCardSignals,
  WorkCardState,
} from "./work-card-state";
import type { WorkCardCheckItem } from "@/components/app/work-card-plausibility-note";

/**
 * Read service for "Mano darbo kortelė" (slice work-card-state-aware-v1).
 *
 * Reads the worker's REAL saved card fields (existing public.workers columns)
 * plus profession / skill / journal counts, and shapes them into the pure
 * engine's signals. No fake data, no score.
 *
 * Graceful degradation: if migration 20260608120000 is not applied yet, the
 * `work_card_confirmed_at` column is absent (Postgres 42703). We retry the read
 * without it and treat confirmedAtMs as null (so the card simply never shows the
 * "stale" prompt until the migration lands — everything else still works).
 */

const UNDEFINED_COLUMN_CODE = "42703";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

/** Raw saved card values, for pre-filling the (secondary) editor. */
export interface WorkCardValues {
  availabilityStatus: string | null;
  availableFrom: string | null; // ISO date
  locationCountry: string | null;
  preferredCountries: string[];
  pay: StatedPay | null;
  /** Also when no figure is stated yet. */
  payBasis: StatedPayBasis | null;
}

export interface WorkCardData {
  signals: WorkCardSignals;
  values: WorkCardValues;
  name: string;
  professionName: string | null;
  /** True when the worker has no `workers` row yet (brand-new account). */
  noWorkerRow: boolean;
}

/**
 * The worker's state-aware next action + inline availability/location/pay
 * editor, as `WorkCardEditor` needs it. `null` for any identity without a
 * worker row — a non-worker never receives worker-only editing controls.
 *
 * W3 row 1: this type used to live in the premium hub's data module, because
 * the editor was folded into that hub's person block. The person block is
 * gone (it was a second rendering of the canonical player card) and the editor
 * moved into the `player-card` result, so the type now sits with the work-card
 * model it actually describes.
 */
export interface WorkEditorVM {
  state: WorkCardState;
  /** The single best next action ({ dim, href, whyKey }) from
   *  deriveWorkCardState — href is null when the action is an inline edit. */
  next: WorkCardNext;
  values: WorkCardValues;
  /** Plausibility checks over `values` (`deriveWorkCardChecks`), already
   *  localised — shown beside the card, never blocking. */
  checks: WorkCardCheckItem[];
}

type WorkerCardRow = {
  availability_status: string | null;
  available_from: string | null;
  current_location_country: string | null;
  preferred_countries: string[] | null;
  work_card_confirmed_at?: string | null;
} & StatedPayRow;

const FULL_COLS =
  `availability_status, available_from, current_location_country, preferred_countries, ${STATED_PAY_COLUMNS}, work_card_confirmed_at`;
const BASE_COLS =
  "availability_status, available_from, current_location_country, preferred_countries, salary_min_eur, salary_max_eur";

/**
 * Load the worker's card. `professionName` is resolved by the caller (it needs
 * the i18n profession label), so this returns the primary profession presence
 * via `hasProfession` and leaves the label to the page. To keep it cohesive we
 * accept the already-resolved professionName + counts the dashboard already
 * reads, so we do not double-query.
 */
/**
 * The card columns as a caller may already hold them — the request-cached core
 * row (`getWorkerCoreRow`) selects every one of them. Optional columns mirror
 * that row's own degraded shape (base column set: no salary, no confirmation).
 */
export type WorkerCardSourceRow = {
  availability_status: string | null;
  available_from: string | null;
  current_location_country: string | null;
  preferred_countries: string[] | null;
  work_card_confirmed_at?: string | null;
} & StatedPayRow;

/** The card's values as stored — the ONE mapping from the row to the fields. */
export function workCardValuesFromRow(row: WorkerCardSourceRow | null): WorkCardValues {
  return {
    availabilityStatus: row?.availability_status ?? null,
    availableFrom: row?.available_from ?? null,
    locationCountry: row?.current_location_country ?? null,
    preferredCountries: Array.isArray(row?.preferred_countries) ? row.preferred_countries : [],
    pay: statedPayOf(row),
    payBasis: isStatedPayBasis(row?.pay_basis_preference) ? row.pay_basis_preference : null,
  };
}

export async function getWorkerCard(
  input: {
    workerId: string | null;
    name: string;
    professionName: string | null;
    skillsCount: number;
    /** null = the evidence count could not be read (UNKNOWN). */
    evidenceCount: number | null;
  },
  opts: {
    /** The worker's card columns, ALREADY READ this request (home CLS P0,
     *  2026-10-26). When given, no `workers` select is issued — the home's
     *  head used to pay a third sequential round-trip for columns the core
     *  row already held. `null` = the caller read and found no row. Omitted
     *  = read here, exactly as before. */
    row?: WorkerCardSourceRow | null;
  } = {},
): Promise<WorkCardData> {
  const { workerId, name, professionName, skillsCount, evidenceCount } = input;

  if (!workerId) {
    return {
      name,
      professionName,
      noWorkerRow: true,
      values: workCardValuesFromRow(null),
      signals: {
        hasProfession: !!professionName,
        skillsCount,
        availabilitySet: false,
        locationSet: false,
        paySet: false,
        evidenceCount,
        confirmedAtMs: null,
      },
    };
  }

  // Read the card columns; degrade if the confirmed_at column isn't migrated.
  let row: WorkerCardRow | null = null;
  let confirmedAtSupported = true;
  if (opts.row !== undefined) {
    // Pre-read row: the core reader already degraded a missing
    // `work_card_confirmed_at` column to null, which reads as "never
    // confirmed" below — the same outcome as the fallback select.
    row = opts.row
      ? {
          availability_status: opts.row.availability_status,
          available_from: opts.row.available_from,
          current_location_country: opts.row.current_location_country,
          preferred_countries: opts.row.preferred_countries,
          salary_min_eur: opts.row.salary_min_eur ?? null,
          salary_max_eur: opts.row.salary_max_eur ?? null,
          pay_rate_min: opts.row.pay_rate_min ?? null,
          pay_rate_max: opts.row.pay_rate_max ?? null,
          pay_rate_unit: opts.row.pay_rate_unit ?? null,
          pay_basis_preference: opts.row.pay_basis_preference ?? null,
          work_card_confirmed_at: opts.row.work_card_confirmed_at ?? null,
        }
      : null;
  } else {
    const supabase = await createClient();
    const full = await asAny(supabase)
      .from("workers")
      .select(FULL_COLS)
      .eq("id", workerId)
      .maybeSingle();
    if (full.error?.code === UNDEFINED_COLUMN_CODE) {
      confirmedAtSupported = false;
      const base = await asAny(supabase)
        .from("workers")
        .select(BASE_COLS)
        .eq("id", workerId)
        .maybeSingle();
      row = (base.data as WorkerCardRow | null) ?? null;
    } else {
      row = (full.data as WorkerCardRow | null) ?? null;
    }
  }

  const values = workCardValuesFromRow(row);
  const availabilitySet =
    !!row?.availability_status || !!row?.available_from;
  const locationSet = !!values.locationCountry || values.preferredCountries.length > 0;
  const paySet = values.pay !== null;

  const confirmedRaw = confirmedAtSupported ? row?.work_card_confirmed_at : null;
  const confirmedAtMs = confirmedRaw ? Date.parse(confirmedRaw) : null;

  return {
    name,
    professionName,
    noWorkerRow: false,
    values,
    signals: {
      hasProfession: !!professionName,
      skillsCount,
      availabilitySet,
      locationSet,
      paySet,
      evidenceCount,
      confirmedAtMs: Number.isNaN(confirmedAtMs as number) ? null : confirmedAtMs,
    },
  };
}
