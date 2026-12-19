/**
 * TWO TEAMS BESIDE ONE STATED NEED — pure model (owner vision X, XVIII).
 *
 * BINDING LIMITS (PRODUCT_CONSTITUTION §19, PLATFORM_DOCTRINE: never score or
 * rank a person, a team or a company; a comparison is allowed only when it is
 * contextual and explained). So this is not "which team is better". It is the
 * NEED's own requirements, one row each, in the need's own order, and for each
 * row the facts about two teams the manager picked, in the order they were
 * picked:
 *
 *   · who in the team has the required skill, and in which evidence state
 *     (decision 0023: confirmed / recorded in the journal / declared — kept
 *     apart, never added);
 *   · who is away or already committed on the need's dates.
 *
 * There is NO total, NO count that stands for a team, NO percentage, NO
 * winner and NO field a caller could sort the teams by. A row where nobody
 * holds the skill is an empty row, not a verdict. `unread` says how many
 * people's reading failed, so an empty cell is never taken for "nobody".
 *
 * Every person fact comes from THE one work-intelligence reading of that
 * person (`loadWorkIntelligence`, called as the manager); availability from
 * the existing employer readers (approved leave, dated commitments) with
 * their own unknown states.
 */
import type { EvidenceTier } from "@/lib/evidence/evidence-tier";
import type { SkillWorkTime, WorkIntelligence } from "@/lib/journal/work-intelligence";
import type { EmployerAvailabilityResult } from "@/lib/planning/employer-availability";
import type { EmployerCommittedWorkResult } from "@/lib/planning/employer-committed-work";
import { effectiveEndDay, rangesOverlapInclusive } from "@/lib/planning/planning-model";

/** A need whose requirements a person STATED: picked skills, or picked ESCO
 *  entries the catalogue maps. A requirement set the system recognised from
 *  free text or expanded from a profession is a suggestion, not a statement. */
export const STATED_NEED_SOURCES = ["human_structured", "esco_mapped"] as const;

export type NeedForComparison = {
  readonly id: string;
  readonly title: string;
  /** The need's required skills, in the need's own order, each once. */
  readonly skillSlugs: readonly string[];
  /** The need's stated first day; null = the need states no dates. */
  readonly startIso: string | null;
  readonly endIso: string | null;
};

/** The need as this screen may use it, or null when it states no requirement. */
export function statedNeed(input: {
  readonly id: string;
  readonly title: string | null;
  readonly skillSlugs: readonly string[];
  readonly source: string | null;
  readonly startIso: string | null;
  readonly endIso: string | null;
}): NeedForComparison | null {
  if (!(STATED_NEED_SOURCES as readonly string[]).includes(input.source ?? "")) return null;
  const skillSlugs = [...new Set(input.skillSlugs.map((s) => s.trim()).filter((s) => s.length > 0))];
  if (skillSlugs.length === 0) return null;
  const startIso = input.startIso;
  return {
    id: input.id,
    title: (input.title ?? "").trim(),
    skillSlugs,
    startIso,
    // An end before the start states no end.
    endIso: startIso && input.endIso && input.endIso >= startIso ? input.endIso : null,
  };
}

export type ComparisonMemberInput = {
  readonly profileId: string;
  readonly workerId: string | null;
  readonly name: string;
  /** THE reader's all-time answer for the person; null = not readable. */
  readonly wi: WorkIntelligence | null;
};

export type ComparisonTeamInput = {
  readonly teamId: string;
  readonly name: string;
  /** The team's members who are on the active organization's roster. */
  readonly members: readonly ComparisonMemberInput[];
  /** Members of the team who are not on this organization's roster. */
  readonly outsideOrganization: number;
};

export type ComparedHolder = {
  readonly profileId: string;
  readonly workerId: string | null;
  readonly name: string;
  readonly evidence: EvidenceTier;
};

export type ComparedCell = {
  /** In the team's own member order. */
  readonly holders: readonly ComparedHolder[];
  /** People of the team whose reading failed: the cell says nothing of them. */
  readonly unread: number;
};

export type ComparedRequirement = {
  readonly slug: string;
  /** One cell per team, in the order the teams were picked. */
  readonly cells: readonly ComparedCell[];
};

export type MemberAvailability =
  /** Approved leave on the need's dates. */
  | { readonly state: "away"; readonly from: string; readonly to: string }
  /** A dated commitment on the need's dates. */
  | { readonly state: "committed"; readonly from: string; readonly to: string | null }
  /** An active assignment nobody dated: committed, window unknown. */
  | { readonly state: "committed_undated" }
  /** Both reads answered and hold nothing for the person on these dates. */
  | { readonly state: "nothing_recorded" }
  | { readonly state: "unknown" };

export type ComparedTeam = {
  readonly teamId: string;
  readonly name: string;
  readonly outsideOrganization: number;
  readonly members: readonly {
    readonly profileId: string;
    readonly workerId: string | null;
    readonly name: string;
    /** null = the need states no dates, so nothing is asked. */
    readonly availability: MemberAvailability | null;
  }[];
};

export type TeamNeedComparison = {
  readonly need: NeedForComparison;
  readonly teams: readonly ComparedTeam[];
  readonly requirements: readonly ComparedRequirement[];
};

