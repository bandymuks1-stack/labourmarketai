/**
 * Cost-aware AI task routing — PURE policy core (Labour Market OS, P8–P9).
 *
 * Every internal agent run is routed by TASK, not by hard-coded model id.
 * A task policy declares what the task may see (data minimisation), what it
 * must produce (strict schema), how much it may cost, and which model TIER it
 * runs on. Tiers map to model ALIASES (./model-candidates.ts) —
 * product code never carries a raw model id (guard: ai-task-routing).
 *
 * Binding routing rules (docs/product/cost-aware-ai-task-routing-contract-v1.md):
 *   - Deterministic-first: capacity/skill gap detection is computed by the
 *     pure workforce models, never an LLM (tier "deterministic", no model).
 *   - Always start at the policy's preferredTier. The max model is NEVER a
 *     default (no policy may prefer "advanced"/"high_risk_verified" unless it
 *     is riskLevel "high" — and a high-risk policy must also require human
 *     review; enforced by task-routing.test.ts).
 *   - Escalate ONE tier only, and only on a condition the policy lists.
 *   - Cost ceiling → blocked "cost_ceiling", evaluated on the tier that will
 *     ACTUALLY run (after escalation/fallback) and priced by this layer from
 *     the token SIZE the caller supplies — call sites never know the model.
 *     A run over budget NEVER silently proceeds. A model with no
 *     owner-reviewed price makes the ceiling uncheckable → blocked
 *     "cost_unpriced" rather than unbounded spend.
 *   - Provider-failure fallback may go DOWN a tier only with
 *     fallbackApplied=true and an honest reason — no silent quality drop.
 *   - The "high_risk_verified" tier requires a pre-run human confirmation
 *     flow that does NOT exist yet → any route resolving there is blocked
 *     "needs_human_confirmation" (honest inert seam, no fake approval).
 *
 * Audit-record persistence: {@link buildRoutingAuditRecord} stays the PURE
 * builder; the server boundary (run-agent-server.ts → runtime/audit-store.ts)
 * persists the record best-effort into the `ai_runs` table. That table IS
 * APPLIED in production (verified 2026-08-19: 27 columns, matching the
 * audit-store writer); the earlier note here calling it an unapplied gated
 * draft was stale and misled readers into thinking telemetry had nowhere to
 * land. Persistence still fails soft, so a logging outage never breaks a run.
 *
 * Pure. No server-only, no env, no IO, no fetch.
 */
import { AI_MODEL_CANDIDATES } from "./model-candidates";
import { estimateCostUsd } from "./model-pricing";
import { registryEntryForModel, withinTokenRates } from "./model-registry";
import type { AiRuntimeConfig } from "./config-core";
import type { AiAgentKey } from "../registry/types";

// ── Task + tier vocabulary ──────────────────────────────────────────────────

export const AI_TASK_TYPES = [
  "structure_future_work",
  "derive_workforce_requirements",
  "normalize_work_scope",
  "detect_capacity_gap",
  "detect_skill_gap",
  "normalize_external_profile",
  "extract_cv",
  "explain_match",
  "translate_message",
  "draft_follow_up",
  /** Aggregate PUBLIC labour-market statistics → a plain-language reading.
   *  The only task in this program whose payload carries no data subject. */
  "explain_market_demand",
  /** ONE typed chat sentence the deterministic router could not read → ONE
   *  EXISTING conversation intent id (owner approval 2026-09-05). Unbounded
   *  free text; Gemini-only by a task-scoped grant. */
  "propose_conversation_intent",
  /** The verbatim title/description of a PUBLICLY published job advertisement
   *  → the same words in the reader's locale. The second PUBLIC task; its
   *  argument is the field list in `TASK_POLICIES.translate_vacancy`. */
  "translate_vacancy",
] as const;
export type AiTaskType = (typeof AI_TASK_TYPES)[number];

export const AI_MODEL_TIERS = [
  "deterministic",
  "low_cost",
  "standard",
  "advanced",
  "high_risk_verified",
] as const;
export type AiModelTier = (typeof AI_MODEL_TIERS)[number];

export type EscalationReason =
  | "low_confidence"
  | "schema_invalid"
  | "contradicts_sources"
  | "quality_below_threshold"
  | "human_requested_depth";

export type AiTaskRiskLevel = "low" | "medium" | "high";

/** Model alias per tier — an ALIAS, never a raw model id in product code. */
export type AiModelAlias = "haiku" | "sonnet" | "opus";

export const TIER_MODEL_ALIAS: Record<AiModelTier, AiModelAlias | null> = {
  deterministic: null, // pure workforce models — no LLM call at all
  low_cost: "haiku",
  standard: "sonnet",
  advanced: "opus",
  high_risk_verified: "opus", // opus + second-model review + human confirmation
};

/** Providers with a per-alias candidate table (AI_MODEL_CANDIDATES keys). */
export type AiModelProvider =
  | "anthropic"
  | "openai"
  | "gemini"
  | "xai"
  // Free API tiers (2026-10-25). A provider may register fewer than three
  // tiers; an absent tier resolves to undefined, which prices as `null` →
  // `cost_unpriced` / the policy's priced fallback tier — never another
  // vendor's model id.
  | "cloudflare"
  | "mistral"
  | "groq";

/**
 * Every provider a run can be costed against — the candidate-table providers
 * plus the two that have no per-alias model id:
 *   `local`  — self-hosted, no per-token vendor price. Free by construction.
 *   `deepl`  — bills per CHARACTER, so a token price would be a category error.
 */
export type AiCostProvider = AiModelProvider | "local" | "deepl";

