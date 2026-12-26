import {
  SKILL_HINTS_LT,
  WORK_DIRECTION_HINTS_LT,
  ACTIVITY_HINTS_LT,
} from "./keywords";
import {
  recognizeSkills,
  RECOGNITION_LIMIT,
  type RecognizedSkill,
} from "./skill-recognition";
import {
  extractProfileSkillClaims,
  type SkillClaimSuggestion,
} from "@/lib/profile/skill-claim-extractor";
import { gatedLanguage, type GatedLanguage } from "./sentence-language";
import {
  DA_WORD_NUMBER_SOURCE,
  SV_WORD_NUMBER_SOURCE,
  WORD_NUMBER_SOURCE,
  digitizeWordNumbers,
  parseWordNumber,
} from "./word-numbers";

/**
 * RULE-BASED suggestion extractor for a free-text work journal entry. This is
 * NOT AI — it is a small lexicon + regex pass. Suggestions are NEVER facts;
 * the worker must confirm each one before it gets persisted (§7).
 */
export type JournalSuggestions = {
  /** Detected duration in a single canonical unit (hours / days / minutes).
   *  Legacy single-suggestion field — present when the text has exactly one
   *  time mention. Multi-fragment text populates `fragments` instead. */
  time: { value: number; unitSlug: "hours" | "days" | "minutes" } | null;
  /** Detected quantity + unit (e.g. 35 m²). */
  quantity: { value: number; unitSlug: string } | null;
  /** Canonical skill slugs the parser thinks were mentioned (capped). */
  skillSlugs: string[];
  /** Rich, evidence-ordered skill suggestions (slug + confidence + reason).
   *  Superset of `skillSlugs` — the composer renders these so each suggestion
   *  can show WHY it appeared and how strong the match is. */
  skillSuggestions: RecognizedSkill[];
  /** Canonical work direction slug (a profession slug). */
  workDirectionSlug: string | null;
  /** Site / location mention if the worker named one (e.g. "objektas Vilniuje"). */
  siteName: string | null;
  /** Institution / organization name when the worker mentioned one
   *  (e.g. "Vytauto Didžiojo universitete"). Free-text, review-only —
   *  there is no organisation taxonomy mounted to this yet. */
  institutionName: string | null;
  /** Topic / theme of the work when the worker prefixed it with `tema:` /
   *  `theme:` (free text, review-only). */
  topic: string | null;
  /** Per-fragment suggestions when the worker logged multiple work items in
   *  one entry ("1h driver, 3h cashier, 5h roofing"). Each fragment keeps the
   *  raw phrase so the UI can show evidence next to the interpretation. */
  fragments: JournalFragmentSuggestion[];
  /** The day's total the person stated BESIDE the itemised fragments —
   *  "Šiandien 9 valandas dirbau: 5 val. X, 2 val. Y, 2 val. Z". It is the
   *  sum of the items, not one more item, so it is kept OUT of `fragments`
   *  (issue #1689: persisted as a fragment it doubled a 9 h day to 18 h).
   *  `matchesFragments` says whether the items add up to it; when they do
   *  not, the intake records the stated figure as the entry-level duration
   *  the canonical work-time rule sets aside and names (§13), never as
   *  hours. Null when nothing beside the items states a total. */
  statedTotal: {
    value: number;
    unitSlug: "hours" | "days" | "minutes";
    rawPhrase: string;
    matchesFragments: boolean;
    /** The total CONTAINS the parts (#3354: "15 val., iš jų 2 val.
     *  koordinavimas" is a 15 h day, never 17). The parts keep their own
     *  time; the rest of the day stays one item in the person's own words,
     *  so the items add up to the stated total. */
    includesParts?: boolean;
  } | null;
  /** Explicit self-declared capabilities/specializations the worker NAMED in
   *  the text (e.g. "lietuviškos virtuvės gamyba", "vairavimas", "pardavimai",
   *  "sutarčių ruošimas"). Reuses the SAME dictionary as the profile composer
   *  (`extractProfileSkillClaims`) so specializations are preserved and not
   *  flattened into only a generic parent chip — a journal entry and a profile
   *  narrative recognise capabilities identically. These are review-only,
   *  unverified suggestions (doctrine §7); the worker confirms each before it
   *  is added to their profile as a self-declared claim. */
  capabilitySuggestions: SkillClaimSuggestion[];
  /** Did the parser find anything at all worth showing? */
  hasAny: boolean;
};

export type JournalFragmentSuggestion = {
  /** Raw phrase from the original text (so the UI can show evidence). */
  rawPhrase: string;
  /** Detected time for this fragment, if any. */
  time: { value: number; unitSlug: "hours" | "days" | "minutes" } | null;
  /** Canonical activity slug if the lexicon matched (may be null). */
  activitySlug: string | null;
  /** Human-readable activity label (LT). Always set when the fragment has any
   *  recognizable activity wording — even if no slug matched the taxonomy. */
  activityLabel: string | null;
  /** True when the fragment carries a recognisable time but no matched
   *  activity (slug + label both null) — surfaces as a "Nesuprasta /
   *  patikslinkite" card in the composer so the worker can attach a free-text
   *  label. Unknown-phrase rows are persisted as `unknown_phrase` metric
   *  entries for future admin/agent review (no fake auto-classify). */
  isUnknown: boolean;
};

/**
 * The duration-unit vocabulary — ONE list per unit, lt / ru / en / nl / de
 * (issue #1689, measured 2026-09-12 over the five routed locales: "5 hours",
 * "5 hrs", "5 uur", "5 Std.", "5 Stunden", "2 Tage" read NO duration while
 * every LT / RU form did — a worker writing in English, Dutch or German
 * lost the hours-per-skill chain at the first step; and the one-letter
 * abbreviation `d` read "Sumontavau 5 duris" / "Installed 5 doors" as
 * FIVE DAYS of work because nothing bounded it). Regex sources over
 * lower-cased text; every time regex in this file and the recognition-side
 * fragmenter is built from these three lists — no other unit list exists.
 *
 *  - full words take any inflection ("valandas", "часов", "Stunden", "uren");
 *  - a one-letter abbreviation (h / u / d / ч) must stand ALONE — no letter
 *    or digit after it — so "5 hektarai", "5 užsakymai", "5 duris" are
 *    quantities, never time;
 *  - `minu[čct]` covers minutės / minutes / minuten / Minuten, on both the
 *    original (č) and the folded (c) text.
 */
export const HOUR_UNIT_SOURCES: readonly string[] = [
  "valand[\\p{L}]*",
  "val\\.?",
  "час[\\p{L}]*",
  "ч\\.?(?![\\p{L}\\p{N}])",
  "hours?(?![\\p{L}])",
  "hrs?\\.?(?![\\p{L}])",
  "h\\.?(?![\\p{L}\\p{N}])",
  "uur(?![\\p{L}])",
  "uren(?![\\p{L}])",
  "u\\.?(?![\\p{L}\\p{N}])",
  "stunden?(?![\\p{L}])",
  "std\\.?(?![\\p{L}])",
  // PL "6 godzin" / "8 godziny" / "2 godz." (UX review 2026-10-24, row 8.2):
  // without them a Polish day carried its hours only on the whole entry, and
  // the fragment that names the work rode on no time at all.
  "godzin[\\p{L}]*",
  "godz\\.?(?![\\p{L}])",
  // SV "6 timmar" / "en timme" / "2 tim." (2026-11-12): "Idag svetsade jag rör
  // i 6 timmar" carried no duration here while the chat's own extractor read
  // it. The abbreviation needs its dot, or the end of the
  // phrase (its dot is cut there): "tim" alone is also a name.
  "timm(?:e|es|ar|ars|arna)(?![\\p{L}])",
  "tim(?:\\.(?![\\p{L}])|(?=\\s*(?:$|[,;:!?)])))",
  // DA "6 timer" / "1 time" / "8 timers arbejde" (FN-8.5). "timer" and "time"
  // are English words too, a German "2 Timer" are two devices: they are hours
  // only in a Danish sentence (`isHoursMatch`).
  "timer(?:ne|s)?(?![\\p{L}])",
  "times?(?![\\p{L}])",
];
export const MINUTE_UNIT_SOURCES: readonly string[] = [
  "minu[čct][\\p{L}]*",
  "min\\.?",
  "мин[\\p{L}]*\\.?",
];
export const DAY_UNIT_SOURCES: readonly string[] = [
  "dien[\\p{L}]*",
  "d\\.?(?![\\p{L}\\p{N}])",
  "дн[\\p{L}]*",
  "день",
  "days?(?![\\p{L}])",
  "dag(?:en)?(?![\\p{L}])",
  "dagars?(?![\\p{L}])", // sv "2 dagar"
  "dage(?![\\p{L}])", // da "2 dage"
  "tage?(?![\\p{L}])",
  "dni(?![\\p{L}])",
  "dzie[nń](?![\\p{L}])",
];

