import { STATED_PAY_COLUMNS, monthlyPayMin, payRateOf, statedPayOf } from "@/lib/worker/stated-pay";
import "server-only";
import { readConfirmedWorkBySkill } from "@/lib/evidence/confirmed-work-read";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isSyntheticFixtureLabel } from "@/lib/qa/synthetic-fixture";
import {
  readDiscoverableWorkerIds,
  readDiscoverableWorkers,
} from "@/lib/visibility/discoverable-workers";
import {
  type EvidenceTier,
  type MatchNeed,
  type MatchSubject,
  type WorkerLanguageFact,
} from "@/lib/market/match-v1";
import {
  explicitIdsReport,
  planSupplyRetrieval,
  selectPoolIds,
  STAGE1_ID_SCAN_CAP,
  SUPPLY_POOL_BUDGET,
  type SupplyFactRead,
  type SupplyRetrievalPlan,
  type SupplyRetrievalReport,
  type TierResult,
} from "@/lib/market/supply-retrieval";
import {
  lastActiveBucket,
  type LastActiveBucket,
} from "@/lib/scouting/profile-freshness";
import { PRACTICE_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import { readSignalsForWorkers } from "@/lib/organization-evidence/history-signals-read";
import {
  standingSourceTier,
  withCrossPartyStandingConfirmation,
} from "@/lib/evidence/skill-confirmation-standing";
import { readCrossPartyStandingStates } from "@/lib/evidence/skill-confirmation-standing-read";

/**
 * Read layer for matching v1 — assembles a `MatchSubject` for each
 * employer-discoverable worker from REAL rows, so match-v1 runs on live data
 * (Full Cycle Sprint v1, Slice 3). Pure mapping (`standingSourceTier`) is unit-
 * tested; the I/O assembler takes the caller's RLS-scoped client.
 *
 * Visibility: reads ONLY employer-visible tables — `workers`,
 * `worker_skills` (both `... or is_employer()`), `skills.esco_uri`
 * (`using(true)`). It never reads private worker content (journal text,
 * documents). Evidence tier comes from the real `worker_skills.source`
 * column. (The candidate_skills join was removed in W5 slice 1 — the table
 * never had a writer.)
 *
 * W10 slice 3 (audit P0-3) — STAGED RETRIEVAL. The pool used to be
 * `order(created_at desc).limit(200)`: the 200 newest registrations,
 * demand-blind. Now Stage 1 retrieves candidate IDS from index-backed,
 * demand-driven predicates (see lib/market/supply-retrieval.ts), Stage 2
 * fetches full rows for those ids by primary key, and Stage 3 — the ranking —
 * is untouched. Retrieval never orders by registration date again, and when
 * the pool budget binds the caller is told (`SupplyRetrievalReport.capped`).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export interface SupplyCandidate {
  readonly workerId: string;
  readonly profileId: string | null;
  /** Only for a viewer with a working relationship (the raw row). A worker found through the
   *  employer-visibility consent arrives through the anonymous projection: always null. */
  readonly displayName: string | null;
  readonly headline: string | null;
  /** A documented QA fixture (lib/qa/synthetic-fixture.ts) — from the name for a related row, from
   *  the projection's SQL-computed flag for a discovered one, so no name is needed to know it. */
  readonly syntheticFixture: boolean;
  /** Whether a start date is SET — from the row, or the projection's card-tier flag when the plan
   *  withholds the date itself. The communication gate needs only this. */
  readonly startDateSet: boolean;
  readonly professionSlug: string | null;
  /** Profile freshness from the best REAL timestamp (workers.updated_at,
   *  falling back to created_at). Wagon 1: shown honestly on discovery and
   *  used to DEMOTE (never hide) dormant profiles. */
  readonly lastActiveBucket: LastActiveBucket;
  /** The §19/match-v1 subject assembled from real rows. */
  readonly subject: MatchSubject;
}

/** What one assembled pool carries: the candidates AND how they were found. */
export interface SupplyPool {
  readonly candidates: SupplyCandidate[];
  readonly retrieval: SupplyRetrievalReport;
}

/** How the caller wants the pool retrieved. There is no default: every caller
 *  states its retrieval basis, so "which workers did we even look at?" always
 *  has an answer. */
