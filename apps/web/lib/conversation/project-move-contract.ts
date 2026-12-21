/**
 * Client-safe contract for the §11 WHAT-IF move — a PERSON between two of the
 * company's projects, consequences on BOTH sides before anything changes.
 * Types only; the server module is `project-move.ts`.
 */
export interface MoveWorkerOption {
  readonly workerProfileId: string;
  readonly workerId: string;
  readonly name: string;
  readonly projectId: string;
  readonly projectTitle: string;
}

export interface MoveProjectOption {
  readonly projectId: string;
  readonly title: string;
  readonly city: string | null;
  readonly country: string | null;
  readonly headcount: number;
  readonly startDate: string | null;
  readonly endDate: string | null;
}

export type MoveOptionsResult =
  | {
      readonly kind: "ok";
      /** One row per ACTIVE assignment (a person on two projects appears twice). */
      readonly workers: readonly MoveWorkerOption[];
      readonly projects: readonly MoveProjectOption[];
    }
  | { readonly kind: "no-company" }
  | { readonly kind: "unavailable" };

/** Every number here is read from canonical rows; null = the source did not
 *  answer (said as such), never a guess. */
export interface MoveWhatIf {
  readonly workerName: string;
  readonly workerProfileId: string;
  readonly from: {
    readonly projectId: string;
    readonly title: string;
    readonly country: string | null;
    readonly headcountBefore: number;
    /** null = whether a team keeps the person on the source is not known. */
    readonly headcountAfter: number | null;
    /** OPEN work packages on the source assigned to this person — they stay
     *  there; the move does not reassign work. */
    readonly openTasksForWorker: number;
    readonly readinessChecked: number;
    readonly readinessTotal: number;
    /** Teams through which the person ALSO reaches the source: the move ends
     *  the individual assignment only, they stay on the source through these.
     *  A null entry is a team whose name could not be read. null = the team
     *  rows could not be read: whether the person stays is not known. */
    readonly staysViaTeams: readonly (string | null)[] | null;
  };
  readonly to: {
    readonly projectId: string;
    readonly title: string;
    readonly country: string | null;
    readonly headcountBefore: number;
    readonly headcountAfter: number;
    readonly startDate: string | null;
    readonly endDate: string | null;
    /** The manager's per-project checklist starts EMPTY for a newly assigned
     *  person: this many items to establish. */
    readonly readinessTotal: number;
    /** Approved/declared unavailability spans overlapping the destination's
     *  dates. null = the leave model did not answer, or the destination has no
     *  dates to check against. */
    readonly unavailabilitySpans: number | null;
  };
  readonly countryChanges: boolean;
}

export type MoveWhatIfResult =
  | { readonly kind: "ok"; readonly whatIf: MoveWhatIf }
  /** The person reaches the source ONLY through a team: a one-person move
   *  cannot take them off it; the team assignment is changed on the project
   *  page (`/dashboard/projects/<fromProjectId>`). Nothing is offered. */
  | {
      readonly kind: "via-team-only";
      readonly workerName: string;
      readonly fromProjectId: string;
      readonly fromTitle: string;
      readonly teams: readonly (string | null)[];
    }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };

/* ------------------------------------------------------------------ */
/* Several people, or a whole team, at once                            */
/* ------------------------------------------------------------------ */

/** How many people one scenario may hold. */
export const GROUP_MOVE_PEOPLE_LIMIT = 50;

/** The screen was rendered for another workspace than the one that is active
 *  now (a switch in another tab): nothing is read for it. */
type StaleContext = { readonly kind: "stale-context" };

export interface GroupMoveProject {
  readonly projectId: string;
  readonly title: string;
  readonly city: string | null;
}

export type GroupMoveProjectsResult =
  | { readonly kind: "ok"; readonly projects: readonly GroupMoveProject[] }
  | { readonly kind: "no-company" }
  | { readonly kind: "unavailable" }
  | StaleContext;

export interface GroupMoveTeam {
  readonly teamId: string;
  readonly name: string | null;
  /** Members who are on the source project now (the ones a tap selects). */
  readonly memberIds: readonly string[];
}