/** Alias → concrete model id. The ONLY alias→id mapping outside config-core.
 *  Defaults to anthropic; a live non-anthropic primary provider resolves its
 *  own candidate for the SAME tier alias (cheapest-sufficient is preserved). */
export function modelIdForAlias(
  alias: AiModelAlias,
  provider: AiModelProvider = "anthropic",
): string {
  return (AI_MODEL_CANDIDATES[provider] ?? {})[alias];
}

// ── Task policies ───────────────────────────────────────────────────────────

export interface AiTaskPolicy {
  readonly taskType: AiTaskType;
  readonly riskLevel: AiTaskRiskLevel;
  /** Field NAMES the task may receive — data minimisation contract. */
  readonly allowedFields: readonly string[];
  /** Field NAMES the task must NEVER receive. */
  readonly prohibitedFields: readonly string[];
  /** Name of the strict zod schema the output must satisfy (audit label). */
  readonly expectedSchema: string;
  /** Confidence threshold 0..1 below which the output needs review. */
  readonly minQuality: number;
  /** Hard per-run cost ceiling (USD). Over ceiling → blocked, never run. */
  readonly maxEstimatedCostUsd: number;
  /**
   * Output tokens this task is expected to produce. Half of the pre-run cost
   * estimate (the other half is the caller's input size), so the ceiling can
   * be evaluated BEFORE a provider is called rather than discovered after.
   * A budget without an expected output size is not checkable.
   */
  readonly expectedOutputTokens: number;
  readonly maxLatencyMs: number;
  readonly preferredTier: AiModelTier;
  /** Tier used on provider failure (surfaced via fallbackApplied). */
  readonly fallbackTier: AiModelTier;
  /** The ONLY conditions that may escalate this task one tier. */
  readonly escalationConditions: readonly EscalationReason[];
  readonly secondModelReview: boolean;
  /** Output requires explicit human review before it can be used/persisted. */
  readonly humanReview: boolean;
  /**
   * LANGUAGE as a routing dimension: a task-specific preferred provider
   * (e.g. DeepL for translation). The dispatcher tries it first WHEN
   * CONFIGURED and falls back to the LLM tier honestly — the preference here
   * is policy only; env gating lives in the provider adapter.
   */
  readonly languageRouting?: {
    readonly preferredProvider: "deepl";
  };
}

/** Fields no task in this program ever needs — always prohibited. */
const NEVER_NEEDED = [
  "address",
  "phone",
  "email",
  "exact_coordinates",
  "documents",
  "government_id",
  "payment_details",
] as const;