export type SupplyRetrievalInput =
  /** Plan Stage 1 from this demand (company scouting). `excludeFixtures`
   *  drops fixture-marked workers (lib/qa/synthetic-fixture.ts) — set for a
   *  real organization's scouting, off for a synthetic one. */
  | {
      readonly need: MatchNeed;
      readonly budget?: number;
      readonly excludeFixtures?: boolean;
      /** The person searching. They are never their own candidate: every
       *  profile has its own worker row, which the table returns to its owner,
       *  so without this a new employer's own row was the whole pool. */
      readonly viewerProfileId?: string | null;
      /** Workers who raised their hand on THIS demand. They asked to be
       *  contacted, so they are always in the pool — never lost to the budget
       *  or to a tier the plan did not search (a welder who raised a hand on a
       *  carpentry need). Visibility is unchanged: a hidden worker answers from
       *  neither read below, so pinning an id never reveals anyone. */
      readonly alwaysInclude?: readonly string[];
    }
  /** The caller already knows which workers it wants (admin workbench; the
   *  hand-raisers on a need that names no trade). `excludeFixtures` is the
   *  SAME fixture rule as the demand-planned pool above — one rule, read in
   *  one place below. */
  | {
      readonly workerIds: readonly string[];
      readonly budget?: number;
      readonly excludeFixtures?: boolean;
      /** The same rule as above. The admin workbench names its workers and
       *  passes none. */
      readonly viewerProfileId?: string | null;
    };

/** Read one Stage-1 id column. Never throws: a tier that fails (table absent,
 *  RLS, transport) contributes no ids, which costs PRIORITY, not reachability
 *  — the backfill still carries those workers into the pool. */
async function readIdTier(
  tier: TierResult["tier"],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: any,
  column: string,
): Promise<TierResult> {
  try {
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return { tier, ids: [] };
    const ids = (data as Record<string, unknown>[])
      .map((r) => r[column])
      .filter((v): v is string => typeof v === "string" && v !== "");
    return { tier, ids, truncated: data.length >= STAGE1_ID_SCAN_CAP };
  } catch {
    return { tier, ids: [] };
  }
}

/**
 * Stage 1 — resolve the demand plan to candidate ids using ONLY indexed,
 * single-column reads:
 *   skill      skills.slug/esco_uri (unique) → worker_skills.skill_id
 *              (idx_worker_skills_skill_id)
 *   profession professions.slug (unique) → worker_professions.profession_id
 *              (idx_worker_professions_profession_id)
 *   location   workers.current_location_country / preferred_countries
 *   backfill   workers.id ascending — deterministic, and only read when the
 *              demand tiers left budget unspent.
 */
