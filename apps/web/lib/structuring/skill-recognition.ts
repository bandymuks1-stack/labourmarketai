/**
 * Deterministic skill recognition (Work Journal Text-to-Skill Recognition v1).
 *
 * Tiered, evidence-ordered, NO external AI (owner Q1/Q3, 2026-06-13):
 *   exact (base needle)  → high   — strongest evidence
 *   synonym (curated)    → medium
 *   light fuzzy (gated)  → low    — never overrides stronger evidence
 *
 * All matching runs on FOLDED text (see ./normalize) so Lithuanian written
 * without diacritics still matches. Every recognised skill carries a reason
 * (the matched word) so the UI can explain WHY it was suggested. Suggestions
 * are NEVER facts — the worker confirms each one (doctrine §7).
 *
 * Pure + deterministic (stable ordering); safe in client + server bundles.
 */
import { conceptTerms } from "./concept-resolution/term-sources";
import { foldText, boundedEditDistance } from "./normalize";
import { COMPETENCE_DIRECTION_SLUGS } from "./keywords";
import { classifySkillSlug } from "@/lib/skills/skill-groups";

export type SkillConfidence = "high" | "medium" | "low";
export type SkillMatchVia = "exact" | "synonym" | "fuzzy";

export interface RecognizedSkill {
  readonly slug: string;
  readonly confidence: SkillConfidence;
  readonly via: SkillMatchVia;
  /** The word/phrase that triggered the match (best-effort original casing). */
  readonly matchedText: string;
}

/** Default cap on suggestions surfaced for one entry (owner: max 3–5). */
export const RECOGNITION_LIMIT = 4;

/** Light-fuzzy guards: only reasonably long tokens, edit distance ≤1, against
 *  only reasonably long stems — short stems would false-match aggressively. */
const FUZZY_MIN_TOKEN_LEN = 6;
// Stems must be ≥6 chars: shorter ones (e.g. "kasim") fuzzy-matched unrelated
// words ("kasininku" = cashier) — exactly the false positive to avoid.
const FUZZY_MIN_STEM_LEN = 6;
const FUZZY_MAX_DISTANCE = 1;

/**
 * Cleaning-context guard for the flooring slug (real-world audit).
 *
 * "flooring" is the one trade with an ambiguous needle: a bare floor noun
 * ("grind…" / EN "floor" / RU "пол") is shared between LAYING a floor and
 * CLEANING one. "ploviau grindis" (I washed the floors) was wrongly read as
 * floor-laying. Owner rule: a wrong signal is worse than none. So when a floor
 * noun appears with a washing/cleaning verb AND no floor-laying verb (and no
 * unambiguous flooring material like laminate/parquet), we DROP flooring.
 * Real installation phrasings ("klojau/dėjau/montavau grindis", "dėjau
 * laminatą", "klojau parketą") all carry a laying verb or a material, so they
 * are never suppressed. Matching is on FOLDED text (diacritics stripped).
 */
const FLOOR_NOUN_RE = /grind|floor|пол/;
/** Floor-laying verbs OR unambiguous flooring materials → real flooring, keep. */
const FLOOR_INSTALL_RE =
  /kloj|dej|montav|klijav|tiesi|ireng|uzdej|laminat|ламинат|parket|паркет|parquet|laminate|напольн|laid floor|укладыв|стелил|laid|install|fitt|\blay\b/;
/** Washing / cleaning verbs (folded LT + RU + EN). */
const FLOOR_CLEAN_RE =
  /plov|plau|valiau|valau|valyt|svei|siurb|sluost|sutvark|sluav|мыл|помыл|мою|вымыл|убра|пропылесос|wash|mopp|mop |vacuum|hoover|swept|sweep|\bclean/;

/** True when a floor is named in an unmistakably cleaning (not laying) context.
 *  Exported so the profile-narrative extractor (`extract-profile-suggestions`)
 *  applies the EXACT same deterministic blocker — the two recognisers must agree
 *  that "ploviau grindis" is cleaning, never the flooring trade. Input must be
 *  FOLDED text (see ./normalize). */
