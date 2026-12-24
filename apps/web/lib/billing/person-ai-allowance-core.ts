/**
 * PER-PERSON AI ALLOWANCE METER — PURE core (OI-197). No IO.
 *
 * WHAT IT IS. A monthly euro meter of a person's OWN optional generative AI
 * help, keyed to the person (`profiles.id`). AI Plus
 * (`person_addon.ai_allowance_plus`) RAISES the person's monthly allowance.
 *
 * NO SECOND LEDGER. The spend is read from `usage_cost_events` — the canonical
 * EUR-cent ledger every live vendor run already writes once, with
 * `profile_id`, `organization_id` and `feature_code` (= the task type)
 * (lib/usage/usage-cost-store.ts). A row's spend is computed exactly as the
 * platform-wide monthly cap computes it (`centsOf` in
 * lib/ai/runtime/monthly-cost-cap.ts), over the same UTC calendar month
 * (`utcMonthWindow`), and `rejected` rows (pre-dispatch refusals, no vendor
 * ran) are never spend. No table, no migration.
 *
 * WHAT IS COUNTED. Only OPTIONAL generative help in the person's OWN
 * (personal-workspace) runs:
 *   - `PERSON_METERED_AI_TASKS` — match / market explanations and follow-up
 *     drafts;
 *   - never a task that builds or protects the person's own record (CV import
 *     and structuring, journal structuring, profile normalisation), never a
 *     translation of a message someone sent them, never the chat intent
 *     reader, never vacancy translation (it has its own per-rendering meter,
 *     lib/vacancy-store/vacancy-translation-entitlement.ts), never an
 *     organization task;
 *   - never a run attributed to an organization (`organization_id` set): that
 *     is the organization's cost under the organization's own cap, so an
 *     organization plan can never consume or limit a person's allowance, and
 *     the person's add-on never extends the organization.
 * Every task type is classified in exactly one of the two lists (pinned by
 * the tests), so a new task cannot become metered by accident.
 *
 * NEVER A NEW LIMIT BY ACCIDENT (owner rule: existing free functions stay
 * free, no new limits for existing users). The meter REFUSES only when ALL
 * hold: the person switch (`BILLING_PERSON_ENABLED`) is on, BOTH allowance
 * figures are set (`PERSON_AI_ALLOWANCE` below), and the spend was read. Otherwise it reports `enforced: false, allowed: true`. An
 * unreadable spend FAILS OPEN (the platform-wide caps still bound the money);
 * a person is never refused on a ledger hiccup.
 */

import type { AiTaskType } from "@/lib/ai/runtime/task-routing";
import { centsOf } from "@/lib/ai/runtime/monthly-cost-cap";
import type { OpenMarker, PersonAddOnGrant } from "@/lib/commercial/plan-catalogue";

/**
 * The allowance figures, EUR cents of METERED vendor cost per UTC month.
 * `base` is what every person has for free; `plusExtra` is what AI Plus ADDS
 * on top.
 *
 * OPEN (owner directives 2026-12-09 and 2026-12-10: what is free stays free,
 * a change takes nothing away): a monthly allowance would be a new limit for
 * a person who has none today, so no figure is set. While a figure is open the
 * meter counts and never refuses.
 */
export const PERSON_AI_ALLOWANCE: {
  readonly baseMonthlyCents: number | OpenMarker;
  readonly plusExtraMonthlyCents: number | OpenMarker;
} = {
  baseMonthlyCents: { status: "open", decision: "owner: no new limit on a free function" },
  plusExtraMonthlyCents: { status: "open", decision: "owner: what AI Plus adds, without limiting the free base" },
};

/** The grant that raises the allowance. */
export const AI_PLUS_GRANT: PersonAddOnGrant = "person_addon.ai_allowance_plus";

/** Optional generative help — counted against the person's allowance. */
export const PERSON_METERED_AI_TASKS = [
  "explain_match",
  "draft_follow_up",
  "explain_market_demand",
] as const satisfies readonly AiTaskType[];

/** Never counted against any personal allowance (see docblock for why). */
export const PERSON_NEVER_METERED_AI_TASKS = [
  // The person's own record: CV import / structuring, journal, profile.
  "extract_cv",
  "normalize_work_scope",
  "normalize_external_profile",
  // Understanding what others wrote to them, and the chat reader.
  "translate_message",
  "propose_conversation_intent",
  // Own per-rendering meter.
  "translate_vacancy",
  // Organization / workforce tasks (never a person's own spend).
  "structure_future_work",
  "derive_workforce_requirements",
  "detect_capacity_gap",
  "detect_skill_gap",
] as const satisfies readonly AiTaskType[];