async function retrievePoolIds(
  supabase: SupabaseClient,
  plan: SupplyRetrievalPlan,
): Promise<TierResult[]> {
  // THE THREE DEMAND TIERS ARE INDEPENDENT (perf 2026-12-15): none needs
  // another's answer, so they run side by side and Stage 1 waits for the
  // slowest tier, not for their sum. The returned order stays skill,
  // profession, location. Only the backfill depends on what they found.

  // ── skill tier ────────────────────────────────────────────────────────
  const skillTier = async (): Promise<TierResult | null> => {
    if (plan.skillSlugs.length === 0 && plan.escoUris.length === 0) return null;
    const skillIds = new Set<string>();
    const skillLookups: Promise<unknown>[] = [];
    if (plan.skillSlugs.length > 0) {
      skillLookups.push(
        asAny(supabase).from("skills").select("id").in("slug", plan.skillSlugs),
      );
    }
    if (plan.escoUris.length > 0) {
      skillLookups.push(
        asAny(supabase).from("skills").select("id").in("esco_uri", plan.escoUris),
      );
    }
    for (const res of await Promise.all(
      skillLookups.map((p) =>
        Promise.resolve(p).then(
          (r) => r as { data: unknown },
          () => ({ data: null }),
        ),
      ),
    )) {
      for (const row of (res.data ?? []) as { id?: unknown }[]) {
        if (typeof row.id === "string") skillIds.add(row.id);
      }
    }
    if (skillIds.size === 0) return null;
    return readIdTier(
      "skill",
      asAny(supabase)
        .from("worker_skills")
        .select("worker_id")
        .in("skill_id", [...skillIds].sort())
        .order("worker_id", { ascending: true })
        .limit(STAGE1_ID_SCAN_CAP),
      "worker_id",
    );
  };

  // ── profession tier ───────────────────────────────────────────────────
  const professionTier = async (): Promise<TierResult | null> => {
    if (!plan.professionSlug) return null;
    let professionIds: string[] = [];
    try {
      const { data } = await asAny(supabase)
        .from("professions")
        .select("id")
        .eq("slug", plan.professionSlug);
      professionIds = ((data ?? []) as { id?: unknown }[])
        .map((r) => r.id)
        .filter((v): v is string => typeof v === "string");
    } catch {
      professionIds = [];
    }
    if (professionIds.length === 0) return null;
    return readIdTier(
      "profession",
      asAny(supabase)
        .from("worker_professions")
        .select("worker_id")
        .in("profession_id", professionIds.sort())
        .order("worker_id", { ascending: true })
        .limit(STAGE1_ID_SCAN_CAP),
      "worker_id",
    );
  };

  // ── location tier ─────────────────────────────────────────────────────
  // Two narrow reads instead of one `or(...)` string: the country code never
  // has to be concatenated into a PostgREST filter expression. `ilike` with no
  // wildcard is an exact case-insensitive compare, matching the engine's own
  // trim+lowercase comparison (match-v1.ts:322).
  const locationTier = async (): Promise<TierResult | null> => {
    if (!plan.countryCode) return null;
    const cc = plan.countryCode;
    const [here, mobile, discovered] = await Promise.all([
      readIdTier(
        "location",
        asAny(supabase)
          .from("workers")
          .select("id")
          .ilike("current_location_country", cc)
          .order("id", { ascending: true })
          .limit(STAGE1_ID_SCAN_CAP),
        "id",
      ),
      readIdTier(
        "location",
        asAny(supabase)
          .from("workers")
          .select("id")
          .overlaps("preferred_countries", [cc, cc.toLowerCase()])
          .order("id", { ascending: true })
          .limit(STAGE1_ID_SCAN_CAP),
        "id",
      ),
      // Workers found through the employer-visibility consent: the table no longer returns their
      // row to a viewer without a working relationship, so their ids come from the definer read.
      readDiscoverableWorkerIds(supabase, cc, STAGE1_ID_SCAN_CAP),
    ]);
    // One `location` tier, so being both resident AND mobile scores once.
    return {
      tier: "location",
      ids: [...here.ids, ...mobile.ids, ...discovered.ids],
      truncated:
        here.truncated || mobile.truncated || discovered.ids.length >= STAGE1_ID_SCAN_CAP,
    };
  };

  const tiers = (await Promise.all([skillTier(), professionTier(), locationTier()])).filter(
    (t): t is TierResult => t !== null,
  );

  // ── backfill ──────────────────────────────────────────────────────────
  // Only when the demand tiers left room. Ordered by id — deterministic, and
  // pointedly NOT by created_at: no worker is ever pushed out of the pool by a
  // newer registration again.
  const matched = new Set(tiers.flatMap((t) => t.ids));
  if (matched.size < plan.budget) {
    const limit = Math.min(plan.budget + 1, STAGE1_ID_SCAN_CAP);
    const [related, discovered] = await Promise.all([
      readIdTier(
        "backfill",
        asAny(supabase)
          .from("workers")
          .select("id")
          .order("id", { ascending: true })
          .limit(limit),
        "id",
      ),
      readDiscoverableWorkerIds(supabase, null, limit),
    ]);
    // Same deterministic id order across both sources.
    const ids = [...new Set([...related.ids, ...discovered.ids])].sort().slice(0, limit);
    tiers.push({
      tier: "backfill",
      ids,
      truncated: related.truncated || discovered.ids.length >= limit,
    });
  }

  return tiers;
}

/**
 * Assemble match subjects for the employer-discoverable worker supply.
 * Returns an empty pool on any read error (never fabricates a worker). RLS on
 * the passed client is the authority — a company session sees the
 * discoverable avatars.
 *
 * Stage 1 chooses WHICH workers (demand-driven, deterministic); this function
 * is Stage 2 — full rows for exactly those ids, by primary key.
 */
