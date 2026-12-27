import "server-only";
import { readCorrectedOriginalIds } from "@/lib/journal/corrected-originals-read";
import { withStandingConfirmation } from "@/lib/evidence/skill-confirmation-standing";
import { readOwnStandingConfirmedSkillIds } from "@/lib/evidence/skill-confirmation-standing-read";

import { countConfirmedEntries, type ConfirmableEntryRow } from "@/lib/journal/review-status";
import { withHistoricalOrgNames } from "@/lib/company/historical-org-names";
import { cache } from "react";
import { getTranslations } from "next-intl/server";
import { countDeclaredSkills } from "@/lib/cv-export/skill-presentation";
import { mapClaimLabelsToCatalogSlugs } from "@/lib/profile/claim-catalog-promotion";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth/session-profile";
import {
  getPrimaryProfessionSlug,
  getProfessionEntries,
  getWorkerCoreRow,
  getWorkerSkillRows,
  type WorkerSkillRow,
} from "@/lib/data/worker-core";
import { countedOnce } from "@/lib/journal/counted-once";
import { liveJournalEntriesOnly, readAllPages } from "@/lib/journal/journal-list-core";
import { resolveWorkDay, type WorkTimeMetricRow } from "@/lib/journal/work-time";
import { listAttentionInstructions } from "@/lib/instructions/instructions";
import { statedCountryCodes } from "@/lib/people/person-page-labels";
import {
  deriveDocumentStatus,
  listMyDocuments,
} from "@/lib/documents/readiness";
import { getOwnWorkHistory } from "./work-history";
import type { WorkHistoryEntry } from "./work-history-model";
import type { ProfessionEntry } from "@/lib/worker/self-declared-profession";
import {
  deriveEvidenceTimeline,
  deriveSkillEvidence,
  type EvidenceMonth,
  type SkillEvidenceBar,
} from "./evidence-visuals";
import {
  deriveProvenance,
  type Provenance,
  type ProvenanceConfirmation,
} from "@/lib/evidence/provenance";

/**
 * Worker player-card (slice worker-player-card-v1, re-skinned by TASK 07 slice
 * design-soul-scouting-ui-v1) — a calm, worker-first summary of the worker's
 * OWN real dimensions. Read-only, RLS-scoped, and HONEST: every number is a
 * real count of the worker's own rows; on any read error a dimension falls
 * back to 0 / false / empty (never a fabricated value). No fake skills,
 * evidence, confirmations, or verification.
 *
 * TASK 07 additions are additive: verified skills (manager-confirmed
 * worker_skills only) with their platform icons where one exists, real
 * availability, the latest evidence timestamp — all of it the skin of live
 * data (DESIGN_SOUL §1), none of it invented.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** A manager-confirmed skill on the card. Icon is optional (skill_icons row). */
export interface VerifiedSkillBadge {
  readonly slug: string;
  readonly iconSlug: string | null;
}

/**
 * A dimension whose read FAILED for this render. The dimension's own field
 * keeps its empty shape (`[]` / `0`) so every consumer still type-checks —
 * but a surface that renders that field must read this list first, because
 * an empty shape with its dimension listed here is UNKNOWN, not zero
 * (SEP-7): "0 confirmed skills" and "could not read your skills" are two
 * different sentences, and only one of them is true.
 */
export type CardReadDimension =
  | "workHistory"
  | "verifiedSkills"
  | "skillsDeclared"
  /** `evidenceEntries` (and the journal input to `provenance`). */
  | "evidenceEntries"
  /** `managerConfirmations` and the confirmation rows behind `provenance`. */
  | "managerConfirmations"
  | "evidenceTimeline"
  | "skillEvidence"
  /** `candidateSkills` (the clarification prompt count). */
  | "candidateSkills"
  /** `latestEvidenceAt`: null is then "not known", never "no entry yet". */
  | "latestEvidence"
  /** `provenance` was derived from a count or rows that could not be read:
   *  its class may be too low and must not be stated as the person's. */
  | "provenance";

