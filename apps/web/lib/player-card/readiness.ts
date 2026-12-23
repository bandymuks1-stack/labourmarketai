import type { WorkerPlayerCard } from "@/lib/player-card/player-card";

/**
 * Worker readiness — an HONEST signal hierarchy for the Player Card ring.
 *
 * This is NOT a rating and NOT a fabricated OVR. It is a count of REAL,
 * already-loaded binary readiness signals the worker has met (profession set,
 * availability set, declared skills, work-journal evidence, supported/confirmed
 * skill, confirmed work card). The ring shows "met of total signals", so a
 * worker always understands what raises their readiness — never a fake score.
 *
 * Pure, deterministic, no DB, no external references.
 */

export type ReadinessLevel = "ready" | "building" | "start";

export type ReadinessPillarKey =
  | "profession"
  | "availability"
  | "skills"
  | "journal"
  | "evidence"
  | "workCard";

export type ReadinessPillar = {
  key: ReadinessPillarKey;
  met: boolean;
  /** The read behind it did not answer: never met and never a next step
   *  (SEP-7 — never "log your first entry" to a person whose journal could
   *  not be read). It stays in `total`, so readiness is never overstated. */
  unknown?: boolean;
};

export type WorkerReadiness = {
  /** How many readiness signals are met. */
  met: number;
  /** Total readiness signals tracked. */
  total: number;
  /** met / total in [0, 1]. */
  fraction: number;
  /** Honest level band derived from the fraction (not a rating). */
  level: ReadinessLevel;
  /** Per-signal breakdown so the UI can show what is missing. */
  pillars: ReadinessPillar[];
};

/** Derive readiness from the REAL fields already on the player card. */
export function deriveWorkerReadiness(card: WorkerPlayerCard): WorkerReadiness {
  // Older / partial card shapes (fixtures, cached sample cards) may carry no list.
  const unread = (d: WorkerPlayerCard["unavailable"][number]) => (card.unavailable ?? []).includes(d);
  const pillars: ReadinessPillar[] = [
    // MET MEANS "THIS PERSON NAMED WHAT THEY DO" — not "the catalogue carries
    // it". This read was `Boolean(card.professionSlug)`, the 49-row registry
    // slug alone, so somebody whose profession the registry does not carry
    // ("LLM programuotojas") stayed unmet forever: the hub kept asking them to
    // pick a profession they had already given us, and the counter kept
    // scoring them down for an answer the catalogue could not hold. The two
    // fields stay separate — matching still receives `professionSlug` only.
    {
      key: "profession",
      met: Boolean(card.professionSlug) || Boolean(card.professionOwnWords),
    },
    { key: "availability", met: Boolean(card.availabilityStatus) },
    // `met` is never true for an unknown pillar, so no consumer has to
    // remember to check `unknown` before drawing a check mark.
    {
      key: "skills",
      met: !unread("skillsDeclared") && card.skillsDeclared > 0,
      unknown: unread("skillsDeclared") || undefined,
    },
    {
      key: "journal",
      met: !unread("evidenceEntries") && card.evidenceEntries > 0,
      unknown: unread("evidenceEntries") || undefined,
    },
    {
      key: "evidence",
      met: card.journalSupportedSkills > 0 || card.verifiedSkills.length > 0,
    },
    { key: "workCard", met: card.workCardConfirmed },
  ];
  // Unknown is never met; the total stays every pillar, so a read that did
  // not answer can only keep the level down, never raise it.
  const met = pillars.filter((p) => p.met && !p.unknown).length;
  const total = pillars.length;
  const fraction = total > 0 ? met / total : 0;
  const level: ReadinessLevel =
    fraction >= 0.8 ? "ready" : fraction >= 0.4 ? "building" : "start";
  return { met, total, fraction, level, pillars };
}

/** The keys of the pillars NOT yet met (UI surfaces them as next steps). */
export function missingReadinessPillars(r: WorkerReadiness): ReadinessPillarKey[] {
  return r.pillars.filter((p) => !p.met && !p.unknown).map((p) => p.key);
}
