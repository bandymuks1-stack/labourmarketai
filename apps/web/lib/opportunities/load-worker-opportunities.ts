import "server-only";
import { isSyntheticFixtureLabel, isSyntheticViewer } from "@/lib/qa/synthetic-fixture";

import { liveJournalEntriesOnly } from "@/lib/journal/journal-list-core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  computeOpportunityFit,
  isApprovedRouteRow,
  safeApprovedCompanyName,
  workerOpportunityNextAction,
  type OpportunityFit,
  type OpportunityNeed,
  type WorkerNextAction,
  type WorkerOpportunityProfile,
} from "./opportunity-fit";
import { needFromDemandRow } from "./opportunity-need";
import { formalRequirementsFor, type FormalRequirement } from "./formal-requirements";
import { buildOwnWorkerContext } from "./worker-subject";
import { listMyInterestSignals } from "./interest";
import { listMyHandoffsByVacancy, type MyHandoffRow } from "./vacancy-interest";
import {
  listMySavedOpportunities,
  listSavedPublicVacancyIds,
} from "./saved-opportunities";
import { listPublicVacancyPreviewsByIds } from "@/lib/vacancy-store/vacancy-read";
import type { InterestStatus } from "./interest-snapshot";
import {
  buildMyInterestView,
  vacancyLiveKey,
  type LiveNeedFacts,
  type MyInterestViewRow,
} from "./my-interest-view";
import {
  matchWorkerToNeed,
  compareMatches,
  declaredProfessionSlugs,
  type MatchResultV1,
} from "@/lib/market/match-v1";
import { bestEvidencedProfession } from "./adjacent-directions";
import type { AssessedAgainstFacts } from "./opportunities-view";
import {
  readStructuredDemandPublic,
  type StructuredDemandPublic,
} from "./structured-public";
import {
  loadExternalVacancyCards,
  type ExternalVacanciesResultV1,
} from "./external-vacancies";

/**
 * Worker-facing opportunities loader. READ-ONLY, own-data only.
 *
 * Readiness is built from the worker's OWN rows (workers / worker_skills /
 * worker_professions - all self-readable under existing
 * RLS). The open-demand list comes from the gated, curated SECURITY DEFINER
 * RPC `list_open_demand_for_workers()` (applied; Model A approved routes).
 *
 * PR5: each visible demand runs the SAME PR4 canonical engine (inverted) —
 * the worker's own skills vs the demand's derived requirement set — via the
 * SHARED builders in ./worker-subject + ./opportunity-need (one pipeline for
 * the board AND the express-interest snapshot).
 *
 * It NEVER fabricates needs. Interest state is loaded own-rows-only and the
 * action is offered ONLY when the (owner-gated) interest table exists.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export interface WorkerReadiness extends WorkerOpportunityProfile {
  readonly availabilityStatus: string | null;
  /** The profession the worker DECLARED, or null. Never inferred. */
  readonly professionSlug: string | null;
  /** Every catalogue profession they declared, primary first — what the
   *  board actually retrieved and matched on (owner decision 2026-09-28). */
  readonly professionSlugs: readonly string[];
  /**
   * The profession their recorded work already evidences, present ONLY when
   * they declared none. A reading of real held skills, never a claim about
   * the person — every surface that uses it must say so.
   */
  readonly evidencedProfessionSlug: string | null;
  /**
   * The subject facts the ONE engine compared against — a projection of the
   * SAME subject the matches below were computed from, so the destination
   * can state in words what "fit" was assessed against (#1689, defect H:
   * discovery ≠ matching). Every field is "as stated"; nothing is defaulted.
   */
  readonly assessedAgainst: AssessedAgainstFacts;
}