export interface WorkerPlayerCard {
  displayName: string | null;
  /** ALL declared skills — the deduped union of free-text
   *  `profile_skill_claims` AND catalogued `worker_skills` rows (skills truth
   *  contract, RC3). Production finding F9: the dashboard used to count ONLY
   *  profile_skill_claims while the journal-supported number counted ONLY
   *  worker_skills — two different populations presented as one, so "19
   *  skills / 2 supported" was structurally incoherent. Every surface must
   *  read THIS builder; journalSupportedSkills is a subset of this number. */
  skillsDeclared: number;
  /** Skills whose evidence tier is `work_journal` (worker_skills.source) —
   *  backed by journal entries, stronger than self-declared, NOT yet
   *  manager-confirmed. The middle rung of the honest evidence ladder. */
  journalSupportedSkills: number;
  /** Candidate skills the worker added in their own words (needs-clarification,
   *  NOT verified) — from the clarify-capture flow. */
  candidateSkills: number;
  /** Work-journal entries the worker has recorded (their own evidence). */
  evidenceEntries: number;
  /** New unread work/safety instructions needing attention. */
  attentionInstructions: number | null;
  /** Whether the worker has confirmed their work card. */
  workCardConfirmed: boolean;
  /** Manager-confirmed skills (worker_skills.verified = true) — the ONLY
   *  skills the card may visually celebrate. Empty when none are confirmed. */
  verifiedSkills: VerifiedSkillBadge[];
  /** §5.2 LOCATION — the worker's own stated country code (ISO-2), or null.
   *  Country precision only: the card never implies an address. */
  locationCountry: string | null;
  /** MOBILITY — the countries the worker says they would work in
   *  (workers.preferred_countries, ISO-2 codes) and whether they would
   *  relocate. The worker's OWN stated facts, read from the same canonical
   *  row as the location; absent on the public sample card. */
  preferredCountries?: readonly string[];
  willingToRelocate?: boolean | null;
  /** §5.2 DOCUMENTS — real counts from the worker's OWN document records.
   *  `null` when the documents surface is unavailable for this account
   *  (honest absence, never a zeroed-out fake summary). */
  documents: { total: number; expiring: number } | null;
  /** Manager confirmations on the worker's own journal entries. */
  managerConfirmations: number;
  /** Saved availability status slug (workers.availability_status), or null. */
  availabilityStatus: string | null;
  /** Saved available-from ISO date, or null. */
  availableFrom: string | null;
  /** Primary profession slug for the i18n label, or null. */
  professionSlug: string | null;
  /**
   * The person's profession IN THEIR OWN WORDS when the registry does not
   * carry what they do (ledger 20260927060325), primary-first, or null.
   *
   * A SEPARATE field from `professionSlug` on purpose — the two may never
   * collapse. `professionSlug` answers "which CATALOGUE profession is this"
   * and is the only thing matching and the market map can use; this answers
   * "what does this person SAY they do". A person may hold either, both, or
   * neither. Shown through the display layer, never interpreted, never
   * translated: these are their words, in the language they wrote them.
   */
  professionOwnWords: string | null;
  /**
   * EVERY profession the person holds, primary-first — 0 / 1 / N, never
   * narrowed to one "true" profession (owner command 2026-09-29 §7). The
   * SAME rows `professionSlug` / `professionOwnWords` are read from
   * (`getProfessionEntries`, zero extra queries); each entry keeps the
   * registry slug and the person's own words apart.
   */
  professions: readonly ProfessionEntry[];
  /** ISO timestamp of the newest live journal entry — the latest work proof. */
  latestEvidenceAt: string | null;
  /** The entry that date belongs to — what the date opens. */
  latestEvidenceId: string | null;
  /**
   * Real work history from the canonical `engagement_contexts` spine (W5) —
   * WHERE the work happened, which the card previously could not say. Newest
   * first, own data only, bounded. Empty means "no engagements recorded",
   * which is a fact; it is never padded with an example.
   */
  workHistory: readonly WorkHistoryEntry[];
  /**
   * IDENTITY TRUTH — the dimensions whose read failed this time. Empty when
   * every read answered. `workHistory: []` with `"workHistory"` listed here
   * means "could not read", never "no history yet"; the same for the two
   * skill populations. Sourced from the readers' own error signals.
   */
  unavailable: readonly CardReadDimension[];
  /**
   * §5.2 VISUALIZATION DATA — the owner's audit requires the card to show
   * graphs, skill projections and evidence relationships, not a list of
   * textual statistics. Both series are counts of the worker's OWN rows:
   *
   *  - `evidenceTimeline`: live `journal_entries` per calendar month of the DAY
   *    WORKED over the trailing window. A month with nothing logged is a real 0.
   *  - `skillEvidence`: per catalogued skill, how many of the worker's own
   *    journal entries are linked to it (`journal_entry_skills`), with the
   *    honest evidence tier. A declared skill with no evidence keeps 0 —
   *    that gap is exactly what the card must make visible.
   *
   * Both are `[]` on any read error (honest absence), never fabricated.
   */
  evidenceTimeline: readonly EvidenceMonth[];
  skillEvidence: readonly SkillEvidenceBar[];
  /**
   * P6 (frozen design contract §2.9 / §5 P6-subset; design system M): the
   * person's provenance CLASS — "why believe this card". DERIVED, never
   * stored: THE one `deriveProvenance` over the same canonical rows the card
   * already counts (`journal_entry_confirmations` on the person's own
   * entries, `worker_skills.verified`, own journal entries, own documents).
   * EMPLOYER_CONFIRMED only from a real approving confirmation row (or the
   * tier ladder's verified flag); SELF_DECLARED when nothing is recorded.
   */
  provenance: Provenance;
}

