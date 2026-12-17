import "server-only";

import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  type DeclaredContextItem,
  type ReviewDecision,
} from "@/lib/invitations/model";
import { detectNeedProfession } from "@/lib/market/need-skills";
import { DECLARED_TRADE_HINTS, PROFESSION_HINTS_LT } from "@/lib/structuring/keywords";
import { cleanClaimLabel, normalizeClaimLabel } from "@/lib/profile/skill-claim-extractor";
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
 *   accepted / corrected → written ONCE through the canonical writers, then
 *                          stamped applied (`mark_referral_context_applied_v1`):
 *     trade     CORRECTED: the person's own words (`addOwnProfession`), or
 *               the registry trade they picked from the chips — never read
 *               by the lexicon. CONFIRMED: the trades shown in the row
 *               before confirming. Both through
 *               the ONE profession path (`addWorkerDirection` /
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
 * "Done" is "applied", not a clock: a confirmed line that was never applied
 * (recorded before P2, or the write failed) and whose effect the profile
 * lacks is offered again — never applied on the person's behalf. An applied
 * line the person later removes from the profile is not offered again.
 */

/** What the person's profile already holds, read in their own session. */
export type ProfileSnapshot = {
  readonly professionSlugs: ReadonlySet<string>;
  /** `selfDeclaredProfessionKey` of each own-words row. */
  readonly ownProfessionKeys: ReadonlySet<string>;
  readonly hasPrimary: boolean;
  readonly languages: ReadonlySet<string>;
  /** `normalizeClaimLabel` of each stored skill claim's label. */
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
  /** The read/stamp functions are not in the database yet: the decision is
   *  recorded, nothing is written, and it is not shown as a profile error. */
  | "not_written_needs_migration"
  | "failed";

const REGISTRY = new Set<string>(PROFESSION_SLUGS);

/** Answers a form field gives when it has no trade in it. */
const NOT_A_TRADE = new Set([
  "yes", "no", "on", "off", "other", "none", "n/a", "na", "-",
  "taip", "ne", "да", "нет", "другое",
]);
const MAX_TRADE_WORDS = 8;
const MAX_TRADE_CHARS = 80;

/** Whether declared words are an answer with content at all (not "Yes",
 *  "On", a dash), within a skill phrase's length. Pure. */
export function isAnswerWords(words: string): boolean {
  const w = words.trim();
  return w.length >= 2 && w.length <= 120 && !NOT_A_TRADE.has(w.toLowerCase());
}

/** Whether declared words can stand as a trade name (not an answer like
 *  "Yes", not a whole sentence). Pure. */
export function isTradeWords(words: string): boolean {
  const w = words.trim();
  if (w.length < 2 || w.length > MAX_TRADE_CHARS) return false;
  if (NOT_A_TRADE.has(w.toLowerCase())) return false;
  return w.split(/\s+/).length <= MAX_TRADE_WORDS;
}

/** The canonical lexicon plus its declared-trade-field rows. */
const DECLARED_ROWS = [...PROFESSION_HINTS_LT, ...DECLARED_TRADE_HINTS];
/** Clause separators of a list of trades ("A, B", "A and B", "A / B", "A или B"). */
const CLAUSE = /\s*[,;/+&]\s*|\s+(?:and|or|ir|arba|и|или|und|oder|en|of|oraz|och|samt|et|ou)\s+/iu;
/** A line naming more trades than this is prose, not a list to store. */
const MAX_TRADES_PER_LINE = 5;

function registryTrade(text: string): string | null {
  const slug = detectNeedProfession(text, DECLARED_ROWS);
  return slug && REGISTRY.has(slug) ? slug : null;
}

/** EVERY registry trade a declared line names, in order (decision 0023: a
 *  line naming several trades must not be narrowed to one). Each clause is
 *  read whole; a clause whose words name two or more trades on their own
 *  ("Плотник арматурщик бетонщик") is read word by word. Pure. */
export function tradesNamedIn(text: string): string[] {
  const out: string[] = [];
  const add = (slug: string | null) => {
    if (slug && !out.includes(slug)) out.push(slug);
  };
  for (const clause of text.split(CLAUSE)) {
    const c = clause.trim();
    if (!c) continue;
    const byWord: string[] = [];
    for (const w of c.split(/\s+/)) {
      const slug = registryTrade(w);
      if (slug && !byWord.includes(slug)) byWord.push(slug);
    }
    if (byWord.length >= 2) byWord.forEach(add);
    else add(registryTrade(c) ?? byWord[0] ?? null);
  }
  return out.slice(0, MAX_TRADES_PER_LINE);
}

/** The trades the declared words name: registry slugs when the code is one
 *  or the lexicon reads them from the code or the words; otherwise the words
 *  themselves (unclassified); null when there is nothing storable. Pure. */
export function resolveDeclaredProfession(
  code: string | null,
  words: string,
): { readonly slugs: readonly string[] } | { readonly label: string } | null {
  // A canonical code still has its wording read: `{ id: "carpenter", raw:
  // "Carpenter and welder" }` names BOTH trades, and the line is done only
  // when every one of them is in the profile.
  const fromCode = code ? (REGISTRY.has(code) ? [code] : tradesNamedIn(code.replace(/_/g, " "))) : [];
  const slugs = [...new Set([...fromCode, ...tradesNamedIn(words)])].slice(0, MAX_TRADES_PER_LINE);
  if (slugs.length > 0) return { slugs };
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
  | { readonly kind: "profession"; readonly slugs: readonly string[] }
  | { readonly kind: "own_words"; readonly label: string }
  | { readonly kind: "skill"; readonly label: string }
  | { readonly kind: "language"; readonly lang: WorkerLanguageCode };

/** A registry trade the person PICKED (a chip, as in onboarding), or null. */
export function pickedRegistryTrade(slug: string | null | undefined): string | null {
  return typeof slug === "string" && REGISTRY.has(slug) ? slug : null;
}

/** The person's own corrected words as a trade, or null. Pure. Never read
 *  by the lexicon: a correction is the person's statement (decision 0023 —
 *  "Помощник сварщика" must not become `welder`). */
function ownCorrectedTrade(corrected: string): string | null {
  const label = normalizeSelfDeclaredProfession(corrected);
  return label && isTradeWords(label) ? label : null;
}

export function itemProfileEffect(
  item: DeclaredContextItem,
  correction?: string | null,
  pickedSlug?: string | null,
): ProfileEffect | null {
  const corrected = (correction ?? "").trim();
  const words = corrected || item.label;
  switch (item.group) {
    case "professions": {
      if (corrected) {
        // A CORRECTION is stored as the person's own words, unless they
        // picked a registry trade themselves.
        const slug = pickedRegistryTrade(pickedSlug);
        if (slug) return { kind: "profession", slugs: [slug] };
        const own = ownCorrectedTrade(corrected);
        return own ? { kind: "own_words", label: own } : null;
      }
      const r = resolveDeclaredProfession(item.code ?? null, item.label);
      if (!r) return null;
      return "slugs" in r ? { kind: "profession", slugs: r.slugs } : { kind: "own_words", label: r.label };
    }
    case "skills":
      // The same junk filter as a trade ("Yes", "On"), with room for a
      // skill's longer phrase.
      // The label as `saveProfileSkillClaims` stores it (its own
      // `cleanClaimLabel`: whitespace collapsed, 80 characters), so a long
      // confirmed skill is recognised in the profile once saved.
      return isAnswerWords(words) ? { kind: "skill", label: cleanClaimLabel(words) } : null;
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
      return effect.slugs.every((slug) => snap.professionSlugs.has(slug));
    case "own_words":
      return snap.ownProfessionKeys.has(selfDeclaredProfessionKey(effect.label));
    case "skill":
      return snap.skillClaimKeys.has(normalizeClaimLabel(effect.label));
    case "language":
      return snap.languages.has(effect.lang);
  }
}

/** The registry trades a plain CONFIRM of this item writes — shown in the
 *  row before the person confirms ("Welder assistant" → Welder). Empty when
 *  a confirm writes the words themselves or no trade. Pure. */
export function acceptedTrades(item: DeclaredContextItem): readonly string[] {
  if (item.group !== "professions") return [];
  const effect = itemProfileEffect(item);
  return effect?.kind === "profession" ? effect.slugs : [];
}

/**
 * Whether the person still has something to do on this item:
 *   no decision            → yes, unless its effect is already in the profile;
 *   accepted / corrected   → APPLIED (`applied_at`): no — a trade or skill the
 *                            person later removed stays removed;
 *                            never applied: yes when its effect is MISSING
 *                            from the profile (asked again, never applied for
 *                            them);
 *   rejected               → no.
 * Without a profile read (`snap` null) only undecided items count.
 */
export function itemNeedsReview(
  item: DeclaredContextItem,
  review: { decision: ReviewDecision; correction: string | null; applied?: boolean } | undefined,
  snap: ProfileSnapshot | null,
): boolean {
  const effect = itemProfileEffect(item, review?.decision === "corrected" ? review.correction : null);
  if (!review) return !(effect && snap && effectInProfile(effect, snap));
  if (review.decision === "rejected") return false;
  if (review.applied) return false;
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
    /** A registry trade the person picked for a corrected trade line. */
    readonly professionSlug?: string | null;
  },
): Promise<ReferralApplyOutcome> {
  if (input.decision === "rejected") return "not_written_rejected";
  const correction = input.decision === "corrected" ? (input.correction ?? null) : null;
  if (input.item.group === "sectors" || input.item.group === "destinations") {
    return "not_written_no_profile_field";
  }
  const effect = itemProfileEffect(input.item, correction, correction ? input.professionSlug : null);
  if (!effect) {
    return input.item.group === "languages" ? "not_written_unknown_language" : "not_written_invalid";
  }
  const level = parseWorkerLanguageLevel(input.languageLevel ?? "");
  if (effect.kind === "language" && !level) return "not_written_needs_level";
  if (effectInProfile(effect, snap)) return "already_in_profile";
  try {
    switch (effect.kind) {
      case "profession":
      {
        // Each named trade once; the first becomes the primary only when the
        // person has none.
        let primaryTaken = snap.hasPrimary;
        for (const slug of effect.slugs) {
          if (snap.professionSlugs.has(slug)) continue;
          if (!(await deps.addProfessionBySlug(slug, !primaryTaken))) return "failed";
          primaryTaken = true;
        }
        return "written";
      }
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