export interface OpportunityCard {
  readonly need: OpportunityNeed;
  /** Profile-completeness layer (documents / country / availability). */
  readonly fit: OpportunityFit;
  /** PR4 canonical match — the worker's OWN skills vs the demand's derived
   *  requirement set (same engine as company scouting, inverted). */
  readonly match: MatchResultV1;
  /** The one clear next step for THIS card (never a fake apply/contact). */
  readonly nextAction: WorkerNextAction;
  /** The worker's own interest status for this demand (null = none). */
  readonly interestStatus: InterestStatus | null;
  /** True when the worker saved this demand as a PRIVATE bookmark (P2-PR5,
   *  #723-compat). Always false while the owner-gated store is absent. */
  readonly saved: boolean;
  /** Worker-safe structured demand detail (P2-PR2). Present only after the
   *  human-gated MP-3 RPC widening is applied AND the row carries a valid
   *  projection — otherwise null and the card degrades honestly ("detailed
   *  conditions not provided"). Parsed through the tolerant public reader;
   *  never the raw payload, never free text. */
  readonly structured: StructuredDemandPublic | null;
  /** FORMAL requirements of this need (licence categories, a commonly
   *  regulated profession), kept apart from skill fit: recorded work never
   *  satisfies one (owner decision 2026-10-29, SEP-6). Absent = none stated. */
  readonly formalRequirements?: readonly FormalRequirement[];
}

/** The few fields the saved group renders. Deliberately NOT the whole ad:
 *  the workspace list is a way back to a bookmark, not a second job page. */
export interface SavedVacancyRow {
  readonly id: string;
  readonly title: string;
  readonly occupation: string | null;
}

export type WorkerOpportunitiesResult =
  | { readonly kind: "no-worker" }
  | {
      readonly kind: "ready";
      readonly readiness: WorkerReadiness;
      /** True until the owner-gated worker-visibility RPC is applied. */
      readonly needsDataAccess: boolean;
      /** True only when the interest table exists (owner-gated migration) —
       *  the UI offers the express-interest action only then. */
      readonly interestAvailable: boolean;
      /** True only when the vacancy source of the SAME table exists
       *  (migration 20260917160000) — the external cards offer "I want this
       *  job" only then. Never a dead button. */
      readonly vacancyInterestAvailable: boolean;
      /** The worker's own interest status per PUBLIC VACANCY id. */
      readonly vacancyInterestById: ReadonlyMap<string, InterestStatus>;
      /** The worker's own commercial handoff per vacancy id (own RLS rows) —
       *  so "the commercial partner was informed" is said only when a row exists. */
      readonly handoffByVacancy: ReadonlyMap<string, MyHandoffRow>;
      /** True only when the #723 saved-opportunities store exists — the save
       *  toggle is rendered only then (feature-detected once per load). */
      readonly savedAvailable: boolean;
      /** The worker's own saved request ids (private bookmarks). The page
       *  joins these against live rows; a saved id with no live row renders
       *  one honest "no longer open" line — facts are never copied. */
      readonly savedRequestIds: readonly string[];
      /** The worker's own saved PUBLIC VACANCIES, already joined against the
       *  live rows. Same private bookmark, second source — the workspace shows
       *  ONE saved list, not one per source. A bookmark whose ad has expired
       *  simply does not come back from the reader, so nothing stale renders.
       *  Empty (and the group hidden) when the worker has none. */
      readonly savedVacancies: readonly SavedVacancyRow[];
      /** FALSE when the saved-ad ids or their previews could not be read —
       *  then `savedVacancies` is empty because nobody looked, not because the
       *  worker saved none (decision 0022: a failed read is unknown, never
       *  "none"). */
      readonly savedVacanciesReadable: boolean;
      /** "Mano susidomėjimai" (extension A): the worker's OWN interest
       *  signals as display rows, INDEPENDENT of board visibility — a signal
       *  on a closed demand stays, honestly labelled. Empty while the
       *  owner-gated interest table is absent. */
      readonly myInterestRows: readonly MyInterestViewRow[];
      readonly opportunities: readonly OpportunityCard[];
      /** External public-source job ads (real-supply train), matched by the
       *  SAME engine and rendered on the SAME board — an imported vacancy is
       *  an opportunity, never a second product. Empty until the owner
       *  activates a source; `available` is false only while the store's
       *  owner-gated migration is unapplied. */
      readonly externalVacancies: ExternalVacanciesResultV1;
    };