export function isCleaningFloorContext(foldedText: string): boolean {
  return (
    FLOOR_NOUN_RE.test(foldedText) &&
    FLOOR_CLEAN_RE.test(foldedText) &&
    !FLOOR_INSTALL_RE.test(foldedText)
  );
}

/**
 * Power-tool context guard for the electrical-install slug (phrase-pack audit
 * 2026-07-04). The "elektr"/"электр" stems are the electrician's main needles,
 * but they also live inside "elektriniai įrankiai" / "электроинструмент" /
 * EN "power tools" — USING a power tool is not electrical installation work
 * ("Montavau baldus ir naudojau elektrinius įrankius" wrongly suggested
 * electrical-install). Owner rule: a wrong signal is worse than none. When a
 * power-tool noun is present and NO genuine electrical-work context is, the
 * electrical-install suggestion is dropped. Real electrical phrasings
 * ("keičiau rozetes", "монтаж проводки", "wiring") always carry an anchor from
 * the install regex, so they are never suppressed. Input must be FOLDED text.
 */
// Offline language packs (2026-07-04): the base "elektr" needle substring-
// matches power-tool words in EVERY Germanic/Slavic/Baltic/Finnic language
// ("elektrisch gereedschap", "Elektrowerkzeug", "elektronarzędzia", "elverktyg",
// "elektriline tööriist", "sähkötyökalu"…), so the guard carries per-language
// power-tool forms (folded) alongside LT/EN/RU. Genuine electrical WORK words
// per language live in ELECTRICAL_WORK_RE so real electricians never lose the
// suggestion.
//
// The welding ELECTRODE (journal walk 2026-09-06, lane D): "Virinau
// elektrodu…" suggested `electrical-install` from the `elektr` stem inside
// "elektrodu" — a welder's consumable, not electrical work. Same guard, same
// rule: the stem alone is not the trade.
const POWER_TOOL_RE =
  /elektrin[a-z]* irank|электроинструмент|power tool|power drill|elektrisch gereedschap|elektrowerkzeug|elektronarzedz|elverktyg|elvaerktoj|elektrisk verktoy|elektrisk drill|elektrili[a-z]* toorii|elektroinstrument|sahkotyokalu|elektronik|электроник|elektronin|электронн|elektrod|электрод|electrode|elektrode/;
const ELECTRICAL_WORK_RE =
  /instaliac|rozet|jungikl|kabel|elektros darb|elektros mont|elektrik|wiring|rewir|electrical install|electrical work|проводк|розетк|электромонтаж|выключател|кабел|электрик|bedrading|stopcontact|groepenkast|elektra aangelegd|steckdose|verkabelt|verdrahtet|elektroinstallation|gniazdk|instalacje elektryczne|elektryk|ukladalem przewody|eluttag|stikkontakt|stopselkontakt|ledninger trukket|elinstallation|elarbete|elektriker|elektroniker|pistorasi|sahkoasennu|sahkotoi|rozete|elektroinstalac|vadus|elektrivarust|pistikup|elektritoo/;

/** True when electricity is named ONLY through a power-tool or electronics
 *  mention — "elektroninis paštas" / "электронная почта" (e-mail),
 *  "elektroninė prekyba", an electronic signature — never through electrical
 *  WORK (#1689, 2026-09-12: the fuzzy tier sat one edit from "elektros"). */
export function isPowerToolOnlyElectricalContext(foldedText: string): boolean {
  return POWER_TOOL_RE.test(foldedText) && !ELECTRICAL_WORK_RE.test(foldedText);
}

/** Fuzzy-tier token blocklist (phrase-pack audit 2026-07-04): common EN
 *  past-tense verbs that sit 1 edit away from an unrelated dictionary stem and
 *  hallucinated construction skills in ordinary sentences — "filled" (invoices)
 *  → "filler" (skim-coating), "helped" (around the house) → "helper"
 *  (general-labour). Exact/synonym tiers are unaffected. */