/** Trailing window of the evidence timeline, in calendar months. */
export const EVIDENCE_TIMELINE_MONTHS = 12;

/** Bounded read for the provenance derivation: the newest evidence rows on
 *  the person's own entries. A person's class needs only the newest approving
 *  row — 20 covers a rejection-after-approval tail without paging. */
export const PROVENANCE_CONFIRMATION_LIMIT = 20;

/** A head count, or null when the read did not answer (UNKNOWN, never 0). */
async function safeCount(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: any,
): Promise<number | null> {
  try {
    const { count, error } = await query;
    if (error || typeof count !== "number") return null;
    return count;
  } catch {
    return null;
  }
}

type VerifiedSkillsRead =
  | { readonly status: "ok"; readonly badges: VerifiedSkillBadge[] }
  | { readonly status: "unavailable" };

/** The card shows at most this many confirmed-skill badges. */
const VERIFIED_BADGE_LIMIT = 12;

/**
 * Verified (manager-confirmed) skills + their icons — ONLY confirmations that
 * still STAND (lib/evidence/skill-confirmation-standing.ts): a confirmation
 * whose work was later rejected, corrected or deleted, or one the person made
 * on their own skill, is not a badge. A standing read that failed is
 * `unavailable`, never an empty "none confirmed yet". A failed SKILL read is
 * `unavailable` (identity truth: it used to return `[]`, and the card then
 * said "none confirmed yet" about a read that never happened). A failed
 * ICON read only drops the icons — the icon is decoration, the skill is the
 * fact.
 */