export interface WorkerOpportunitiesOptions {
  /** Board discovery filters forwarded to the EXTERNAL supply retrieval, so
   *  an active profession/country chip narrows what is FETCHED, not merely
   *  what the page hides afterwards. Values come from the closed-set
   *  discovery params (`parseDiscoveryParams`) — never free text. */
  readonly externalDiscovery?: {
    readonly professionSlug?: string | null;
    readonly country?: string | null;
  };
}

type ReadyBoard = Extract<WorkerOpportunitiesResult, { kind: "ready" }>;

/** The board WITHOUT the external public-source supply: the platform's own
 *  demand, matched by the same engine, plus the worker's own signals. */
export type WorkerPlatformDemandResult =
  | { readonly kind: "no-worker" }
  | (Omit<ReadyBoard, "externalVacancies" | "savedVacancies" | "savedVacanciesReadable"> & {
      readonly externalVacancies: null;
    });

export async function loadWorkerOpportunities(
  options?: WorkerOpportunitiesOptions,
): Promise<WorkerOpportunitiesResult> {
  const board = await loadBoard(options, true);
  if (board.kind !== "ready") return board;
  if (board.externalVacancies === null) throw new Error("external supply was requested");
  return { ...board, externalVacancies: board.externalVacancies };
}

/**
 * The SAME board minus the external public-source ads and the saved-ad
 * previews — for a caller that needs only the platform's own demand (the
 * notification spine's "new matching jobs" count, which every dashboard page
 * renders). `opportunities`, readiness and the worker's own signals are
 * computed by exactly the code below, so a count derived from them equals the
 * full board's.
 *
 * WHY (production 2026-10-15): the spine ran the full board on every dashboard
 * page, so each page view also paid the external supply chain — profile-pool
 * search, newest-ads search, freshness read, saved-ad previews — against the
 * largest table, for a number that never reads it. Those reads held pooled
 * database connections while the page's own reads queued behind them.
 */
export async function loadWorkerPlatformDemand(): Promise<WorkerPlatformDemandResult> {
  const board = await loadBoard(undefined, false);
  if (board.kind !== "ready") return board;
  // `savedVacancies` is left out on purpose: its previews were not read, and
  // an empty list would say "no saved ads" when we never looked.
  const { kind, readiness, needsDataAccess, interestAvailable, vacancyInterestAvailable,
    vacancyInterestById, handoffByVacancy, savedAvailable, savedRequestIds,
    myInterestRows, opportunities } = board;
  return { kind, readiness, needsDataAccess, interestAvailable, vacancyInterestAvailable,
    vacancyInterestById, handoffByVacancy, savedAvailable, savedRequestIds,
    myInterestRows, opportunities, externalVacancies: null };
}