export const TASK_POLICIES: Record<AiTaskType, AiTaskPolicy> = {
  structure_future_work: {
    taskType: "structure_future_work",
    riskLevel: "medium",
    allowedFields: [
      "work_description",
      "role_hints",
      "timeframe",
      "headcount_hint",
      "region_hint",
      "locale",
    ],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "companyNeedOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.15,
    expectedOutputTokens: 900,
    maxLatencyMs: 30_000,
    preferredTier: "standard",
    fallbackTier: "low_cost",
    escalationConditions: ["low_confidence", "schema_invalid", "human_requested_depth"],
    secondModelReview: false,
    humanReview: true,
  },
  derive_workforce_requirements: {
    taskType: "derive_workforce_requirements",
    riskLevel: "medium",
    allowedFields: [
      "structured_work_scope",
      "role_requirements",
      "country_code",
      "timeframe",
      "locale",
    ],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "countryReadinessOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.15,
    expectedOutputTokens: 900,
    maxLatencyMs: 30_000,
    preferredTier: "standard",
    fallbackTier: "low_cost",
    escalationConditions: ["low_confidence", "schema_invalid", "contradicts_sources"],
    secondModelReview: false,
    humanReview: false,
  },
  normalize_work_scope: {
    taskType: "normalize_work_scope",
    riskLevel: "low",
    allowedFields: ["scope_text", "journal_entry_text", "work_categories", "locale"],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "workJournalOutputSchema",
    minQuality: 0.55,
    maxEstimatedCostUsd: 0.05,
    expectedOutputTokens: 400,
    maxLatencyMs: 20_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: ["schema_invalid", "quality_below_threshold"],
    secondModelReview: false,
    humanReview: false,
  },
  detect_capacity_gap: {
    taskType: "detect_capacity_gap",
    riskLevel: "low",
    allowedFields: [
      "role_requirements",
      "headcount_plan",
      "capacity_records",
      "assignment_records",
    ],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "deterministic capacity-gap model output (pure workforce model)",
    minQuality: 1,
    maxEstimatedCostUsd: 0,
    expectedOutputTokens: 0,
    maxLatencyMs: 5_000,
    preferredTier: "deterministic",
    fallbackTier: "deterministic",
    escalationConditions: [], // never escalates to an LLM — computed, not guessed
    secondModelReview: false,
    humanReview: false,
  },
  detect_skill_gap: {
    taskType: "detect_skill_gap",
    riskLevel: "low",
    allowedFields: ["required_skills", "available_skills", "skill_matrix"],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "deterministic skill-gap model output (pure workforce model)",
    minQuality: 1,
    maxEstimatedCostUsd: 0,
    expectedOutputTokens: 0,
    maxLatencyMs: 5_000,
    preferredTier: "deterministic",
    fallbackTier: "deterministic",
    escalationConditions: [], // never escalates to an LLM — computed, not guessed
    secondModelReview: false,
    humanReview: false,
  },
  normalize_external_profile: {
    taskType: "normalize_external_profile",
    riskLevel: "medium",
    allowedFields: ["external_profile_text", "declared_skills", "locale"],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "workerProfileOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.12,
    expectedOutputTokens: 600,
    maxLatencyMs: 30_000,
    preferredTier: "standard",
    fallbackTier: "low_cost",
    escalationConditions: ["low_confidence", "schema_invalid"],
    secondModelReview: false,
    humanReview: true,
  },
  extract_cv: {
    taskType: "extract_cv",
    riskLevel: "medium",
    // The ONE task whose job is reading CV text — so cv_text/bio is allowed,
    // but contact/location/document fields must still never be sent.
    allowedFields: ["cv_text", "bio", "locale"],
    prohibitedFields: [...NEVER_NEEDED],
    expectedSchema: "workerProfileOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.2,
    expectedOutputTokens: 1200,
    maxLatencyMs: 45_000,
    preferredTier: "standard",
    fallbackTier: "low_cost",
    escalationConditions: ["low_confidence", "schema_invalid", "human_requested_depth"],
    secondModelReview: false,
    humanReview: true,
  },
  explain_match: {
    taskType: "explain_match",
    riskLevel: "medium",
    allowedFields: [
      "worker_skills",
      "work_evidence_summaries",
      "availability",
      "country_readiness_summaries",
      "documents_summary",
      "company_need",
      "booking_dates",
      "accommodation",
      "transport",
      "language",
      "locale",
    ],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "matchingExplanationOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.15,
    expectedOutputTokens: 700,
    maxLatencyMs: 30_000,
    preferredTier: "standard",
    fallbackTier: "low_cost",
    escalationConditions: ["low_confidence", "contradicts_sources", "human_requested_depth"],
    secondModelReview: false,
    humanReview: false,
  },
  translate_message: {
    taskType: "translate_message",
    riskLevel: "low",
    allowedFields: ["source_text", "source_locale", "target_locale"],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    expectedSchema: "translationCopyOutputSchema",
    minQuality: 0.55,
    maxEstimatedCostUsd: 0.03,
    expectedOutputTokens: 600,
    maxLatencyMs: 15_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: ["quality_below_threshold"],
    secondModelReview: false,
    humanReview: false,
    // Language routing: prefer the dedicated translation provider when the
    // owner has configured it (DEEPL_API_KEY + AI_DEEPL_ENABLED) — otherwise
    // the low_cost LLM tier serves the task exactly as before.
    languageRouting: { preferredProvider: "deepl" },
  },
  /**
   * THE PUBLIC TASK.
   *
   * `allowedFields` is the whole classification argument, because
   * `TASK_SENSITIVITY` is derived from the fields a policy admits rather than
   * from the task's name. Every field below is an aggregate COUNT, a taxonomy
   * SLUG, a place NAME or a DATE, assembled by
   * `lib/market/public-market-facts.ts` from externally published job
   * advertisements. No data subject, no employer identity, no advertisement
   * text — so `PUBLIC` here is a statement about the payload, checkable
   * against this list, not a convenient label.
   *
   * `low_cost` on both tiers and NO escalation conditions: reading numbers
   * back is not a task that gets better with a frontier model, and an
   * explanation surface that can silently escalate is an explanation surface
   * with an unbounded bill. The ceiling is set accordingly.
   */
  explain_market_demand: {
    taskType: "explain_market_demand",
    riskLevel: "low",
    allowedFields: [
      "profession_slug",
      "measured_at_iso",
      "active_ads",
      "new_ads_7d",
      "new_ads_30d",
      "ads_stating_pay",
      "ranking_window_ads",
      "ranking_window_covers_all",
      "top_skills",
      "top_cities",
      "countries",
      "locale",
    ],
    prohibitedFields: [
      "full_cv",
      "worker_profile",
      "journal_entry_text",
      "employer_name",
      "vacancy_title",
      "vacancy_description",
      "application_url",
      ...NEVER_NEEDED,
    ],
    expectedSchema: "marketExplanationOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.02,
    expectedOutputTokens: 700,
    maxLatencyMs: 30_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: [],
    secondModelReview: false,
    // The output is a suggestion rendered beside the deterministic facts it
    // explains, never persisted and never a record. The human decision it
    // supports is the reader's own next move, which is why this is false
    // while every person-describing task here is true.
    humanReview: false,
  },
  propose_conversation_intent: {
    taskType: "propose_conversation_intent",
    riskLevel: "medium",
    // The sentence, its language, the coarse identity and the intent
    // catalogue (ids + hints). Nothing about the person or their rows.
    allowedFields: ["sentence", "locale", "identity", "intent_catalogue"],
    prohibitedFields: [
      "worker_profile",
      "full_cv",
      "journal_entry_text",
      "employer_name",
      "worker_name",
      "profile_id",
      "worker_id",
      "project_id",
      "canonical_rows",
      ...NEVER_NEEDED,
    ],
    expectedSchema: "conversationIntentOutputSchema",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.01,
    expectedOutputTokens: 120,
    maxLatencyMs: 8_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: [],
    secondModelReview: false,
    // The output is a proposal the chat re-validates against the intent
    // registry and then hands to the SAME handler the deterministic router
    // would have used; nothing is persisted from it and the human decides
    // every write through the dispatcher's own confirmation tiers.
    humanReview: false,
  },
  /**
   * TRANSLATE A PUBLISHED ADVERTISEMENT INTO THE READER'S LOCALE.
   *
   * GRANT-GATED, not public (owner decision 2026-09-22): "Public source
   * content does not automatically authorize unrestricted third-party AI
   * transmission." `TASK_SENSITIVITY` classes this `SENSITIVE_FREE_TEXT`
   * because `vacancy_description` is unbounded text a third party wrote, so
   * an external provider receives it only under an owner grant naming this
   * task. There is no such grant today; the runtime refuses and the reader
   * shows the publisher's own words.
   *
   * MINIMUM NECESSARY FIELDS (owner decision 2026-09-22). Four, and the
   * schema is `.strict()` so a caller cannot widen them: the title, the
   * description, and the two locale codes. Employer identity, employer org
   * id, application URL, coordinates, the reader, and the match result are
   * all listed as prohibited and none is assembled anywhere. Before the call
   * the reader additionally REDACTS e-mail addresses, phone numbers and URLs
   * out of the description into opaque tokens and restores them afterwards,
   * so contact data never leaves even though the reader still shows it.
   *
   * `low_cost` on both tiers, NO escalation, a tight ceiling: translating
   * twenty short titles does not get better with a frontier model, and a
   * board that could silently escalate is a board with an unbounded bill.
   * The reader batches (one call per board render) and PERSISTS the result
   * beside the original keyed by source hash + target locale, so an ad is
   * translated ONCE per locale and never again per page view.
   */
  translate_vacancy: {
    taskType: "translate_vacancy",
    riskLevel: "low",
    allowedFields: ["vacancy_title", "vacancy_description", "source_locale", "target_locale"],
    prohibitedFields: [
      "full_cv",
      "worker_profile",
      "journal_entry_text",
      "employer_name",
      "employer_external_org_id",
      "application_url",
      "worker_name",
      "profile_id",
      "worker_id",
      "match_result",
      ...NEVER_NEEDED,
    ],
    expectedSchema: "vacancyTranslationOutputSchema",
    minQuality: 0.55,
    maxEstimatedCostUsd: 0.03,
    expectedOutputTokens: 1_500,
    maxLatencyMs: 20_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: [],
    secondModelReview: false,
    // A rendering shown beside the original with its provenance named; the
    // human decision it supports is reading. Never a record of fact.
    humanReview: false,
    // Same dedicated-engine preference as translate_message. It opens nothing:
    // each engine is still env-gated and egress-gated, and only a self-hosted
    // one may receive this task without an owner grant.
    languageRouting: { preferredProvider: "deepl" },
  },
  draft_follow_up: {
    taskType: "draft_follow_up",
    riskLevel: "medium",
    allowedFields: ["conversation_summary", "recipient_role", "goal", "locale"],
    prohibitedFields: ["full_cv", ...NEVER_NEEDED],
    // No registered agent performs this task since support_onboarding was
    // retired (owner decision 2026-10-25, row 10.11). The policy stays as
    // the seam a future drafting agent would route through.
    expectedSchema: "none registered (support_onboarding retired 2026-10-25)",
    minQuality: 0.6,
    maxEstimatedCostUsd: 0.05,
    expectedOutputTokens: 500,
    maxLatencyMs: 20_000,
    preferredTier: "low_cost",
    fallbackTier: "low_cost",
    escalationConditions: ["quality_below_threshold", "human_requested_depth"],
    secondModelReview: false,
    // Outbound-shaped content: a draft is NEVER sent without a human
    // (live sending itself stays an owner-only gate outside this layer).
    humanReview: true,
  },
};

