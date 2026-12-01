import "server-only";

import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  type DeclaredContextItem,
  type ReviewDecision,
} from "@/lib/invitations/model";
import { normalizeSelfDeclaredProfession } from "@/lib/worker/self-declared-profession";
import {
  parseWorkerLanguage,
  parseWorkerLanguageLevel,
  type WorkerLanguageCode,
  type WorkerLanguageLevel,
} from "@/lib/worker/worker-languages-model";

/**
 * A CONFIRMED DECLARED LINE → THE PROFILE (Nonstop referral P2, 2026-12-01).
 *
 * An approved partner declared professions, skills and languages about a
 * person. The person reviews each line (`review_referral_context_v1`); this
 * module is what happens to a line AFTER that decision was recorded:
 *
 *   rejected            → nothing, ever.
 *   accepted / corrected → written ONCE into the canonical profile tables,
 *                          in the person's own session, through the writers
 *                          that already exist:
 *     profession  worker_professions — a registry profession when the code is
 *                 a `professions.slug` or has an alias row
 *                 (`profession_aliases`, migration 20261201090000), else the
 *                 words as declared or as corrected (the `label` form the
 *                 table already stores for a person's own words);
 *     skill       profile_skill_claims (the person's words) and, where the
 *                 shared lexicon maps them, the catalogued worker_skills row —
 *                 the SAME pair `saveProfileSkillClaims` +
 *                 `promoteConfirmedClaimsAction` write for any other
 *                 confirmed claim (self_declared, never verified);
 *     language    worker_languages through `save_worker_language_v1`, with
 *                 the level the person chose (a level is never invented).
 *   sectors / destinations → the decision is recorded; no profile table holds
 *                 them yet, so nothing is written.
 *
 * Nothing here decides FOR the person: the only input that leads to a write is
 * their own recorded accept or correction, and the line itself is read back
 * from the stored declaration on the server, never from the browser.
 */

/** The narrow client surface the writer uses — the real session client in
 *  production, a recording stub in tests. */
export interface ReferralProfileClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc(fn: string, args?: Record<string, unknown>): any;
}

export type ReferralProfileDeps = {
  readonly client: ReferralProfileClient;
  readonly workerId: string;
  /** `saveProfileSkillClaims` — the person's own words as a claim. */
  readonly saveSkillClaim: (label: string) => Promise<void>;
  /** `promoteConfirmedClaimsAction` — the catalogued worker_skills row. */
  readonly promoteSkill: (label: string) => Promise<void>;
};

export type ReferralApplyOutcome =
  | "written"
  | "already_in_profile"
  | "not_written_rejected"
  | "not_written_no_profile_field"
  | "not_written_needs_level"
  | "not_written_unknown_language"
  | "not_written_invalid"
  | "failed";

/** What a decision about one item means for the profile. Pure. */
export type ReferralProfilePlan =
  | { readonly kind: "none"; readonly outcome: ReferralApplyOutcome }
  | { readonly kind: "profession"; readonly code: string | null; readonly words: string }
  | { readonly kind: "skill"; readonly words: string }
  | { readonly kind: "language"; readonly lang: WorkerLanguageCode; readonly level: WorkerLanguageLevel };

export function planReferralProfileWrite(input: {
  readonly item: DeclaredContextItem;
  readonly decision: ReviewDecision;
  readonly correction?: string | null;
  readonly languageLevel?: string | null;
}): ReferralProfilePlan {
  const { item, decision } = input;
  if (decision === "rejected") return { kind: "none", outcome: "not_written_rejected" };
  const corrected = decision === "corrected" ? (input.correction ?? "").trim() : "";
  const words = corrected || item.label;
  switch (item.group) {
    case "professions": {
      const stored = normalizeSelfDeclaredProfession(words);
      if (!stored) return { kind: "none", outcome: "not_written_invalid" };
      // A correction is the person's own words; the partner's code no longer
      // describes what they confirmed.
      return { kind: "profession", code: corrected ? null : (item.code ?? null), words: stored };
    }
    case "skills": {
      const w = words.trim();
      if (w.length < 2) return { kind: "none", outcome: "not_written_invalid" };
      return { kind: "skill", words: w };
    }
    case "languages": {
      const lang = parseWorkerLanguage(declaredLanguageCode(words) ?? "");
      if (!lang) return { kind: "none", outcome: "not_written_unknown_language" };
      const level = parseWorkerLanguageLevel(input.languageLevel ?? "");
      if (!level) return { kind: "none", outcome: "not_written_needs_level" };
      return { kind: "language", lang, level };
    }
    default:
      return { kind: "none", outcome: "not_written_no_profile_field" };
  }
}

/** The stored declaration's item for this key, or null — the server never
 *  takes the label from the browser. */
export function findDeclaredItem(declared: unknown, itemKey: string): DeclaredContextItem | null {
  return declaredContextItems(declared).find((i) => i.key === itemKey) ?? null;
}