type AbsencesLike =
  | { readonly status: "ok"; readonly unavailability: readonly { readonly workerId: string; readonly item: { readonly startDate: string | null; readonly endDate: string | null } }[]; readonly mayBeCut?: true }
  | { readonly status: Exclude<EmployerAvailabilityResult["status"], "ok"> };

type CommitmentsLike =
  | {
      readonly status: "ok";
      readonly commitments: readonly { readonly workerId: string; readonly startDate: string | null; readonly endDate: string | null }[];
      readonly undatedProjects: readonly { readonly workerId: string }[];
    }
  | { readonly status: Exclude<EmployerCommittedWorkResult["status"], "ok"> };

/** The evidence state of ONE skill for ONE person, from the reading's own
 *  row: the stored tier, and "recorded" also where the person's own entries
 *  are linked to the skill (the Living CV's journal-supported rule). */
export function skillEvidenceOf(skill: Pick<SkillWorkTime, "tier" | "entries">): EvidenceTier {
  if (skill.tier === "manager_confirmed") return "manager_confirmed";
  if (skill.tier === "work_journal" || skill.entries > 0) return "work_journal";
  return "self_declared";
}

function availabilityOf(
  member: ComparisonMemberInput,
  need: NeedForComparison,
  viewerProfileId: string,
  absences: AbsencesLike | null,
  commitments: CommitmentsLike | null,
): MemberAvailability | null {
  if (need.startIso === null) return null;
  if (member.workerId === null) return { state: "unknown" };
  const windowEnd = effectiveEndDay({ startDate: need.startIso, endDate: need.endIso }) ?? need.startIso;
  const overlaps = (r: { readonly startDate: string | null; readonly endDate: string | null }): boolean => {
    const end = effectiveEndDay(r);
    return Boolean(r.startDate && end) && rangesOverlapInclusive(need.startIso!, windowEnd, r.startDate!, end!);
  };
  const byStart = (a: { startDate: string | null }, b: { startDate: string | null }) =>
    String(a.startDate).localeCompare(String(b.startDate));

  // Leave outranks commitment: the harder constraint (capacity-core's rule).
  const leaveKnown = absences?.status === "ok";
  if (leaveKnown) {
    const away = absences.unavailability
      .filter((u) => u.workerId === member.workerId && overlaps(u.item))
      .map((u) => u.item)
      .sort(byStart)[0];
    if (away?.startDate) return { state: "away", from: away.startDate, to: effectiveEndDay(away) ?? away.startDate };
  }
  const commitmentsKnown = commitments?.status === "ok";
  if (commitmentsKnown) {
    const busy = commitments.commitments
      .filter((c) => c.workerId === member.workerId && overlaps(c))
      .sort(byStart)[0];
    if (busy?.startDate) return { state: "committed", from: busy.startDate, to: busy.endDate };
    if (commitments.undatedProjects.some((u) => u.workerId === member.workerId)) return { state: "committed_undated" };
  }
  // The employer leave read leaves the viewer's own leave out, and a read
  // that stopped at its ceiling says nothing about a person it holds no row
  // for: neither is "nothing recorded".
  const leaveWhole = leaveKnown && absences.mayBeCut !== true && member.profileId !== viewerProfileId;
  return leaveWhole && commitmentsKnown ? { state: "nothing_recorded" } : { state: "unknown" };
}

/** PURE: the whole comparison. Teams stay in the order given; requirements in
 *  the need's order; people in each team's own order. */
export function buildTeamNeedComparison(input: {
  readonly need: NeedForComparison;
  readonly teams: readonly ComparisonTeamInput[];
  readonly viewerProfileId: string;
  readonly absences: AbsencesLike | null;
  readonly commitments: CommitmentsLike | null;
}): TeamNeedComparison {
  const { need } = input;
  const requirements: ComparedRequirement[] = need.skillSlugs.map((slug) => ({
    slug,
    cells: input.teams.map((team) => {
      const holders: ComparedHolder[] = [];
      let unread = 0;
      for (const m of team.members) {
        if (m.wi === null) {
          unread += 1;
          continue;
        }
        const row = m.wi.skills.find((s) => s.slug === slug);
        if (row) holders.push({ profileId: m.profileId, workerId: m.workerId, name: m.name, evidence: skillEvidenceOf(row) });
      }
      return { holders, unread };
    }),
  }));
  return {
    need,
    teams: input.teams.map((team) => ({
      teamId: team.teamId,
      name: team.name,
      outsideOrganization: team.outsideOrganization,
      members: team.members.map((m) => ({
        profileId: m.profileId,
        workerId: m.workerId,
        name: m.name,
        availability: availabilityOf(m, need, input.viewerProfileId, input.absences, input.commitments),
      })),
    })),
    requirements,
  };
}

/** The two teams a manager picked, as the screen may use them: two DIFFERENT
 *  teams this organization's screen offers, in the order picked; else null. */
export function pickedTeams(
  offered: readonly { readonly teamId: string }[],
  a: string | null,
  b: string | null,
): readonly [string, string] | null {
  const ids = new Set(offered.map((o) => o.teamId));
  return a && b && a !== b && ids.has(a) && ids.has(b) ? [a, b] : null;
}