const FUZZY_TOKEN_BLOCKLIST: ReadonlySet<string> = new Set([
  "filled",
  "helped",
  // LT (measured 2026-09-12 over 49 common work verbs, #1689): "kėliau"
  // (lifted) is one edit from "kepiau" (baked) → cooking; "veržiau" /
  // "veržimas" (tightened / tightening) one edit from "verčiau" (translated)
  // → translation. Folded forms.
  "keliau",
  "verziau",
  "verzimas",
]);

type Term = {
  slug: string;
  term: string;
  via: "exact" | "synonym";
  len: number;
  /** Eligible as a fuzzy-tier stem. Offline language-pack needles (2026-07-04)
   *  are exact/synonym ONLY — 9 extra languages of stems in the fuzzy tier
   *  would multiply cross-language 1-edit collisions ("packade"→"packag" was
   *  the measured SV accident). Fuzzy stays base-lexicon (LT/EN/RU) only. */
  fuzzySource: boolean;
  /** Must begin at a word start (see isStartBoundedTerm). */
  startBounded: boolean;
};

/**
 * START-BOUNDED TERMS (competence registry, owner 2026-12-05). A phrase whose
 * first word is a short token ("ai integracij", "di agent", "it saugum", "b2b
 * pardav", "er diagram") matches only where that token starts a
 * word. As a bare substring it sat inside ordinary words: LT adverbs end in
 * "-ai" ("naujai integracijai"), "user diagram" ends in "er diagram". The rest
 * of the phrase still matches inflected forms ("ai agentais", "it saugumo").
 * Declared before TERMS, which is built at module load.
 */
// LIMITED (Codex P3, 2026-12-05, round 3): only the new short tokens of the
// 2026-12-05 competence directions are start-bounded. Every earlier phrase
// keeps its previous substring behaviour (German "im lager" still matches
// inside "beim lager"; "it support" is unchanged).
const START_BOUNDED_LEADS: ReadonlySet<string> = new Set(["ai", "di", "it", "b2b", "er"]);
export function isStartBoundedTerm(slug: string, foldedTerm: string): boolean {
  if (!COMPETENCE_DIRECTION_SLUGS.has(slug)) return false;
  const space = foldedTerm.indexOf(" ");
  const lead = space > 0 ? foldedTerm.slice(0, space) : foldedTerm;
  return START_BOUNDED_LEADS.has(lead);
}
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
/** True when some occurrence of `term` in `folded` starts a word. */
function occursAtWordStart(folded: string, term: string): boolean {
  for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + 1)) {
    if (i === 0 || !WORD_CHAR_RE.test(folded[i - 1])) return true;
  }
  return false;
}

/** Folded dictionary terms (built once). Exact terms come from the base
 *  needles and the offline language packs; synonym terms from the curated
 *  synonym sets (base + packs). One recognizer, one term list — packs are
 *  extra rows in the SAME dictionary, never a second matching system. */
const TERMS: readonly Term[] = (() => {
  const out: Term[] = [];
  // ONE dictionary, assembled through the concept-resolution term seam
  // (./concept-resolution/term-sources.ts). The three hardcoded imports this
  // replaced said, structurally, that a needle can only come from a file
  // somebody wrote — which is why language thirteen cost ~235 lines of curated
  // code. The sources emit the SAME terms in the SAME order, so recognition is
  // unchanged (pinned by lib/guards/concept-resolution-seam.test.ts); what
  // changed is that a source may now be DATA.
  for (const t of conceptTerms()) {
    const folded = foldText(t.term).trim();
    if (!folded) continue;
    out.push({
      slug: t.slug,
      term: folded,
      via: t.tier,
      len: folded.length,
      fuzzySource: t.fuzzyEligible,
      startBounded: isStartBoundedTerm(t.slug, folded),
    });
  }
  return out;
})();

