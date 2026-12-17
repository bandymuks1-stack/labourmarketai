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
    readonly headcountAfter: number;
    /** OPEN work packages on the source assigned to this person — they stay
     *  there; the move does not reassign work. */
    readonly openTasksForWorker: number;
    readonly readinessChecked: number;
    readonly readinessTotal: number;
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
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };

/* ------------------------------------------------------------------ */
/* Several people, or a whole team, at once                            */
/* ------------------------------------------------------------------ */

/** How many people one scenario may hold. */
export const GROUP_MOVE_PEOPLE_LIMIT = 50;

export interface GroupMoveProject {
  readonly projectId: string;
  readonly title: string;
  readonly city: string | null;
}

export type GroupMoveProjectsResult =
  | { readonly kind: "ok"; readonly projects: readonly GroupMoveProject[] }
  | { readonly kind: "no-company" }
  | { readonly kind: "unavailable" };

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
  | { readonly kind: "unavailable" };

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
  /** `person` = an individual assignment the confirmed one-person move can
   *  end; `team` = on the source through a team assignment, which that move
   *  does not change; null = the team rows could not be read. */
  readonly through: "person" | "team" | null;
  /** Titles of the person's OPEN tasks on the source. They stay there.
   *  null = the tasks could not be read in full. */
  readonly openTasks: readonly string[] | null;
  /** `unknown` is never shown as clear. */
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
    readonly headcountAfter: number;
    readonly openTasksLeft: number | null;
    /** The moving people's checklist rows on the source. */
    readonly readinessChecked: number;
    readonly readinessTotal: number;
    /** Skill slugs recorded for someone leaving and for nobody who stays. */
    readonly skillsLost: readonly string[] | null;
    /** People who stay and have no skill recorded at all: the list above says
     *  nothing about them. */
    readonly stayingWithoutSkills: number | null;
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
    /** Skill slugs an arriving person brings and nobody there has recorded. */
    readonly skillsGained: readonly string[] | null;
  };
  /** Only when both countries are recorded; null = one of them is not. */
  readonly countryChanges: boolean | null;
}

export type GroupMoveWhatIfResult =
  | { readonly kind: "ok"; readonly whatIf: GroupMoveWhatIf }
  | { readonly kind: "no-company" }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };
