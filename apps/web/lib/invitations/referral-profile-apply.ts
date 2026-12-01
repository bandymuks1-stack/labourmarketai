import "server-only";

import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  type DeclaredContextItem,
  type ReviewDecision,
} from "@/lib/invitations/model";
import { detectNeedProfession } from "@/lib/market/need-skills";
import { normalizeClaimLabel } from "@/lib/profile/skill-claim-extractor";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";
import {
  normalizeSelfDeclaredProfession,
  selfDeclaredProfessionKey,
} from "@/lib/worker/self-declared-profession";
import {
  parseWorkerLanguage,
  parseWorkerLanguageLevel,
  type WorkerLanguageCode,
  type WorkerLanguageLevel,
} from "@/lib/worker/worker-languages-model";

/**
 * A CONFIRMED DECLARED LINE → THE PROFILE (Nonstop referral P2, 2026-12-01).
 *
 * An approved partner declared trades, skills and languages about a person.
 * The person reviews each line (`review_referral_context_v1`); this module is
 * what that decision means for the profile:
 *
 *   rejected             → nothing is written (and nothing is removed).
 *   accepted / corrected → written ONCE through the canonical writers:
 *     trade     the ONE profession path (`addWorkerDirection` /
 *               `setPrimaryProfessionBySlug` / `addOwnProfession`). The words
 *               (partner code, raw text, correction, free-text line) are read
 *               by the EXISTING profession lexicon (`detectNeedProfession`
 *               over PROFESSION_HINTS_LT); a registry trade it names is
 *               stored as that trade. Only words the lexicon cannot name are
 *               kept as the person's own words — unclassified, never a guess.
 *     skill     `saveProfileSkillClaims` + `promoteConfirmedClaimsAction`.
 *     language  `save_worker_language_v1` with the level the person chose.
 *   sectors / destinations → the decision is recorded only.
 *
 * "Done" is read from the PROFILE, not from a clock: a confirmed line whose
 * effect is missing (recorded before P2, or the write could not happen) is
 * offered again — never applied on the person's behalf.
 */

/** What the person's profile already holds, read in their own session. */
export type ProfileSnapshot = {
  readonly professionSlugs: ReadonlySet<string>;
  /** `selfDeclaredProfessionKey` of each own-words row. */
  readonly ownProfessionKeys: ReadonlySet<string>;
  readonly hasPrimary: boolean;
  readonly languages: ReadonlySet<string>;
  /** `normalizeClaimLabel` of each skill claim. */
  readonly skillClaimKeys: ReadonlySet<string>;
};