const HOUR_UNIT_RX_SRC = HOUR_UNIT_SOURCES.join("|");
const MINUTE_UNIT_RX_SRC = MINUTE_UNIT_SOURCES.join("|");
const DAY_UNIT_RX_SRC = DAY_UNIT_SOURCES.join("|");
// A duration starts at a number boundary. An alphanumeric reference such
// as AB5h names no worked time; do not count its suffix as five hours.
const DIGIT_HOURS_RX = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${HOUR_UNIT_RX_SRC})`,
  "iu",
);
const DIGIT_MINUTES_RX = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${MINUTE_UNIT_RX_SRC})`,
  "iu",
);
const DIGIT_DAYS_RX = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${DAY_UNIT_RX_SRC})`,
  "iu",
);
/** The same readers for the text with written numbers turned into digits. The
 *  unit must end there, at a non-letter: in "ten minste" (Dutch, "at least")
 *  the English "ten" became 10, and the bare "min" then matched inside
 *  "minste". A written number only counts before a whole unit word. */
const WORD_HOURS_RX = new RegExp(`(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${HOUR_UNIT_RX_SRC})(?![\\p{L}])`, "iu");
const WORD_MINUTES_RX = new RegExp(`(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${MINUTE_UNIT_RX_SRC})(?![\\p{L}])`, "iu");
const WORD_DAYS_RX = new RegExp(`(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(\\d+(?:[.,]\\d+)?)\\s*(?:${DAY_UNIT_RX_SRC})(?![\\p{L}])`, "iu");
const DA_HOURS_MATCH_RX = /(?:times?|timer(?:ne|s)?)$/iu;
/** An hour figure, unless its unit is a word only a Danish sentence means as hours. */
export const isHoursMatch = (match: RegExpMatchArray | null, danish: boolean): match is RegExpMatchArray =>
  match !== null && (danish || !DA_HOURS_MATCH_RX.test(match[0]));
/** The first hour figure: "2 timer switches in 3 hours" is three. */
const firstHours = (text: string, rx: RegExp, danish: boolean): RegExpMatchArray | undefined =>
  [...text.matchAll(new RegExp(rx, "giu"))].find((m) => isHoursMatch(m, danish));
/** One whole lower-cased word that IS a duration unit ("valandas", "hours",
 *  "uur", "std", "h"). The word test of `isTimeToken`, and of the
 *  recognition-side fragmenter's meaningfulness rule, for the same lists. */
const DURATION_UNIT_WORD_RX = new RegExp(
  `^(?:${HOUR_UNIT_RX_SRC}|${MINUTE_UNIT_RX_SRC}|${DAY_UNIT_RX_SRC})$`,
  "iu",
);
export function isDurationUnitWord(word: string): boolean {
  return DURATION_UNIT_WORD_RX.test(word);
}

/**
 * Canonical duration-unit patterns (regex sources, folded-text compatible) —
 * the three lists above, flattened. Exported so the universal journal
 * fragmenter strips trailing time expressions with the exact same vocabulary
 * instead of re-inventing it.
 */
export const DURATION_UNIT_PATTERNS: readonly string[] = [
  ...HOUR_UNIT_SOURCES,
  ...MINUTE_UNIT_SOURCES,
  ...DAY_UNIT_SOURCES,
];

/**
 * Canonical quantity-unit patterns (regex sources) — the SAME unit families
 * the quantity matcher below recognises (m² / kv.m / vnt / kg / pakuotės and
 * their RU spellings). Exported for the journal fragmenter (see above).
 */
export const QUANTITY_UNIT_PATTERNS: readonly string[] = [
  "m\\s*2",
  "m²",
  "kv\\.?\\s*m",
  "kvadrat[\\p{L}]*",
  "м\\s*2",
  "м²",
  "кв\\.?\\s*м",
  "vnt\\.?",
  "stuk[\\p{L}]*",
  "шт\\.?",
  "kg",
  "кг",
  "pakuo[\\p{L}]*",
  "упак[\\p{L}]*",
  "m",
  "м",
];

const EMPTY: JournalSuggestions = {
  time: null,
  quantity: null,
  skillSlugs: [],
  skillSuggestions: [],
  workDirectionSlug: null,
  siteName: null,
  institutionName: null,
  topic: null,
  fragments: [],
  statedTotal: null,
  capabilitySuggestions: [],
  hasAny: false,
};

function pickSlug(
  haystack: string,
  table: { slug: string; needles: string[] }[],
): string[] {
  const found = new Set<string>();
  for (const row of table) {
    for (const n of row.needles) {
      if (n && haystack.includes(n)) {
        found.add(row.slug);
        break;
      }
    }
  }
  return [...found];
}

/** Max skill suggestions surfaced for one entry. The matcher uses short
 *  substring stems (e.g. "stali", "klijav") that can each touch several of a
 *  worker's declared skills; without a cap a single short entry produced a
 *  broad, illogical-looking skill cloud (owner mobile review). We keep the
 *  most specifically-evidenced few and let the worker add the rest manually. */
export const SKILL_SUGGESTION_LIMIT = 4;

/** Longest needle from `table` for `slug` that is actually present in `lower`.
 *  Longer matched stem = more specific evidence in the worker's own words. */
function bestNeedleLength(
  lower: string,
  slug: string,
  table: { slug: string; needles: string[] }[],
): number {
  let best = 0;
  for (const row of table) {
    if (row.slug !== slug) continue;
    for (const n of row.needles) {
      if (n && lower.includes(n) && n.length > best) best = n.length;
    }
  }
  return best;
}

/**
 * Deterministically rank skill slugs by how specifically the entry text
 * evidences them, then cap to `limit`. Pure + order-stable (ties break
 * alphabetically) so the same entry always yields the same short list. This is
 * NOT new detection — it only orders + trims what `pickSlug` already matched, so
 * a narrow entry surfaces a few relevant suggestions instead of a wide cloud.
 */
export function rankSkillSlugs(
  lower: string,
  slugs: readonly string[],
  limit: number = SKILL_SUGGESTION_LIMIT,
): string[] {
  return [...slugs]
    .map((slug) => ({ slug, score: bestNeedleLength(lower, slug, SKILL_HINTS_LT) }))
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
    .slice(0, Math.max(0, limit))
    .map((x) => x.slug);
}

function toNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Match every hours/minutes/days mention in the text, returning normalized
 *  values.
 *
 *  RU (2026-06-12): Russian unit forms ride the SAME regexes («4 часа»,
 *  «30 минут», «2 дня», «8 ч»). Note `\b` is useless next to Cyrillic just
 *  like next to LT diacritics — the RU alternatives end with `[\p{L}]*`
 *  (consume the inflection) or an explicit lookahead instead. */
function findAllTimes(
  lower: string,
  danish: boolean,
): { value: number; unitSlug: "hours" | "days" | "minutes" }[] {
  const out: { value: number; unitSlug: "hours" | "days" | "minutes" }[] = [];
  const hoursRe = new RegExp(DIGIT_HOURS_RX, "giu");
  const daysRe = new RegExp(DIGIT_DAYS_RX, "giu");
  const minutesRe = new RegExp(DIGIT_MINUTES_RX, "giu");
  for (const m of lower.matchAll(hoursRe)) {
    if (!isHoursMatch(m, danish)) continue;
    const v = toNumber(m[1]);
    if (v !== null) out.push({ value: v, unitSlug: "hours" });
  }
  for (const m of lower.matchAll(daysRe)) {
    const v = toNumber(m[1]);
    if (v !== null) out.push({ value: v, unitSlug: "days" });
  }
  for (const m of lower.matchAll(minutesRe)) {
    const v = toNumber(m[1]);
    if (v !== null) out.push({ value: v, unitSlug: "minutes" });
  }
  return out;
}

/** Written numbers as digits. The Swedish / Danish article is a number only
 *  beside a unit: "en time" = 1, "en halv timme" = 0.5, "to og en halv time" =
 *  2.5, "halvanden time" = 1.5. */
function durationDigits(text: string, language: GatedLanguage | null): string {
  if (!language) return digitizeWordNumbers(text, null);
  return digitizeWordNumbers(text.replace(/(?<![\p{L}\p{N}])(?:en|én)\s+(?=(?:og|och)\s+en\s+halv\s+tim)/giu, "1 "), language)
    .replace(/(?<![\p{L}\p{N}.,])(\d+)\s+(?:og|och)\s+en\s+halv\s+(?=tim)/giu, "$1.5 ")
    .replace(/(?<![\p{L}\p{N}])(?:halvanden|halvannan)\s+(?=tim)/giu, "1.5 ")
    .replace(/(?<![\p{L}\p{N}])(?:en\s+)?halv\s+(?=tim(?:e|me)(?!\p{L}))/giu, "0.5 ")
    .replace(/(?<![\p{L}\p{N}])(?:en|én|et|ett)\s+(?=(?:tim(?:e|me)|minut)(?!\p{L}))/giu, "1 ");
}

/** Recognise a hours-as-words mention. Returns hours (may be fractional from
 *  "valandą su puse" = 1.5). */
function detectHoursWord(f: string): number | null {
  if (/(?:^|\s)pusvaland[įio]/.test(f)) return 0.5;
  if (/(?:^|\s)pusę\s+valandos(?=\s|[.,!?]|$)/.test(f)) return 0.5;
  // RU idioms: «полчаса» = 0.5h, «полтора часа» = 1.5h.
  if (/(?:^|[^\p{L}])полчаса(?=\s|[.,!?]|$)/u.test(f)) return 0.5;
  if (/(?:^|[^\p{L}])полтора\s+час[\p{L}]*(?=\s|[.,!?]|$)/u.test(f)) return 1.5;
  // Bare valandą / valandos / valandų (= 1 hour) when no digit + no number-word.
  if (
    /(?:^|[^\d])valand[ąoų](?=\s|[.,!?]|$)/.test(f) &&
    !/\d\s*valand/.test(f)
  ) {
    return 1;
  }
  // RU: bare «час» / «часа» (= 1 hour, «работал час») when no digit precedes.
  if (
    /(?:^|[^\p{L}\d])час(?:а|у)?(?=\s|[.,!?]|$)/u.test(f) &&
    !/\d\s*час/u.test(f) &&
    !/полчаса|полтора/u.test(f)
  ) {
    return 1;
  }
  return null;
}


/** Single-fragment duration parser. Handles:
 *    - bare digit forms ("3 valandas", "15 minučių"),
 *    - word-only forms ("keturias valandas", "penkiolika minučių", "valandą"),
 *    - compound hours+minutes ("valandą dvidešimt minučių" = 1h20min),
 *    - half-hour idioms ("valandą su puse" = 1.5h, "pusvalandį" = 0.5h).
 *
 *  Returns the canonical unit:
 *    - if any minutes contribution exists ⇒ result is normalized to minutes
 *      (e.g. 1h20min ⇒ 80 minutes). The composer can re-cast for display.
 *    - else hours / days as detected.
 *
 *  JS `\b` is ASCII-only and breaks on Lithuanian characters (`ą`, `ę`, etc.)
 *  — every boundary here uses explicit non-letter lookaround instead. */
function detectFragmentTime(
  fragment: string,
  language: GatedLanguage | null,
): { value: number; unitSlug: "hours" | "minutes" | "days" } | null {
  const f = fragment.toLowerCase();
  // Written numbers as digits, in every active locale ("dvi valandas",
  // "two hours", "dwie godziny", "zwei Stunden"), read by the same digit
  // readers. One lexicon, the chat preview's (DUPLICATION_AUDIT AI-9).
  const d = durationDigits(fragment, language).toLowerCase();
  const danish = language === "da";

  // Hours contribution (digit OR written number OR special idiom).
  let hours: number | null = null;
  const digitHourMatch = firstHours(f, DIGIT_HOURS_RX, danish) ?? firstHours(d, WORD_HOURS_RX, danish);
  if (digitHourMatch) hours = toNumber(digitHourMatch[1]);
  if (hours === null) hours = detectHoursWord(f);

  // "su puse" (LT) / «с половиной» (RU) = "and a half" — adds 0.5h to the
  // hours we already have.
  const andAHalf = /\s+su\s+puse/.test(f) || /\s+с\s+половиной/u.test(f);
  if (hours !== null && andAHalf) {
    hours = hours + 0.5;
  } else if (hours === null && andAHalf) {
    // "valandą su puse" already detected via detectHoursWord (= 1) plus +0.5;
    // but if hours is still null, default to 1.5.
    hours = 1.5;
  }

  // Minutes contribution.
  let minutes: number | null = null;
  const digitMinMatch = f.match(DIGIT_MINUTES_RX) ?? d.match(WORD_MINUTES_RX);
  if (digitMinMatch) minutes = toNumber(digitMinMatch[1]);

  // Days contribution (only used when no hours/minutes present — days don't
  // compound with sub-hour units in journal language).
  if (hours === null && minutes === null) {
    let days: number | null = null;
    const digitDayMatch = f.match(DIGIT_DAYS_RX) ?? d.match(WORD_DAYS_RX);
    if (digitDayMatch) days = toNumber(digitDayMatch[1]);
    if (days !== null) return { value: days, unitSlug: "days" };
  }

  if (hours !== null && minutes !== null) {
    // Compound — normalise to minutes for precision.
    return { value: hours * 60 + minutes, unitSlug: "minutes" };
  }
  if (hours !== null) return { value: hours, unitSlug: "hours" };
  if (minutes !== null) return { value: minutes, unitSlug: "minutes" };
  return null;
}

/**
 * A dot that is NOT a sentence boundary (issue #1689, the owner's own
 * sentence "5 val. programavau, 2 val. testavau" split into "5 val" +
 * "programavau" — the hours lost their activity and the activity its hours):
 *   - the abbreviation dot of a unit followed by a lower-case continuation
 *     ("5 val. programavau", "30 min. pertrauka", "2 ч. тестировал"). An
 *     upper-case continuation ("6 val. Glaisčiau sienas") still ends the
 *     sentence, so two items each stating their own time stay two items;
 *   - a dot or comma between two digits ("3.5 val.", "1,5 h");
 *   - a dot inside one token with no whitespace after it ("LabourMarket.ai",
 *     "www.imone.lt") — the name is one word, not two sentences.
 * Written against the ORIGINAL text (case matters for the first rule).
 */
const UNIT_ABBREVIATION_RX =
  /((?:^|[^\p{L}])(?:val|min|h|hrs?|u|d|ч|мин|vnt|kv|kg|m|м|шт)\.)(?=[ \t]+\p{Ll})/gu;
/** German "Std." stands before a capitalised noun as a rule ("5 Std. Fliesen
 *  verlegt", "4 Std. Wände gestrichen") — the lower-case test above would end
 *  the sentence after every German hour figure and the hours would lose
 *  their work. Its dot is protected before any letter. */
const DE_HOUR_ABBREVIATION_RX = /((?:^|[^\p{L}])std\.)(?=[ \t]+\p{L})/giu;
/** "incl.", "inkl." and "в т.ч." name a part of the figure before them, so
 *  their dots never end a phrase ("Worked 15 h, incl. 2 h coordination").
 *  Only before a digit or a lowercase word: "… incl. Then 2 h" still ends one
 *  (no `i` flag: with it `\p{Ll}` would match capitals too). German "inkl."
 *  also before a capital, since German nouns are capitalised ("inkl.
 *  Koordination 2 Stunden").
 *
 *  Never when a break word follows anywhere in the same phrase ("incl.
 *  break", "inkl. Kaffeepause", "incl. 30 min lunch break", "incl. travel
 *  time … with a short break"): the phrase then splits as it always did, so
 *  the break clause is dropped on its own, not with the day's total. Break
 *  words match inside a word, as the intake's break filter reads them. The
 *  phrase ends where `splitFragments` cuts it: a sentence end (a dot before a
 *  capital or a digit, "Std." excepted), "!", "?", a line break, ",", ";",
 *  "|" or a joining "ir" / "bei" / "и" / "and" / "en" / "und". Reading
 *  further could only leave the dot unprotected, which is the old split. */
const INCLUSION_ABBREVIATION_RX =
  /(?<!\p{L})(?:[Ii]nkl\.(?=[ \t]+[\d\p{L}])|(?:[Ii]ncl|[Тт]\.\s?ч)\.(?=[ \t]+[\d\p{Ll}]))(?!(?:(?!(?<![Ss]td)\.(?=[ \t]+[\p{Lu}\d])|[!?\n,;|]|[ \t]+(?:[Ii]r|[Bb]ei|[Ии]|[Aa]nd|[Ee]n|[Uu]nd)[ \t])[\s\S])*?(?:[Bb]reak|[Ll]unch|[Pp]au[sz]|[Mm]ittag|[Пп]ерерыв|[Оо]бед|[Pp]ertrauk|[Pp]iet|[Pp]rzerw))/gu;
const PROTECTED_DOT = "##DOT##";
const PROTECTED_COMMA = "##COMMA##";

/**
 * Replace every non-boundary dot/comma with the given marks so a later split
 * on `.` / `,` leaves them alone. Exported so the universal journal
 * fragmenter (`./journal-fragmenter`, the recognition side) protects the
 * SAME dots this extractor protects — two fragmenters, one rule; when both
 * cut at the same places a persisted phrase re-fragments to the derivation's
 * own ids (see `mapRecognitionToPersistedFragments`). Callers that need
 * index alignment pass single-character marks.
 */
export function protectNonBoundaryDots(
  text: string,
  marks: { readonly dot: string; readonly comma: string } = {
    dot: PROTECTED_DOT,
    comma: PROTECTED_COMMA,
  },
): string {
  return text
    .replace(INCLUSION_ABBREVIATION_RX, (m) => m.split(".").join(marks.dot))
    .replace(UNIT_ABBREVIATION_RX, (m) => m.replace(".", marks.dot))
    .replace(DE_HOUR_ABBREVIATION_RX, (m) => m.replace(".", marks.dot))
    .replace(/(\d)\.(\d)/g, `$1${marks.dot}$2`)
    .replace(/(\d),(\d)/g, `$1${marks.comma}$2`)
    .replace(/(\p{L})\.(\p{L})/gu, `$1${marks.dot}$2`);
}

function restoreProtected(fragment: string): string {
  return fragment
    .split(PROTECTED_DOT)
    .join(".")
    .split(PROTECTED_COMMA)
    .join(",")
    .replace(/##TEMA##/g, ",");
}

/** The folded written numbers as people write them, with their own letters. */
const TYPED: Readonly<Record<string, string>> = {
  a: "aąåä", c: "cčć", e: "eęėéë", i: "iįí", l: "lł", n: "nń", o: "oóöø", s: "sšś", u: "uųūü", z: "zžźż",
};
const TYPED_WORD_NUMBER = [WORD_NUMBER_SOURCE, SV_WORD_NUMBER_SOURCE, DA_WORD_NUMBER_SOURCE]
  .join("|")
  .replace(/[aceilnosuz]/gu, (ch) => `[${TYPED[ch]}]`);
/**
 * The colon that introduces an itemisation — "dirbau 9 val.: 5 val. X, 2
 * val. Y" — closes the header phrase. Only a colon followed by whitespace and
 * a digit, or a duration in words ("nine hours: five hours X"), splits (so
 * "tema: sienos" stays whole); the header is returned
 * separately so the multi-fragment pass can read it as the STATED TOTAL of
 * the items that follow, never as one more item.
 */
export const ITEMISING_COLON_RX = new RegExp(
  `:\\s+(?=\\d|(?:${TYPED_WORD_NUMBER})\\s+(?:${HOUR_UNIT_RX_SRC}|${MINUTE_UNIT_RX_SRC})(?![\\p{L}]))`,
  "iu",
);

/** sv "och", da "og" join two items that EACH state their time ("svejsede 3
 *  timer og malede 2 timer"), in a sentence of that language only. "rør og stål
 *  i 6 timer" is one item, "8 timer og 30 minutter" one duration. */
const OWN_ITEM_JOIN_RX = { sv: /,?\s+och\s+/giu, da: /,?\s+og\s+/giu } as const;
const OWN_DURATION_RX = /\d\s*(?:tim|t(?!\p{L})|h(?!\p{L})|min)/iu;
function splitOwnItems(text: string, language: GatedLanguage): string {
  return text.replace(OWN_ITEM_JOIN_RX[language], (join: string, at: number) => {
    // The clause on each side, its written numbers as digits.
    const before = durationDigits(text.slice(0, at).split(/[;!?\n|]|\.(?=\s+\p{Lu})/u).pop()!, language);
    const after = durationDigits(text.slice(at + join.length).split(/[;!?\n|]|\.(?!\d)/u)[0]!, language);
    const apart = OWN_DURATION_RX.test(before) && OWN_DURATION_RX.test(after) && !/^\d+\s*min/iu.test(after);
    return apart ? " | " : join;
  });
}

/** Split a free-text entry into discrete work fragments. */
function splitFragments(text: string): { parts: string[]; headerCount: number } {
  const language = gatedLanguage(text);
  // RU «и», EN "and", NL "en", DE "und" join work items the same way LT
  // "ir"/"bei" do ("5 hours tiling and 4 hours painting" is two items).
  // In Swedish and Danish "en" is the article ("en time"), never a joiner.
  const normalized = protectNonBoundaryDots(language ? splitOwnItems(text.replace(/\r/g, ""), language) : text.replace(/\r/g, ""))
    .replace(language ? /,\s*(ir|bei|и|and|und)\s+/gi : /,\s*(ir|bei|и|and|en|und)\s+/gi, " | ")
    .replace(language ? /\s+(ir|bei|и|and|und)\s+/gi : /\s+(ir|bei|и|and|en|und)\s+/gi, " | ");
  // Do not split on plain commas if the next chunk introduces a `tema:`
  // (theme) qualifier — the theme is metadata for the previous fragment,
  // not a new fragment. We protect it with a placeholder first.
  const protectedText = normalized.replace(/,\s*(tema\s*:)/giu, " ##TEMA## $1");
  const colonAt = protectedText.search(ITEMISING_COLON_RX);
  const header = colonAt > 0 ? protectedText.slice(0, colonAt) : "";
  const body = colonAt > 0 ? protectedText.slice(colonAt + 1) : protectedText;
  const toParts = (chunk: string): string[] => {
    const parts = chunk
      .split(/[.;!?\n|,]+/)
      // A protected abbreviation dot left LAST in its part ("Mūrijau sieną
      // 5 val. | klojau…") is trailing punctuation again — dropped, so the
      // persisted phrase reads exactly as it did before the protection.
      .map((s) => restoreProtected(s).trim().replace(/[.]+$/, ""))
      .filter((s) => s.length > 0);
    // One activity followed by a comma and its duration is one work item.
    // Keep the person's phrase intact. Never bridge sentences, join several
    // activities, or add a duration to an item that already has one.
    const content = chunk.trim().replace(/[.!?]+$/, "");
    if (
      parts.length === 2 &&
      /^[^.;!?\n|,]+,[^.;!?\n|,]+$/.test(content) &&
      detectFragmentTime(parts[0]!.toLowerCase(), language) === null &&
      isTimeOnlyFragment(parts[1]!, language) &&
      detectFragmentTime(parts[1]!.toLowerCase(), language) !== null &&
      !describesWhereOnly(parts[0]!) &&
      recognizeSkills(workPartOf(parts[0]!), RECOGNITION_LIMIT).filter(
        (skill) => skill.via === "exact" || skill.via === "synonym",
      ).length === 1
    ) return [restoreProtected(content).replace(/[.]+$/, "")];
    return parts;
  };
  const headerParts = header ? toParts(header) : [];
  return { parts: [...headerParts, ...toParts(body)], headerCount: headerParts.length };
}

/** True when every word in the fragment is part of a time/numeric idiom
 *  (cardinal numeral, duration noun, "su"/"puse"/"ir"/"bei", or a digit). */
function isTimeOnlyFragment(fragment: string, language: GatedLanguage | null): boolean {
  const TIME_TOKENS = new Set([
    "su",
    "puse",
    "ir",
    "bei",
    "pusvaland",
    "pusvalandį",
    "pusvalandi",
    // RU time-idiom tokens («два часа с половиной», «полчаса», «и»).
    "с",
    "половиной",
    "полчаса",
    "полтора",
    "и",
    // DA / SV "en time og tredive minutter", "en halv timme"
    "en",
    "et",
    "ett",
    "halv",
    "og",
    "och",
  ]);
  const words = fragment
    .toLowerCase()
    .replace(/[.,;!?]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  for (const w of words) {
    if (isTimeToken(w, TIME_TOKENS, language)) continue;
    return false;
  }
  return true;
}

/** One lower-cased word that belongs to a time expression: a digit, a
 *  duration noun (the LT / RU vocabulary `findAllTimes` reads) or an idiom
 *  token. Exactly the per-word test `isTimeOnlyFragment` always applied. */
function isTimeToken(w: string, idiom: ReadonlySet<string>, language: GatedLanguage | null = null): boolean {
  if (/^\d+(?:[.,]\d+)?$/.test(w)) return true;
  if (isDurationUnitWord(w)) return true;
  // A written number ("dvi", "two", "пять", "zwei") is part of a duration the
  // same way a digit is: the shared lexicon (DUPLICATION_AUDIT AI-9).
  if (parseWordNumber(w, language) !== null) return true;
  return idiom.has(w);
}

const WHERE_IDIOM_TOKENS: ReadonlySet<string> = new Set([
  "su",
  "puse",
  "с",
  "половиной",
]);
/** The bare work verb names no trade: "dirbau virtuvėje" is still only a
 *  place. First-person and plural past forms, lt/en/ru/nl/de. */
const GENERIC_WORK_VERB_RX =
  /^(?:dirbau|dirbome|dirbom|worked|working|работал|работала|работали|gewerkt|werkte|gearbeitet)$/u;
/** LT place prepositions that take a noun after them: "ant stogo", "prie
 *  kasos", "pas klientą", "po tiltu". */
const LT_PLACE_PREPOSITION_RX = /^(?:ant|prie|pas|po|virš|virs|šalia|salia|už|uz|tarp)$/u;
/** LT verb endings that can never be a locative noun — 1st person past
 *  ("klijavau", "glaisčiau") and the plural past / present forms ("dirbome",
 *  "dažėme", "dirbate", "klojame"). The plural check needs length so that
 *  "kieme" (in the yard) and "name" (in the house) stay places. */
const LT_VERB_ENDING_RX = /(?:au|iau)$/u;
const LT_PLURAL_VERB_ENDING_RX = /(?:ome|ėme|eme|ote|ėte|ete|ate|iate|ime|ite|ame)$/u;
/** LT genitive endings a modifier carries before a locative noun: "sporto
 *  salėje", "mokyklos virtuvėje", "kliento bute", "prekybos centre". */
const LT_GENITIVE_ENDING_RX = /(?:o|os|ų|u|io|ios|ies|aus|iaus|ės|es|ių)$/u;

/**
 * An item that says only WHERE (issue #1689, measured 2026-09-12). Under a
 * header that names the work — "9 val. klijavau plyteles: 5 val. virtuvėje,
 * 4 val. vonioje" — an item that is nothing but a time and a place phrase
 * describes where the header's work happened, not a second kind of work.
 * Measured over 238 locative place phrases (lt / en / ru / nl / de): about
 * fifty of them are ALSO lexicon needles for a trade (kitchen → cooking,
 * warehouse, factory, garden, stable, till, roof, barbershop …), so the
 * tiler's 5 h in the kitchen were 5 h of cooking on both the intake and
 * the recognition side. The rule is structural — the shape of the phrase,
 * never a list of banned place words:
 *   - after the time tokens (and an optional bare work verb, which names no
 *     trade) only letters remain, one to four words;
 *   - LT: a place preposition + one or two words ("ant stogo", "prie
 *     kasos"), or a locative noun — every LT locative ends in -e
 *     ("virtuvėje", "sandėlyje", "salone", "namuose") — alone or behind one
 *     genitive modifier ("sporto salėje", "mokyklos virtuvėje"). A verb
 *     form ("glaisčiau", "klijavome") is never a place, so an item that
 *     names its own work keeps its own reading;
 *   - EN / RU / NL / DE: a place preposition, an optional article, one to
 *     three words ("in the kitchen", «на складе», "in de keuken", "im
 *     Lager", "at the till", "on site").
 * Only the two stated-total rules read this (the extractor's inheritance
 * and the recognition side's lane 4c): a bare place item with NO header —
 * "Dirbau virtuvėje 5 val." — is untouched, because nothing else says what
 * was done there.
 */
export function describesWhereOnly(phrase: string): boolean {
  const words = phrase
    .replace(/[.,;:!?]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
    .filter((w) => !isTimeToken(w, WHERE_IDIOM_TOKENS));
  if (words.length === 0) return false;
  if (words.some((w) => !/^\p{L}+$/u.test(w))) return false;
  if (GENERIC_WORK_VERB_RX.test(words[0])) words.shift();
  if (words.length === 0 || words.length > 4) return false;
  const [first, ...tail] = words;
  const last = words[words.length - 1];

  // EN / RU / NL / DE: preposition-led phrase.
  const en = /^(?:in|at|on|inside|outside)$/u;
  const ru = /^(?:в|во|на|у)$/u;
  const nl = /^(?:in|op|bij|achter|aan)$/u;
  const de1 = /^(?:im|am|beim)$/u;
  const de2 = /^(?:in|an|auf|bei)$/u;
  if (en.test(first) || ru.test(first) || nl.test(first) || de1.test(first)) {
    const rest = tail.filter((w, i) => !(i === 0 && /^(?:the|a|an|de|het|een)$/u.test(w)));
    return rest.length >= 1 && rest.length <= 3;
  }
  if (de2.test(first) && tail.length >= 2 && /^(?:der|den|dem)$/u.test(tail[0])) {
    return tail.length - 1 <= 3;
  }

  // LT: preposition + noun, or a locative noun with at most one modifier.
  if (LT_PLACE_PREPOSITION_RX.test(first)) {
    return tail.length >= 1 && tail.length <= 2;
  }
  if (words.length > 2) return false;
  if (last.length < 4 || !last.endsWith("e")) return false;
  if (LT_VERB_ENDING_RX.test(last)) return false;
  if (last.length >= 6 && LT_PLURAL_VERB_ENDING_RX.test(last)) return false;
  if (words.length === 2) {
    if (LT_VERB_ENDING_RX.test(first)) return false;
    if (first.length >= 6 && LT_PLURAL_VERB_ENDING_RX.test(first)) return false;
    if (!LT_GENITIVE_ENDING_RX.test(first)) return false;
  }
  return true;
}

/**
 * The part of a phrase that names the WORK, with a trailing where-phrase
 * taken off (issue #1689, measured on production 2026-09-12: "5 hours tiling
 * in the kitchen" auto-added `cooking` to the CV beside tiling — the kitchen
 * is where the tiling happened, not a second trade; the same for "Klijavau
 * plyteles virtuvėje", "4 Std. gestrichen im Lager", «клал плитку на кухне»).
 * The #1711 rule (`describesWhereOnly`) decides place-only ITEMS under a
 * header; this is the same grammar read at the END of one phrase.
 *
 * The rule is cautious by construction: the shortest trailing chunk (one to
 * four words) that `describesWhereOnly` accepts is taken off ONLY when the
 * head already names work at a strong tier (exact / synonym). A bare place
 * ("Dirbau virtuvėje 5 val.") keeps its whole phrase — the place is the only
 * signal and the lexicon reads it as the kitchen's work by design; a head
 * that names nothing ("Dėjau plytelę" written without the ę) keeps its
 * object. Time tokens inside the tail are ignored by `describesWhereOnly`, so
 * "Programavau ofise 5 val." → "Programavau" for recognition; the extractor
 * reads the time from the full phrase as before.
 */
export function workPartOf(phrase: string): string {
  const words = phrase.trim().split(/\s+/u).filter(Boolean);
  for (let n = 1; n <= 4 && n < words.length; n++) {
    const tail = words.slice(-n).join(" ");
    if (!describesWhereOnly(tail)) continue;
    const head = words.slice(0, -n).join(" ");
    const strong = recognizeSkills(head, 8).some(
      (m) => m.via === "exact" || m.via === "synonym",
    );
    if (strong) return head;
  }
  return phrase;
}

/** Sum two duration values, normalising to minutes when one of them is in
 *  minutes (so 2h + 15min becomes 135 minutes). */
function addTimes(
  a: { value: number; unitSlug: "hours" | "minutes" | "days" },
  b: { value: number; unitSlug: "hours" | "minutes" | "days" },
): { value: number; unitSlug: "hours" | "minutes" | "days" } {
  // Days never combine with hours/minutes in journal language. When exactly
  // one side is days, the hours/minutes side is the recorded time — the same
  // rule `detectFragmentTime` applies inside one fragment (days count only
  // when no hours/minutes are present). Returning `a` unconditionally kept
  // "25 d." (a date, "the 25th") as 25 DAYS and dropped the "6 valandas" that
  // followed it (production walk 2026-09-28).
  if (a.unitSlug === "days" && b.unitSlug === "days") return a;
  if (a.unitSlug === "days") return b;
  if (b.unitSlug === "days") return a;
  const aMin = a.unitSlug === "hours" ? a.value * 60 : a.value;
  const bMin = b.unitSlug === "hours" ? b.value * 60 : b.value;
  const total = aMin + bMin;
  // Result stays in minutes whenever a fractional or sub-hour part exists.
  if (total % 60 !== 0) return { value: total, unitSlug: "minutes" };
  return { value: total / 60, unitSlug: "hours" };
}

/** Post-split fragment merge: when fragment N is purely a duration
 *  descriptor ("Dvi valandas") and fragment N+1 carries the activity
 *  ("penkiolika minučių glaiščiau sienas"), join them so the worker
 *  sees ONE card with the combined time + the right activity. Otherwise
 *  the worker would have to attach an activity to the orphan time card
 *  by hand (the v3 unknown-phrase flow). */
function mergeContinuationFragments(
  fragments: JournalFragmentSuggestion[],
  language: GatedLanguage | null,
  apart: ReadonlySet<JournalFragmentSuggestion> = new Set(),
): JournalFragmentSuggestion[] {
  const out: JournalFragmentSuggestion[] = [];
  let i = 0;
  while (i < fragments.length) {
    const cur = fragments[i];
    const next = fragments[i + 1];
    const curHasNoActivity =
      cur.activitySlug === null && cur.activityLabel === null;
    // A part that opens with "iš jų" and is otherwise only a figure takes its
    // own minutes too: "iš jų 1 val. | 30 min. vairavau" is 1.5 h of driving.
    const curIsTimeOnly =
      cur.time !== null &&
      curHasNoActivity &&
      (isTimeOnlyFragment(cur.rawPhrase, language) ||
        (next?.time?.unitSlug === "minutes" &&
          OPENS_WITH_INCLUDED_PART_RX.test(cur.rawPhrase) &&
          isTimeOnlyFragment(cur.rawPhrase.replace(OPENS_WITH_INCLUDED_PART_RX, ""), language)));
    // A phrase that opens with "iš jų" / "including" is a part OF the figure
    // before it, never its continuation: "15 val., iš jų 2 val. …" stays 13 + 2.
    if (
      curIsTimeOnly &&
      next &&
      next.time !== null &&
      !opensAsIncludedPart(next.rawPhrase, language) &&
      !apart.has(cur)
    ) {
      const mergedTime = addTimes(cur.time!, next.time);
      const mergedRaw = `${cur.rawPhrase} ir ${next.rawPhrase}`.trim();
      out.push({
        rawPhrase: mergedRaw,
        time: mergedTime,
        activitySlug: next.activitySlug,
        activityLabel: next.activityLabel,
        isUnknown:
          mergedTime !== null &&
          next.activitySlug === null &&
          next.activityLabel === null,
      });
      i += 2;
      continue;
    }
    out.push(cur);
    i += 1;
  }
  return out;
}

/** Minutes of a fragment time, for comparing a stated total with its items.
 *  `days` never converts (no approved workday length), so a total in days is
 *  never matched against items in hours. */
function timeInMinutes(t: {
  value: number;
  unitSlug: "hours" | "minutes" | "days";
}): number | null {
  if (t.unitSlug === "hours") return t.value * 60;
  if (t.unitSlug === "minutes") return t.value;
  return null;
}

/** Words that say the figure AFTER them is part of the total before:
 *  "iš jų", "iš kurių", "įskaitant", "įskaičiuojant", "tarp jų", "including",
 *  "incl.", "includes", "of which", "в том числе", "в т.ч.", "из них",
 *  "включая", "waarvan", "inclusief", "davon", "darunter", "inkl.",
 *  "inklusive", "w tym", "z czego", "wliczając", "łącznie z". Read only in
 *  front of the part's own figure ("Then 2 hours of paperwork including
 *  invoices" is not a part). */
const INCLUDED_PART_RX =
  /(?<!\p{L})(?:iš\s+jų|is\s+ju|iš\s+kurių|is\s+kuriu|įskaitant|iskaitant|įskaičiuojant|iskaiciuojant|tarp\s+jų|tarp\s+ju|tame\s+skaičiuje|tame\s+skaiciuje|including|includes|incl\.?|of\s+which|of\s+these|в\s+том\s+числе|в\s+т\.\s?ч\.?|из\s+них|из\s+которых|включая|waarvan|inclusief|davon|darunter|inkl\.?|inklusive|einschließlich|einschliesslich|w\s+tym|z\s+czego|wliczając|wliczajac|łącznie\s+z|lacznie\s+z)(?!\p{L})/iu;
/** The same words OPENING a phrase: "iš jų dvi valandos …" (a figure in
 *  words has no digit to stand in front of). */
const OPENS_WITH_INCLUDED_PART_RX = new RegExp(`^\\s*(?:${INCLUDED_PART_RX.source.replace(/^\(\?<!\\p\{L\}\)/, "")})`, "iu");
/** Where a phrase's figure starts: its first digit, or its first written
 *  number ("In total eight hours" → at "eight"). Every lead and head below is
 *  read in front of the figure, and a figure in words has no digit
 *  (DUPLICATION_AUDIT AI-9; review on #3720). -1 when there is none. */
function figureStart(rawPhrase: string, language: GatedLanguage | null): number {
  const digit = rawPhrase.search(/\d/);
  for (const m of rawPhrase.matchAll(/\p{L}+/gu)) {
    const at = m.index ?? -1;
    if (digit >= 0 && at > digit) break;
    if (parseWordNumber(m[0], language) !== null) return at;
  }
  return digit;
}

/** True when a phrase introduces itself as part of the figure before it. */
function opensAsIncludedPart(rawPhrase: string, language: GatedLanguage | null): boolean {
  const digit = figureStart(rawPhrase, language);
  return OPENS_WITH_INCLUDED_PART_RX.test(rawPhrase) || (digit > 0 && INCLUDED_PART_RX.test(rawPhrase.slice(0, digit)));
}
/** A part whose DURATION is written in brackets: "… koordinavimas (2 val. per
 *  dieną)". A bracketed count of anything else ("(2 sluoksniai)") is not. */
const BRACKETED_DURATION_RX = new RegExp(
  `\\(\\s*\\d+(?:[.,]\\d+)?\\s*(?:${HOUR_UNIT_RX_SRC}|${MINUTE_UNIT_RX_SRC})`,
  "iu",
);
/** A sentence that SAYS figures are inside the day, not on top of it:
 *  "šios 2 valandos įeina į 15 valandų", "tos 2 valandos yra 15 valandų
 *  dalis", "ne papildomos", "included in", "not extra", "входят", "enthalten",
 *  "wliczone". */
const RESTATEMENT_CUE_RX =
  /(?<!\p{L})(?:įeina|ieina|įeinančios|įskaičiuot\p{L}*|iskaiciuot\p{L}*|dalis|dalį|dali|ne\s+(?:\p{L}+\s+){0,3}papildom\p{L}*|neprided\p{L}*|ne\s+prided\p{L}*|included|inclusive|is\s+part\s+of|are\s+part\s+of|part\s+of\s+the|not\s+(?:\p{L}+\s+){0,2}(?:extra|additional)|not\s+on\s+top|входят|входит|включен\p{L}*|не\s+дополнительно|inbegrepen|niet\s+extra|enthalten|inbegriffen|nicht\s+zusätzlich|wliczon\p{L}*|zawart\p{L}*|nie\s+dodatkow\p{L}*)(?!\p{L})/iu;
/** Words that put a figure ON TOP of the day ("vakare dar 2 val.",
 *  "papildomai", "po darbo", "additionally", "after work", "дополнительно",
 *  "после работы", "zusätzlich", "po pracy"): such an item is never read as
 *  a part of the stated total, nor as its rest. */
const EXTRA_WORK_RX =
  /(?<!\p{L})(?:dar|papildomai|po\s+darbo|additionally|also|extra|plus|on\s+top|after\s+work|ещё|еще|дополнительно|после\s+работы|nog|na\s+het\s+werk|zusätzlich|zusaetzlich|nach\s+der\s+arbeit|nach\s+feierabend|dodatkowo|po\s+pracy)(?!\p{L})/iu;
/** Words that mark a figure as the WHOLE day when it is said AGAIN: "iš
 *  viso 15", "kartu 15", "in total", "altogether", "всего", "insgesamt". */
const RESTATED_TOTAL_WORD_RX =
  /(?<!\p{L})(?:iš\s+viso|is\s+viso|viso|kartu|in\s+total|total|altogether|всего|итого|totaal|insgesamt|łącznie|lacznie)(?!\p{L})/iu;

/** A total word standing RIGHT in front of a figure: "iš viso 15", "kartu:
 *  15", "in total 15", "altogether 15". */
const RESTATED_TOTAL_LEAD_RX = new RegExp(`(?:${RESTATED_TOTAL_WORD_RX.source})\\s*[:–-]?\\s*$`, "iu");
/** The cues that, RIGHT in front of a figure, say that figure is the day said
 *  AGAIN ("įeina į 15", "included in the 15", "входят в 15"), with at most two
 *  short linking words between. Words that name a part ("dalis", "part of
 *  the") are not among them: "antroji dalis – 4 val." is the second 4-hour
 *  block, not the first one said again. A cue further back in the phrase
 *  speaks about something else ("Vakare didžiąją dalį laiko lauke 4 val." is
 *  a 4-hour item). */
const TOTAL_AGAIN_CUE_RX =
  /(?<!\p{L})(?:įeina|ieina|įeinančios|įskaičiuot\p{L}*|iskaiciuot\p{L}*|ne\s+(?:\p{L}+\s+){0,3}papildom\p{L}*|neprided\p{L}*|ne\s+prided\p{L}*|included|inclusive|is\s+part\s+of|are\s+part\s+of|not\s+(?:\p{L}+\s+){0,2}(?:extra|additional)|not\s+on\s+top|входят|входит|включен\p{L}*|не\s+дополнительно|inbegrepen|niet\s+extra|enthalten|inbegriffen|nicht\s+zusätzlich|wliczon\p{L}*|zawart\p{L}*|nie\s+dodatkow\p{L}*)(?!\p{L})/iu;
const TOTAL_AGAIN_LEAD_RX = new RegExp(
  `(?:${TOTAL_AGAIN_CUE_RX.source})\\s*[:–-]?\\s*(?:\\p{L}{1,3}\\s+){0,2}$`,
  "iu",
);

/** Words that name a PART OF THE DAY ("ryte", "vakare", "naktį", "po pietų",
 *  "in the morning", "evening", "утром", "вечером", "abends", "rano",
 *  "wieczorem"). A figure with one in front of it, or in its own phrase, is a
 *  block of the day, never the day said again: "Ryte 4 val., vakare iš viso 4
 *  val." and "Ryte 4 val. dirbau vienas, vakare kartu 4 val." are 8 h. German
 *  bare "morgen" is "tomorrow", so only "morgens" / "am Morgen" count. */
const PART_OF_DAY_RX =
  /(?<!\p{L})(?:ryte|rytą|ryta|ryto|vakare|vakarą|vakara|vakaro|pavakare|naktį|nakti|nakčia|naktis|po\s+pietų|po\s+pietu|popiet|prieš\s+pietus|pries\s+pietus|morning|mornings|evening|evenings|afternoon|afternoons|night|nights|tonight|утром|вечером|днём|днем|ночью|утра|вечера|ночи|после\s+обеда|morgens|am\s+morgen|vormittags|nachmittags|abends|nachts|abend|rano|wieczorem|po\s+południu|po\s+poludniu|w\s+nocy|ochtends|middags|avonds)(?!\p{L})/iu;

/** A span of the WHOLE day, from its start to its end, with at most one word
 *  on each side ("nuo (ankstyvo) ryto iki (vėlaus) vakaro", "from (early)
 *  morning till (late) evening", "с утра до вечера", "von morgens bis abends",
 *  "od rana do wieczora", "van 's ochtends tot 's avonds"). Removed before the
 *  part-of-day test, so "Iš viso 15 val. nuo ryto iki vėlaus vakaro" still
 *  says the 15 again. A span that starts or ends inside the day ("nuo
 *  trečios iki vakaro", "from noon to evening") is a block and is kept. */
const WHOLE_DAY_SPAN_RX =
  /(?<!\p{L})(?:nuo\s+(?:\p{L}+\s+)?ryto\s+iki\s+(?:\p{L}+\s+)?(?:vakaro|nakties)|from\s+(?:the\s+)?(?:\p{L}+\s+)?morning\s+(?:till|until|to)\s+(?:the\s+)?(?:\p{L}+\s+)?(?:evening|night)|с\s+(?:\p{L}+\s+)?утра\s+до\s+(?:\p{L}+\s+)?(?:вечера|ночи)|von\s+(?:\p{L}+\s+)?morgens\s+bis\s+(?:\p{L}+\s+)?(?:abends|nachts)|od\s+(?:\p{L}+\s+)?rana\s+do\s+(?:\p{L}+\s+)?(?:wieczora|nocy)|van\s+(?:'s\s+)?(?:\p{L}+\s+)?ochtends\s+tot\s+(?:'s\s+)?(?:\p{L}+\s+)?(?:avonds|nachts))(?!\p{L})/giu;
const namesPartOfDay = (text: string): boolean => PART_OF_DAY_RX.test(text.replace(WHOLE_DAY_SPAN_RX, " "));

/** Referring words that may stand before an inclusion word without making
 *  it speak about something else: "This includes 2 hours …", "Tai įskaitant
 *  …". */
const REFERRING_WORD_RX =
  /^(?:this|that|these|those|which|it|tai|šis|ši|šios|šie|jos|tos|это|das|dies|dieses|to)$/iu;

/** Minutes back in the unit a person reads best. */
function minutesAsTime(minutes: number): { value: number; unitSlug: "hours" | "minutes" } {
  return minutes % 15 === 0
    ? { value: minutes / 60, unitSlug: "hours" }
    : { value: minutes, unitSlug: "minutes" };
}

/** Where each fragment stood: the sentence it belongs to. A sentence ends at
 *  ".", "!", "?" or "…" followed by a capital letter or a digit, or at a line
 *  break — so "2 val. vairavau" (an abbreviation dot) never ends one. */
export type FragmentSentences = {
  readonly sentenceOf: ReadonlyMap<JournalFragmentSuggestion, number>;
  readonly sentences: readonly string[];
};

/** Abbreviations that end with a dot inside a sentence ("2 val. vairavau"). */
const ABBREVIATION_BEFORE_DOT_RX =
  /(?:^|[^\p{L}])(?:val|min|h|hr|hrs|std|godz|ч|час|мин|d|nr|pvz|vnt|kt|t\.\s?y|etc|incl|inkl)$/iu;

function sentenceStarts(text: string): number[] {
  const starts = [0];
  for (const m of text.matchAll(/\n+|[!?…]+\s+|\.+\s+/gu)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    if (m[0].startsWith(".")) {
      const before = text.slice(Math.max(0, at - 12), at);
      const next = text.slice(end, end + 1);
      // "2 val. vairavau" goes on; "2 val. Vakare …" and "vairavau. vakare …" end.
      if (ABBREVIATION_BEFORE_DOT_RX.test(before) && !/\p{Lu}/u.test(next)) continue;
    }
    starts.push(end);
  }
  return starts;
}

function numbersIn(text: string, language: GatedLanguage | null): number[] {
  return [...digitizeWordNumbers(text, language).matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
}

/**
 * A DAY TOTAL THAT CONTAINS ITS PARTS (#3354; owner rule 2026-11-14: a 15-hour
 * day already includes its 2 hours of coordination — never count 17).
 * "15 val., iš jų 2 val. koordinavimas", "Darbo laikas: 15 valandų. …
 * (2 valandos koordinavimo)" and "15 valandų … 13 valandų …, 2 valandos …
 * Šios 2 valandos įeina į 15 valandų" each state ONE 15-hour day.
 *
 * Only an EXPLICIT signal makes a figure part of a total — never size or
 * position alone ("Ryte 4 val., vakare 4 val." stays 8 h; "Darbo laikas: 8
 * val. Viršvalandžiai: 2 val." stays 10 h):
 *   - a part says so in front of its own figure ("iš jų 2 val.", "including
 *     2 h") or writes its duration in brackets ("(2 val. …)"); the items that
 *     follow it in the SAME sentence continue that list; or
 *   - a sentence says the figures are inside the day ("Šios 2 valandos įeina
 *     į 15 valandų", "ne 2 valandos papildomai", "kartu 15 valandų"). Such a
 *     repetition is not an item, and the person's other figures after the
 *     total are its parts.
 * The total is the first figure in hours or minutes and names no work of its
 * own (a date such as "Lapkričio 6 d." is not a total). An item that says it
 * is on top of the day ("vakare dar 2 val.") is never a part. Every part must
 * be smaller than the total and together they must not exceed it. The parts
 * keep their time; the rest of the day becomes one item carrying the total's
 * own words (still asking the person to name the work when it names none).
 * Any other item stays an item; the stated total then no longer matches the
 * items, and the save sets it aside visibly (#1689) instead of hiding hours.
 *
 * A colon header ALONE is not a signal here: "9 val. …: 5 val. …, 2 val. …"
 * keeps the #1689 rule (`separateStatedTotal` below).
 */
function containedTotal(
  fragments: JournalFragmentSuggestion[],
  where: FragmentSentences,
  language: GatedLanguage | null,
): {
  fragments: JournalFragmentSuggestion[];
  statedTotal: JournalSuggestions["statedTotal"];
  apart: ReadonlySet<JournalFragmentSuggestion>;
} | null {
  const inHoursOrMinutes = fragments.filter((f) => f.time !== null && f.time.unitSlug !== "days");
  if (inHoursOrMinutes.length < 2) return null;
  const total = inHoursOrMinutes[0];
  const namesNoWork = (f: JournalFragmentSuggestion) => f.activitySlug === null && f.activityLabel === null;
  if (!namesNoWork(total)) return null;
  const totalMin = timeInMinutes(total.time!);
  if (totalMin === null || totalMin <= 0) return null;
  const later = inHoursOrMinutes.slice(1);
  const minutesOf = (f: JournalFragmentSuggestion) => timeInMinutes(f.time!) ?? 0;
  const sentenceIndex = (f: JournalFragmentSuggestion) => where.sentenceOf.get(f) ?? -1;
  const sentenceText = (f: JournalFragmentSuggestion) => where.sentences[sentenceIndex(f)] ?? f.rawPhrase;
  const same = (a: number, b: number) => Math.abs(a - b) < 1;

  // What stands in front of a figure in its own sentence, back to the figure
  // before it there (or to the sentence start): "Ryte 4 val., vakare iš viso 4
  // val." → ", vakare iš viso"; "In the evening, in total 4 h." → "In the
  // evening, in total".
  const sinceFigureBefore = (f: JournalFragmentSuggestion): string => {
    const sentence = sentenceText(f);
    const at = sentence.indexOf(f.rawPhrase);
    if (at < 0) return "";
    const i = inHoursOrMinutes.indexOf(f);
    const prev = i > 0 ? inHoursOrMinutes[i - 1] : undefined;
    if (!prev || sentenceIndex(prev) !== sentenceIndex(f)) return sentence.slice(0, at);
    const prevAt = sentence.lastIndexOf(prev.rawPhrase, at);
    return prevAt < 0 ? "" : sentence.slice(prevAt + prev.rawPhrase.length, at);
  };

  // 1. Repetitions the person explains as being INSIDE the day.
  const restatements = new Set<JournalFragmentSuggestion>();
  for (const f of later) {
    if (!namesNoWork(f)) continue;
    const m = minutesOf(f);
    const equalsTotal = same(m, totalMin);
    const equalsAnother = later.some((g) => g !== f && same(minutesOf(g), m));
    const sentence = sentenceText(f);
    const sentenceNamesTheTotal = numbersIn(sentence, language).some((n) => n === total.time!.value);
    // Said again AS the total: the cue or the total word stands right in front
    // of the figure ("tai įeina į 15 valandų", "kartu 15 valandų", "iš viso
    // 15 val."), not anywhere in the phrase ("4 val. kartu su kolega").
    const digit = figureStart(f.rawPhrase, language);
    const lead = digit > 0 ? f.rawPhrase.slice(0, digit) : "";
    // A block of the day is never the day said again: the part of the day is
    // read in front of THIS figure or in its own phrase ("vakare iš viso 4
    // val.", "iš viso 4 val. vakare"), never elsewhere in the sentence
    // ("Vakare 2 valandos koordinavimo, jos įeina į 15 valandų" restates the
    // 15), and a span of the whole day is not a block ("Iš viso 15 val. nuo
    // ryto iki vakaro" restates the 15).
    const blockOfTheDay = namesPartOfDay(sinceFigureBefore(f) + f.rawPhrase);
    const restatesTotal =
      equalsTotal && !blockOfTheDay && (TOTAL_AGAIN_LEAD_RX.test(lead) || RESTATED_TOTAL_LEAD_RX.test(lead));
    const restatesAnother =
      equalsAnother && !blockOfTheDay && RESTATEMENT_CUE_RX.test(sentence) && sentenceNamesTheTotal;
    if (restatesTotal || restatesAnother) restatements.add(f);
  }

  // 2. The parts.
  const candidates = later.filter((f) => !restatements.has(f) && !EXTRA_WORK_RX.test(f.rawPhrase));
  // Brackets are a signal only under a LABELLED day ("Darbo laikas: 15
  // valandų. … (2 valandos …)"); after "Dirbau 8 val." they are only style.
  const totalSentence = sentenceText(total);
  const totalLabelled =
    /^[^:\n]{1,60}:\s*(?:\p{L}+\s+){0,2}\d/u.test(totalSentence.trim()) || RESTATED_TOTAL_LEAD_RX.test(
      total.rawPhrase.slice(0, Math.max(0, figureStart(total.rawPhrase, language))),
    );
  // An inclusion word speaks about the FIGURE before it only when nothing but
  // punctuation (or one referring word) stands between them: "Dirbau 15 val.,
  // iš jų 2 val. …" and "Worked 15 hours. This includes 2 hours …" are parts
  // of the 15; in "Dirbau 8 val. Vakare mokymai, iš jų 2 val. praktikos" the 2
  // hours are part of the training, on top of the 8.
  const speaksOfFigureBefore = (f: JournalFragmentSuggestion): boolean => {
    const digit = figureStart(f.rawPhrase, language);
    const head = digit > 0 ? f.rawPhrase.slice(0, digit) : f.rawPhrase;
    const hit = INCLUDED_PART_RX.exec(head);
    if (!hit) return false;
    const words = (sinceFigureBefore(f) + head.slice(0, hit.index)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words.length === 0 || (words.length === 1 && REFERRING_WORD_RX.test(words[0]!));
  };
  const marked = (f: JournalFragmentSuggestion): boolean =>
    (opensAsIncludedPart(f.rawPhrase, language) && speaksOfFigureBefore(f)) ||
    (totalLabelled && BRACKETED_DURATION_RX.test(f.rawPhrase));
  let parts: JournalFragmentSuggestion[];
  if (restatements.size > 0) {
    parts = candidates;
  } else {
    // "Of which" belongs to the figure right before it: the list must open
    // straight after the total. "Dirbau 8 val. Klijavau plyteles 6 val., iš jų
    // 2 val. vonioje" says 2 of the 6, not of the 8.
    const firstAfterTotal = later.find((f) => !restatements.has(f));
    if (!firstAfterTotal || !marked(firstAfterTotal)) return null;
    const opened = sentenceIndex(firstAfterTotal);
    const from = later.indexOf(firstAfterTotal);
    parts = candidates.filter((f) => marked(f) || (sentenceIndex(f) === opened && later.indexOf(f) > from));
  }
  if (parts.some((p) => minutesOf(p) >= totalMin)) return null;
  const partsMin = parts.reduce((sum, p) => sum + minutesOf(p), 0);
  if (partsMin > totalMin) return null;
  if (parts.length === 0 && restatements.size === 0) return null;

  const restMin = totalMin - partsMin;
  const partSet = new Set(parts);
  const others = later.filter((f) => !restatements.has(f) && !partSet.has(f));
  // The person may name the rest of the day themselves: in "Dirbau 15 val.,
  // iš jų 2 val. koordinavimas. 13 val. programavau." the 13 hours ARE the
  // rest, not 13 more. Items that add up to the rest exactly fill it — the
  // person's own sum, read as the #1689 sum check reads it. Otherwise the
  // items that do not say they are on top ("dar", "po darbo") fill it when
  // they add up to it, and the ones that do stay on top.
  const sumOf = (list: JournalFragmentSuggestion[]) => list.reduce((sum, f) => sum + minutesOf(f), 0);
  const plain = others.filter((f) => !EXTRA_WORK_RX.test(f.rawPhrase));
  const inside =
    restMin > 0 && others.length > 0 && same(sumOf(others), restMin)
      ? others
      : restMin > 0 && plain.length > 0 && same(sumOf(plain), restMin)
        ? plain
        : [];
  const insideSet = new Set(inside);
  const restNamed = inside.length > 0;
  const out: JournalFragmentSuggestion[] = [];
  // The rest is a whole figure: the continuation merge ("8 val. | 30 min.")
  // must never glue it onto the part after it ("Darbo laikas: 15 valandų. …
  // (2 valandos …)" stays 13 + 2, not one 15 h item). A stray date before it
  // ("6 d.") may still fold into it, and parts still join their own minutes.
  const apart = new Set<JournalFragmentSuggestion>();
  for (const f of fragments) {
    if (restatements.has(f)) continue;
    if (f !== total) {
      out.push(f);
      continue;
    }
    // The rest of the day, in the person's own words; nothing when the parts
    // (or the items the person named) already fill it. It still names no work,
    // so it stays `isUnknown` and the composer keeps asking the person to name it.
    if (restMin > 0 && !restNamed) {
      const rest = { ...f, time: minutesAsTime(restMin) };
      apart.add(rest);
      out.push(rest);
    }
  }
  const onTop = others.some((f) => !insideSet.has(f));
  return {
    apart,
    fragments: out,
    statedTotal: {
      value: total.time!.value,
      unitSlug: total.time!.unitSlug,
      rawPhrase: total.rawPhrase,
      matchesFragments: !onTop,
      includesParts: true,
    },
  };
}

/**
 * Take the STATED TOTAL out of the fragment list (issue #1689). A fragment is
 * the total — not one more work item — when the entry has at least two other
 * timed fragments and either:
 *   - it stood before the itemising colon ("Šiandien 9 valandas dirbau
 *     LabourMarket.ai: …", "9 val. klijavau plyteles: 5 val. virtuvėje, 4
 *     val. vonioje") — the colon says the items ARE that time. When such a
 *     header names an activity, the items that name none inherit it: the
 *     header described the work, the items described where or how; or
 *   - it names no activity and its time equals the sum of the other timed
 *     fragments ("Dirbau 9 val. 5 val. programavau, 2 val. testavau, 2 val.
 *     ieškojau partnerių" — the person restated the day, then itemised it).
 * Without a colon a timed fragment WITH an activity is always an item: "9
 * val. klijavau plyteles, 5 val. …" is work, whatever follows it. Nothing
 * here changes a figure — the total is returned beside the fragments with
 * whether the items add up.
 */
function separateStatedTotal(
  fragments: JournalFragmentSuggestion[],
  headerPhrases: ReadonlySet<string>,
  where: FragmentSentences,
  language: GatedLanguage | null,
): {
  fragments: JournalFragmentSuggestion[];
  statedTotal: JournalSuggestions["statedTotal"];
  /** Fragments the continuation merge never glues onto the fragment after
   *  them (a contained total's rest). */
  apart?: ReadonlySet<JournalFragmentSuggestion>;
} {
  const timed = fragments.filter((f) => f.time !== null);
  const contained = containedTotal(fragments, where, language);
  if (contained) return contained;
  if (timed.length < 3) return { fragments, statedTotal: null };
  const noActivity = (f: JournalFragmentSuggestion) =>
    f.activitySlug === null && f.activityLabel === null;
  const sumOthers = (self: JournalFragmentSuggestion): number | null => {
    let sum = 0;
    for (const f of timed) {
      if (f === self) continue;
      const m = timeInMinutes(f.time!);
      if (m === null) return null;
      sum += m;
    }
    return sum;
  };
  const addsUp = (f: JournalFragmentSuggestion): boolean => {
    const own = timeInMinutes(f.time!);
    const others = sumOthers(f);
    return own !== null && others !== null && Math.abs(own - others) < 1;
  };
  const header = timed.find((f) => headerPhrases.has(f.rawPhrase)) ?? null;
  const total = header ?? timed.find((f) => noActivity(f) && addsUp(f)) ?? null;
  if (!total) return { fragments, statedTotal: null };
  const inherit = header && !noActivity(header) ? header : null;
  // A timed item that names no activity inherits the header's; so does one
  // that says only WHERE ("5 val. virtuvėje" under "9 val. klijavau
  // plyteles") — the place noun's own lexicon reading (cooking) is the
  // wrong kind of work for a tiler's kitchen (`describesWhereOnly`).
  const describesHeaderWork = (f: JournalFragmentSuggestion): boolean =>
    f.time !== null && (noActivity(f) || describesWhereOnly(f.rawPhrase));
  return {
    fragments: fragments
      .filter((f) => f !== total)
      .map((f) =>
        inherit && describesHeaderWork(f)
          ? {
              ...f,
              activitySlug: inherit.activitySlug,
              activityLabel: inherit.activityLabel,
              isUnknown: false,
            }
          : f,
      ),
    statedTotal: {
      value: total.time!.value,
      unitSlug: total.time!.unitSlug,
      rawPhrase: total.rawPhrase,
      matchesFragments: addsUp(total),
    },
  };
}

/** Pick the strongest activity hint for one fragment. */
function detectActivity(
  fragment: string,
): { slug: string | null; label: string | null } {
  const f = fragment.toLowerCase();
  for (const row of ACTIVITY_HINTS_LT) {
    for (const n of row.needles) {
      if (n && f.includes(n)) {
        return { slug: row.slug, label: row.label };
      }
    }
  }
  return { slug: null, label: null };
}

/** Recognise an institution / organization mention. Returns the inflected form
 *  the worker typed (no normalisation — review-only). */
function detectInstitution(text: string): string | null {
  // Pattern 1: explicit prefix ("...universitete", "...kolegijoje",
  //   "...gimnazijoje", "...institute", "...mokykloje"). Capture the head
  //   noun + up to two preceding capitalised words (genitive constructions
  //   like "Vytauto Didžiojo universitete").
  const inst = text.match(
    /((?:[A-ZĄČĘĖĮŠŲŪŽ][\p{L}]+\s+){0,3}(?:universitet|kolegij|gimnazij|institut|mokykl|akademij)[\p{L}]*)/u,
  );
  if (inst) return inst[1].trim();
  return null;
}

/** Recognise a topic / theme mention prefixed with `tema:` / `theme:`. */
function detectTopic(text: string): string | null {
  const m = text.match(/\btema\s*:\s*([^.;\n]+?)(?=[.;\n]|$)/i);
  if (m) return m[1].trim();
  const en = text.match(/\btheme\s*:\s*([^.;\n]+?)(?=[.;\n]|$)/i);
  if (en) return en[1].trim();
  return null;
}

/**
 * Inspect a worker's free-text journal entry and return a set of structured
 * suggestions.
 */
export function extractJournalSuggestions(text: string): JournalSuggestions {
  if (!text || text.trim().length === 0) return EMPTY;
  const lower = text.toLowerCase();

  const language = gatedLanguage(text);
  const allTimes = findAllTimes(lower, language === "da");

  // 1) Legacy single-time field — first hit, else word-form.
  let time: JournalSuggestions["time"] = allTimes[0] ?? null;
  if (!time) {
    const v = detectFragmentTime(lower, language);
    if (v) time = v;
  }

  // 2) Quantity + unit. RU unit spellings (Cyrillic «м²», «кв.м», «шт»,
  //    «кг», «упак») ride the same regexes — same canonical unit slugs.
  let quantity: JournalSuggestions["quantity"] = null;
  const sqm = lower.match(
    /(\d+(?:[.,]\d+)?)\s*(?:m\s*2|m²|kv\.?\s*m|kvadrat|м\s*2|м²|кв\.?\s*м|квадрат)/iu,
  );
  // Distance (issue #1689, registry row 20260911130000): "320 km" / "320 км".
  // Read BEFORE plain metres — `\d+\s*m\b` never matches "km", but a
  // kilometre reading must win over any later metre figure in the sentence.
  const km = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:km\b|км(?=\s|[.,!?]|$))/iu);
  const meters =
    sqm || km
      ? null
      : lower.match(/(\d+(?:[.,]\d+)?)\s*(?:m\b(?!²)|м(?=\s|[.,!?]|$))/iu);
  const pieces = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:vnt\.?|štuk|шт\.?)/iu);
  const kg = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:kg\b|кг(?=\s|[.,!?]|$))/iu);
  const pkg = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:pakuo|упак)/iu);
  // Pallets (logistics): LT "paletės / palečių / padėklai", EN "pallets",
  // RU "паллеты / поддоны". Covers and cases have no safe textual reading —
  // they stay picker-only rather than guessed.
  const pallets = lower.match(
    /(\d+(?:[.,]\d+)?)\s*(?:pal+e[tč]|pad[ėe]kl|паллет|палет|поддон)/iu,
  );
  if (sqm) {
    const v = toNumber(sqm[1]);
    if (v !== null) quantity = { value: v, unitSlug: "square_meters" };
  } else if (km) {
    const v = toNumber(km[1]);
    if (v !== null) quantity = { value: v, unitSlug: "kilometers" };
  } else if (meters) {
    const v = toNumber(meters[1]);
    if (v !== null) quantity = { value: v, unitSlug: "meters" };
  } else if (pallets) {
    const v = toNumber(pallets[1]);
    if (v !== null) quantity = { value: v, unitSlug: "pallets" };
  } else if (pieces) {
    const v = toNumber(pieces[1]);
    if (v !== null) quantity = { value: v, unitSlug: "pieces" };
  } else if (kg) {
    const v = toNumber(kg[1]);
    if (v !== null) quantity = { value: v, unitSlug: "kilograms" };
  } else if (pkg) {
    const v = toNumber(pkg[1]);
    if (v !== null) quantity = { value: v, unitSlug: "packages" };
  }

  // 3) Skills + work direction. Tiered recognition (exact > synonym > fuzzy)
  //    on folded text — LT without diacritics, RU, EN; capped + ordered so a
  //    short entry never surfaces a broad, illogical skill cloud, and each
  //    suggestion carries a reason + confidence (Recognition v1).
  // over the WORK part of each phrase — a trailing where-phrase is context,
  // never a second trade (`workPartOf`); the same reading the fragment pass
  // and the recognition side make, so the card and the pipeline agree
  const split = splitFragments(text);
  const workText = split.parts
    // a place-only ITEM under a header describes where the header's work
    // happened (#1711) — it names no trade of its own for the whole text either
    .filter((part, i) => !(split.headerCount > 0 && i >= split.headerCount && describesWhereOnly(part)))
    .map(workPartOf)
    .join(". ");
  const skillSuggestions = recognizeSkills(workText || text, RECOGNITION_LIMIT);
  const skillSlugs = skillSuggestions.map((m) => m.slug);
  const dirs = pickSlug(lower, WORK_DIRECTION_HINTS_LT);
  const workDirectionSlug = dirs[0] ?? null;

  // 4) Site name (legacy explicit-marker form).
  let siteName: string | null = null;
  const siteMatch = text.match(
    /\b(?:objekt(?:as|e)?|aikštel(?:ė|ėje|eje)|vietoj(?:e)?|adres(?:as|u))[:\s]+([A-ZĄČĘĖĮŠŲŪŽ][^.,;\n]{1,60})/iu,
  );
  // The pattern is case-insensitive for the marker word, which also let a
  // lower-case verb through as the "name" ("objekte dirbau 6 val"). A site
  // suggestion must START with a capital letter, as the pattern meant.
  if (siteMatch && /^\p{Lu}/u.test(siteMatch[1])) siteName = siteMatch[1].trim();

  // 5) Institution and topic (v3).
  const institutionName = detectInstitution(text);
  const topic = detectTopic(text);

  // 6) Multi-fragment pass.
  const initialFragments: JournalFragmentSuggestion[] = [];
  const { parts: rawParts, headerCount } = splitFragments(text);
  // The raw phrases that stood BEFORE an itemising colon — candidates for
  // the stated total below (a header without a time is simply a fragment
  // like any other, or nothing).
  const headerPhrases = new Set(rawParts.slice(0, headerCount));
  // Which sentence each part stood in — the day-total rule reads a sentence
  // that explains figures ("Šios 2 valandos įeina į 15 valandų").
  const starts = sentenceStarts(text);
  const sentences = starts.map((start, i) => text.slice(start, starts[i + 1] ?? text.length));
  const sentenceOf = new Map<JournalFragmentSuggestion, number>();
  let cursor = 0;
  let lastSentence = 0;
  for (const raw of rawParts) {
    const at = text.indexOf(raw, cursor);
    if (at >= 0) {
      cursor = at + raw.length;
      let idx = 0;
      while (idx + 1 < starts.length && starts[idx + 1] <= at) idx += 1;
      lastSentence = idx;
    }
    const sentenceOfRaw = lastSentence;
    const localTime = detectFragmentTime(raw, language);
    // the kind of work is read off the WORK part — the time off the whole
    const work = workPartOf(raw);
    const activity = detectActivity(work);
    let slug = activity.slug;
    let label = activity.label;
    // Cross-sector fallback (full-text recognition, P0): when the per-fragment
    // ACTIVITY lexicon has no match, consult the SAME capability dictionary the
    // whole entry uses (extractProfileSkillClaims). This makes the fragment
    // recogniser understand IT/web, driving, communication, gardening, heavy
    // equipment, cooking, etc. — instead of falsely showing a recognised work
    // item as "Nesuprasta / patikslinkite". Label-only (slug stays null) so no
    // fake taxonomy is invented; if the dictionary is also silent the fragment
    // legitimately stays unknown for the worker to clarify.
    if (slug === null && label === null) {
      const cap = extractProfileSkillClaims(work)[0];
      if (cap) label = cap.label;
    }
    // Multilingual fallback (#1689, measured 2026-09-12): the activity
    // lexicon and the capability dictionary are Lithuanian-first, so "5 uur
    // getegeld" / "5 Std. Fliesen verlegt" / "5 hours tiling" carried their
    // hours with "kind of work not recognised" while the skill recognizer —
    // which reads all five routed languages — knew the work exactly. A STRONG
    // (exact / synonym) skill reading becomes the fragment's activity key; the
    // surfaces name a skill slug as they name a profession slug. Never the
    // fuzzy tier: a guess is an offer for the worker, not a kind of work.
    if (slug === null && label === null) {
      const strong = recognizeSkills(work, 3).find(
        (m) => m.via === "exact" || m.via === "synonym",
      );
      if (strong) slug = strong.slug;
    }
    const isUnknown = localTime !== null && slug === null && label === null;
    if (localTime || slug || label) {
      const fragment: JournalFragmentSuggestion = {
        rawPhrase: raw,
        time: localTime,
        activitySlug: slug,
        activityLabel: label,
        isUnknown,
      };
      initialFragments.push(fragment);
      sentenceOf.set(fragment, sentenceOfRaw);
    }
  }
  // Collapse "Dvi valandas | penkiolika minučių glaiščiau sienas" into one
  // card — fragment-to-time pairing was wrong before this pass.
  // The stated total leaves the list BEFORE the continuation merge, so a
  // bare header ("9 val.: 5 val. X, 4 val. Y") can never be glued onto its
  // own first item as "9 val ir 5 val. X".
  const { fragments: items, statedTotal, apart } = separateStatedTotal(
    initialFragments,
    headerPhrases,
    { sentenceOf, sentences },
    language,
  );
  const fragments = mergeContinuationFragments(items, language, apart);

  // 7) Explicit named capabilities / specializations. Same dictionary as the
  //    profile composer so e.g. "lietuviškos virtuvės gamyba" surfaces BOTH
  //    the parent ("Maisto gamyba") AND the specialization, instead of being
  //    flattened to the generic parent only. Review-only, unverified (§7).
  const capabilitySuggestions = extractProfileSkillClaims(text);

  const hasAny =
    time !== null ||
    quantity !== null ||
    skillSlugs.length > 0 ||
    workDirectionSlug !== null ||
    siteName !== null ||
    institutionName !== null ||
    topic !== null ||
    fragments.length > 0 ||
    capabilitySuggestions.length > 0;

  return {
    time,
    quantity,
    skillSlugs,
    skillSuggestions,
    workDirectionSlug,
    siteName,
    institutionName,
    topic,
    fragments,
    statedTotal,
    capabilitySuggestions,
    hasAny,
  };
}