// ── Agent → task mapping (all 9 registered agents) ─────────────────────────

/**
 * Which program task each existing registry agent performs. Two deterministic
 * tasks (detect_capacity_gap / detect_skill_gap) have NO agent on purpose —
 * they are computed by the pure workforce models, not by an LLM. Two LLM
 * tasks (normalize_external_profile / draft_follow_up) have no agent since
 * skill_evidence and support_onboarding were retired (owner decision
 * 2026-10-25, row 10.11); their policies stay as routing seams.
 *
 * Rationale per row lives in
 * docs/product/cost-aware-ai-task-routing-contract-v1.md.
 */
export const AGENT_TASK_TYPES: Record<AiAgentKey, AiTaskType> = {
  worker_profile: "extract_cv", // free-text bio/CV → structured profile draft
  work_journal: "normalize_work_scope", // journal free-text → structured work scope
  company_need: "structure_future_work", // company's future work → structured need
  // A plain-language reading of the sourced country matrix for one scope. The
  // payload is researched reference data with no data subject; it keeps the
  // LOW_RISK class it always had — reclassifying it PUBLIC would be an egress
  // widening, which is an owner act (owner decision 2026-10-25, row 10.11).
  country_readiness: "derive_workforce_requirements",
  matching_explanation: "explain_match",
  translation_copy: "translate_message",
  market_explanation: "explain_market_demand",
  conversation_intent: "propose_conversation_intent", // one typed sentence → one EXISTING intent id (proposer, not router)
  vacancy_translation: "translate_vacancy",
};

export function taskTypeForAgent(agent: AiAgentKey): AiTaskType {
  return AGENT_TASK_TYPES[agent];
}

// ── Route resolution ────────────────────────────────────────────────────────