export type ReferralProfileDeps = {
  readonly addProfessionBySlug: (slug: string, primary: boolean) => Promise<boolean>;
  readonly addOwnWords: (label: string) => Promise<"ok" | "duplicate" | "failed">;
  readonly saveSkillClaim: (label: string) => Promise<void>;
  readonly promoteSkill: (label: string) => Promise<void>;
  readonly saveLanguage: (lang: WorkerLanguageCode, level: WorkerLanguageLevel) => Promise<boolean>;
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

const REGISTRY = new Set<string>(PROFESSION_SLUGS);

/** Answers a form field gives when it has no trade in it. */
const NOT_A_TRADE = new Set([
  "yes", "no", "on", "off", "other", "none", "n/a", "na", "-",
  "taip", "ne", "да", "нет", "другое",
]);
const MAX_TRADE_WORDS = 8;
const MAX_TRADE_CHARS = 80;

/** Whether declared words can stand as a trade name (not an answer like
 *  "Yes", not a whole sentence). Pure. */
export function isTradeWords(words: string): boolean {
  const w = words.trim();
  if (w.length < 2 || w.length > MAX_TRADE_CHARS) return false;
  if (NOT_A_TRADE.has(w.toLowerCase())) return false;
  return w.split(/\s+/).length <= MAX_TRADE_WORDS;
}

/** The trade the declared words name: a registry slug when the code is one
 *  or the lexicon reads one from the code or the words; otherwise the words
 *  themselves (unclassified); null when there is nothing storable. Pure. */
export function resolveDeclaredProfession(
  code: string | null,
  words: string,
): { readonly slug: string } | { readonly label: string } | null {
  if (code && REGISTRY.has(code)) return { slug: code };
  const text = [code ? code.replace(/_/g, " ") : "", words].join(" ");
  const detected = detectNeedProfession(text);
  if (detected && REGISTRY.has(detected)) return { slug: detected };
  // A bare partner code the lexicon cannot name (`scaffolder`, `installer`,
  // `finishing_worker`) is kept as its words, unclassified — never the raw
  // code, and never `other`, which names nothing.
  if (code && words.trim() === code) {
    if (code === "other") return null;
    const spoken = code.replace(/_/g, " ");
    return { label: spoken.charAt(0).toUpperCase() + spoken.slice(1) };
  }
  const label = normalizeSelfDeclaredProfession(words);
  if (!label || !isTradeWords(label)) return null;
  return { label };
}

/** What a decided item would put on the profile. Pure. */
export type ProfileEffect =
  | { readonly kind: "profession"; readonly slug: string }
  | { readonly kind: "own_words"; readonly label: string }
  | { readonly kind: "skill"; readonly label: string }
  | { readonly kind: "language"; readonly lang: WorkerLanguageCode };

export function itemProfileEffect(
  item: DeclaredContextItem,
  correction?: string | null,
): ProfileEffect | null {
  const corrected = (correction ?? "").trim();
  const words = corrected || item.label;
  const code = corrected ? null : (item.code ?? null);
  switch (item.group) {
    case "professions": {
      const r = resolveDeclaredProfession(code, words);
      if (!r) return null;
      return "slug" in r ? { kind: "profession", slug: r.slug } : { kind: "own_words", label: r.label };
    }
    case "skills":
      return words.trim().length >= 2 ? { kind: "skill", label: words.trim() } : null;
    case "languages": {
      const lang = parseWorkerLanguage(declaredLanguageCode(words) ?? "");
      return lang ? { kind: "language", lang } : null;
    }
    default:
      return null;
  }
}

export function effectInProfile(effect: ProfileEffect, snap: ProfileSnapshot): boolean {
  switch (effect.kind) {
    case "profession":
      return snap.professionSlugs.has(effect.slug);
    case "own_words":
      return snap.ownProfessionKeys.has(selfDeclaredProfessionKey(effect.label));
    case "skill":
      return snap.skillClaimKeys.has(normalizeClaimLabel(effect.label));
    case "language":
      return snap.languages.has(effect.lang);
  }
}

/**
 * Whether the person still has something to do on this item:
 *   no decision            → yes, unless its effect is already in the profile;
 *   accepted / corrected   → yes when a profile line's effect is MISSING
 *                            (asked again, never applied for them);
 *   rejected               → no.
 * Without a profile read (`snap` null) only undecided items count.
 */
export function itemNeedsReview(
  item: DeclaredContextItem,
  review: { decision: ReviewDecision; correction: string | null } | undefined,
  snap: ProfileSnapshot | null,
): boolean {
  const effect = itemProfileEffect(item, review?.decision === "corrected" ? review.correction : null);
  if (!review) return !(effect && snap && effectInProfile(effect, snap));
  if (review.decision === "rejected") return false;
  if (!effect || !snap) return false;
  return !effectInProfile(effect, snap);
}

/** The stored declaration's item for this key, or null — the server never
 *  takes the label from the browser. */
export function findDeclaredItem(declared: unknown, itemKey: string): DeclaredContextItem | null {
  return declaredContextItems(declared).find((i) => i.key === itemKey) ?? null;
}

export function isProfessionItemKey(itemKey: string): boolean {
  return itemKey.startsWith("professions:") || itemKey.startsWith(`${WRITTEN_PROFESSION_KEY}:`);
}

/** Apply ONE recorded decision to the profile. Never throws. */
export async function applyReferralDecision(
  deps: ReferralProfileDeps,
  snap: ProfileSnapshot,
  input: {
    readonly item: DeclaredContextItem;
    readonly decision: ReviewDecision;
    readonly correction?: string | null;
    readonly languageLevel?: string | null;
  },
): Promise<ReferralApplyOutcome> {
  if (input.decision === "rejected") return "not_written_rejected";
  const correction = input.decision === "corrected" ? (input.correction ?? null) : null;
  if (input.item.group === "sectors" || input.item.group === "destinations") {
    return "not_written_no_profile_field";
  }
  const effect = itemProfileEffect(input.item, correction);
  if (!effect) {
    return input.item.group === "languages" ? "not_written_unknown_language" : "not_written_invalid";
  }
  const level = parseWorkerLanguageLevel(input.languageLevel ?? "");
  if (effect.kind === "language" && !level) return "not_written_needs_level";
  if (effectInProfile(effect, snap)) return "already_in_profile";
  try {
    switch (effect.kind) {
      case "profession":
        return (await deps.addProfessionBySlug(effect.slug, !snap.hasPrimary)) ? "written" : "failed";
      case "own_words": {
        const r = await deps.addOwnWords(effect.label);
        return r === "ok" ? "written" : r === "duplicate" ? "already_in_profile" : "failed";
      }
      case "skill":
        await deps.saveSkillClaim(effect.label);
        await deps.promoteSkill(effect.label);
        return "written";
      case "language":
        return (await deps.saveLanguage(effect.lang, level as WorkerLanguageLevel)) ? "written" : "failed";
    }
  } catch {
    return "failed";
  }
}
