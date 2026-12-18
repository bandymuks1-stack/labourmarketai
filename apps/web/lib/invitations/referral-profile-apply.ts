import "server-only";

import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import { splitResidence } from "@/lib/invitations/external-referral-contract";
import { resolveCountryCode } from "@/lib/location/country-model";
import { WORK_CARD_PARTIAL_STAMP_AVAILABLE } from "@/lib/worker/work-card-state";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  type DeclaredContextItem,
  type ReviewDecision,
  type ReviewResult,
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
  isSpokenLanguage,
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
 *     residence the country → `workers.current_location_country`, and
 *     countries to work in → `workers.preferred_countries` (added to the
 *               list, never replacing it), both through the work card's
 *               ONE writer (`saveWorkerCardCore` / `save_worker_card`).
 *   sectors, work status, the city and years of experience → the decision is
 *   recorded only: the profile has no field for a sector, a work status or a
 *   city, and experience is the ONE derived history (decision 0025 —
 *   `workers.experience_years` is written by nothing).
 *
 * NEVER OVERWRITTEN (owner 2026-12-02): a residence country the profile
 * already holds stays, whatever the partner declared; a country list is only
 * added to, every stored entry kept as stored (also one that no longer
 * resolves). Such a line is recorded and settled (`not_written_profile_kept`).
 *
 * THE WORK CARD (owner decision on #3903, variant 1): the review's save is a
 * PARTIAL confirmation, so it never stamps `work_card_confirmed_at`, and it
 * is refused when the card changed since it was read (`expectedUpdatedAt`;
 * the action re-reads once). Both need the RED migration 20261202160000:
 * until `WORK_CARD_PARTIAL_STAMP_AVAILABLE`, residence and destination lines
 * are recorded and NOT written (`not_written_needs_migration`), and offered
 * again once it is on.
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
  /** `workers.current_location_country`, or null when unset. */
  readonly locationCountry: string | null;
  /** `workers.preferred_countries`, exactly as stored (never normalized). */
  readonly preferredCountries: readonly string[];
  /** `workers.updated_at` as read — the concurrency check of a card save. */
  readonly workerUpdatedAt: string | null;
};

export type ReferralProfileDeps = {
  readonly addProfessionBySlug: (slug: string, primary: boolean) => Promise<boolean>;
  readonly addOwnWords: (label: string) => Promise<"ok" | "duplicate" | "failed">;
  readonly saveSkillClaim: (label: string) => Promise<void>;
  readonly promoteSkill: (label: string) => Promise<void>;
  readonly saveLanguage: (lang: WorkerLanguageCode, level: WorkerLanguageLevel) => Promise<boolean>;
  /** The work card's one writer, as a PARTIAL save (no confirmation stamp)
   *  checked against the row as read; an omitted field keeps its value. */
  readonly saveWorkCard: (input: {
    readonly locationCountry?: string;
    readonly preferredCountriesVerbatim?: readonly string[];
    readonly expectedUpdatedAt: string | null;
  }) => Promise<"ok" | "stale" | "failed">;
};

export type ReferralApplyOutcome =
  | "written"
  | "already_in_profile"
  | "not_written_rejected"
  | "not_written_no_profile_field"
  | "not_written_needs_level"
  | "not_written_unknown_language"
  | "not_written_invalid"
  /** The profile already holds its own value (a residence country, a full
   *  country list): never overwritten, the decision is recorded. */
  | "not_written_profile_kept"
  /** The database cannot take this write yet (the read/stamp functions, a
   *  language outside the 12, the card's partial save): the decision is
   *  recorded, nothing is written, and it is not shown as a profile error. */
  | "not_written_needs_migration"
  /** The card changed between the read and the save (also after one
   *  re-read): nothing written, the line stays open. */
  | "not_written_profile_changed"
  | "failed";

const REGISTRY = new Set<string>(PROFESSION_SLUGS);

/** The bound `normalizeCountryList` keeps on `workers.preferred_countries`. */
export const MAX_PREFERRED_COUNTRIES = 12;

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
  | { readonly kind: "language"; readonly lang: WorkerLanguageCode }
  | { readonly kind: "residence_country"; readonly country: string }
  | { readonly kind: "preferred_country"; readonly country: string };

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

/** Whether a residence / destination line can reach the work card. */
function workCardLine(item: DeclaredContextItem): boolean {
  return item.group === "residence" || item.group === "destinations";
}

export function itemProfileEffect(
  item: DeclaredContextItem,
  correction?: string | null,
  pickedSlug?: string | null,
  workCardWritable: boolean = WORK_CARD_PARTIAL_STAMP_AVAILABLE,
): ProfileEffect | null {
  if (workCardLine(item) && !workCardWritable) return null;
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
    case "residence": {
      // A correction is read like the partner's field ("City, Country");
      // only its country has a profile field.
      const country = corrected ? splitResidence(corrected).country : resolveCountryCode(item.code ?? "");
      return country ? { kind: "residence_country", country } : null;
    }
    case "destinations": {
      const country = resolveCountryCode(words);
      return country ? { kind: "preferred_country", country } : null;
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
    case "residence_country":
      return snap.locationCountry === effect.country;
    case "preferred_country":
      return snap.preferredCountries.some(
        (c) => c.toUpperCase() === effect.country || resolveCountryCode(c) === effect.country,
      );
  }
}

