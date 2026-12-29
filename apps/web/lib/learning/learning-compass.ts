import "server-only";
import { liveJournalEntriesOnly } from "@/lib/journal/journal-list-core";
import { readConfirmedWorkBySkill } from "@/lib/evidence/confirmed-work-read";
import { deriveConfirmedWorkTier } from "@/lib/evidence/evidence-tier";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { buildOwnWorkerContext } from "@/lib/opportunities/worker-subject";
import { getWorkerJobRecommendations } from "@/lib/opportunities/recommendations";
import { getOwnWorkerEducation } from "@/lib/worker/worker-education";
import { listMyEngagements } from "@/lib/invitations/network";
import {
  type PublicDemandRead,
  demandCountFor,
  publicDemandRead,
} from "@/lib/market/public-demand";
import {
  buildLearningCompass,
  isStudentPath,
  type CompassCohort,
  type CompassEducation,
  type CompassOpportunity,
  type LearningCompass,
} from "./learning-compass-model";

/**
 * Learning Compass — server reader (Track C, 2026-09-03).
 *
 * Composes the person's OWN, already RLS-scoped reads: worker context (skills
 * with evidence tier, profession, availability), education rows, the same
 * job recommendations the opportunity board shows, the learner link, and a
 * COUNT of own journal entries. No new table, no new RPC, nothing generated.
 *
 * `student` is decided by `isStudentPath` (a current education row or an
 * active learner link). The caller renders the compass only on that path.
 */