/** Single-word folded stems (≥ FUZZY_MIN_STEM_LEN) per slug, for the fuzzy
 *  tier. Base-lexicon terms only (see Term.fuzzySource). */
const FUZZY_STEMS: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const t of TERMS) {
    if (!t.fuzzySource || t.term.includes(" ") || t.len < FUZZY_MIN_STEM_LEN) continue;
    const arr = m.get(t.slug) ?? [];
    arr.push(t.term);
    m.set(t.slug, arr);
  }
  return m;
})();

const VIA_RANK: Record<SkillMatchVia, number> = { exact: 3, synonym: 2, fuzzy: 1 };
const VIA_CONFIDENCE: Record<SkillMatchVia, SkillConfidence> = {
  exact: "high",
  synonym: "medium",
  fuzzy: "low",
};

/** Original word (from the user's text) whose folded form contains `foldedTerm`,
 *  so the reason shows what the worker actually wrote. Null for multi-word terms
 *  or cross-token matches. */
function originalWordFor(
  originalTokens: readonly string[],
  foldedTokens: readonly string[],
  foldedTerm: string,
): string | null {
  if (foldedTerm.includes(" ")) return null;
  for (let i = 0; i < foldedTokens.length; i++) {
    if (foldedTokens[i].includes(foldedTerm)) return originalTokens[i];
  }
  return null;
}

/**
 * Recognise skills in a free-text entry. Returns at most `limit` suggestions,
 * ordered strongest-evidence-first (exact > synonym > fuzzy, then longer match,
 * then slug). One entry per slug (its best tier wins).
 */
/**
 * Workplace-context guard for warehouse-operations (walk 2026-10-11). The
 * warehouse needles are PLACE words in every pack ("sandėlyje", "warehouse",
 * "w magazynie"/"magazynowej", "im Lager", "magazijn"…). "Vakar dirbau
 * sandėlyje 7 valandas" is warehouse work, but "Wczoraj malowałem ściany w hali
 * magazynowej" is painting that happened in a warehouse — it put "Prace
 * magazynowe" on the painter's CV. Owner rule: a wrong signal is worse than
 * none. When ANOTHER, non-logistics trade explains the sentence and no
 * warehouse WORK word is present, the place is context, not a competence.
 */
const LOGISTICS_SLUGS: ReadonlySet<string> = new Set([
  "warehouse-operations",
  "order-picking",
  "barcode-scanning",
  "pallet-handling",
  "stock-taking",
  "delivery-driving",
  "cargo-transport",
  "forklift-operation",
  "packaging",
  "loading-unloading",
  "inventory-management",
]);
/** Warehouse WORK (folded, all packs' languages): the role noun or an activity. */
const WAREHOUSE_WORK_RE =
  /sandelinink|kladovsch|кладовщ|складск|magazynier|lagerist|lagermitarbeit|lagerarbe|magazijnmedewerk|warehouse (work|operativ|assistant|associate)|lagermedarbe|lagerarbejd|lagerarbeid|laotoo|varastotyo|noliktavas darb|inventor|inventur|inventar|инвентар|komplektav|kompletow|комплект|picking|pick(ed)? orders|sortav|sortow|sortier|sorteer|sorter|сортир|krov|разгруз|загруз|rozladow|zaladow|unload|load(ed|ing) (truck|goods|pallet)/;

/** True when warehouse-operations rests on a PLACE word while another trade
 *  explains the work. Input must be FOLDED text. */
export function isWarehousePlaceOnlyContext(
  foldedText: string,
  recognizedSlugs: Iterable<string>,
): boolean {
  const otherTrade = [...recognizedSlugs].some((s) => !LOGISTICS_SLUGS.has(s));
  return otherTrade && !WAREHOUSE_WORK_RE.test(foldedText);
}

