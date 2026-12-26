/**
 * `person` entity → Context Panel, the PURE half.
 *
 * A person opens in the workspace in exactly two standings, and this module is
 * where each is reduced to what its existing surface already shows — nothing
 * more:
 *
 *  - `roster` — somebody on the viewer's organization roster, as the team list
 *    (`company-workers-section.tsx`) and the person page show them to a
 *    manager: who, what they do, their own stated availability and country,
 *    the link's status, the readiness signals, the experience reading and the
 *    recorded work the viewer may see;
 *  - `self` — the viewer themself, from their own canonical card.
 *
 * CLOSED PROJECTION. The roster read also carries an e-mail address, a profile
 * id and (elsewhere) a photo. None of them is a field here, so none can reach
 * the panel: contact happens through the platform's own workflow, and a person
 * is never addressed by an internal id.
 *
 * HONESTY (decisions 0023, 0025; SEP-7). A count the read could not answer is
 * `null` and is said as unknown, never 0. Experience is the ONE reading
 * (`experienceFiguresOf`), passed in, never recomputed. A link that is not
 * active carries its status word — an ended link is never presented as a
 * current team member. There is no score and no ranking of a person.
 *
 * No IO, no translation, no clock.
 */

import type { WorkHistoryEntry } from "@/lib/player-card/work-history-model";
import type { ProfessionEntry } from "@/lib/worker/self-declared-profession";

/** The roster row as the panel may read it — no e-mail, no profile id. */
export interface PersonRosterFacts {
  readonly status: string | null;
  readonly displayName: string | null;
  readonly operationsTitle: string | null;
  readonly availabilityStatus: string | null;
  readonly availableFrom: string | null;
  readonly locationCountry: string | null;
  readonly currentProjects: readonly string[];
  readonly professions: readonly ProfessionEntry[];
}

/** The readiness signals, exactly as `getWorkerReadiness` answers them. */
export interface PersonReadinessFacts {
  readonly journalEntries: number | null;
  readonly declaredSkills: number | null;
  readonly confirmedSkills: number | null;
  readonly openReviewItems: number | null;
  readonly lastActivity: string | null;
}

/** The viewer's own card facts (`getWorkerPlayerCard`). */
export interface PersonSelfFacts {
  readonly displayName: string | null;
  readonly professions: readonly ProfessionEntry[];
  readonly availabilityStatus: string | null;
  readonly availableFrom: string | null;
  readonly locationCountry: string | null;
  /** `null` when the card named the read in its `unavailable` list: an
   *  unanswered count is unknown, never 0 (SEP-7, decision 0025). */
  readonly evidenceEntries: number | null;
  readonly skillsDeclared: number | null;
  readonly confirmedSkills: number | null;
}

/** Recorded work as the reader returned it: rows, or a read that failed. */
export type PersonRecordedWork =
  | { readonly status: "ok"; readonly entries: readonly WorkHistoryEntry[] }
  | { readonly status: "unavailable" };

export interface PersonHistoryItem {
  readonly title: string;
  readonly organizationName: string | null;
  readonly kind: WorkHistoryEntry["kind"];
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly current: boolean;
}

export interface PersonContextModel {
  readonly workerId: string;
  readonly standing: "roster" | "self";
  /** The name, or null when this viewer may not see it (then the server says
   *  the anonymous token the person page uses). */
  readonly name: string | null;
  /** The roster link's status, set ONLY when it is not `active`. */
  readonly rosterStatus: string | null;
  readonly professions: readonly ProfessionEntry[];
  /** A role the organization gave the person — a different fact from what
   *  they do (SEP-5), so it never stands in for a profession. */
  readonly role: string | null;
  readonly availabilityStatus: string | null;
  readonly availableFrom: string | null;
  readonly country: string | null;
  readonly journalEntries: number | null;
  readonly declaredSkills: number | null;
  readonly confirmedSkills: number | null;
  /** Roster standing only — the review queue is a manager's fact. */
  readonly openReviewItems: number | null;
  readonly lastActivity: string | null;
  /** The decision-0025 total over what this viewer may see; null = unknown. */
  readonly experienceHours: number | null;
  /** Its lower end when same-day records may be the same work; null = precise. */
  readonly experienceMinHours: number | null;
  /** Recorded work, newest first; null = the read did not answer. */
  readonly history: readonly PersonHistoryItem[] | null;
  /** Projects the person is actively on, by name. Not openable here. */
  readonly currentProjects: readonly string[];
}