const METERED: ReadonlySet<string> = new Set(PERSON_METERED_AI_TASKS);

export function isPersonMeteredAiTask(task: string): boolean {
  return METERED.has(task);
}

/** The owner's figures in EUR cents, or null while either is undecided. */
export interface PersonAiAllowanceFigures {
  readonly baseMonthlyCents: number;
  readonly plusExtraMonthlyCents: number;
}

function figure(v: number | OpenMarker): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Both figures decided → numbers; anything open or invalid → null (unconfigured). */
export function resolvePersonAiAllowanceFigures(
  source: {
    readonly baseMonthlyCents: number | OpenMarker;
    readonly plusExtraMonthlyCents: number | OpenMarker;
  } = PERSON_AI_ALLOWANCE,
): PersonAiAllowanceFigures | null {
  const base = figure(source.baseMonthlyCents);
  const plus = figure(source.plusExtraMonthlyCents);
  if (base === null || plus === null) return null;
  return { baseMonthlyCents: base, plusExtraMonthlyCents: plus };
}

/** The person's monthly allowance: the free base, plus the AI Plus extra when held. */
export function personMonthlyAllowanceCents(
  figures: PersonAiAllowanceFigures,
  grants: ReadonlySet<PersonAddOnGrant>,
): number {
  return figures.baseMonthlyCents + (grants.has(AI_PLUS_GRANT) ? figures.plusExtraMonthlyCents : 0);
}

/** Sum the person's metered spend from their own ledger rows (pure; the read filters too). */
export function sumPersonMeteredCents(
  rows: readonly {
    readonly cost: Record<string, unknown> | null;
    readonly status?: string | null;
    readonly feature_code?: string | null;
    readonly organization_id?: string | null;
  }[],
): number {
  let cents = 0;
  for (const r of rows) {
    if (r.status === "rejected") continue;
    if (r.organization_id != null) continue;
    if (!isPersonMeteredAiTask(String(r.feature_code ?? ""))) continue;
    cents += centsOf(r.cost);
  }
  return cents;
}

export type PersonAiAllowanceReason =
  | "person_billing_disabled"
  | "unconfigured"
  | "spend_unreadable"
  | "within_allowance"
  | "allowance_reached";

export interface PersonAiAllowance {
  /** Whether this meter can refuse at all right now. */
  readonly enforced: boolean;
  /** Whether a new metered run may start. Always true when not enforced. */
  readonly allowed: boolean;
  /** The person holds AI Plus (the raise applies). */
  readonly aiPlus: boolean;
  /** Monthly allowance in EUR cents; null while unconfigured. Never "unlimited". */
  readonly allowanceCents: number | null;
  /** Metered spend this UTC month; null when unknown (never a fabricated 0). */
  readonly usedCents: number | null;
  /** What is left (never negative); null when either side is unknown. */
  readonly remainingCents: number | null;
  readonly reason: PersonAiAllowanceReason;
}

export function assessPersonAiAllowance(input: {
  /** `BILLING_PERSON_ENABLED` resolved to an active adapter. */
  readonly personBillingActive: boolean;
  /** From `resolvePersonAiAllowanceFigures`; null = owner figures still open. */
  readonly figures: PersonAiAllowanceFigures | null;
  /** The person's own add-on grants (`PersonAddOns.grants`). */
  readonly grants: ReadonlySet<PersonAddOnGrant>;
  /** This month's metered spend in cents; null = could not be read. */
  readonly usedCents: number | null;
}): PersonAiAllowance {
  const aiPlus = input.grants.has(AI_PLUS_GRANT);
  const usedCents = input.usedCents;
  if (!input.personBillingActive) {
    return { enforced: false, allowed: true, aiPlus, allowanceCents: null, usedCents, remainingCents: null, reason: "person_billing_disabled" };
  }
  if (input.figures === null) {
    return { enforced: false, allowed: true, aiPlus, allowanceCents: null, usedCents, remainingCents: null, reason: "unconfigured" };
  }
  const allowanceCents = personMonthlyAllowanceCents(input.figures, input.grants);
  if (usedCents === null) {
    // Fail OPEN: never refuse a person because the ledger could not be read.
    return { enforced: true, allowed: true, aiPlus, allowanceCents, usedCents: null, remainingCents: null, reason: "spend_unreadable" };
  }
  const remainingCents = Math.max(0, allowanceCents - usedCents);
  const allowed = usedCents < allowanceCents;
  return {
    enforced: true,
    allowed,
    aiPlus,
    allowanceCents,
    usedCents,
    remainingCents,
    reason: allowed ? "within_allowance" : "allowance_reached",
  };
}