/**
 * SHORT TERMS ARE WHOLE WORDS (owner P0 2026-11-24, historical person card).
 * The matcher looks for a term ANYWHERE in the text, which is right for
 * stems ("suvirin…", "plytel…") and wrong for two- and three-letter
 * abbreviations: the welding synonym "tig" sits inside Dutch "bevestiging"
 * (fastening), "vochtig" (damp), "voorzichtig" (careful), "regelmatige",
 * "handmatige", so Dutch construction timesheets read as welding. A SYNONYM of this length (an
 * abbreviation: "tig", "mig") matches only as a whole word. Short EXACT stems
 * ("daz…" for dažiau) are deliberate prefixes and keep matching inside words.
 */
const WHOLE_WORD_MAX_LEN = 3;

/**
 * Single words that are a different word inside another language's
 * compound: DE "kochte" (cooked) sits inside NL "aangekochte" / "gekochte"
 * (bought). Matched only as a whole word, so the German verb keeps working
 * on its own ("Kochte täglich frische Gerichte") and the Dutch purchase never
 * reads as cooking (Codex P2 on #3774).
 */
const WHOLE_WORD_TERMS: ReadonlySet<string> = new Set(["kochte"].map((t) => foldText(t).trim()));

/**
 * A NAME IS NOT A COMPETENCE WITHOUT ITS CONTEXT (owner 2026-12-05, precision
 * first; Codex P2). Some needles name the capability only in the right
 * context, so a reading whose ONLY evidence is such a WEAK term (or a fuzzy
 * hit) is kept only when the rest of the text supplies that context. The
 * matched weak terms are blanked out of the text before the context test, so
 * a tool's own name ("claude CODE") never counts as its context. Anchored
 * phrases ("software architecture", "programavau su ai agentais") never need
 * this.
 *
 *  - software-architecture: the bare words "architektūra" / "architecture" /
 *    "архитектура" and the plural "sistemų architektūra" / "systems
 *    architecture" are how a person writes it, but in construction they mean
 *    the building ("pastato vėdinimo sistemų architektūra"): software context
 *    required.
 *  - ai-agent-programming: a tool name alone ("GitHub Copilot", "Claude
 *    Code", "OpenAI Codex") is not programming ("installed Copilot for a
 *    colleague"): a verb of writing or building code required.
 *  - technology-project-management: "backlog" alone is any queue ("the
 *    backlog of invoices"): software, sprint or ticket context required.
 */
const SOFTWARE_CONTEXT_RE =
  /programin|programav|programuo|\bkod[oa]\b|\bkodas\b|kodav|software|duomenu baz|database|\bapi\b|backend|frontend|aplikacij|\bapp\b|debesij|\bcloud\b|\bserver|serveri|microservice|mikroservis|\bdi agent|\bai agent|postgres|\bsql\b|typescript|javascript|\breact\b|github|repozitor|repository|\bsaas\b|\bit sistem|informacin|программ|бэкенд|сервер|баз[аыу] данных/;
// Accept app, apps, application and applications without treating approval as code.
const CODING_ACTION_RE =
  /kodav|koduo|programav|programuo|parasiau (?:koda|programa|funkcij|skript|testus)|\bcoded\b|\bcoding\b|programmed|programming|wrote (?:the |some |a )?(?:code|function|script|feature|tests)|implemented[^.;!?…\n]{0,60}?\b(?:code|feature|api|function|app(?:lication)?s?\b|program|module|endpoint|script|component)|refactor|debugg|\bbuilt (?:an? |the )?(?:app(?:lication)?s?\b|feature|api|service|tool|website|site|backend|frontend)|sukuriau (?:programa|aplikacij|funkcij|svetain|sistem)|написал (?:код|программ|функци|скрипт)|программировал|кодил|разрабатывал/;
// An API name alone is reading about it, not integrating it (Codex P2, round
// 3): an integration verb is required, and an English one needs its object
// link ("into" / "with") in the same clause.
const INTEGRATION_ACTION_RE =
  /\b(?:integrated|integrating|connected|connecting|built|implemented|wired)\b[^.;!?…\n]{0,80}?\b(?:into|with)\b|integrav|prijungiau|sujungiau|интегрир|подключил/;
