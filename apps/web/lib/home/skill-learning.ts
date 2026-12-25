import type { CohortJoinRead } from "@/lib/education/cohort-join";
import { professionsForSkill } from "@/lib/taxonomy/profession-skills";

/**
 * "LEARNING GROUPS FOR THE NEXT SKILL" — the pure model that joins the home's next
 * missing skill (`UnlockStep`, `lib/home/opportunity-focus.ts`) to the
 * learning groups an institution has opened on the platform (J-12,
 * `list_open_education_cohorts_v1` read through `readJoinableCohorts`).
 *
 * Growth → learning → earning (owner vision #4040): a person who sees the
 * skill their matching jobs ask for can act on LEARNING it, through the
 * existing join-request flow on their profile — nothing new is written here.
 *
 * HOW A GROUP IS LINKED TO A SKILL. A programme declares the profession it
 * prepares for (`target_profession_slug`); the platform's ONE profession →
 * skill map (`PROFESSION_SKILLS`, the mirror of the `profession_skills` seed)
 * says which professions use the skill. A group is listed when its programme
 * prepares for one of those professions. The home says so in its own words —
 * it never claims the programme certifies the skill.
 *
 * VISIBILITY. Only what the RPC already returns to this person: groups an
 * institution OPENED for requests, plus the person's own pending request.
 * A group that declined this person is never offered here, open or closed.
 *
 * HONESTY (SEP-7): a failed read is `unknown` (never "no groups"); a database
 * without the join flow gives `null` (nothing to say); an empty answer is
 * `none`, and the home then offers the journal route instead.
 */

/** How many groups the home names; the profile lists every one. */
export const HOME_LEARNING_GROUPS_NAMED = 2;

/** The profile's join section, opened at one group (`id="learner-cohort-<id>"`). */
export const learningGroupHref = (cohortId: string): string =>
  `/dashboard/profile?joinCohort=${encodeURIComponent(cohortId)}#learner-cohort-${cohortId}`;
/** The profile's join section itself. */
export const LEARNING_GROUPS_HREF = "/dashboard/profile#learner-cohort-join";

export type LearningGroup = {
  readonly cohortId: string;
  readonly cohortName: string;
  readonly programName: string;
  readonly institutionName: string | null;
  readonly startsOn: string | null;
  /** The profession the programme prepares for — the link to the skill. */
  readonly professionSlug: string;
  /** The person already asked to join and waits for the institution. */
  readonly requested: boolean;
  readonly href: string;
};

export type SkillLearning =
  | {
      readonly kind: "groups";
      readonly groups: readonly LearningGroup[];
      /** Every matching group, named or not. */
      readonly total: number;
      readonly allHref: string;
    }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" };

export function deriveSkillLearning(skillSlug: string, read: CohortJoinRead | null): SkillLearning | null {
  if (!skillSlug) return null;
  if (read === null || read.status === "unavailable") return { kind: "unknown" };
  if (read.status === "not_available") return null;

  const professions = new Set(professionsForSkill(skillSlug));
  const matching: LearningGroup[] = [];
  for (const c of read.cohorts) {
    if (!c.targetProfessionSlug || !professions.has(c.targetProfessionSlug)) continue;
    const requested = c.myStatus === "requested";
    // Only a group the person can still ask to join, or already waits on.
    if (!c.open && !requested) continue;
    // A group that declined this person is not offered from the home: a new
    // request may be refused for a while after a decline (`request_cooldown`),
    // and the profile's own list still shows the decline where it stands.
    if (c.myStatus === "declined") continue;
    matching.push({
      cohortId: c.cohortId,
      cohortName: c.cohortName,
      programName: c.programName,
      institutionName: c.institutionName,
      startsOn: c.startsOn,
      professionSlug: c.targetProfessionSlug,
      requested,
      href: learningGroupHref(c.cohortId),
    });
  }
  if (matching.length === 0) return { kind: "none" };
  return {
    kind: "groups",
    groups: matching.slice(0, HOME_LEARNING_GROUPS_NAMED),
    total: matching.length,
    allHref: LEARNING_GROUPS_HREF,
  };
}