/** The profile holds its OWN value where this effect would go, so the
 *  effect is never written (owner 2026-12-02: confirmed profile data is not
 *  overwritten): another residence country, or a full country list. Pure. */
export function effectKeptByProfile(effect: ProfileEffect, snap: ProfileSnapshot): boolean {
  if (effectInProfile(effect, snap)) return false;
  if (effect.kind === "residence_country") return snap.locationCountry !== null;
  if (effect.kind === "preferred_country") return snap.preferredCountries.length >= MAX_PREFERRED_COUNTRIES;
  return false;
}

/** In the profile already, or held by the profile's own value. Pure. */
function effectSettledByProfile(effect: ProfileEffect, snap: ProfileSnapshot): boolean {
  return effectInProfile(effect, snap) || effectKeptByProfile(effect, snap);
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
  workCardWritable: boolean = WORK_CARD_PARTIAL_STAMP_AVAILABLE,
): boolean {
  const effect = itemProfileEffect(
    item,
    review?.decision === "corrected" ? review.correction : null,
    null,
    workCardWritable,
  );
  if (!review) return !(effect && snap && effectSettledByProfile(effect, snap));
  if (review.decision === "rejected") return false;
  if (review.applied) return false;
  if (!effect || !snap) return false;
  return !effectSettledByProfile(effect, snap);
}

/** What a SETTLED confirmation did to the profile, read again on the next
 *  visit (the same words the action's answer gives). Null for a rejection
 *  or an open line. Pure. */
export function settledReviewResult(
  item: DeclaredContextItem,
  review: { decision: ReviewDecision; correction: string | null; applied?: boolean } | undefined,
  snap: ProfileSnapshot | null,
  workCardWritable: boolean = WORK_CARD_PARTIAL_STAMP_AVAILABLE,
): ReviewResult | null {
  if (!review || review.decision === "rejected") return null;
  if (review.applied) return "added";
  const correction = review.decision === "corrected" ? review.correction : null;
  if (workCardLine(item) && !workCardWritable) return "pending";
  const effect = itemProfileEffect(item, correction, null, workCardWritable);
  if (!effect) {
    if (item.group !== "languages") return "not_added";
    const code = declaredLanguageCode((correction ?? "").trim() || item.label);
    return code && isSpokenLanguage(code) ? "pending" : "not_added";
  }
  if (!snap) return null;
  if (effectInProfile(effect, snap)) return "already";
  if (effectKeptByProfile(effect, snap)) return "kept";
  return null;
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
    /** Defaults to `WORK_CARD_PARTIAL_STAMP_AVAILABLE`. */
    readonly workCardWritable?: boolean;
  },
): Promise<ReferralApplyOutcome> {
  const workCardWritable = input.workCardWritable ?? WORK_CARD_PARTIAL_STAMP_AVAILABLE;
  if (input.decision === "rejected") return "not_written_rejected";
  const correction = input.decision === "corrected" ? (input.correction ?? null) : null;
  if (
    input.item.group === "sectors" ||
    input.item.group === "experience" ||
    input.item.group === "work_status"
  ) {
    return "not_written_no_profile_field";
  }
  if (workCardLine(input.item) && !workCardWritable) return "not_written_needs_migration";
  const effect = itemProfileEffect(input.item, correction, correction ? input.professionSlug : null, workCardWritable);
  if (!effect) {
    if (input.item.group !== "languages") return "not_written_invalid";
    // A real language the database does not admit yet (Turkish before the
    // widening is applied): recorded, not written, offered again after.
    const code = declaredLanguageCode((correction ?? "").trim() || input.item.label);
    return code && isSpokenLanguage(code) ? "not_written_needs_migration" : "not_written_unknown_language";
  }
  const level = parseWorkerLanguageLevel(input.languageLevel ?? "");
  if (effect.kind === "language" && !level) return "not_written_needs_level";
  if (effectInProfile(effect, snap)) return "already_in_profile";
  if (effectKeptByProfile(effect, snap)) return "not_written_profile_kept";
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
      case "residence_country":
      case "preferred_country": {
        // The whole list is saved (the RPC replaces it): every stored entry
        // exactly as stored, plus this country. Nothing removed or rewritten.
        const r = await deps.saveWorkCard(
          effect.kind === "residence_country"
            ? { locationCountry: effect.country, expectedUpdatedAt: snap.workerUpdatedAt }
            : {
                preferredCountriesVerbatim: [...snap.preferredCountries, effect.country],
                expectedUpdatedAt: snap.workerUpdatedAt,
              },
        );
        return r === "ok" ? "written" : r === "stale" ? "not_written_profile_changed" : "failed";
      }
    }
  } catch {
    return "failed";
  }
}