async function loadBoard(
  options: WorkerOpportunitiesOptions | undefined,
  readExternalSupply: boolean,
): Promise<
  | { readonly kind: "no-worker" }
  | (Omit<ReadyBoard, "externalVacancies"> & {
      readonly externalVacancies: ExternalVacanciesResultV1 | null;
    })
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "no-worker" };
  const qaViewer = isSyntheticViewer(user);

  const ctx = await buildOwnWorkerContext(supabase, user.id);
  if (!ctx) return { kind: "no-worker" };

  // EVERY read below depends only on `ctx` — none on another's result — so
  // they start together and are awaited once. They used to run as ~8
  // sequential round trips (documents+entries → interest → handoffs → saved →
  // demand RPC → external vacancies → saved vacancy ids → their previews) in
  // front of Today's opportunities (production trace 2026-09-28); now the
  // longest single branch sets the pace. Each read keeps its own error
  // behaviour: the demand RPC's absence still means `needsDataAccess`, and a
  // read that threw before still throws.
  //
  // The entry count exists to tell two different silences apart. `hasSkills`
  // still gates the fit — with no skill evidence there is genuinely nothing to
  // compare — but "record some work" is the WRONG next step to hand somebody
  // who already did: production has two workers with journal entries and no
  // confirmed skills, and the board was telling them to start writing. Their
  // real next step is confirming what their entries already describe.
  const nowIso = new Date().toISOString();
  const [
    [entryCountRes],
    { myInterest, handoffByVacancy },
    mySaved,
    demandRead,
    externalVacancies,
    savedVacancyPreviews,
  ] = await Promise.all([
    Promise.all([
      // Document records are READINESS, not fit (decision 0021): the board no longer
      // reads them at all.
      liveJournalEntriesOnly(
        asAny(supabase)
          .from("journal_entries")
          .select("id", { count: "exact", head: true })
          .eq("worker_id", ctx.workerId),
      ),
    ]),
    // Own interest map (empty + unavailable until the owner-gated table
    // exists), then own handoff rows (empty until migration 20260917160000
    // is applied) — the one read here that depends on another.
    listMyInterestSignals(supabase, ctx.workerId).then(async (interest) => ({
      myInterest: interest,
      handoffByVacancy: interest.vacancyInterestAvailable
        ? await listMyHandoffsByVacancy(supabase, ctx.workerId)
        : new Map<string, MyHandoffRow>(),
    })),
    // Own PRIVATE bookmarks (P2-PR5) — same honest feature detection: absent
    // store → unavailable, and the board never renders the save toggle.
    listMySavedOpportunities(supabase, ctx.workerId),
    // Gated worker-visibility RPC — a throw is kept as a value so the honest
    // fallback below still applies instead of failing the whole board.
    Promise.resolve(asAny(supabase).rpc("list_open_demand_for_workers")).then(
      (res: { data: unknown; error: unknown }) => ({ threw: false as const, res }),
      () => ({ threw: true as const }),
    ),
    // External public-source ads, RLS-scoped through the worker's OWN client —
    // a board that needed service_role to render would mean the policy was
    // wrong. Matched with the SAME subject the platform demands use below.
    readExternalSupply
      ? loadExternalVacancyCards(supabase, ctx.subject, {
          nowIso,
          professionSlug: options?.externalDiscovery?.professionSlug ?? null,
          country: options?.externalDiscovery?.country ?? null,
        })
      : null,
    // Own saved PUBLIC VACANCIES — the second source of the same bookmark. The
    // ids come from the worker's own rows; the titles come from the live ads
    // through the same browsable predicate the board uses, so an expired
    // bookmark drops out instead of rendering a job that no longer exists.
    readExternalSupply
      ? listSavedPublicVacancyIds(supabase, ctx.workerId).then(
          async (
            saved,
          ): Promise<
            | Awaited<ReturnType<typeof listPublicVacancyPreviewsByIds>>
            | { readonly status: "unreadable" }
            | null
          > =>
          !saved.available
            ? ({ status: "unreadable" } as const)
            : saved.vacancyIds.size > 0
              ? listPublicVacancyPreviewsByIds(supabase, [...saved.vacancyIds], nowIso)
              : null,
          )
      : null,
  ]);
  const journalEntryCount =
    typeof entryCountRes?.count === "number" ? entryCountRes.count : 0;

  /**
   * What kind of work does this person do? Declared, or — failing that —
   * evidenced by the skills their recorded work produced.
   *
   * THIS IS THE HARD GATE THE AUDIT WAS LOOKING FOR. `hasWorkType` used to be
   * exactly `Boolean(professionSlug)`, and `computeOpportunityFit` opens with
   * `if (!profile.hasWorkType || !profile.hasSkills) return
   * "missing_profile_info"`. So a worker who never filled in the profession
   * field saw EVERY opportunity on the board reported as "missing profile
   * information" — no matter how much evidence they had. Production worker
   * 8af3e334 has twelve skills and twelve journal entries and was told,
   * card after card, that we did not know enough about them.
   *
   * That is the dependency the product is not supposed to have: the field is
   * a useful signal when supplied, never a precondition for being understood.
   * The evidenced reading is derived from the SAME skills the match engine
   * already runs on, so this states nothing the board was not already using —
   * it only stops the completeness layer from vetoing it.
   *
   * `hasSkills` is untouched and still gates: with no skill evidence there
   * genuinely is nothing to compare, and the board says so honestly.
   */
  const evidencedProfessionSlug = bestEvidencedProfession({
    workerSkillSlugs: ctx.subject.skills.map((s) => s.uri),
    declaredProfessionSlug: ctx.subject.professionSlug ?? null,
  });

  const readiness: WorkerReadiness = {
    hasWorkType: Boolean(ctx.subject.professionSlug || evidencedProfessionSlug),
    hasSkills: ctx.skillRowCount > 0,
    hasRecordedWork: journalEntryCount > 0,
    countries: ctx.worker.current_location_country
      ? [ctx.worker.current_location_country]
      : [],
    availabilitySet:
      ctx.worker.availability_status === "available" ||
      Boolean(ctx.worker.available_from),
    availabilityStatus: ctx.worker.availability_status,
    professionSlug: ctx.subject.professionSlug ?? null,
    professionSlugs: declaredProfessionSlugs(ctx.subject),
    // What their WORK says, when they never said it themselves — computed
    // once above and reused, so the readiness gate and the market panel can
    // never disagree about which occupation this person is.
    evidencedProfessionSlug,
    // What the engine ran on — the subject reader's own facts, projected,
    // never re-read from a second source.
    assessedAgainst: {
      skillCount: ctx.subject.skills.length,
      // The engine reads the person's languages as `languageLevels` (from
      // worker_languages); `languages` is set by neither subject builder, so
      // the board said "kalbos nenurodytos" to a worker who had saved English
      // B2 (production walk 2026-09-29). Report what the engine ran on.
      languages:
        ctx.subject.languages ?? (ctx.subject.languageLevels ?? []).map((l) => l.lang),
      salaryMinEur: ctx.subject.salaryMinEur ?? null,
      city: ctx.subject.city ?? null,
      preferredCountries: ctx.subject.preferredCountries ?? [],
    },
  };

  // Gated worker-visibility RPC — honest fallback when not yet applied.
  let needsDataAccess = true;
  let opportunities: OpportunityCard[] = [];
  try {
    if (demandRead.threw) throw new Error("list_open_demand_for_workers threw");
    const { data, error } = demandRead.res;
    if (!error && Array.isArray(data)) {
      needsDataAccess = false;
      opportunities = (data as Record<string, unknown>[])
        // DEFAULT-CLOSED: only approved supply routes (Model A) reach a worker.
        .filter(isApprovedRouteRow)
        // Synthetic QA subjects are not opportunities for a real person
        // (lib/qa/synthetic-fixture.ts). A documented QA viewer still sees
        // them — the one rule the inbox and marketplace already apply — so
        // the production walk can raise a hand on a synthetic need.
        .filter(
          (row) =>
            qaViewer ||
            !isSyntheticFixtureLabel(
              row.role_text as string | null,
              row.company_name as string | null,
            ),
        )
        .map((row) => {
          // W10 P0-1: derived from the ROW, so the match is computed against
          // the same structured demand this card renders below (`structured:`).
          // It used to be built from `role_text` alone — the card showed the
          // employer's engagement form, pay, licence and shifts, and the match
          // beside them had evaluated none of them.
          const { need: matchNeed } = needFromDemandRow(row);
          const need: OpportunityNeed = {
            id: String(row.id),
            roleText: (row.role_text as string | null) ?? null,
            country: (row.country as string | null) ?? null,
            teamSize: (row.team_size as number | null) ?? null,
            startPeriod: (row.start_period as string | null) ?? null,
            accommodation: (row.accommodation as string | null) ?? null,
            // Present only after the transport RPC recreate is applied —
            // the loader tolerates the missing field (honest degradation).
            transport: (row.transport as string | null) ?? null,
            // Present only after the required-tools RPC recreate is applied —
            // same honest degradation; only string elements pass (defence in
            // depth on top of the RPC's slug whitelist).
            requiredTools: Array.isArray(row.required_tools)
              ? (row.required_tools as unknown[]).filter(
                  (s): s is string => typeof s === "string",
                )
              : null,
            companyName: safeApprovedCompanyName(row),
            // Present only after the PR8 location-label RPC is applied.
            locationLabel: (row.location_label as string | null) ?? null,
            routeStatus: (row.route_status as string | null) ?? null,
            // Whitelisted RPC column — powers the "newest" sort only.
            createdAt: (row.created_at as string | null) ?? null,
            // The DECLARED type the `opportunityType` discovery filter (and a
            // saved search holding it) compares against. It was never set on
            // this object, so `?opportunityType=internship` dropped every
            // first-party need — internships included. Same source as the
            // match need: the demand's own structured cluster, never inferred.
            opportunityType: matchNeed.opportunityType ?? null,
          };
          const fit = computeOpportunityFit(readiness, need);
          const match = matchWorkerToNeed(matchNeed, ctx.subject);
          const nextAction = workerOpportunityNextAction({
            profileFitStatus: fit.status,
            hasAnySkill: ctx.subject.skills.length > 0,
            matchStatus: match.status,
          });
          return {
            need,
            fit,
            match,
            nextAction,
            interestStatus: myInterest.byRequest.get(need.id) ?? null,
            saved: mySaved.requestIds.has(need.id),
            // Present only after the MP-3 structured-exposure RPC recreate is
            // applied — the tolerant reader turns an absent/invalid field into
            // an honest null (same degradation pattern as transport/tools).
            structured: readStructuredDemandPublic(row),
            formalRequirements: formalRequirementsFor({
              structuredV2: matchNeed.structuredV2,
              professionSlug: matchNeed.professionSlug,
              statedLicenceCategories: ctx.subject.drivingLicenceCategories,
            }),
          };
        })
        // Best matches first — the SHARED §19 need-context comparator.
        .sort((a, b) => compareMatches(a.match, b.match));
    }
  } catch {
    // RPC absent (not yet applied) → needsDataAccess stays true. Never fake.
  }

  // Extension A: join the worker's own signals against the live board rows —
  // live facts win; a missing live row marks the demand honestly as closed
  // and the snapshot context (what the worker saw at click time) fills in.
  const liveNeedById = new Map<string, LiveNeedFacts>(
    opportunities.map((o) => [
      o.need.id,
      {
        roleText: o.need.roleText,
        companyName: o.need.companyName ?? null,
        locationLabel: o.need.locationLabel ?? null,
        country: o.need.country,
      },
    ]),
  );
  // The SAME join for the second source: a vacancy interest whose ad is on
  // this render is "still open"; one whose ad expired keeps its snapshot.
  for (const card of externalVacancies?.cards ?? []) {
    if (!card.vacancyId) continue;
    liveNeedById.set(vacancyLiveKey(card.vacancyId), {
      roleText: card.view.title,
      companyName: card.view.employerName,
      locationLabel: card.view.city,
      country: card.view.country,
    });
  }
  const myInterestRows = buildMyInterestView(myInterest.rows, liveNeedById);

  // Own saved public vacancies, read above (ids → live previews).
  let savedVacancies: readonly SavedVacancyRow[] = [];
  // Readable unless a read was attempted and did not answer: the saved ids
  // failed, or the previews of saved ids came back other than "ok".
  const savedVacanciesReadable =
    savedVacancyPreviews === null || savedVacancyPreviews.status === "ok";
  if (savedVacancyPreviews) {
    const previews = savedVacancyPreviews;
    if (previews.status === "ok") {
      savedVacancies = previews.previews.map((v) => ({
        id: v.id,
        // Member read path: the real title is present. The `?? ""` only
        // satisfies the shared preview type, whose title is nullable because
        // the ANONYMOUS projection withholds it (owner directive 2026-08-24).
        title: v.title ?? v.occupation ?? "",
        occupation: v.occupation,
      }));
    }
  }

  return {
    kind: "ready",
    readiness,
    needsDataAccess,
    interestAvailable: myInterest.available,
    vacancyInterestAvailable: myInterest.vacancyInterestAvailable,
    vacancyInterestById: myInterest.byVacancy,
    handoffByVacancy,
    savedAvailable: mySaved.available,
    savedRequestIds: [...mySaved.requestIds],
    savedVacancies,
    savedVacanciesReadable,
    myInterestRows,
    opportunities,
    externalVacancies,
  };
}