export interface AiTaskRouteContext {
  /** 1-based attempt number (1 = first try). */
  readonly attempt: number;
  /** Quality-type failure from the PREVIOUS attempt (escalation trigger). */
  readonly previousFailure?: EscalationReason;
  /** The previous attempt failed at the PROVIDER (outage/timeout) — fallback. */
  readonly previousProviderFailure?: boolean;
  /**
   * Explicit pre-run cost estimate. Overrides the derived one — kept for
   * callers (and tests) that compute cost themselves.
   */
  readonly estimatedCostUsd?: number;
  /**
   * Expected INPUT tokens for this run. The call site knows the size of what
   * it is sending; it must never know the model, so it supplies tokens and the
   * routing layer prices them against the tier it actually resolved.
   */
  readonly expectedInputTokens?: number;
  /**
   * The provider that will actually serve the run. REQUIRED for a meaningful
   * estimate: a tier alias alone resolves to Anthropic prices, so pricing by
   * alias would quote Anthropic rates for a GPT run and would never yield the
   * null that `cost_unpriced` depends on. Absent → treated as anthropic, which
   * is what mock/disabled runs use.
   */
  readonly provider?: AiCostProvider;
  /**
   * Output tokens the run is actually PERMITTED to emit (request/config cap).
   * The estimate prices the larger of this and the policy's expected size —
   * pricing only the smaller expectation would let a provider legitimately
   * generate its way past the ceiling.
   */
  readonly maxOutputTokens?: number;
  /** Language of the run (routing dimension — recorded on the decision;
   *  activates a policy's languageRouting preference when present). */
  readonly language?: string;
}

export type RouteBlockReason =
  | "cost_ceiling"
  | "cost_unpriced"
  | "needs_human_confirmation"
  /**
   * The data egress gate refused every provider (owner decision 2026-08-19,
   * AI DATA BOUNDARY). No vendor received a byte. Audit 2026-10-16 (AI-1):
   * before this value existed such a run was recorded with NO block reason,
   * so it counted toward the daily run budget and the per-organization cap,
   * and its pre-run estimate landed in the money ledger as spend for a model
   * that never ran. A refusal is now named as one.
   */
  | "egress_refused"
  /**
   * The platform-wide monthly euro cap (runtime/monthly-cost-cap.ts) refused
   * the run before dispatch. Named as a block so the ledger row lands as
   * `rejected` and never sums into the very spend the cap measures.
   */
  | "monthly_cost_cap"
  /**
   * The global daily run budget (AI_DAILY_RUN_BUDGET) or the per-organization
   * daily cap (runtime/org-run-cap.ts) refused the run before dispatch. Named
   * for the same reason: the ledger row lands as `rejected`, so a refusal is
   * neither counted as a run nor summed into the month's spend.
   */
  | "daily_run_budget"
  | "org_daily_run_cap"
  /**
   * The person's own monthly AI allowance (OI-197,
   * lib/billing/person-ai-allowance-core.ts) refused the run before dispatch.
   * Same reason as above: the ledger row lands as `rejected`.
   */
  | "person_monthly_allowance";

export interface TaskRouteDecision {
  readonly taskType: AiTaskType;
  readonly tier: AiModelTier;
  /** Model ALIAS for the tier (null for deterministic — no LLM call). */
  readonly modelAlias: AiModelAlias | null;
  /** Honest, human-readable reason for this exact route. */
  readonly reason: string;
  readonly escalated: boolean;
  readonly fallbackApplied: boolean;
  readonly secondModelReview: boolean;
  /** Language considered while routing (honest null when none supplied). */
  readonly languageConsidered: string | null;
  /** Task-policy preferred provider (e.g. "deepl") — tried first when
   *  configured; the LLM tier stays the fallback. Null = no preference. */
  readonly preferredProvider: "deepl" | null;
  /**
   * The pre-run estimate the ceiling was judged on, in USD. `null` when it
   * could not be computed (unpriced model). Carried on the decision so the
   * `ai_runs` audit row records the number that was actually enforced instead
   * of losing it to the reason string.
   */
  readonly estimatedCostUsd?: number | null;
  /** Set → the run must NOT proceed (cost ceiling / missing human gate). */
  readonly blocked?: RouteBlockReason;
}

/** LLM tier ladder for one-step escalation (deterministic is not on it). */
const LLM_LADDER: readonly AiModelTier[] = [
  "low_cost",
  "standard",
  "advanced",
  "high_risk_verified",
];

function oneTierUp(tier: AiModelTier): AiModelTier {
  const i = LLM_LADDER.indexOf(tier);
  if (i < 0) return tier; // deterministic never climbs onto the LLM ladder
  return LLM_LADDER[Math.min(i + 1, LLM_LADDER.length - 1)];
}

function tierRank(tier: AiModelTier): number {
  return LLM_LADDER.indexOf(tier);
}

/**
 * Resolve a route for an explicit policy. Exported so the (currently unused)
 * high-risk block path is testable with a synthetic high-risk policy —
 * no fake high-risk task is added to TASK_POLICIES just to exercise it.
 */