// Literals only: no RegExp is constructed at import (intent-router-lazy).
const DELIVERY_CONTEXT_RE = /sprint|\bscrum|kanban|\bjira\b|ticket|tiket|user stor|\bissue|\bbug|feature|release|спринт|тикет/;
const WEAK_EVIDENCE_GUARDS: ReadonlyMap<string, { weak: ReadonlySet<string>; context: readonly RegExp[] }> = new Map(
  (
    [
      [
        "software-architecture",
        [
          "architektūr",
          "architecture",
          "архитектур",
          "sistemų architektūr",
          "systems architecture",
          // The singular too (Codex P2, round 3): "system architecture" is
          // a building's as often as software's.
          "sistemos architektūr",
          "system architecture",
        ],
        [SOFTWARE_CONTEXT_RE],
      ],
      ["ai-agent-programming", ["claude code", "openai codex", "github copilot"], [CODING_ACTION_RE]],
      ["technology-project-management", ["backlog"], [SOFTWARE_CONTEXT_RE, DELIVERY_CONTEXT_RE]],
      [
        "ai-systems-integration",
        ["llm api", "openai api", "anthropic api", "claude api", "gpt api"],
        [INTEGRATION_ACTION_RE],
      ],
    ] as const
  ).map(([slug, weak, context]) => [slug, { weak: new Set(weak.map((t) => foldText(t))), context }]),
);

/** Pure: true when `slug`'s reading rests only on weak terms (or a fuzzy hit)
 *  and the rest of `foldedText` lacks the context it needs: drop it. */
export function lacksRequiredContext(slug: string, foldedText: string, matchedTerms: Iterable<string>): boolean {
  const guard = WEAK_EVIDENCE_GUARDS.get(slug);
  if (!guard) return false;
  const terms = [...matchedTerms];
  if (!terms.every((t) => guard.weak.has(t))) return false;
  // An unrelated action elsewhere in the entry cannot give an API name
  // integration context. Check each mention before blanking out the names.
  const contexts = slug === "ai-systems-integration" && terms.length > 0
    ? foldedText.split(/[.;!?…\r\n]+/).filter((clause) => terms.some((term) => clause.includes(term)))
    : [foldedText];
  return !contexts.some((context) => {
    let rest = context;
    for (const t of terms) rest = rest.split(t).join(" ");
    return guard.context.some((re) => re.test(rest));
  });
}

/** A building's architecture stays a building's (see lacksRequiredContext). */
export function isBuildingArchitectureContext(
  foldedText: string,
  architectureTerms: Iterable<string>,
): boolean {
  return lacksRequiredContext("software-architecture", foldedText, architectureTerms);
}

/**
 * A KITCHEN NAMED ON CONSTRUCTION WORK IS THE ROOM, NOT COOKING (owner P0
 * 2026-11-24, decision 0023: fix the wrong label, never disable inference).
 * "Dirbau virtuvėje" stays cooking — the owner's mandatory phrase lists pin it
 * for hospitality. But production showed "Maisto gaminimas" on almost every
 * place card of a Dutch construction worker: "keuken" and its compounds
 * (keukenkasten, keukenvloer, keukenmontage…) are the room being tiled, fitted
 * or plastered. A cooking reading whose ONLY evidence is a kitchen place word
 * is dropped when another, non-hospitality trade explains the text, or when the
 * kitchen word is fused with a building element ("keukenvloer"). Cooking said
 * as an act or a role ("kookte", "als kok", "gaminau maistą", "повар") always
 * stays.
 */
