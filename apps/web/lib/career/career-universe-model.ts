/**
 * CAREER UNIVERSE — pure model (vision §1.15 XVIII, FN-11.3; decision 0023
 * "the Living CV infers, never narrows").
 *
 * One question, answered from the person's OWN rows: which professions sit
 * next to what I already do, which of their skills do I already hold, which
 * are missing, and how much real open demand is there for each?
 *
 * NOT a new engine. It composes what already exists:
 *   · neighbours  — `computeAdjacentDirections` (the one adjacency reading over
 *                   the one canonical skill/profession map), asked with ALL the
 *                   skills the person holds in any state: inference widens,
 *                   it never narrows to the evidenced few;
 *   · skills      — `skillsForProfession` (the same canonical map);
 *   · potential   — `derivePotentialSkills` over the evidenced skills only
 *                   (never stored, never a confirmation);
 *   · demand      — `demandCountFor` over the public-demand read
 *                   (`count_public_vacancies_by_profession_v1`), where an
 *                   unmeasured profession is `null`, never zero.
 *
 * Honesty: no score, no percentage, no rank of the person. Every figure is a
 * count of named skills or of open vacancies. The order of neighbours is the
 * adjacency reading's own listing order (shared skills, then coverage, then
 * slug) — a listing order, never a judgement. Evidence states stay apart:
 * confirmed / recorded / declared, and potential as its own state.
 */

import type { EvidenceTier } from "@/lib/evidence/evidence-tier";
import { demandCountFor, type PublicDemandRead } from "@/lib/market/public-demand";
import {
  computeAdjacentDirections,
  type AdjacentDirectionLimitation,
} from "@/lib/opportunities/adjacent-directions";
import { derivePotentialSkills } from "@/lib/skills/potential-skills";
import { skillsForProfession } from "@/lib/taxonomy/profession-skills";

/** The person's evidence state for one held skill, in plain product words. */
export type CareerEvidenceState = "confirmed" | "recorded" | "declared";

export interface CareerHeldSkill {
  readonly slug: string;
  readonly evidence: EvidenceTier;
}

export interface CareerSkill {
  readonly slug: string;
  readonly state: CareerEvidenceState;
}

export interface CareerMissingSkill {
  readonly slug: string;
  /** The evidenced skills that point at it (POTENTIAL state); empty = simply
   *  missing. Never a claim that the person holds it. */
  readonly potentialFrom: readonly string[];
}

export interface CareerProfession {
  readonly professionSlug: string;
  /** Skills of this profession the person holds, with their state. */
  readonly held: readonly CareerSkill[];
  /** Skills of this profession the person does not hold (potential first). */
  readonly missing: readonly CareerMissingSkill[];
  /** All missing skills before the display cap, so a surface can say "of". */
  readonly missingTotal: number;
  /** Skills the canonical map lists for the profession. */
  readonly registryTotal: number;
  /** Open public vacancies; `null` = not measured (UNKNOWN, not zero). */
  readonly openDemand: number | null;
}

export interface CareerUniverse {
  /** The person's own declared catalogue professions, primary first. */
  readonly own: readonly CareerProfession[];
  /** Professions next to what the person does, excluding their own. */
  readonly neighbours: readonly CareerProfession[];
  readonly limitation: AdjacentDirectionLimitation;
  /** How many held skills sit in each state, and how many potential ones. */
  readonly counts: {
    readonly confirmed: number;
    readonly recorded: number;
    readonly declared: number;
    readonly potential: number;
  };
  /** False when the demand read failed: every `openDemand` is then null. */
  readonly demandRead: boolean;
}

export const MAX_MISSING_SHOWN = 5;
/** Large enough to hold every potential pair; the display cap is separate. */
const POTENTIAL_LIMIT = 100;

export function evidenceState(tier: EvidenceTier): CareerEvidenceState {
  if (tier === "manager_confirmed") return "confirmed";
  if (tier === "work_journal") return "recorded";
  return "declared";
}

const STATE_ORDER: Record<CareerEvidenceState, number> = { confirmed: 0, recorded: 1, declared: 2 };

function professionView(
  professionSlug: string,
  held: ReadonlyMap<string, CareerEvidenceState>,
  potential: ReadonlyMap<string, readonly string[]>,
  demand: PublicDemandRead | null,
): CareerProfession {
  const registry = skillsForProfession(professionSlug);
  const heldSkills: CareerSkill[] = registry
    .filter((s) => held.has(s))
    .map((slug) => ({ slug, state: held.get(slug)! }))
    .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.slug.localeCompare(b.slug));
  const missingAll: CareerMissingSkill[] = registry
    .filter((s) => !held.has(s))
    .map((slug) => ({ slug, potentialFrom: potential.get(slug) ?? [] }))
    .sort(
      (a, b) =>
        Number(b.potentialFrom.length > 0) - Number(a.potentialFrom.length > 0) ||
        a.slug.localeCompare(b.slug),
    );
  return {
    professionSlug,
    held: heldSkills,
    missing: missingAll.slice(0, MAX_MISSING_SHOWN),
    missingTotal: missingAll.length,
    registryTotal: registry.length,
    openDemand: demandCountFor(professionSlug, demand),
  };
}

/**
 * Pure derivation. `professionSlugs` are the person's declared catalogue
 * professions (primary first); `demand` is the public-demand read, or `null`
 * when it could not be read.
 */
export function buildCareerUniverse(input: {
  readonly skills: readonly CareerHeldSkill[];
  readonly professionSlugs: readonly string[];
  readonly primaryProfessionSlug: string | null;
  readonly demand: PublicDemandRead | null;
}): CareerUniverse {
  // One state per slug: the strongest the person holds (a skill row may repeat).
  const held = new Map<string, CareerEvidenceState>();
  for (const s of input.skills) {
    if (!s.slug) continue;
    const state = evidenceState(s.evidence);
    const prev = held.get(s.slug);
    if (!prev || STATE_ORDER[state] < STATE_ORDER[prev]) held.set(s.slug, state);
  }
  const evidenced = [...held.entries()].filter(([, st]) => st !== "declared").map(([slug]) => slug);
  const potential = new Map(
    derivePotentialSkills(evidenced, held.keys(), POTENTIAL_LIMIT).map((p) => [p.slug, p.fromSlugs]),
  );

  const declared = [...new Set(input.professionSlugs.filter(Boolean))];
  const primary = input.primaryProfessionSlug || declared[0] || null;
  const ownSlugs = primary ? [primary, ...declared.filter((s) => s !== primary)] : declared;

  const adjacency = computeAdjacentDirections({
    workerSkillSlugs: [...held.keys()],
    primaryProfessionSlug: primary,
  });
  const own = new Set(ownSlugs);
  const neighbours = adjacency.directions
    .filter((d) => !own.has(d.professionId))
    .map((d) => professionView(d.professionId, held, potential, input.demand));

  const counts = { confirmed: 0, recorded: 0, declared: 0, potential: potential.size };
  for (const st of held.values()) counts[st] += 1;

  return {
    own: ownSlugs.map((slug) => professionView(slug, held, potential, input.demand)),
    neighbours,
    limitation:
      adjacency.limitationState === "ok" && neighbours.length === 0
        ? "no_reliable_directions"
        : adjacency.limitationState,
    counts,
    demandRead: input.demand !== null,
  };
}
