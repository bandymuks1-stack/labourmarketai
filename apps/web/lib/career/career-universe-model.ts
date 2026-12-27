/**
 * CAREER UNIVERSE — pure model (vision §1.15 XVIII, FN-11.3; decision 0023
 * "the Living CV infers, never narrows").
 *
 * One question, answered from the person's OWN rows: which professions sit
 * next to what my recorded work shows, which of their skills do I already
 * hold, which are missing, and how much real open demand is there for each?
 *
 * NOT a new engine and NOT a second reading. It is built on the ONE
 * work-intelligence model and the ONE growth reading derived from it — the
 * same `deriveGrowthReading(wi, { primaryProfessionSlug })` the Living CV's
 * career-journey horizon and "work in numbers" show:
 *   · neighbours  — the growth reading's `expand` (adjacency over the skills
 *                   the person's recorded work backs; declared-only skills
 *                   never open a direction), minus the professions the person
 *                   declared — so this list never names a profession the
 *                   horizon does not;
 *   · potential   — the growth reading's `potential` (never stored, never a
 *                   confirmation);
 *   · skills      — the model's own skill rows with their evidence tier, and
 *                   `skillsForProfession` (the one canonical map);
 *   · demand      — `demandCountFor` over the public-demand read
 *                   (`count_public_vacancies_by_profession_v1`), where an
 *                   unmeasured profession is `null`, never zero.
 *
 * Honesty: no score, no percentage, no rank of the person. Every figure is a
 * count of named skills or of open vacancies, and never one figure across
 * evidence states: confirmed / recorded / declared are counted apart, and
 * potential is its own state. The order of neighbours is the growth reading's
 * own listing order — a listing order, never a judgement.
 */

import type { EvidenceTier } from "@/lib/evidence/evidence-tier";
import { deriveGrowthReading } from "@/lib/journal/growth-reading";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";
import { demandCountFor, type PublicDemandRead } from "@/lib/market/public-demand";
import { professionMapHref } from "@/lib/navigation/cross-surface-doors";
import type { AdjacentDirectionLimitation } from "@/lib/opportunities/adjacent-directions";
import { skillsForProfession } from "@/lib/taxonomy/profession-skills";

/** The person's evidence state for one held skill, in plain product words. */
export type CareerEvidenceState = "confirmed" | "recorded" | "declared";

export const CAREER_EVIDENCE_STATES = ["confirmed", "recorded", "declared"] as const;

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
  /** Professions next to what the person's recorded work shows, excluding
   *  their own. */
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

/**
 * One state per skill. `manager_confirmed` is the only path to "confirmed";
 * "recorded" is a skill the person's own recorded work backs — the row's
 * journal tier, or an entry linked to it (the growth reading's evidenced
 * set, the Living CV's `journalSupported` rule); everything else is what the
 * person said, and stays "declared".
 */
export function careerEvidenceState(tier: EvidenceTier, backedByWork: boolean): CareerEvidenceState {
  if (tier === "manager_confirmed") return "confirmed";
  if (tier === "work_journal" || backedByWork) return "recorded";
  return "declared";
}

const STATE_ORDER: Record<CareerEvidenceState, number> = { confirmed: 0, recorded: 1, declared: 2 };

/**
 * The held skills of one profession, split by evidence state — the ONLY way a
 * surface counts them (decision 0023: a declared skill is never added to a
 * confirmed one in one figure). A state with no skill is present and empty.
 */
export function heldByState(
  profession: Pick<CareerProfession, "held">,
): Readonly<Record<CareerEvidenceState, readonly CareerSkill[]>> {
  return {
    confirmed: profession.held.filter((s) => s.state === "confirmed"),
    recorded: profession.held.filter((s) => s.state === "recorded"),
    declared: profession.held.filter((s) => s.state === "declared"),
  };
}

/**
 * WHERE THE DEMAND IS — the world map opened on this profession's public
 * vacancies (the same advertisements `openDemand` counts). Only for demand
 * that was measured and is above zero: an unmeasured profession has no place
 * to show, and neither has one nobody advertises for.
 */
export function demandMapHref(profession: Pick<CareerProfession, "professionSlug" | "openDemand">): string | null {
  if (profession.openDemand === null || profession.openDemand <= 0) return null;
  return professionMapHref(profession.professionSlug);
}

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
 * Pure derivation over the ONE work-intelligence model. `professionSlugs` are
 * the person's declared catalogue professions, primary first (the first one
 * is the primary, as the Living CV reads it); `demand` is the public-demand
 * read, or `null` when it could not be read.
 */
export function buildCareerUniverse(input: {
  readonly wi: WorkIntelligence;
  readonly professionSlugs: readonly string[];
  readonly demand: PublicDemandRead | null;
}): CareerUniverse {
  const ownSlugs = [...new Set(input.professionSlugs.filter(Boolean))];
  const primary = ownSlugs[0] ?? null;

  // THE reading — the same call, with the same input, as the Living CV
  // horizon and "work in numbers". Nothing below re-derives adjacency or
  // potential.
  const growth = deriveGrowthReading(input.wi, { primaryProfessionSlug: primary });
  const backedByWork = new Set(growth.basis.skills.map((s) => s.slug));

  // One state per slug (the model already holds one row per slug).
  const held = new Map<string, CareerEvidenceState>();
  for (const s of input.wi.skills) {
    if (!s.slug) continue;
    const state = careerEvidenceState(s.tier, backedByWork.has(s.slug));
    const prev = held.get(s.slug);
    if (!prev || STATE_ORDER[state] < STATE_ORDER[prev]) held.set(s.slug, state);
  }
  const potential = new Map((growth.potential ?? []).map((p) => [p.slug, p.fromSlugs]));

  const own = new Set(ownSlugs);
  const neighbours = growth.expand
    .filter((d) => !own.has(d.professionId))
    .map((d) => professionView(d.professionId, held, potential, input.demand));

  const counts = { confirmed: 0, recorded: 0, declared: 0, potential: potential.size };
  for (const st of held.values()) counts[st] += 1;

  return {
    own: ownSlugs.map((slug) => professionView(slug, held, potential, input.demand)),
    neighbours,
    limitation:
      growth.limitation === "ok" && neighbours.length === 0
        ? "no_reliable_directions"
        : growth.limitation,
    counts,
    demandRead: input.demand !== null,
  };
}

/** What the reader hands the surface: the reading, or the fact that it could
 *  not be read. */
export type CareerRead =
  | { readonly status: "ok"; readonly universe: CareerUniverse }
  | { readonly status: "unavailable" };

/**
 * UNKNOWN ≠ ZERO. `wi === null` is a failed read of the person's skills or
 * entries; `professionSlugs === null` a failed read of their professions.
 * Either one is `unavailable` — never a universe of zero skills or "no
 * direction chosen". A failed demand read alone still yields the reading,
 * with every demand figure `null`.
 */
export function assembleCareerRead(input: {
  readonly wi: WorkIntelligence | null;
  readonly professionSlugs: readonly string[] | null;
  readonly demand: PublicDemandRead | null;
}): CareerRead {
  if (input.wi === null || input.professionSlugs === null) return { status: "unavailable" };
  return {
    status: "ok",
    universe: buildCareerUniverse({
      wi: input.wi,
      professionSlugs: input.professionSlugs,
      demand: input.demand,
    }),
  };
}