const KITCHEN_PLACE_TERMS: ReadonlySet<string> = new Set(
  [
    "keuken",
    "kitchen",
    "кухн",
    "virtuv",
    "w kuchni",
    "in der kuche",
    "in der küche",
    "i køkkenet",
    "på kjøkkenet",
    "i köket",
    "keittiössä",
  ].map((t) => foldText(t).trim()),
);
const HOSPITALITY_SLUGS: ReadonlySet<string> = new Set([
  "cooking",
  "kitchen-help",
  "dishwashing",
  "waiting-tables",
  "bartending",
  "baking",
  "food-preparation",
  "catering",
  "cleaning-services",
]);
/** A kitchen stem fused with a building element: the object of construction. */
const KITCHEN_BUILDING_COMPOUND_RE =
  /(keuken|kitchen|kuchn|virtuv)(kast|vloer|plafond|muur|wand|paneel|deur|montage|stopcontact|apparatuur|meubilair|blad|tegel|raam|unit|cabinet|floor|wall|ceiling|wiring|install|fit)/;

export function isKitchenPlaceOnlyCooking(
  foldedText: string,
  cookingTerms: Iterable<string>,
  firmSlugs: Iterable<string>,
): boolean {
  const terms = [...cookingTerms];
  if (terms.length === 0 || !terms.every((t) => KITCHEN_PLACE_TERMS.has(t))) return false;
  const otherTrade = [...firmSlugs].some((s) => !HOSPITALITY_SLUGS.has(s));
  return otherTrade || KITCHEN_BUILDING_COMPOUND_RE.test(foldedText);
}

