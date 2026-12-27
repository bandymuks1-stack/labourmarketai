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
 * person (`loadWorkIntelligence`, called as the manager). The evidence state
 * is the one tier rule (`computeSkillSource`). Availability is THE one
 * reservation rule's verdict (`reserveCapacity`, composed by
 * `checkWorkersReservation`) over the need's own dates: this module only
 * names the verdict, it restates no overlap and no read.
 */
import type { EvidenceTier } from "@/lib/evidence/evidence-tier";
import { computeSkillSource } from "@/lib/journal/skill-source";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";
import { effectiveEndDay } from "@/lib/planning/planning-model";
import type { ReservationVerdict, ReservationWindow } from "@/lib/workforce/commitment-reservation";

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
  /** null = no stated last day: the need runs on from its first day. */
  readonly endIso: string | null;
  /** Requirements the author picked that the skills catalogue does not hold:
   *  they cannot be a row here, so they are counted and said. */
  readonly outsideCatalogue: number;
};

/** The last day of a window with no stated end ("YYYY-MM-DD" compares as
 *  text, the horizon `work-intelligence` uses for the same purpose). */
export const OPEN_ENDED_DAY = "9999-12-31";

/**
 * The days the need asks about, as the reservation rule takes them. A need
 * with a first day and NO last day is open-ended: everything held on or
 * after its first day is inside it (a window of that one day would call a
 * person free who is away from the second day on). null = no dates stated.
 *
 * A need that has BEGUN and is not over is asked from today (the viewer's
 * day, "YYYY-MM-DD"): leave and work that already ended hold nobody now, and
 * would otherwise read as "away" for as long as the need stays open. A need
 * whose stated last day has passed keeps its own days (the screen states
 * them), and without a known today nothing is narrowed.
 */
export function needWindow(
  need: Pick<NeedForComparison, "startIso" | "endIso">,
  todayIso: string | null = null,
): ReservationWindow | null {
  if (need.startIso === null) return null;
  const endDate = need.endIso ?? OPEN_ENDED_DAY;
  const begun = todayIso !== null && todayIso > need.startIso && todayIso <= endDate;
  return { startDate: begun ? todayIso : need.startIso, endDate };
}

/** The need as this screen may use it, or null when it states no requirement. */
export function statedNeed(input: {
  readonly id: string;
  readonly title: string | null;
  readonly skillSlugs: readonly string[];
  readonly source: string | null;
  readonly startIso: string | null;
  readonly endIso: string | null;
  /** Picked requirements the catalogue does not hold (unbridged ESCO). */
  readonly outsideCatalogue?: number;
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
    outsideCatalogue: Math.max(0, input.outsideCatalogue ?? 0),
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
  /** The team's members who are on the active organization's roster, as
   *  far as they were read (the reader's bound). */
  readonly members: readonly ComparisonMemberInput[];
  /** Those members before the bound. */
  readonly rosterPeople: number;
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
  /** People shown against the team's people on this roster: a team past the
   *  bound says "N of M", its other members are not read and not judged. */
  readonly bound: { readonly shown: number; readonly people: number };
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

/**
 * The reservation rule's verdict for one person, in this screen's words.
 * Leave outranks other work (the harder constraint, capacity-core's rule);
 * `clear` is the rule's own "every source answered and holds nothing";
 * an assignment nobody dated is said as such; everything else is unknown.
 */
export function availabilityOfVerdict(verdict: ReservationVerdict | null | undefined): MemberAvailability {
  if (!verdict) return { state: "unknown" };
  if (verdict.state === "clear") return { state: "nothing_recorded" };
  if (verdict.state === "collides") {
    const held = verdict.collisions.find((c) => c.source === "absence") ?? verdict.collisions[0];
    if (held?.startDate) {
      return held.source === "absence"
        ? { state: "away", from: held.startDate, to: effectiveEndDay(held) ?? held.startDate }
        : { state: "committed", from: held.startDate, to: held.endDate };
    }
  }
  return verdict.gaps.some((g) => g.reason === "undated_commitment") ? { state: "committed_undated" } : { state: "unknown" };
}

/** PURE: the whole comparison. Teams stay in the order given; requirements in
 *  the need's order; people in each team's own order. */
export function buildTeamNeedComparison(input: {
  readonly need: NeedForComparison;
  readonly teams: readonly ComparisonTeamInput[];
  /** The reservation rule's verdict per worker id over the need's window
   *  (`needWindow`: from today for a need that has already begun);
   *  null = the check was not made or failed (everyone is then unknown). */
  readonly verdicts: ReadonlyMap<string, ReservationVerdict> | null;
}): TeamNeedComparison {
  const { need } = input;
  const dated = need.startIso !== null;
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
        if (!row) continue;
        holders.push({
          profileId: m.profileId,
          workerId: m.workerId,
          name: m.name,
          // The one tier rule: confirmed only where the stored row is; backed
          // by the journal where the row says so or the person's own entries
          // are linked to the skill; else declared.
          evidence: computeSkillSource({
            verified: row.tier === "manager_confirmed",
            journalSupported: row.tier === "work_journal" || row.entries > 0,
          }),
        });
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
      bound: { shown: team.members.length, people: Math.max(team.rosterPeople, team.members.length) },
      members: team.members.map((m) => ({
        profileId: m.profileId,
        workerId: m.workerId,
        name: m.name,
        // No dates = nothing is asked. A person without a worker row, or
        // without a verdict, is unknown: never "nothing recorded".
        availability: !dated
          ? null
          : m.workerId === null
            ? ({ state: "unknown" } as const)
            : availabilityOfVerdict(input.verdicts?.get(m.workerId)),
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