export function resolveRouteForPolicy(
  policy: AiTaskPolicy,
  ctx: AiTaskRouteContext,
): TaskRouteDecision {
  const languageConsidered = ctx.language ?? null;
  const preferredProvider = policy.languageRouting?.preferredProvider ?? null;

  // Deterministic-first: computed by the pure workforce models, never an LLM.
  if (policy.preferredTier === "deterministic") {
    return {
      taskType: policy.taskType,
      tier: "deterministic",
      modelAlias: null,
      reason:
        "deterministic-model task — computed by the pure workforce models, no LLM call",
      escalated: false,
      fallbackApplied: false,
      secondModelReview: false,
      languageConsidered,
      preferredProvider: null, // no provider at all — computed, not served
    };
  }

  let tier: AiModelTier = policy.preferredTier;
  let escalated = false;
  let fallbackApplied = false;
  let reason = `preferred tier "${tier}" for ${policy.taskType} (attempt ${ctx.attempt})`;

  if (ctx.previousProviderFailure) {
    // Provider failure → fallback tier. Never silent: fallbackApplied + reason.
    const from = tier;
    tier = policy.fallbackTier;
    fallbackApplied = true;
    reason =
      tierRank(tier) < tierRank(from)
        ? `provider failure — fell back from "${from}" to lower tier "${tier}" (quality downgrade surfaced, not silent)`
        : `provider failure — retrying on fallback tier "${tier}"`;
  } else if (
    ctx.previousFailure !== undefined &&
    policy.escalationConditions.includes(ctx.previousFailure)
  ) {
    // Escalate exactly ONE tier, only on a condition the policy lists.
    const from = tier;
    tier = oneTierUp(tier);
    escalated = tier !== from;
    reason = escalated
      ? `escalated one tier "${from}" → "${tier}" after "${ctx.previousFailure}" (attempt ${ctx.attempt})`
      : `already at the top LLM tier "${tier}" — cannot escalate further`;
  } else if (ctx.previousFailure !== undefined) {
    reason = `previous failure "${ctx.previousFailure}" is not an escalation condition for ${policy.taskType} — staying on "${tier}"`;
  }

  const secondModelReview =
    policy.secondModelReview || tier === "high_risk_verified";

  /* ── Cost ceiling — evaluated on the tier that will ACTUALLY run ──────────
   *
   * This check used to sit above, against `policy.preferredTier`, and only
   * fired when a caller had passed `estimatedCostUsd` by hand. Two defects
   * followed, and both are closed here:
   *
   *   1. NOTHING EVER PASSED IT. No production call site supplied an estimate
   *      and the pricing module had no pre-run estimator at all, so every
   *      `maxEstimatedCostUsd` in TASK_POLICIES was decorative — the ceiling
   *      could not fire for any provider, Anthropic included.
   *   2. IT PRICED THE WRONG TIER. Escalation happens BELOW the old position,
   *      so a run could be cleared at the preferred tier and then execute one
   *      tier up — past the budget it had just been checked against.
   *
   * The estimate is derived here rather than at the call site because pricing
   * needs the MODEL and call sites must never know the model (guard:
   * ai-task-routing). The caller supplies token SIZE; the router prices it.
   */
  let modelAliasForTier = TIER_MODEL_ALIAS[tier];
  const costProvider: AiCostProvider = ctx.provider ?? "anthropic";

  /* Price the CONCRETE model that will run, never the tier alias.
   *
   * The alias table is Anthropic's, so pricing `sonnet` while OpenAI serves the
   * run would quote the wrong vendor's rates AND would always resolve — making
   * `cost_unpriced` unreachable for exactly the unpriced providers it exists to
   * stop. Resolving alias → provider model id first is what makes both the
   * ceiling and the unpriced block mean anything.
   *
   * Output is priced at the LARGER of the policy's expected size and what the
   * run is actually permitted to emit: a provider allowed 2,000 tokens can
   * spend its way past a ceiling that only priced 600.
   */
  const outputBound = Math.max(
    policy.expectedOutputTokens,
    ctx.maxOutputTokens ?? 0,
  );
  const admittedEstimate = (provider: AiModelProvider, alias: AiModelAlias, input: number): number | null => {
    const id = modelIdForAlias(alias, provider);
    if (!ctx.provider) return estimateCostUsd(id, input, outputBound); // offline pricing simulation
    const entry = registryEntryForModel(id);
    return entry && entry.provider === costProvider && withinTokenRates(entry)
      ? estimateCostUsd(id, input, outputBound)
      : null;
  };
  const estimateForAlias = (alias: AiModelAlias | null): number | null | undefined =>
    ctx.expectedInputTokens === undefined || alias === null
      ? undefined
      : costProvider === "local"
        ? // Self-hosted: the operator already paid for the hardware. Free by
          // construction — never blocked on an irrelevant vendor price.
          0
        : costProvider === "deepl"
          ? // Character-billed. A token price would be a category error, so it
            // is honestly unpriceable here rather than wrong.
            null
          : admittedEstimate(costProvider, alias, ctx.expectedInputTokens);
  let derivedEstimate = estimateForAlias(modelAliasForTier);

  /* The preferred tier's model carries no reviewed price FOR THIS PROVIDER,
   * but the policy's own fallback tier does → run on the fallback tier,
   * surfaced (fallbackApplied + reason), instead of refusing every run.
   *
   * Observed 2026-10-13..15 (#2407): with Gemini serving, `extract_cv` and
   * `structure_future_work` prefer "standard" → gemini-2.5-flash, which is
   * registered `enabled: false` with no reviewed price, so 19 of 60 runs in
   * 7 days were blocked `cost_unpriced` before any call — while the enabled,
   * priced gemini-3.5-flash-lite sat on the policy's declared fallback tier.
   *
   * Only the first route of a run moves (no escalation, no provider-failure
   * retry): an escalation that lands on an unpriced tier must not quietly
   * climb back down onto the model that just failed. The fallback's estimate
   * is the one the ceiling below is judged on; if the fallback is unpriced
   * too, the run is blocked exactly as before. */
  if (
    ctx.estimatedCostUsd === undefined &&
    derivedEstimate === null &&
    !escalated &&
    !fallbackApplied &&
    policy.fallbackTier !== tier
  ) {
    const fallbackAlias = TIER_MODEL_ALIAS[policy.fallbackTier];
    const fallbackEstimate = estimateForAlias(fallbackAlias);
    if (typeof fallbackEstimate === "number") {
      reason = `preferred tier "${tier}" has no owner-reviewed price within the rate limit on provider "${costProvider}" — fell back to priced tier "${policy.fallbackTier}" (quality downgrade surfaced, not silent)`;
      tier = policy.fallbackTier;
      modelAliasForTier = fallbackAlias;
      derivedEstimate = fallbackEstimate;
      fallbackApplied = true;
    }
  }
  const estimate = ctx.estimatedCostUsd ?? derivedEstimate;

  // An unpriced model makes the ceiling UNCHECKABLE. A budget that cannot be
  // evaluated is not a budget, so this blocks rather than proceeding into
  // unbounded spend — the same honesty as the human-confirmation seam below.
  // Fix by adding an owner-reviewed price to model-pricing.ts, never by
  // dropping the ceiling.
  if (
    ctx.estimatedCostUsd === undefined &&
    ctx.expectedInputTokens !== undefined &&
    derivedEstimate === null
  ) {
    return {
      taskType: policy.taskType,
      tier,
      modelAlias: modelAliasForTier,
      reason: `${reason}; provider "${costProvider}" model "${modelAliasForTier}" carries no owner-reviewed price within the rate limit, so the ${policy.maxEstimatedCostUsd.toFixed(4)} USD ceiling for ${policy.taskType} cannot be evaluated — run blocked`,
      escalated,
      fallbackApplied,
      secondModelReview,
      languageConsidered,
      estimatedCostUsd: null,
      preferredProvider: null, // blocked — no provider may run
      blocked: "cost_unpriced",
    };
  }

  // Over budget NEVER silently proceeds.
  if (
    estimate !== undefined &&
    estimate !== null &&
    estimate > policy.maxEstimatedCostUsd
  ) {
    return {
      taskType: policy.taskType,
      tier,
      modelAlias: modelAliasForTier,
      reason: `estimated cost ${estimate.toFixed(4)} USD on tier "${tier}" (provider "${costProvider}") exceeds the ${policy.maxEstimatedCostUsd.toFixed(4)} USD ceiling for ${policy.taskType} — run blocked`,
      escalated,
      fallbackApplied,
      secondModelReview,
      languageConsidered,
      estimatedCostUsd: estimate ?? null,
      preferredProvider: null, // blocked — no provider may run
      blocked: "cost_ceiling",
    };
  }

  // The high_risk_verified tier needs a pre-run human confirmation flow that
  // does not exist yet → honest block, never a fake approval.
  if (tier === "high_risk_verified") {
    return {
      taskType: policy.taskType,
      tier,
      modelAlias: TIER_MODEL_ALIAS[tier],
      reason: `${reason}; tier "high_risk_verified" requires a human confirmation flow that is not implemented — run blocked`,
      escalated,
      fallbackApplied,
      secondModelReview,
      languageConsidered,
      preferredProvider: null, // blocked — no provider may run
      blocked: "needs_human_confirmation",
    };
  }

  if (preferredProvider) {
    reason += `; language ${languageConsidered ? `"${languageConsidered}" ` : ""}routing prefers provider "${preferredProvider}" when configured (LLM tier stays the fallback)`;
  }

  return {
    taskType: policy.taskType,
    tier,
    modelAlias: TIER_MODEL_ALIAS[tier],
    reason,
    escalated,
    fallbackApplied,
    secondModelReview,
    languageConsidered,
    // The number the ceiling was judged on, so `ai_runs` records the estimate
    // that was actually enforced rather than a null beside a reason string.
    estimatedCostUsd: estimate ?? null,
    preferredProvider,
  };
}