function trimmed(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return s.length > 0 ? s : null;
}

function historyOf(work: PersonRecordedWork | null): readonly PersonHistoryItem[] | null {
  if (!work || work.status !== "ok") return null;
  const out: PersonHistoryItem[] = [];
  for (const e of work.entries) {
    const title = trimmed(e.title) ?? trimmed(e.organizationName);
    if (!title) continue;
    out.push({
      title,
      // Said beside the title only when the title is not already the name.
      organizationName: trimmed(e.title) ? trimmed(e.organizationName) : null,
      kind: e.kind,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      current: e.current,
    });
  }
  return out;
}

/** A person on the viewer's organization roster, as a manager sees them. */
export function derivePersonRosterModel(input: {
  readonly workerId: string;
  readonly row: PersonRosterFacts;
  /** `viewerHasWorkerRelation` — the person page's own name rule. */
  readonly nameVisible: boolean;
  /** null = the readiness read did not answer for this person. */
  readonly readiness: PersonReadinessFacts | null;
  readonly recordedWork: PersonRecordedWork | null;
  readonly experienceHours: number | null;
  readonly experienceMinHours?: number | null;
}): PersonContextModel {
  const { row, readiness } = input;
  return {
    workerId: input.workerId,
    standing: "roster",
    name: input.nameVisible ? trimmed(row.displayName) : null,
    // The team list prints a word beside every link that is not active, so
    // the panel does too. An active link adds nothing (no noise).
    rosterStatus: row.status && row.status !== "active" ? row.status : null,
    professions: row.professions,
    role: trimmed(row.operationsTitle),
    availabilityStatus: trimmed(row.availabilityStatus),
    availableFrom: trimmed(row.availableFrom),
    country: trimmed(row.locationCountry),
    journalEntries: readiness ? readiness.journalEntries : null,
    declaredSkills: readiness ? readiness.declaredSkills : null,
    confirmedSkills: readiness ? readiness.confirmedSkills : null,
    openReviewItems: readiness ? readiness.openReviewItems : null,
    lastActivity: readiness ? readiness.lastActivity : null,
    experienceHours: input.experienceHours,
    experienceMinHours: input.experienceMinHours ?? null,
    history: historyOf(input.recordedWork),
    currentProjects: [...new Set(row.currentProjects.map((p) => p.trim()).filter(Boolean))],
  };
}

/** The viewer themself, from their own canonical card. */
export function derivePersonSelfModel(input: {
  readonly workerId: string;
  readonly card: PersonSelfFacts;
  readonly recordedWork: PersonRecordedWork | null;
}): PersonContextModel {
  const { card } = input;
  return {
    workerId: input.workerId,
    standing: "self",
    name: trimmed(card.displayName),
    rosterStatus: null,
    professions: card.professions,
    role: null,
    availabilityStatus: trimmed(card.availabilityStatus),
    availableFrom: trimmed(card.availableFrom),
    country: trimmed(card.locationCountry),
    journalEntries: card.evidenceEntries,
    declaredSkills: card.skillsDeclared,
    confirmedSkills: card.confirmedSkills,
    openReviewItems: null,
    lastActivity: null,
    // The person's own total lives on their own card, one tap away; the panel
    // does not compute a second copy of it.
    experienceHours: null,
    experienceMinHours: null,
    history: historyOf(input.recordedWork),
    currentProjects: [],
  };
}