export function recognizeSkills(
  text: string,
  limit: number = RECOGNITION_LIMIT,
): RecognizedSkill[] {
  if (!text || text.trim().length === 0) return [];
  const folded = foldText(text);
  const originalTokens = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const foldedTokens = originalTokens.map(foldText);

  // best tier per slug
  const best = new Map<
    string,
    { via: SkillMatchVia; len: number; matchedText: string; term?: string }
  >();
  // Every exact/synonym term that matched, per slug — the kitchen guard below
  // asks whether ANY of them is more than a place.
  const matchedTerms = new Map<string, Set<string>>();

  for (const t of TERMS) {
    if (!folded.includes(t.term)) continue;
    if (
      ((t.via === "synonym" && t.len <= WHOLE_WORD_MAX_LEN) || WHOLE_WORD_TERMS.has(t.term)) &&
      !foldedTokens.includes(t.term)
    )
      continue;
    if (t.startBounded && !occursAtWordStart(folded, t.term)) continue;
    (matchedTerms.get(t.slug) ?? matchedTerms.set(t.slug, new Set()).get(t.slug)!).add(t.term);
    const prior = best.get(t.slug);
    const better =
      !prior ||
      VIA_RANK[t.via] > VIA_RANK[prior.via] ||
      (VIA_RANK[t.via] === VIA_RANK[prior.via] && t.len > prior.len);
    if (better) {
      const word = originalWordFor(originalTokens, foldedTokens, t.term);
      best.set(t.slug, { via: t.via, len: t.len, matchedText: word ?? t.term, term: t.term });
    }
  }

  // Fuzzy tier — only for slugs with NO exact/synonym hit; conservative so it
  // never overrides stronger evidence (owner Q3).
  for (let i = 0; i < foldedTokens.length; i++) {
    const tok = foldedTokens[i];
    if (tok.length < FUZZY_MIN_TOKEN_LEN) continue;
    if (FUZZY_TOKEN_BLOCKLIST.has(tok)) continue;
    for (const [slug, stems] of FUZZY_STEMS) {
      if (best.has(slug)) continue;
      for (const stem of stems) {
        // compare the token's leading stem-length slice to the stem
        const cand = tok.slice(0, stem.length);
        // Leading-character guard (real-world audit): a real typo almost never
        // changes the FIRST letter, but a 1-edit window on the first char turns
        // common unrelated verbs into false matches ("rašiau" → "kasiau" =
        // earthworks). Require the first character to match before accepting a
        // fuzzy hit — kills the leading-swap hallucination, keeps real typos
        // ("laminata" → "laminate").
        if (cand.length === 0 || cand[0] !== stem[0]) continue;
        if (
          boundedEditDistance(cand, stem, FUZZY_MAX_DISTANCE) <= FUZZY_MAX_DISTANCE
        ) {
          best.set(slug, { via: "fuzzy", len: stem.length, matchedText: originalTokens[i] });
          break;
        }
      }
    }
  }

  // Weak-evidence guards (see lacksRequiredContext): a building's
  // architecture, a tool name without coding, a backlog without software, an
  // API name without integrating it. They run FIRST (Codex P2, round 3): a
  // reading they reject never counts as a competing trade in the guards
  // below ("worked in a warehouse and cleared the backlog" keeps
  // warehouse-operations).
  for (const slug of WEAK_EVIDENCE_GUARDS.keys()) {
    if (best.has(slug) && lacksRequiredContext(slug, folded, matchedTerms.get(slug) ?? [])) {
      best.delete(slug);
    }
  }

  // Cleaning-context guard: drop a flooring suggestion that exists only because
  // a floor was named in a washing/cleaning context (e.g. "ploviau grindis").
  if (best.has("flooring") && isCleaningFloorContext(folded)) {
    best.delete("flooring");
  }

  // Power-tool guard: drop an electrical-install suggestion that exists only
  // because a power tool was named (e.g. "naudojau elektrinius įrankius").
  if (best.has("electrical-install") && isPowerToolOnlyElectricalContext(folded)) {
    best.delete("electrical-install");
  }

  // Workplace guard: drop a warehouse-operations suggestion that exists only
  // because the work happened IN a warehouse (e.g. "malowałem ściany w hali
  // magazynowej").
  // Only a FIRM other trade explains the work — a low-confidence fuzzy hit
  // ("pakket" ≈ "parket") never takes a warehouse worker's skill away.
  // A cooking reading resting only on a kitchen PLACE word is itself a place,
  // not a trade, so it never removes warehouse work ("Stored kitchen supplies
  // in the warehouse"); the kitchen guard below then judges it (Codex P2 on
  // #3798: no circular suppression).
  const cookingTerms = [...(matchedTerms.get("cooking") ?? [])];
  const placeOnlyCooking =
    best.has("cooking") && cookingTerms.length > 0 && cookingTerms.every((t) => KITCHEN_PLACE_TERMS.has(t));
  const firm = [...best.entries()]
    .filter(([slug, b]) => b.via !== "fuzzy" && !(slug === "cooking" && placeOnlyCooking))
    .map(([slug]) => slug);
  if (best.has("warehouse-operations") && isWarehousePlaceOnlyContext(folded, firm)) {
    best.delete("warehouse-operations");
  }

  // Kitchen-place guard (see isKitchenPlaceOnlyCooking). It runs AFTER the
  // other context guards, so a reading they removed (flooring dropped by the
  // cleaning guard) never counts as a competing trade, and only a skill that
  // establishes a trade counts — not a transferable one like teamwork
  // (Codex P2 on #3774).
  if (best.has("cooking")) {
    const firmOthers = [...best.entries()]
      .filter(([slug, b]) => slug !== "cooking" && b.via !== "fuzzy")
      .map(([slug]) => slug)
      .filter((slug) => {
        const group = classifySkillSlug(slug);
        return group === "specific" || group === "profession";
      });
    if (isKitchenPlaceOnlyCooking(folded, matchedTerms.get("cooking") ?? [], firmOthers)) {
      best.delete("cooking");
    }
  }

  const list: RecognizedSkill[] = [...best.entries()].map(([slug, b]) => ({
    slug,
    via: b.via,
    confidence: VIA_CONFIDENCE[b.via],
    matchedText: b.matchedText,
  }));

  list.sort(
    (a, b) =>
      VIA_RANK[b.via] - VIA_RANK[a.via] ||
      b.matchedText.length - a.matchedText.length ||
      a.slug.localeCompare(b.slug),
  );

  return list.slice(0, Math.max(0, limit));
}