export function resolveTaskRoute(
  taskType: AiTaskType,
  ctx: AiTaskRouteContext,
): TaskRouteDecision {
  return resolveRouteForPolicy(TASK_POLICIES[taskType], ctx);
}

// ── Daily run budget (previously declared but unenforced) ──────────────────

export type RunBudgetAssessment = "ok" | "budget_exceeded";

/**
 * Pure daily-run-budget check against the clamped cfg.dailyRunBudget.
 * The persisted counter comes from the ai_runs table (runtime/audit-store.ts
 * countAiRunsTodayBestEffort — used by run-agent-server for live runs). When
 * the count is unavailable (table not applied / query failed) the budget is
 * enforced only for caller-supplied counts; nothing fakes a counter.
 */
export function assessRunBudget(
  countToday: number,
  cfg: AiRuntimeConfig,
): RunBudgetAssessment {
  return countToday >= cfg.dailyRunBudget ? "budget_exceeded" : "ok";
}

// ── Audit record (pure builder — persistence is an owner-gated follow-up) ──

export type SchemaValidationState = "passed" | "failed" | "skipped";
export type HumanReviewState = "not_required" | "pending" | "approved" | "rejected";

export interface AiRoutingRunOutcome {
  /** Which adapter actually served the run ("mock"/"anthropic"/"disabled"/"none"). */
  readonly providerAdapter: string;
  readonly schemaValidation: SchemaValidationState;
  /** Envelope coarse confidence ("low"/"medium"/"high") or honest null. */
  readonly confidence: string | null;
  /** Honest null — no pricing table is wired; never a fabricated figure. */
  readonly actualCostUsd: number | null;
  readonly latencyMs: number | null;
  readonly usage: {
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
  } | null;
  readonly humanReviewState: HumanReviewState;
  /** Field NAMES / categories sent — NEVER field values (no PII in audit). */
  readonly dataCategoriesSent: readonly string[];
  readonly estimatedCostUsd?: number | null;
  /**
   * Why the VENDOR call failed, when one was made and did not succeed.
   *
   * This field exists because of a real production incident, and the incident
   * is the argument for it. The first live vendor integration failed on its
   * first real call, and the row it wrote said the route had succeeded:
   * `provider gemini`, a concrete `model_id`, `latency_ms 110`,
   * `blocked_reason null`, `route_reason` reporting a clean route. The adapter
   * knew exactly what happened — it had built the string `gemini http <status>`
   * — and every layer above it dropped that string on the floor. The operator
   * was left with a screen saying the service was unavailable and a telemetry
   * row saying nothing was wrong.
   *
   * A route that reached a vendor and came back empty is not the same event as
   * a route that resolved cleanly, and `ai_runs` has to be able to tell them
   * apart or it cannot be used to diagnose the thing it exists to measure.
   *
   * BOUNDED AND SECRET-FREE BY CONSTRUCTION. Only ADAPTER-level failures reach
   * here — `gemini http 404`, `anthropic http 401`, a timeout, an unsupported
   * route. Schema-rejection details are deliberately NOT carried: those echo
   * model output, and audit records never carry content.
   */
  readonly providerFailure?: string | null;
  // ── AI Router v1 additions (all optional → honest nulls on the record) ────
  /** Concrete model id the run was dispatched with (null when no LLM ran). */
  readonly modelId?: string | null;
  /** Prompt-registry version of the agent entry (audit). */
  readonly promptVersion?: string | null;
  /** Caller-supplied input-source LABEL (e.g. "cv_upload") — never content. */
  readonly inputSource?: string | null;
  /** Bounded excerpt of the schema-VALIDATED output (accepted subset). */
  readonly outputExcerpt?: string | null;
  /** Honest reason when a mid-run fallback was applied (e.g. latency_timeout). */
  readonly fallbackReason?: string | null;
}