export type GroupMovePeopleResult =
  | {
      readonly kind: "ok";
      readonly people: readonly { readonly workerProfileId: string; readonly name: string }[];
      readonly teams: readonly GroupMoveTeam[];
    }
  | { readonly kind: "no-company" }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" }
  | StaleContext;

/** Dates that collide with the destination's dates. `label` is the real title
 *  of the other commitment; an absence never carries one (WHY is not read). */
export interface GroupMoveClash {
  readonly source: "project" | "booking" | "trip" | "plan" | "absence";
  readonly label: string | null;
  readonly start: string;
  readonly end: string;
}

export interface GroupMovePerson {
  readonly workerProfileId: string;
  readonly name: string;
  /** Already on the destination: moving changes nothing there. */
  readonly alreadyThere: boolean;
  /** `person` = an individual assignment, which the confirmed one-person move
   *  can end (the person may ALSO be there through a team); `team` = on the
   *  source solely through a team assignment, which that move does not
   *  change. Both this and `staysThroughTeam` are read off the ONE standing
   *  the confirmed move refuses by (`classifyMoveSource`). */
  readonly through: "person" | "team";
  /** Still on the source through ANOTHER team after the move. A people move:
   *  individually assigned AND a member of a team assigned to the source
   *  (always false for `team`). A team move: a team other than the moving
   *  row still brings the person; false when the person stays only by an
   *  individual assignment. null = the team rows could not be read. */
  readonly staysThroughTeam: boolean | null;
  /** Titles of the person's OPEN tasks on the source. They stay there.
   *  null = the tasks could not be read in full. */
  readonly openTasks: readonly string[] | null;
  /** `unknown` is never shown as clear. A destination without an end date has
   *  no known window, so nobody is `clear` on it. */
  readonly dates: "clear" | "clash" | "unknown";
  readonly clashes: readonly GroupMoveClash[];
}

/** Every value is read from rows or counted from them; null = not known. */
export interface GroupMoveWhatIf {
  readonly people: readonly GroupMovePerson[];
  readonly from: {
    readonly projectId: string;
    readonly title: string;
    readonly country: string | null;
    readonly headcountBefore: number;
    /** Everyone who is still on the source afterwards, a person a team keeps
     *  there included. null = whether a team keeps someone is not known. */
    readonly headcountAfter: number | null;
    /** Open tasks of the people who leave. null = not known. */
    readonly openTasksLeft: number | null;
    /** The moving people's checklist rows on the source. */
    readonly readinessChecked: number;
    readonly readinessTotal: number;
    /** Skill slugs of someone leaving that nobody who stays has. null = the
     *  skills of someone on the project are not known in full to this caller
     *  (see `movingSkills` for what is seen). */
    readonly skillsLost: readonly string[] | null;
  };
  readonly to: {
    readonly projectId: string;
    readonly title: string;
    readonly country: string | null;
    readonly startDate: string | null;
    readonly endDate: string | null;
    readonly headcountBefore: number;
    readonly headcountAfter: number;
    /** Open tasks nobody is assigned to: work that already waits for people. */
    readonly unassignedTasks: number | null;
    /** Checklist rows suggested per arriving person. */
    readonly readinessSuggested: number;
    /** Skill slugs an arriving person brings and nobody there has. null = the
     *  skills of someone involved are not known in full to this caller. */
    readonly skillsGained: readonly string[] | null;
  };
  /** The skills the people in the scenario are SEEN to hold (recorded, and
   *  any confirmed claim visible to this caller), sorted. A stated fact about
   *  them only: it claims nothing about what is lost, new or missing. */
  readonly movingSkills: readonly string[];
  /** Only when both countries are recorded; null = one of them is not. */
  readonly countryChanges: boolean | null;
}

export type GroupMoveWhatIfResult =
  | { readonly kind: "ok"; readonly whatIf: GroupMoveWhatIf }
  | { readonly kind: "no-company" }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" }
  | StaleContext;