export async function buildSupplyCandidates(
  supabase: SupabaseClient,
  input: SupplyRetrievalInput,
): Promise<SupplyPool> {
  const budget = input.budget ?? SUPPLY_POOL_BUDGET;

  let poolIds: readonly string[];
  let retrieval: SupplyRetrievalReport;
  if ("workerIds" in input) {
    const unique = [...new Set(input.workerIds.filter((id) => typeof id === "string" && id !== ""))];
    poolIds = unique.slice(0, budget);
    retrieval = explicitIdsReport(unique, poolIds, budget);
  } else {
    const plan = planSupplyRetrieval(input.need, budget);
    const selection = selectPoolIds(await retrievePoolIds(supabase, plan), plan.budget);
    const pinned = [
      ...new Set((input.alwaysInclude ?? []).filter((id) => typeof id === "string" && id !== "")),
    ].slice(0, plan.budget);
    const pinnedSet = new Set(pinned);
    poolIds = [...pinned, ...selection.ids.filter((id) => !pinnedSet.has(id))];
    retrieval = selection.report;
  }
  if (poolIds.length === 0) return { candidates: [], retrieval: { ...retrieval, poolSize: 0 } };

  // Stage 2 — full rows for the retrieved ids only (primary-key lookup). The table answers for the
  // workers this viewer has a working relationship with; the rest come from the anonymous projection.
  const { data: relatedRows, error } = await asAny(supabase)
    .from("workers")
    .select(
      `id, profile_id, display_name, headline, availability_status, available_from, current_location_country, preferred_countries, ${STATED_PAY_COLUMNS}, preferred_contract_type, experience_years, created_at, updated_at`,
    )
    .in("id", poolIds);
  if (error) {
    // A FAILED read is not an empty pool. Returning poolSize 0 alone told the
    // employer "we compared nobody", which is true, while leaving out that we
    // could not read the pool at all — and an empty candidate list reads as a
    // statement about the supply.
    return {
      candidates: [],
      retrieval: { ...retrieval, poolSize: 0, unreadableFacts: ["workers"] },
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workers: any[] = Array.isArray(relatedRows) ? [...relatedRows] : [];
  const relatedIds = new Set(workers.map((w) => w.id as string));
  const discoveredRows = await readDiscoverableWorkers(
    supabase,
    poolIds.filter((id) => !relatedIds.has(id)),
  );
  for (const row of discoveredRows.values()) {
    // A discovered worker: no name, no headline, no profile id; freshness from the week bucket.
    workers.push({
      ...row,
      profile_id: null,
      display_name: null,
      headline: null,
      created_at: null,
      updated_at: row.last_active_week,
    });
  }
  if (workers.length === 0) {
    return { candidates: [], retrieval: { ...retrieval, poolSize: 0 } };
  }

  // Pin the assembled order to the Stage-1 pool order. The ranking sorts this
  // list anyway, but an unpinned input order made the pre-sort sequence depend
  // on PostgREST row order (audit P2-6) — two loads of the same page could
  // present equal candidates differently.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const byId = new Map<string, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const w of workers as any[]) byId.set(w.id as string, w);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = poolIds.map((id) => byId.get(id)).filter(Boolean);
  const workerIds = rows.map((w) => w.id as string);
  const profileIds = [
    ...new Set(
      rows
        .map((w) => w.profile_id as string | null)
        .filter((p): p is string => typeof p === "string" && p !== ""),
    ),
  ];

  // worker_skills.source → evidence tier, keyed on the CANONICAL SKILL SLUG
  // (best tier wins). PR4 repair: this used to key on skills.esco_uri and
  // silently DROPPED every skill whose esco_uri was NULL — which in prod was
  // ALL of them (0/152 curated at the 2026-07-04 audit; re-verified
  // 2026-08-30: still 0, now of 161 — docs/LANGUAGE_MATRIX.md §4.1), making
  // the whole supply side skill-less.
  // The slug exists for 100% of rows; esco_uri rides along only as a legacy
  // alias for human-ESCO-structured needs.
  const tierRank: Record<EvidenceTier, number> = {
    self_declared: 0,
    work_journal: 1,
    manager_confirmed: 2,
  };
  const skillsByWorker = new Map<string, Map<string, EvidenceTier>>();
  const professionByWorker = new Map<string, string>();

  // Contract v2.1 mirrored facts — FEATURE-DETECTED second reads. The MP-2
  // workers columns (PR #721) and the worker_languages table (PR #720) are
  // HUMAN-GATED and may not be applied: a 42703 / 42P01 response leaves the
  // facts undefined (→ honest missingFacts in the engine), never an error,
  // and the primary workers query above stays untouched so nothing regresses.
  //
  // The practice read joins them: `engagement_contexts` SELECT is
  // own-rows / managed-org / admin (0013). An employer scouting session
  // therefore reads NOTHING here and the subject keeps `practiceEngagements`
  // null — an honest "not stated", exactly like the gated stores above. The
  // superadmin matching workbench, which is where a human actually weighs a
  // learner's placement today, reads the real rows.
  const [skillsRes, profsRes, prefsRes, langsRes, practiceRes, confirmedWork, historyRead, standing] = await Promise.all([
    asAny(supabase)
      .from("worker_skills")
      .select("worker_id, skill_id, source, verified, skills ( slug, esco_uri )")
      .in("worker_id", workerIds),
    asAny(supabase)
      .from("worker_professions")
      .select("worker_id, is_primary, professions ( slug )")
      .in("worker_id", workerIds),
    asAny(supabase)
      .from("workers")
      .select(
        "id, pay_basis_preference, night_shifts_ok, weekend_shifts_ok, overtime_ok, driving_licence_categories, own_vehicle, own_tools",
      )
      .in("id", workerIds)
      .then(
        (r: { data: unknown; error: unknown }) => (r.error ? { data: null } : r),
        () => ({ data: null }),
      ),
    asAny(supabase)
      .from("worker_languages")
      .select("worker_id, lang, level")
      .in("worker_id", workerIds)
      .then(
        (r: { data: unknown; error: unknown }) => (r.error ? { data: null } : r),
        () => ({ data: null }),
      ),
    // Practice / volunteer placements, keyed by PROFILE id. No status filter:
    // an ENDED placement is a completed one — still real, still the person's
    // own history (work-history-model.ts makes the same call).
    profileIds.length === 0
      ? Promise.resolve({ data: null })
      : asAny(supabase)
          .from("engagement_contexts")
          .select("profile_id, relationship_slug")
          .in("profile_id", profileIds)
          .in("relationship_slug", [...PRACTICE_RELATIONSHIPS])
          .then(
            (r: { data: unknown; error: unknown }) => (r.error ? { data: null } : r),
            () => ({ data: null }),
          ),
    // CONFIRMED WORK per skill (handoff 2026-10-02 §5): ONE batched read for
    // the whole pool, under the caller's RLS. null/empty = not known — the
    // matcher reads that as "no evidence", never as a penalty.
    readConfirmedWorkBySkill(
      supabase,
      rows.map((w) => ({
        id: w.id as string,
        profileId: (w.profile_id as string | null) ?? null,
      })),
    ),
    // HISTORY SIGNALS (organization-provided): one batched read under the
    // caller's RLS. Never throws into the ranking - an unavailable read leaves
    // the signal UNKNOWN on every subject and is reported on the retrieval.
    readSignalsForWorkers(supabase, workerIds).catch(
      (): Awaited<ReturnType<typeof readSignalsForWorkers>> => ({
        kind: "unavailable",
        reason: "read_failed",
      }),
    ),
    // WHETHER EACH RECORDED SKILL CONFIRMATION STILL STANDS: the stored
    // `verified` flag is sticky (never set back after the confirming work is
    // rejected, corrected or deleted). The viewer cannot read the pool's
    // journals, so the cross-party DB door decides, one batched read beside
    // the others (lib/evidence/skill-confirmation-standing.ts).
    readCrossPartyStandingStates(supabase, workerIds),
  ]);

  // WHY THESE TWO ARE CHECKED AND THE OTHERS ARE NOT. `prefsRes`, `langsRes`
  // and `practiceRes` map their errors to `null` ON PURPOSE above: those
  // stores are human-gated and may not be applied, and null travels to the
  // subject as an honest "not stated". `worker_skills` and
  // `worker_professions` are neither gated nor optional — they are the facts
  // the ranking is MADE of. Falling back to an empty set there does not say
  // "not stated"; it says "this worker has no skills", and the engine then
  // ranks a fully skilled person as unskilled, confidently.
  const unreadableFacts: SupplyFactRead[] = [];
  if (skillsRes.error) unreadableFacts.push("skills");
  if (profsRes.error) unreadableFacts.push("professions");

  for (const s of withCrossPartyStandingConfirmation(
    (skillsRes.data ?? []) as {
      worker_id: string;
      skill_id: string | null;
      source: string | null;
      verified: boolean | null;
      skills: { slug: string | null; esco_uri: string | null } | null;
    }[],
    standing,
  )) {
    const id = s.skills?.slug ?? s.skills?.esco_uri;
    if (!id) continue;
    // A STANDING confirmation is the manager-confirmed truth even if source
    // lags; a withdrawn one never is, and an unknown one is under-stated.
    const tier: EvidenceTier = standingSourceTier(s);
    const m = skillsByWorker.get(s.worker_id) ?? new Map<string, EvidenceTier>();
    const prev = m.get(id);
    if (!prev || tierRank[tier] > tierRank[prev]) m.set(id, tier);
    skillsByWorker.set(s.worker_id, m);
  }

  for (const p of (profsRes.data ?? []) as {
    worker_id: string;
    is_primary: boolean | null;
    professions: { slug: string | null } | null;
  }[]) {
    const slug = p.professions?.slug;
    if (!slug) continue;
    if (p.is_primary || !professionByWorker.has(p.worker_id)) {
      professionByWorker.set(p.worker_id, slug);
    }
  }

  // MP-2 preference columns keyed by worker (absent pre-apply → empty map).
  interface WorkerPrefsRow {
    id: string;
    pay_basis_preference: string | null;
    night_shifts_ok: boolean | null;
    weekend_shifts_ok: boolean | null;
    overtime_ok: boolean | null;
    driving_licence_categories: string[] | null;
    own_vehicle: boolean | null;
    own_tools: boolean | null;
  }
  const prefsByWorker = new Map<string, WorkerPrefsRow>();
  for (const p of ((prefsRes.data ?? []) as WorkerPrefsRow[])) {
    prefsByWorker.set(p.id, p);
  }
  // A discovered worker's preferences arrive with the projection (the table read above returns
  // only related rows).
  for (const d of discoveredRows.values()) {
    if (prefsByWorker.has(d.id)) continue;
    prefsByWorker.set(d.id, {
      id: d.id,
      pay_basis_preference: d.pay_basis_preference,
      night_shifts_ok: d.night_shifts_ok,
      weekend_shifts_ok: d.weekend_shifts_ok,
      overtime_ok: d.overtime_ok,
      driving_licence_categories: d.driving_licence_categories
        ? [...d.driving_licence_categories]
        : null,
      own_vehicle: d.own_vehicle,
      own_tools: d.own_tools,
    });
  }

  // MP-1 worker_languages keyed by worker (absent pre-apply → empty map).
  const languagesByWorker = new Map<string, WorkerLanguageFact[]>();
  for (const l of ((langsRes.data ?? []) as {
    worker_id: string;
    lang: string | null;
    level: string | null;
  }[])) {
    if (!l.lang || !l.level) continue;
    const list = languagesByWorker.get(l.worker_id) ?? [];
    list.push({ lang: l.lang, level: l.level });
    languagesByWorker.set(l.worker_id, list);
  }

  // Practice placements per PROFILE. `null` (unreadable / no read issued) and
  // `0` are deliberately different: null stays "not stated" on the subject,
  // never "has none".
  const practiceByProfile: Map<string, number> | null =
    practiceRes.data === null ? null : new Map<string, number>();
  if (practiceByProfile) {
    for (const e of (practiceRes.data ?? []) as {
      profile_id: string | null;
      relationship_slug: string | null;
    }[]) {
      if (!e.profile_id) continue;
      practiceByProfile.set(e.profile_id, (practiceByProfile.get(e.profile_id) ?? 0) + 1);
    }
  }

  // W5 slice 1: the candidate_skills join was REMOVED. The table never had a
  // writer (the capture slice shipped to skill_candidate_clarifications and
  // profile_skill_claims instead), so this read only ever saw an empty set.
  // Supply stays curated worker_skills — the honest truth, now stated plainly.

  const candidates: SupplyCandidate[] = rows.map((w) => {
    const skillMap = skillsByWorker.get(w.id as string) ?? new Map();
    return {
      workerId: w.id as string,
      profileId: (w.profile_id as string | null) ?? null,
      displayName: (w.display_name as string | null) ?? null,
      headline: (w.headline as string | null) ?? null,
      startDateSet:
        (typeof w.available_from === "string" && w.available_from !== "") ||
        w.has_available_from === true,
      syntheticFixture:
        w.is_synthetic_fixture === true ||
        isSyntheticFixtureLabel(
          (w.display_name as string | null) ?? null,
          (w.headline as string | null) ?? null,
        ),
      professionSlug: professionByWorker.get(w.id as string) ?? null,
      lastActiveBucket: lastActiveBucket(
        (w.updated_at as string | null) ?? (w.created_at as string | null),
      ),
      subject: {
        skills: [...skillMap.entries()].map(([uri, evidence]) => {
          const work = confirmedWork?.get(w.id as string)?.get(uri);
          return work
            ? {
                uri,
                evidence,
                confirmedWorkEntries: work.confirmedWorkEntries,
                confirmedDays: work.confirmedDays,
              }
            : { uri, evidence };
        }),
        professionSlug: professionByWorker.get(w.id as string) ?? null,
        country: (w.current_location_country as string | null) ?? null,
        preferredCountries: (w.preferred_countries as string[] | null) ?? [],
        availabilityStatus: (w.availability_status as string | null) ?? null,
        availableFrom: (w.available_from as string | null) ?? null,
        salaryMinEur: monthlyPayMin(statedPayOf(w)),
        payRate: payRateOf(statedPayOf(w)),
        // Contract v2: engagement-form hard check fires only when BOTH sides
        // stated their form (workers.preferred_contract_type is applied prod
        // schema — see gap map Capability B).
        preferredContractType: (w.preferred_contract_type as string | null) ?? null,
        // Wagon 4: evaluated only when the demand author set a
        // requirement_priorities.min_experience tier.
        experienceYears: (w.experience_years as number | null) ?? null,
        // Contract v2.1 mirrored facts (human-gated MP-1/MP-2 stores;
        // pre-apply they read back undefined/null = honest "not stated").
        languageLevels: languagesByWorker.get(w.id as string) ?? null,
        drivingLicenceCategories:
          prefsByWorker.get(w.id as string)?.driving_licence_categories ?? null,
        ownVehicle: prefsByWorker.get(w.id as string)?.own_vehicle ?? null,
        ownTools: prefsByWorker.get(w.id as string)?.own_tools ?? null,
        payBasisPreference:
          prefsByWorker.get(w.id as string)?.pay_basis_preference ?? null,
        nightShiftsOk: prefsByWorker.get(w.id as string)?.night_shifts_ok ?? null,
        weekendShiftsOk: prefsByWorker.get(w.id as string)?.weekend_shifts_ok ?? null,
        overtimeOk: prefsByWorker.get(w.id as string)?.overtime_ok ?? null,
        // Practice placements — labelled, additive; null when unreadable.
        practiceEngagements:
          practiceByProfile === null
            ? null
            : (practiceByProfile.get((w.profile_id as string | null) ?? "") ?? 0),
        // Organization-provided history signals: only for a worker whose
        // linked history named at least one skill. Everyone else stays
        // `undefined` (unknown) - never an empty list that reads as "none".
        historySignals:
          historyRead.kind === "ok" && historyRead.byWorker.has(w.id as string)
            ? historyRead.byWorker
                .get(w.id as string)!
                .map((s) => ({ uri: s.slug, records: s.records }))
            : undefined,
      } satisfies MatchSubject,
    };
  });

  // Test accounts are not candidates for a real organization (production walk
  // 2026-09-28: every scoutable worker was one). Filtered here, where names
  // already live, so the scouting layer never handles them; `poolSize` then
  // counts only what the viewer may see.
  //
  // Nor is the person searching (employer-flow audit 2026-11-15). Their own
  // worker row always reads back to them, so the search listed them, and
  // counted them, as a candidate for their own need. Their row is always a
  // related one, so its profile id is known here.
  const others = input.excludeFixtures
    ? candidates.filter((c) => !c.syntheticFixture)
    : candidates;
  const viewer = input.viewerProfileId ?? null;
  const shown = viewer === null ? others : others.filter((c) => c.profileId !== viewer);
  return {
    candidates: shown,
    retrieval: {
      ...retrieval,
      poolSize: shown.length, unreadableFacts,
      ...(historyRead.kind === "unavailable" ? { historySignalsUnavailable: true } : {}),
    },
  };
}