async function verifiedSkillBadges(
  supabase: SupabaseClient,
  workerId: string,
): Promise<VerifiedSkillsRead> {
  try {
    const { data: rows, error } = await asAny(supabase)
      .from("worker_skills")
      .select("skill_id, verified, verified_by, verified_at, skills(slug)")
      .eq("worker_id", workerId)
      .eq("verified", true);
    if (error) return { status: "unavailable" };
    const recorded = (rows ?? []) as {
      skill_id: string | null;
      verified: boolean | null;
      verified_by: string | null;
      verified_at?: string | null;
      skills: { slug: string | null } | null;
    }[];
    if (recorded.length === 0) return { status: "ok", badges: [] };
    const standing = await readOwnStandingConfirmedSkillIds(workerId);
    if (standing === null) return { status: "unavailable" };
    const skills = withStandingConfirmation(recorded, standing)
      .filter((r) => r.verified)
      .map((r) => ({ id: r.skill_id, slug: r.skills?.slug ?? null }))
      .filter((s): s is { id: string; slug: string } => !!s.id && !!s.slug)
      .slice(0, VERIFIED_BADGE_LIMIT);
    if (skills.length === 0) return { status: "ok", badges: [] };

    const { data: iconRows } = await asAny(supabase)
      .from("skill_icons")
      .select("skill_id, icon_slug")
      .in(
        "skill_id",
        skills.map((s) => s.id),
      );
    const icons = new Map<string, string>(
      ((iconRows ?? []) as { skill_id: string; icon_slug: string }[]).map(
        (r) => [r.skill_id, r.icon_slug],
      ),
    );
    return {
      status: "ok",
      badges: skills.map((s) => ({
        slug: s.slug,
        iconSlug: icons.get(s.id) ?? null,
      })),
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * ONE declared-skills population (RC3): the deduped union of the worker's
 * free-text claims (`profile_skill_claims.normalized_label`) and catalogued
 * `worker_skills` (canonical `skills.slug`; `skill_id` as last resort).
 * Dedup key = lowercased, whitespace-collapsed label, so a claim that
 * mirrors a catalogued skill is counted once. A failed claims read is
 * NAMED (`status: "unavailable"`) rather than silently counted as zero
 * claims — the number it would produce is a lower bound posing as a total.
 *
 * P0 nav-performance fix: the catalogued half previously issued its own
 * `worker_skills` select asking for the legacy localized skills name
 * columns — columns that do NOT exist (the ESCO taxonomy dropped them), so
 * the query 400-ed on EVERY navigation and catalogued skills silently never
 * counted. It now consumes the request-cached core skill rows and labels by
 * canonical slug.
 */
async function declaredSkillsUnionCount(
  supabase: SupabaseClient,
  profileId: string,
  skillRows: readonly WorkerSkillRow[],
): Promise<{ count: number; status: "ok" | "unavailable" }> {
  // ONE counting rule (audit CV-16): the number is the items the skills list
  // shows, by `presentSkills`. This used to dedup claim labels against
  // catalogue SLUGS, so a claim in the person's own language never met the
  // skill it names and was counted a second time.
  const labels: string[] = [];
  let status: "ok" | "unavailable" = "ok";
  try {
    const { data: claims, error } = await asAny(supabase)
      .from("profile_skill_claims")
      .select("label")
      .eq("profile_id", profileId);
    if (error) status = "unavailable";
    for (const c of (claims ?? []) as { label: string | null }[]) {
      if (c.label) labels.push(c.label);
    }
  } catch {
    // Keep whatever we have, but say the total is not known.
    status = "unavailable";
  }
  let nameOf = (slug: string): string => slug;
  try {
    const tSkill = await getTranslations("skillNames");
    nameOf = (slug) => (tSkill.has(slug) ? tSkill(slug) : slug);
  } catch {
    // No request locale (a job, a test): slugs still count once each.
  }
  const mapped = mapClaimLabelsToCatalogSlugs(labels);
  const count = countDeclaredSkills({
    slugs: skillRows
      .map((r) => r.skills?.slug ?? r.skill_id)
      .filter((x): x is string => typeof x === "string" && x !== ""),
    claims: labels.map((label) => ({
      label,
      origin: "profile" as const,
      mappedSlugs: mapped.get(label.trim()) ?? [],
    })),
    nameOf,
  });
  return { count, status };
}

/**
 * P6 — the newest confirmation rows on the worker's OWN entries, with the
 * organisation the confirmed work belongs to (the entry's engagement →
 * organisation, a LEFT join: an organisation the caller cannot read arrives
 * as `null` and renders as a dash, never as an invented confirmer). ONE
 * bounded, indexed read (`journal_entries(worker_id)` + the confirmations'
 * `entry_id` index — the same path `loadOwnRecentConfirmations` uses), under
 * the caller's own RLS. Null on any error — a failed read never confirms, and
 * is named in `unavailable` rather than read as "nobody confirmed".
 */
async function ownNewestConfirmations(
  supabase: SupabaseClient,
  workerId: string,
): Promise<ProvenanceConfirmation[] | null> {
  try {
    const { data, error } = await asAny(supabase)
      .from("journal_entry_confirmations")
      .select(
        "created_at, confirmer_id, confirmer_role, confirmation_scope, journal_entries!inner(worker_id, engagement_contexts(organization_id, organizations(display_name, legal_name)))",
      )
      .eq("journal_entries.worker_id", workerId)
      .order("created_at", { ascending: false })
      .limit(PROVENANCE_CONFIRMATION_LIMIT);
    if (error || !Array.isArray(data)) return null;
    const rows = (
      data as {
        created_at: string | null;
        confirmer_id: string | null;
        confirmer_role: string | null;
        confirmation_scope: unknown;
        journal_entries: {
          engagement_contexts: {
            organization_id?: string | null;
            organizations: { display_name: string | null; legal_name: string | null } | null;
          } | null;
        } | null;
      }[]
    );
    // The confirming organization stays named after the relationship ended
    // (owner 2026-09-29) — names only, through the historical read.
    const named = await withHistoricalOrgNames(
      supabase,
      rows.map((r) => ({
        organization_id: r.journal_entries?.engagement_contexts?.organization_id ?? null,
        organizations: r.journal_entries?.engagement_contexts?.organizations ?? null,
      })),
    );
    return rows.map((r, i) => {
      const org = named[i]?.organizations ?? null;
      return {
        created_at: r.created_at,
        // WHO decided — selected so `deriveProvenance` can tell an independent
        // confirmation from the person confirming themselves. Without it the
        // gold class would be reachable by approving your own work.
        confirmer_id: r.confirmer_id,
        confirmer_role: r.confirmer_role,
        confirmation_scope: r.confirmation_scope,
        organizationName: org?.display_name ?? org?.legal_name ?? null,
      };
    });
  } catch {
    return null;
  }
}

/**
 * Entries of the worker's that someone else confirmed: employer decisions only (decision
 * 0018), never the person's own (EVID-2). Null on any error (UNKNOWN, never 0).
 */
async function ownConfirmationsCount(
  supabase: SupabaseClient,
  workerId: string,
  subjectProfileId: string,
): Promise<number | null> {
  try {
    // LIVE ONLY — a confirmation on a retracted or superseded entry is not a
    // confirmation of live work. Unfiltered, this counted both, and the
    // adjacent read four lines down had already been filtering `deleted_at`:
    // one file, two answers to the same question.
    const { data: entryRows, error } = await liveJournalEntriesOnly(
      asAny(supabase)
        .from("journal_entries")
        .select("id, correction_of, journal_entry_confirmations(confirmation_scope, created_at, confirmer_id)")
        .eq("worker_id", workerId),
    );
    if (error) return null;
    return countConfirmedEntries((entryRows ?? []) as ConfirmableEntryRow[], subjectProfileId);
  } catch {
    return null;
  }
}

/**
 * §5.2 EVIDENCE TIMELINE — the day worked of each of the worker's own LIVE
 * journal entries, by the ONE work-day rule the diary groups by
 * (`resolveWorkDay`), a correction and its original once: a month's column
 * counts exactly the records that month opens in the journal. The pure deriver
 * buckets the days, so the shape is unit-testable. Null on any error.
 */
export async function journalEntryWorkDays(
  supabase: SupabaseClient,
  workerId: string,
): Promise<string[] | null> {
  try {
    // Was `deleted_at` only, so a SUPERSEDED entry still drew a mark on the
    // evidence timeline — the correction and the original both counted as
    // activity on their own days.
    // Not narrowed by `created_at`: work done in one month may be written in
    // another, and the newest-first pages match the diary's own read.
    const { rows, error } = await readAllPages<{
      id: string;
      created_at: string;
      correction_of: string | null;
      journal_entry_metrics: WorkTimeMetricRow[] | null;
    }>(() =>
      liveJournalEntriesOnly(
        asAny(supabase)
          .from("journal_entries")
          .select("id, created_at, correction_of, journal_entry_metrics(metric_slug, value_text, value_numeric, unit_slug)"),
      )
        .eq("worker_id", workerId)
        .eq("journal_entry_metrics.metric_slug", "work_date")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false }),
    );
    if (error) return null;
    return countedOnce(rows).map((r) => resolveWorkDay(r.journal_entry_metrics ?? [], r.created_at));
  } catch {
    return null;
  }
}

/**
 * §5.2 SKILL EVIDENCE — the worker's own `journal_entry_skills` links, resolved
 * to catalogue slugs. This is the evidence RELATIONSHIP the audit asks for:
 * which recorded work actually backs which skill. [] on any error.
 */
async function journalSkillLinkSlugs(
  supabase: SupabaseClient,
  workerId: string,
): Promise<{ slug: string | null }[] | null> {
  try {
    const [{ data, error }, corrected] = await Promise.all([
      asAny(supabase)
        .from("journal_entry_skills")
        // LIVE entries only: a deleted or superseded entry is no longer
        // evidence (its skill links are kept for history, not counted).
        .select("journal_entry_id, skills(slug), journal_entries!inner(deleted_at, superseded_by)")
        .eq("worker_id", workerId)
        .is("journal_entries.deleted_at", null)
        .is("journal_entries.superseded_by", null)
        .limit(1000),
      readCorrectedOriginalIds(supabase, workerId),
    ]);
    if (error || !Array.isArray(data) || corrected === null) return null;
    // Counted once: a confirmed original that a live correction replaces is
    // not evidence a second time (and not for a skill the correction dropped).
    return (data as { journal_entry_id: string; skills: { slug: string | null } | null }[])
      .filter((r) => !corrected.has(r.journal_entry_id))
      .map((r) => ({ slug: r.skills?.slug ?? null }));
  } catch {
    return null;
  }
}

/** Request-deduped (React cache): several profile-page sections read the same
 *  card in one render pass; the queries run once per request. */
export const getWorkerPlayerCard = cache(async (): Promise<WorkerPlayerCard | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // P0 nav-performance: the profile name comes from the request-cached
  // session-profile reader (shared with the auth-shell layout and the
  // overview page — was an independent `profiles` SELECT here), and the
  // worker row + skill rows come from THE canonical request-cached core
  // readers (@/lib/data/worker-core) shared with every other per-navigation
  // consumer — this module previously issued its own `workers` select plus
  // three separate `worker_skills` queries per navigation.
  const [session, worker, skillRows, workHistoryRead] = await Promise.all([
    getSessionProfile(),
    getWorkerCoreRow(),
    getWorkerSkillRows(),
    // W5: the engagement spine, request-cached like every other core read, so
    // the four card consumers still cost ONE computation per request.
    getOwnWorkHistory(),
  ]);
  const profile = session.profile;
  // Identity truth: a failed history read keeps its empty shape AND is named.
  const workHistory: readonly WorkHistoryEntry[] =
    workHistoryRead.status === "ok" ? workHistoryRead.entries : [];

  const workerId: string | null = worker?.id ?? null;

  // ONE clock read for both visualization series, so the window and the
  // buckets can never disagree inside a single render.
  const now = new Date();

  const [
    skillsDeclaredRead,
    journalSupportedSkills,
    candidateSkillsRead,
    evidenceEntriesRead,
    attention,
    verifiedSkillsRead,
    managerConfirmationsRead,
    professionSlug,
    professionEntries,
    latestEntry,
    documents,
    entryWorkDaysRead,
    skillLinksRead,
    provenanceRowsRead,
  ] = await Promise.all([
    // RC3 skills truth: ONE declared population (claims ∪ catalogued skills).
    declaredSkillsUnionCount(supabase, user.id, workerId ? skillRows : []),
    // work_journal-tier skills (real `source` column, migration 0010) —
    // the same truth as the old `.eq("source", "work_journal")` head count,
    // now derived from the ONE cached worker_skills read instead of a
    // second per-navigation query. 0 without a worker row — never inferred.
    Promise.resolve(
      workerId
        ? skillRows.filter((r) => r.source === "work_journal").length
        : 0,
    ),
    safeCount(
      asAny(supabase)
        .from("skill_candidate_clarifications")
        .select("*", { count: "exact", head: true })
        .eq("profile_id", user.id),
    ),
    // LIVE ONLY. This is the person's "evidence entries" figure AND the
    // `journalEntries` input to `deriveProvenance` below, so an unfiltered
    // count both overstated the trail and could push someone to
    // EVIDENCE_SUPPORTED on entries they had retracted or replaced.
    workerId
      ? safeCount(
          liveJournalEntriesOnly(
            asAny(supabase)
              .from("journal_entries")
              .select("*", { count: "exact", head: true })
              .eq("worker_id", workerId),
          ),
        )
      : Promise.resolve<number | null>(0),
    listAttentionInstructions()
      .then((x) => x.length)
      .catch(() => null),
    workerId
      ? verifiedSkillBadges(supabase, workerId)
      : Promise.resolve<VerifiedSkillsRead>({ status: "ok", badges: [] }),
    workerId
      ? ownConfirmationsCount(supabase, workerId, user.id)
      : Promise.resolve<number | null>(0),
    // Primary profession from the ONE cached profession read (was its own
    // `is_primary = true` select — one of 4 identical ones per navigation).
    workerId ? getPrimaryProfessionSlug() : Promise.resolve(null),
    // The person's OWN WORDS for what they do. Reads the SAME cached
    // `getWorkerProfessionRows` as `getPrimaryProfessionSlug` above, so this
    // costs ZERO extra queries — it asks a different question of rows already
    // in hand, rather than adding a second profession read.
    workerId ? getProfessionEntries() : Promise.resolve([]),
    // `latestEvidenceAt` — was `deleted_at` only, so a SUPERSEDED entry could
    // date a person's newest evidence to work that has since been replaced.
    workerId
      ? liveJournalEntriesOnly(
          asAny(supabase)
            .from("journal_entries")
            .select("id, created_at")
            .eq("worker_id", workerId),
        )
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
          // The error is kept: a failed read is "not known", never "no entry".
          .then((r: { data: { id: string; created_at: string } | null; error: unknown }) => ({ row: r.data, failed: Boolean(r.error) }))
          .catch(() => ({ row: null, failed: true }))
      : Promise.resolve({ row: null, failed: false }),
    // §5.2 DOCUMENTS — the worker's OWN records through the documents
    // surface's own reader (metadata only, never a file). Any non-ok state
    // (disabled / no worker / needs-migration / error) yields null so the
    // card says nothing rather than showing a fabricated "0 documents".
    listMyDocuments()
      .then((res) => {
        if (res.kind !== "ok") return null;
        const now = new Date();
        // The SAME pure deriver the documents surface uses — the card and
        // that page can never disagree about a document's state.
        const statuses = res.documents.map((d) => deriveDocumentStatus(d, now));
        return {
          total: statuses.filter((st) => st === "ready" || st === "expiring").length,
          expiring: statuses.filter((st) => st === "expiring").length,
        };
      })
      .catch(() => null),
    // §5.2 visualization series — real rows only, [] without a worker row.
    workerId
      ? journalEntryWorkDays(supabase, workerId)
      : Promise.resolve<string[] | null>([]),
    workerId
      ? journalSkillLinkSlugs(supabase, workerId)
      : Promise.resolve<{ slug: string | null }[] | null>([]),
    // P6 — the rows the provenance class is derived from; [] without a worker.
    workerId
      ? ownNewestConfirmations(supabase, workerId)
      : Promise.resolve<ProvenanceConfirmation[] | null>([]),
  ]);

  const skillsDeclared = skillsDeclaredRead.count;
  const verifiedSkills =
    verifiedSkillsRead.status === "ok" ? verifiedSkillsRead.badges : [];
  const unavailable: CardReadDimension[] = [];
  if (workHistoryRead.status === "unavailable") unavailable.push("workHistory");
  if (verifiedSkillsRead.status === "unavailable") unavailable.push("verifiedSkills");
  if (skillsDeclaredRead.status === "unavailable") unavailable.push("skillsDeclared");
  // SEP-7: a count or series whose read did not answer keeps its empty shape
  // and is NAMED here — never "0 entries" / "nobody confirmed" as a fact.
  if (evidenceEntriesRead === null) unavailable.push("evidenceEntries");
  if (managerConfirmationsRead === null || provenanceRowsRead === null) unavailable.push("managerConfirmations");
  if (entryWorkDaysRead === null) unavailable.push("evidenceTimeline");
  if (skillLinksRead === null) unavailable.push("skillEvidence");
  if (candidateSkillsRead === null) unavailable.push("candidateSkills");
  if (latestEntry.failed) unavailable.push("latestEvidence");
  // The class reads the entry count, the confirmation rows and whether a
  // manager-verified skill exists (deriveProvenance below): any of those
  // unread and the class may be understated, so it is named, not stated.
  if (
    evidenceEntriesRead === null ||
    provenanceRowsRead === null ||
    verifiedSkillsRead.status === "unavailable"
  ) {
    unavailable.push("provenance");
  }
  const evidenceEntries = evidenceEntriesRead ?? 0;
  const managerConfirmations = managerConfirmationsRead ?? 0;
  const provenanceRows = provenanceRowsRead ?? [];
  const entryWorkDays = entryWorkDaysRead ?? [];
  const skillLinks = skillLinksRead ?? [];

  return {
    displayName: profile?.full_name ?? null,
    skillsDeclared,
    journalSupportedSkills,
    // Candidate clarifications are a prompt count, not a fact about the
    // person's record; an unread count shows no prompt rather than a zero.
    candidateSkills: candidateSkillsRead ?? 0,
    evidenceEntries,
    attentionInstructions: attention,
    workCardConfirmed: Boolean(worker?.work_card_confirmed_at),
    verifiedSkills,
    managerConfirmations,
    availabilityStatus: worker?.availability_status ?? null,
    availableFrom: worker?.available_from ?? null,
    professionSlug: professionSlug ?? null,
    // Primary-first, matching `getProfessionEntries`' own order. Only rows the
    // registry does not carry contribute words; a registry row's label is null.
    professionOwnWords:
      professionEntries.find(
        (e) => typeof e.label === "string" && e.label.length > 0,
      )?.label ?? null,
    professions: professionEntries,
    latestEvidenceAt: latestEntry.row?.created_at ?? null,
    latestEvidenceId: latestEntry.row?.id ?? null,
    workHistory,
    unavailable,
    locationCountry: worker?.current_location_country ?? null,
    preferredCountries: statedCountryCodes(worker?.preferred_countries),
    willingToRelocate: worker?.willing_to_relocate ?? null,
    documents,
    // §5.2 — geometry comes from the pure derivers, so what the chart draws is
    // exactly what the unit tests assert.
    evidenceTimeline: deriveEvidenceTimeline(
      entryWorkDays,
      now,
      EVIDENCE_TIMELINE_MONTHS,
    ),
    skillEvidence: deriveSkillEvidence(
      skillLinks,
      (workerId ? skillRows : []).map((r) => ({
        slug: r.skills?.slug ?? r.skill_id,
        verified: r.verified,
        source: r.source,
      })),
    ),
    // P6 — THE provenance derivation over the rows above. The strongest REAL
    // class wins: an approving confirmation row (or a manager-verified skill)
    // → EMPLOYER_CONFIRMED; own entries / documents → EVIDENCE_SUPPORTED;
    // otherwise SELF_DECLARED. Nothing here is stored or inflated.
    provenance: deriveProvenance({
      confirmations: provenanceRows,
      // The card is ALWAYS about the signed-in person, so the subject is the
      // caller. This is what lets rule 2 refuse a self-confirmation.
      subjectProfileId: user.id,
      journalEntries: evidenceEntries,
      // The tier ladder's top rung comes from the SAME `.eq("verified", true)`
      // read as the badges — the flag is whether that read returned rows,
      // never a literal.
      skill: { verified: verifiedSkills.length > 0 },
      document: documents && documents.total > 0 ? { validUntil: null } : null,
    }),
  };
});
