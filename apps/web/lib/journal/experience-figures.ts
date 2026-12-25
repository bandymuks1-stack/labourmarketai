import { deriveProfessionalExperience, type ExperienceRelationship } from "@/lib/journal/professional-experience";
import { organizationAllTime } from "@/lib/journal/organization-all-time";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";

/**
 * THE TWO EXPERIENCE FIGURES every identity surface shows beside the journal's
 * own totals — one rule (decision 0025), not one per surface:
 *   · organizationHistoryHours — the organization-supplied history (day +
 *     period records, no invoice consulted, #2169);
 *   · professionalExperienceHours — the ONE continuous professional history:
 *     every work hour once over the journal and the organization history.
 * The profile computed these; the Player Card (chat, profile, journal) and the
 * chat's own figures did not, so a person whose experience is mostly
 * organization history (an 800 h period) was shown journal hours only.
 * null = not readable / nothing to say, never 0.
 */
export function experienceFiguresOf(
  wi: WorkIntelligence | null | undefined,
  relationships: readonly ExperienceRelationship[] | null | undefined,
): {
  organizationHistoryHours: number | null;
  professionalExperienceHours: number | null;
  /** The total's lower end when same-day records may be the same work
   *  (owner 2026-12-05): the surface shows "min–max", never one precise
   *  figure. null = the total is as precise as its sources. */
  professionalExperienceMinHours: number | null;
} {
  if (!wi) return { organizationHistoryHours: null, professionalExperienceHours: null, professionalExperienceMinHours: null };
  // Unreadable relationships (null) leave journal entries unattributed to
  // their organization, so a journal hour inside an organization period
  // would be counted twice: the total is UNKNOWN, never an inflated sum.
  // An empty list ([]) is a real answer and still totals.
  const hours = relationships == null ? null : deriveProfessionalExperience({ wi, relationships: [...relationships] }).hours;
  return {
    organizationHistoryHours: organizationAllTime(wi)?.totalHours ?? null,
    professionalExperienceHours: hours?.total ?? null,
    professionalExperienceMinHours: hours?.range?.min ?? null,
  };
}

/**
 * THE PROJECTS OF THE ONE HISTORY (decision 0025, FN-2.4): every project the
 * person's records name, whoever recorded the work — their own journal
 * entries and the organization-supplied day and period records alike. A
 * surface that asks "does this person have project work?" reads this, never a
 * journal-only count: a person whose projects came through an organization's
 * records has project work. null = the reading itself is unknown.
 */
export type ExperienceProjects = {
  /** Distinct projects the one history names. */
  readonly count: number;
  /** The journal behind the reading was read to its end. */
  readonly journalComplete: boolean;
  /** The organization ledger was read (false = UNKNOWN, never "none"). */
  readonly organizationKnown: boolean;
};

export function experienceProjectsOf(
  wi: WorkIntelligence | null | undefined,
  relationships: readonly ExperienceRelationship[] | null | undefined,
): ExperienceProjects | null {
  if (!wi) return null;
  // Which projects exist does not depend on who the entries are attributed
  // to, so unreadable relationships still leave the project list standing.
  const experience = deriveProfessionalExperience({ wi, relationships: [...(relationships ?? [])] });
  return {
    count: new Set(experience.projects.map((p) => p.projectId)).size,
    journalComplete: !wi.coverage.truncated,
    organizationKnown: wi.organizationRecords !== null,
  };
}

/**
 * Whether the CV's "projects" section holds anything: true when the one
 * history names a project or the journal's own count (exact past the model's
 * read ceiling) finds a project entry; false only when every source was read
 * and none names one; null = not known (SEP-7: never "empty").
 */
export function cvProjectsFilled(
  projects: ExperienceProjects | null,
  journalProjectEntries: number | null,
): boolean | null {
  if ((projects?.count ?? 0) > 0) return true;
  if (journalProjectEntries !== null && journalProjectEntries > 0) return true;
  const journalNone =
    journalProjectEntries === 0 || (journalProjectEntries === null && projects?.journalComplete === true);
  return journalNone && projects?.organizationKnown === true ? false : null;
}