/** Whether a key belongs to a declared trade (array entry or free-text line). */
export function isProfessionItemKey(itemKey: string): boolean {
  return itemKey.startsWith("professions:") || itemKey.startsWith(`${WRITTEN_PROFESSION_KEY}:`);
}

type ResolvedProfession = {
  readonly professionId: string | null;
  readonly escoOccupationId: string | null;
  readonly label: string | null;
};

/** A partner code → the registry: the slug itself, else the partner's alias
 *  row. Null when neither knows it (the caller keeps the words). */
export async function resolvePartnerProfessionCode(
  client: ReferralProfileClient,
  sourceSlug: string | null,
  code: string,
): Promise<ResolvedProfession | null> {
  if (!/^[a-z0-9_]{2,80}$/.test(code)) return null;
  const direct = await client.from("professions").select("id").eq("slug", code).eq("is_active", true).maybeSingle();
  const directId = (direct?.data as { id?: unknown } | null)?.id;
  if (typeof directId === "string") return { professionId: directId, escoOccupationId: null, label: null };
  if (!sourceSlug) return null;
  const alias = await client
    .from("profession_aliases")
    .select("profession_id, esco_occupation_id, label")
    .eq("source_slug", sourceSlug)
    .eq("alias", code)
    .maybeSingle();
  if (alias?.error) return null; // table absent before the migration → words
  const row = alias?.data as
    | { profession_id?: unknown; esco_occupation_id?: unknown; label?: unknown }
    | null;
  if (!row) return null;
  const professionId = typeof row.profession_id === "string" ? row.profession_id : null;
  const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : null;
  if (!professionId && !label) return null;
  return {
    professionId,
    escoOccupationId: typeof row.esco_occupation_id === "string" ? row.esco_occupation_id : null,
    label,
  };
}

async function writeProfession(
  deps: ReferralProfileDeps,
  sourceSlug: string | null,
  plan: Extract<ReferralProfilePlan, { kind: "profession" }>,
): Promise<ReferralApplyOutcome> {
  const { client, workerId } = deps;
  const resolved = plan.code ? await resolvePartnerProfessionCode(client, sourceSlug, plan.code) : null;
  // `other` and every unmapped code keep the person's words, exactly as the
  // partner sent them (`raw`) — never the bare code.
  const unmappedWords = plan.code && !resolved && plan.words === plan.code ? null : plan.words;

  const existing = await client
    .from("worker_professions")
    .select("id, profession_id, normalized_label, is_primary")
    .eq("worker_id", workerId);
  const rows = ((existing?.data ?? []) as {
    profession_id?: string | null;
    normalized_label?: string | null;
    is_primary?: boolean | null;
  }[]);
  const hasPrimary = rows.some((r) => r.is_primary === true);

  let insert: Record<string, unknown>;
  if (resolved?.professionId) {
    if (rows.some((r) => r.profession_id === resolved.professionId)) return "already_in_profile";
    insert = {
      worker_id: workerId,
      profession_id: resolved.professionId,
      is_primary: !hasPrimary,
      ...(resolved.escoOccupationId ? { esco_occupation_id: resolved.escoOccupationId } : {}),
    };
  } else {
    const words = resolved?.label ?? unmappedWords;
    if (!words) return "not_written_invalid";
    if (rows.some((r) => (r.normalized_label ?? "") === words.trim().toLowerCase())) return "already_in_profile";
    insert = {
      worker_id: workerId,
      label: words,
      // The partner's alias words are English; a person's own words carry no
      // language we could state (SEP-7: unknown stays unknown).
      ...(resolved?.label ? { original_language: "en" } : {}),
      ...(resolved?.escoOccupationId ? { esco_occupation_id: resolved.escoOccupationId } : {}),
      // A label-only row never takes the primary: the registry primary is
      // what matching reads first (single-primary invariant unchanged).
      is_primary: false,
    };
  }
  const res = await client.from("worker_professions").insert(insert);
  if (res?.error) return res.error.code === "23505" ? "already_in_profile" : "failed";
  return "written";
}

/** Apply ONE recorded decision to the profile. Never throws. */
export async function applyReferralDecision(
  deps: ReferralProfileDeps,
  input: {
    readonly sourceSlug: string | null;
    readonly item: DeclaredContextItem;
    readonly decision: ReviewDecision;
    readonly correction?: string | null;
    readonly languageLevel?: string | null;
  },
): Promise<ReferralApplyOutcome> {
  const plan = planReferralProfileWrite(input);
  try {
    switch (plan.kind) {
      case "none":
        return plan.outcome;
      case "profession":
        return await writeProfession(deps, input.sourceSlug, plan);
      case "skill":
        await deps.saveSkillClaim(plan.words);
        await deps.promoteSkill(plan.words);
        return "written";
      case "language": {
        const res = await deps.client.rpc("save_worker_language_v1", { p_lang: plan.lang, p_level: plan.level });
        return res?.error ? "failed" : "written";
      }
    }
  } catch {
    return "failed";
  }
}