export type LearningCompassRead =
  | { readonly status: "ok"; readonly student: boolean; readonly compass: LearningCompass }
  | { readonly status: "not-student" }
  | { readonly status: "no-worker" }
  | { readonly status: "unavailable" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** Same ceiling the institution side uses; the function clamps to 100. */
const DEMAND_LIMIT = 100;
/** At most this many of the person's own live cohorts are read, newest first. */
const COHORT_LIMIT = 20;

type CohortMembershipRow = {
  cohort_id: string;
  status: string;
  education_cohorts: {
    id: string;
    name: string;
    starts_on: string | null;
    ends_on: string | null;
    organization_id: string;
    archived_at: string | null;
    education_programs: {
      id: string;
      name: string;
      target_profession_slug: string | null;
      education_type_slug: string | null;
      archived_at: string | null;
    } | null;
  } | null;
};

/**
 * The person's OWN active cohort memberships (education programmes / cohorts,
 * migration 20260903120000). RLS: a learner reads only their own membership
 * rows and, through them, exactly the cohort + programme they belong to. The
 * institution's name comes from the person's own student engagement context
 * (`organizationNameById`), so nothing of the institution's is read here.
 *
 * Demand per direction is the same authenticated count the institution sees
 * (`count_public_vacancies_by_profession_v1`, imported public vacancy pool),
 * read through the SHARED `lib/market/public-demand` rule: when the returned
 * list is shorter than the limit it is exhaustive, so an absent direction is a
 * real 0; when it is full, an absent direction is `null` (not measured) —
 * never a made-up zero. This module had that rule right and inline while
 * `lib/education/programs.ts` had a second, wrong copy; it now reads the one
 * rule so the two cannot answer differently about the same profession again.
 */
async function readOwnCohorts(
  supabase: SupabaseClient,
  profileId: string,
  organizationNameById: ReadonlyMap<string, string | null>,
): Promise<CompassCohort[]> {
  const res = await asAny(supabase)
    .from("education_cohort_members")
    .select(
      "cohort_id, status, education_cohorts(id, name, starts_on, ends_on, organization_id, archived_at, education_programs(id, name, target_profession_slug, education_type_slug, archived_at))",
    )
    .eq("profile_id", profileId)
    .eq("status", "active")
    // Newest membership first, with a stable tiebreak. Without an order the
    // limit kept an ARBITRARY 20: a learner in 21 live cohorts lost one at
    // random, and in production the one dropped was the cohort they had just
    // joined (prod-qa-walk learning-practice L-5, run 45240106971).
    .order("added_at", { ascending: false })
    .order("cohort_id", { ascending: true })
    .limit(COHORT_LIMIT);
  if (res.error) return [];
  const rows = (res.data ?? []) as CohortMembershipRow[];
  const live = rows.filter(
    (r) => r.education_cohorts && !r.education_cohorts.archived_at && r.education_cohorts.education_programs && !r.education_cohorts.education_programs.archived_at,
  );
  if (live.length === 0) return [];

  const wantsDemand = live.some((r) => r.education_cohorts?.education_programs?.target_profession_slug);
  let demand: PublicDemandRead | null = null;
  if (wantsDemand) {
    const demandRes = await asAny(supabase).rpc("count_public_vacancies_by_profession_v1", { p_limit: DEMAND_LIMIT });
    if (!demandRes.error) {
      demand = publicDemandRead(
        (demandRes.data ?? []) as Array<{ profession_slug: string; active_vacancies: number | string }>,
        DEMAND_LIMIT,
      );
    }
  }

  return live.map((r) => {
    const c = r.education_cohorts!;
    const p = c.education_programs!;
    const slug = p.target_profession_slug ?? null;
    const demandCount = demandCountFor(slug, demand);
    return {
      cohortId: c.id,
      cohortName: c.name,
      programName: p.name,
      institutionName: organizationNameById.get(c.organization_id) ?? null,
      targetProfessionSlug: slug,
      educationTypeSlug: p.education_type_slug ?? null,
      startsOn: c.starts_on ?? null,
      endsOn: c.ends_on ?? null,
      demandCount,
    };
  });
}

export async function readLearningCompass(options: {
  readonly studentsOnly?: boolean;
  readonly education?: ReturnType<typeof getOwnWorkerEducation>;
} = {}): Promise<LearningCompassRead> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "unavailable" };

  async function readPath() {
    const [educationRead, engagements] = await Promise.all([
      options.education ?? getOwnWorkerEducation(),
      listMyEngagements().catch(() => []),
    ]);
    const education: CompassEducation[] = educationRead.kind === "ok"
      ? educationRead.entries.map(e => ({
          institutionName: e.institutionName,
          programOrField: e.programOrField,
          educationTypeSlug: e.educationTypeSlug,
          isCurrent: e.isCurrent,
        }))
      : [];
    const hasLearnerLink = engagements.some(e => e.relationshipSlug === "student");
    return { education, engagements, hasLearnerLink, student: isStudentPath({ education, hasLearnerLink }) };
  }

  // The overview renders this component only for learners. Other callers
  // use the full compass even without a current education or learner link.
  const overviewPath = options.studentsOnly ? await readPath() : undefined;
  if (overviewPath && !overviewPath.student) return { status: "not-student" };
  const ctx = await buildOwnWorkerContext(supabase, user.id);
  if (!ctx) return { status: "no-worker" };

  const [{ education, engagements, hasLearnerLink, student }, recs, journalCount] = await Promise.all([
    overviewPath ?? readPath(),
    getWorkerJobRecommendations({ limit: 5 }).catch(() => ({ kind: "no-worker" as const })),
    liveJournalEntriesOnly(
      asAny(supabase)
        .from("journal_entries")
        .select("id", { count: "exact", head: true })
        .eq("worker_id", ctx.workerId),
    )
      // A failed count is UNKNOWN, never 0 (SEP-7) — 0 would advise "log your
      // first entry" to a person with a full journal.
      .then((r: { count: number | null; error: unknown }) => (r.error ? null : (r.count ?? 0)))
      .catch(() => null),
  ]);

  const opportunities: CompassOpportunity[] =
    recs.kind === "ready"
      ? recs.recommendations.map((r) => ({
          requestId: r.requestId,
          roleSlug: r.roleSlug,
          companyName: r.companyName,
          country: r.country,
          opportunityType: r.opportunityType,
          status: r.status,
          matchedSkillSlugs: r.matchedSkillSlugs,
          missingSkillSlugs: r.missingSkillSlugs,
        }))
      : [];

  const availabilityKnown =
    ctx.worker.availability_status !== null && ctx.worker.availability_status !== "unknown";

  // Cohort membership presupposes an accepted student link to the SAME
  // institution (enforced by `set_education_cohort_member_v1`), so the
  // institution's name is already in the person's own engagement contexts.
  const organizationNameById = new Map<string, string | null>();
  for (const e of engagements) {
    if (e.relationshipSlug === "student" && e.organizationId) {
      organizationNameById.set(e.organizationId, e.organizationName);
    }
  }
  const cohorts = hasLearnerLink ? await readOwnCohorts(supabase, user.id, organizationNameById) : [];
  // WHERE the person studies — from the SAME student engagement rows (W6
  // honesty, 2026-09-06): the compass used to name the institution only from
  // an education row the linked learner never filled, so a real student of a
  // real institution saw no institution on their own compass.
  const studentInstitutionName =
    engagements.find((e) => e.relationshipSlug === "student" && e.organizationName?.trim())
      ?.organizationName ?? null;

  // Confirmed REAL WORK per skill, as the person's own caller (RLS). It only
  // weakens a "weak evidence" recommendation; unknown (null) changes nothing.
  const confirmedWork = await readConfirmedWorkBySkill(supabase, [
    { id: ctx.workerId, profileId: user.id },
  ]);
  const ownConfirmedWork = confirmedWork?.get(ctx.workerId);

  const compass = buildLearningCompass({
    professionSlug: ctx.subject.professionSlug ?? null,
    skills: ctx.subject.skills.map((s) => ({
      slug: s.uri,
      evidence: s.evidence,
      confirmedWork: deriveConfirmedWorkTier(ownConfirmedWork?.get(s.uri)),
    })),
    journalEntryCount: journalCount,
    education,
    opportunities,
    availabilityKnown,
    cohorts,
    studentInstitutionName,
  });

  return {
    status: "ok",
    student,
    compass,
  };
}