export interface AiRoutingAuditRecord {
  readonly taskType: AiTaskType;
  readonly selectedTier: AiModelTier;
  readonly providerAdapter: string;
  readonly modelAlias: AiModelAlias | null;
  readonly reason: string;
  readonly fallback: boolean;
  readonly escalation: boolean;
  readonly blocked: RouteBlockReason | null;
  /**
   * Set when a vendor WAS reached and did not answer. Structural, not just
   * folded into `reason`, because a consumer has to be able to branch on it —
   * and one already has to: the money ledger derived its `status` from
   * `blocked` alone, so a run that reached Gemini and got a 404 was written to
   * `usage_cost_events` as `status: "success"` carrying a pre-run estimate.
   * At month end that is spend that never happened, attached to a delivery
   * that never happened.
   *
   * `blocked` and this are different events and must stay distinguishable:
   * BLOCKED means the router refused to dispatch (cost ceiling, unpriced
   * model, missing human gate); this means it dispatched and the vendor
   * refused.
   */
  readonly providerFailure: string | null;
  readonly secondModelReview: boolean;
  readonly estimatedCostUsd: number | null;
  readonly actualCostUsd: number | null;
  readonly latencyMs: number | null;
  readonly usage: {
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
  } | null;
  readonly schemaValidation: SchemaValidationState;
  readonly confidence: string | null;
  readonly humanReviewState: HumanReviewState;
  readonly dataCategoriesSent: readonly string[];
  // ── AI Router v1 additions ─────────────────────────────────────────────────
  readonly modelId: string | null;
  readonly promptVersion: string | null;
  readonly inputSource: string | null;
  /** Bounded (≤ {@link AI_RUN_OUTPUT_EXCERPT_MAX} chars) validated-output excerpt. */
  readonly outputExcerpt: string | null;
  readonly fallbackReason: string | null;
  readonly languageConsidered: string | null;
  readonly preferredProvider: "deepl" | null;
}

/** Hard bound for the persisted output excerpt (mirrors the ai_runs CHECK). */
export const AI_RUN_OUTPUT_EXCERPT_MAX = 4000;

export function buildRoutingAuditRecord(
  decision: TaskRouteDecision,
  outcome: AiRoutingRunOutcome,
): AiRoutingAuditRecord {
  return {
    taskType: decision.taskType,
    selectedTier: decision.tier,
    providerAdapter: outcome.providerAdapter,
    modelAlias: decision.modelAlias,
    // The route's own reasoning, plus — when a vendor was reached and did not
    // answer — WHY it did not. `route_reason` is the widest text column on the
    // row (600 chars, sliced by the writer), and the alternative was a schema
    // change to record a fact the runtime already had in hand. A failure that
    // is not a BLOCK has nowhere else to land: `blocked_reason` is a closed
    // three-member vocabulary and `fallback_reason` describes a retry that did
    // happen, not a call that failed.
    reason: outcome.providerFailure
      ? `${decision.reason} — vendor call failed: ${outcome.providerFailure.slice(0, 400)}`
      : decision.reason,
    fallback: decision.fallbackApplied,
    escalation: decision.escalated,
    blocked: decision.blocked ?? null,
    providerFailure: outcome.providerFailure ?? null,
    secondModelReview: decision.secondModelReview,
    estimatedCostUsd: outcome.estimatedCostUsd ?? null,
    actualCostUsd: outcome.actualCostUsd,
    latencyMs: outcome.latencyMs,
    usage: outcome.usage,
    schemaValidation: outcome.schemaValidation,
    confidence: outcome.confidence,
    humanReviewState: outcome.humanReviewState,
    dataCategoriesSent: [...outcome.dataCategoriesSent],
    modelId: outcome.modelId ?? null,
    promptVersion: outcome.promptVersion ?? null,
    inputSource: outcome.inputSource ?? null,
    outputExcerpt:
      typeof outcome.outputExcerpt === "string"
        ? outcome.outputExcerpt.slice(0, AI_RUN_OUTPUT_EXCERPT_MAX)
        : null,
    fallbackReason: outcome.fallbackReason ?? null,
    languageConsidered: decision.languageConsidered,
    preferredProvider: decision.preferredProvider,
  };
}
