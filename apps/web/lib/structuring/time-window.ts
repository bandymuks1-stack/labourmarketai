/**
 * Coarse time-window parsing (V9 value-intent foundation) — PURE, UTC.
 *
 * "kitą savaitę turiu dvi laisvas dienas" carries WHEN and HOW LONG, and the
 * intake read neither. This module turns the coarse phrases people actually
 * type — next/this week, next month, "N days" — into UTC calendar windows,
 * with the SAME date discipline the employer-availability windows use (dates
 * are UTC calendar days; W12 doctrine).
 *
 * COARSE BY DESIGN. It answers "roughly when", never invents precision:
 * anything it cannot read is `kind: "none"` — no defaulting, no guessing.
 * Weeks are Monday-based ISO weeks in UTC.
 */
import { upcomingWeekdayIso, weekdayIndexOf } from "@/lib/conversation/availability-day";
import { foldText } from "./normalize";
import { parseWordNumber } from "./word-numbers";
import { forLanguage, gatedLanguage, type GatedLanguage } from "./sentence-language";

export type TimeWindowKind =
  | "next_week"
  | "this_week"
  | "next_month"
  | "days_count"
  /** An ABSOLUTE start date the person stated ("nuo spalio 5", "from 5
   *  October", "с 5 октября", "2026-10-05") — owner contract 2026-09-04 §9:
   *  "I need 12 scaffolders in Rotterdam from 5 October" must keep its date.
   *  `startIso` is the stated day; no end is invented. */
  | "from_date"
  | "none";

export interface TimeWindow {
  readonly kind: TimeWindowKind;
  /** Inclusive UTC day bounds (YYYY-MM-DD) — absent when kind is "none". */
  readonly startIso?: string;
  readonly endIso?: string;
  /** A stated day COUNT ("dvi laisvas dienas") — may ride on any kind. */
  readonly days?: number;
}

function utc(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function plusDays(iso: string, days: number): string {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

/** Monday of the ISO week containing `todayIso` (UTC). */
function mondayOf(todayIso: string): string {
  const d = utc(todayIso);
  const dow = d.getUTCDay(); // 0 = Sunday
  const back = dow === 0 ? 6 : dow - 1;
  d.setUTCDate(d.getUTCDate() - back);
  return toIso(d);
}

/** Folded phrase needles per kind — LT/EN/RU + opportunistic NL/DE. */
const KIND_NEEDLES: ReadonlyArray<{ kind: TimeWindowKind; res: RegExp[] }> = [
  {
    kind: "next_week",
    res: [
      /kita\s+savait/u, // kitą savaitę (folded)
      /ateinancia\s+savait/u,
      /next\s+week/u,
      /следующ[\p{L}]*\s+недел/u,
      /volgende\s+week/u,
      /nachste\s+woche/u,
    ],
  },
  {
    kind: "this_week",
    res: [
      /sia\s+savait/u, // šią savaitę (folded)
      /this\s+week/u,
      /этой\s+недел/u,
      /эту\s+недел/u,
      /deze\s+week/u,
      /diese\s+woche/u,
    ],
  },
  {
    kind: "next_month",
    res: [
      /kita\s+men/u, // kitą mėnesį (folded "kita menesi")
      /kito\s+men/u, // "nuo kito mėnesio" — from next month
      /ateinanti\s+men/u,
      /next\s+month/u,
      /следующ[\p{L}]*\s+месяц/u,
      /volgende\s+maand/u,
      /nachsten?\s+monat/u,
    ],
  },
];
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_KIND_NEEDLES: ReadonlyArray<{ kind: TimeWindowKind; res: RegExp[] }> = [
  {
    kind: "next_week",
    res: [
      /kita\s+savait/u, // kitą savaitę (folded)
      /ateinancia\s+savait/u,
      /next\s+week/u,
      /следующ[\p{L}]*\s+недел/u,
      /volgende\s+week/u,
      /nachste\s+woche/u,
      /nasta\s+vecka/u, // sv "nästa vecka" (folded)
    ],
  },
  {
    kind: "this_week",
    res: [
      /sia\s+savait/u, // šią savaitę (folded)
      /this\s+week/u,
      /этой\s+недел/u,
      /эту\s+недел/u,
      /deze\s+week/u,
      /diese\s+woche/u,
      /den\s+har\s+veckan|denna\s+vecka/u, // sv "den här veckan"
    ],
  },
  {
    kind: "next_month",
    res: [
      /kita\s+men/u, // kitą mėnesį (folded "kita menesi")
      /kito\s+men/u, // "nuo kito mėnesio" — from next month
      /ateinanti\s+men/u,
      /next\s+month/u,
      /следующ[\p{L}]*\s+месяц/u,
      /volgende\s+maand/u,
      /nachsten?\s+monat/u,
      /nasta\s+manad/u, // sv "nästa månad"
    ],
  },
];

// Danish: the shared phrases plus "næste uge", "denne uge", "næste måned".
const DA_KIND_NEEDLES: ReadonlyArray<{ kind: TimeWindowKind; res: RegExp[] }> = KIND_NEEDLES.map(({ kind, res }) => ({
  kind,
  res: [
    ...res,
    kind === "next_week"
      ? /naeste\s+uge(?!\p{L})/u
      : kind === "this_week"
        ? /(?:denne|den\s+her)\s+uge(?!\p{L})/u
        : /naeste\s+maa?ned/u,
  ],
}));
const OWN_KIND_NEEDLES = { sv: SV_KIND_NEEDLES, da: DA_KIND_NEEDLES } as const;

/** Does the sentence say "next month"? The same phrases `parseTimeWindow`
 *  reads, asked on their own (a stated day elsewhere does not hide them). */
export function saysNextMonth(text: string): boolean {
  const folded = foldText(text ?? "");
  const needles = forLanguage(gatedLanguage(text), KIND_NEEDLES, OWN_KIND_NEEDLES);
  return needles.some(({ kind, res }) => kind === "next_month" && res.some((re) => re.test(folded)));
}

/**
 * Month WORDS, folded, one row per month — LT (every case people write: the
 * genitive of "spalio 5", the nominative, accusative and locative), EN (full
 * name or three-letter abbreviation), RU, NL, DE, PL. Ordered by month number.
 *
 * WHOLE WORDS, not prefixes. These used to be stems tested with `startsWith`,
 * and a stem is a prefix of ordinary words: "vasar" (February) starts
 * "vasaros" (summer), so "nuo vasaros" read as 1 February; "mar" (March)
 * starts "Marijampolės", so "20 km nuo Marijampolės" read as a March start;
 * "spal" starts "spalvos" (colour). A word is now a month only when its
 * ENDING is one of that month's real inflections. Cyrillic keeps stem + any
 * ending (those stems do not begin common words), except May, whose does.
 */
const MONTH_WORDS: ReadonlyArray<RegExp> = [
  /^(?:saus(?:is|io|i|yje)|jan(?:uary)?|январ\p{L}*|januari?|stycz(?:en|nia|niu))$/u,
  /^(?:vasar(?:is|io|i|yje)|feb(?:ruary)?|феврал\p{L}*|februari?|lut(?:y|ego|ym)?)$/u,
  /^(?:kov(?:as|o|a|e)|mar(?:ch)?|март\p{L}*|maart|marz|marzec|marc(?:a|u))$/u,
  /^(?:baland(?:is|zio|i|yje)|apr(?:il)?|апрел\p{L}*|kwie(?:cien|tnia|tniu))$/u,
  /^(?:geguz(?:e|es|eje)|may|ма[ийяе]|mei|mai|maj(?:a|u)?)$/u,
  /^(?:birzel(?:is|io|i|yje)|june?|июн\p{L}*|juni|czerw(?:iec|ca|cu))$/u,
  /^(?:liep(?:a|os|oje)|july?|июл\p{L}*|juli|lip(?:iec|ca|cu))$/u,
  /^(?:rugpj(?:utis|ucio|uti|utyje)|aug(?:ust|ustus)?|август\p{L}*|sierp(?:ien|nia|niu))$/u,
  /^(?:rugsej(?:is|o|i|yje)|sep(?:t|tember)?|сентябр\p{L}*|wrze(?:sien|snia|sniu))$/u,
  /^(?:spal(?:is|io|i|yje)|oct(?:ober)?|октябр\p{L}*|oktober|pazdziernik(?:a|u)?)$/u,
  /^(?:lapkri(?:tis|cio|ti|tyje)|nov(?:ember)?|ноябр\p{L}*|listopad(?:a|zie)?)$/u,
  /^(?:gruod(?:is|zio|i|yje)|dec(?:ember)?|dezember|декабр\p{L}*|grud(?:zien|nia|niu))$/u,
];
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_MONTH_WORDS: ReadonlyArray<RegExp> = [
  /^(?:saus(?:is|io|i|yje)|jan(?:uary)?|январ\p{L}*|januari?|stycz(?:en|nia|niu))$/u,
  /^(?:vasar(?:is|io|i|yje)|feb(?:ruary)?|феврал\p{L}*|februari?|lut(?:y|ego|ym)?)$/u,
  /^(?:kov(?:as|o|a|e)|mar(?:ch)?|март\p{L}*|maart|marz|marzec|marc(?:a|u)|mars)$/u,
  /^(?:baland(?:is|zio|i|yje)|apr(?:il)?|апрел\p{L}*|kwie(?:cien|tnia|tniu))$/u,
  /^(?:geguz(?:e|es|eje)|may|ма[ийяе]|mei|mai|maj(?:a|u)?)$/u,
  /^(?:birzel(?:is|io|i|yje)|june?|июн\p{L}*|juni|czerw(?:iec|ca|cu))$/u,
  /^(?:liep(?:a|os|oje)|july?|июл\p{L}*|juli|lip(?:iec|ca|cu))$/u,
  /^(?:rugpj(?:utis|ucio|uti|utyje)|aug(?:ust|ustus)?|август\p{L}*|sierp(?:ien|nia|niu)|augusti)$/u,
  /^(?:rugsej(?:is|o|i|yje)|sep(?:t|tember)?|сентябр\p{L}*|wrze(?:sien|snia|sniu))$/u,
  /^(?:spal(?:is|io|i|yje)|oct(?:ober)?|октябр\p{L}*|oktober|pazdziernik(?:a|u)?)$/u,
  /^(?:lapkri(?:tis|cio|ti|tyje)|nov(?:ember)?|ноябр\p{L}*|listopad(?:a|zie)?)$/u,
  /^(?:gruod(?:is|zio|i|yje)|dec(?:ember)?|dezember|декабр\p{L}*|grud(?:zien|nia|niu))$/u,
];

/** Danish shares the month words but for March ("marts"). */
const DA_MONTH_WORDS: ReadonlyArray<RegExp> = MONTH_WORDS.map((re, i) =>
  i === 2 ? /^(?:mar(?:ch)?|marts)$/u : re,
);
const OWN_MONTH_WORDS = { sv: SV_MONTH_WORDS, da: DA_MONTH_WORDS } as const;

/** "from" across the locales — the word that turns a date into a START. */
// sv: "från 1 december", "från den 1 december", "från och med den 1 december",
// "fr.o.m. 1 december" — the article and "och med" belong to the from-word.
const FROM_WORD = "(?:nuo|from|starting|с|со|vanaf|ab|od)";
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_FROM_WORD =
  "(?:nuo|from|starting|с|со|vanaf|ab|od|(?:fran(?:\\s+och\\s+med)?|fr\\.o\\.m\\.?)(?:\\s+den)?)";
// Danish: "fra 1. december", "fra den 1. december", "fra og med d. 1. december",
// "pr. 1. december", "med start den 1. december".
const DA_FROM_WORD =
  "(?:nuo|from|starting|с|со|vanaf|ab|od|(?:fra(?:\\s+og\\s+med)?|f\\.?o\\.?m\\.?|pr\\.?|med\\s+start|starter|starte)(?:\\s+(?:den|d\\.))?)";
const OWN_FROM_WORD = { sv: SV_FROM_WORD, da: DA_FROM_WORD } as const;

/** The month (1–12) one FOLDED word names, or `null`. Whole word only — see
 *  MONTH_WORDS for why a prefix is not enough. */
export function monthOf(word: string, language: GatedLanguage | null = null): number | null {
  // `language` — the gated language of the SENTENCE the word came from.
  const words = forLanguage(language, MONTH_WORDS, OWN_MONTH_WORDS);
  for (let m = 0; m < words.length; m++) {
    if (words[m].test(word)) return m + 1;
  }
  return null;
}

/** The next occurrence of `month/day` on or after today (UTC). A stated day
 *  that already passed this year means next year — never a date in the past. */
function nextOccurrence(todayIso: string, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const today = utc(todayIso);
  for (const year of [today.getUTCFullYear(), today.getUTCFullYear() + 1]) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1) return null; // e.g. 31 April
    if (d.getTime() >= today.getTime()) return toIso(d);
  }
  return null;
}

/** A calendar year, as people write one beside a day and month. */
const YEAR = "20[1-4]\\d";

/** What makes a number after a date an amount ("from 5 January 2030 EUR"), folded. */
const AMOUNT_AFTER = [
  "\\d",
  "[.,]\\d",
  "\\s*[€£$%/+²]",
  "\\s*(?:[-–]|(?:to|till|iki|do|bis|tot|до)(?!\\p{L}))\\s*\\d{3}",
  "\\s*(?:" +
    [
      "eur|euro\\p{L}*|usd|gbp|pln|czk|dkk|nok|sek|chf|uah|zl|kr|rub",
      "zlot\\p{L}*|dollar\\p{L}*|doler\\p{L}*|pounds?|sterling|kron(?:a|or|er|en|u|y|as|os)",
      "евро|злот\\p{L}*|доллар\\p{L}*|долар\\p{L}*|фунт\\p{L}*|крон\\p{L}*|руб\\p{L}*|грн|гривен",
      "gross|net|brutto|bruto|netto|neto|брутто|нетто|i\\s+rankas|ant\\s+popieriaus|на\\s+руки|na\\s+reke|p/m|pm",
      "monthly|miesiecznie|monatlich|(?:a|per|pro|im|za|na|i|в|uz|kas)\\s+(?:month|week|day|hour|annum|year|men|menesi|savaite|diena|valanda|val|monat|woche|tag|stunde|maand|dag|uur|miesiac|godzine|manad|manaden|vecka|veckan|timme|timmen|месяц|неделю|день|час)",
      "val|valand\\p{L}*|h|hours?|hrs|час\\p{L}*|godzin\\p{L}*|stunden?|std|uren|uur|timmar",
      "[mм][23²³]|kv|kg|km|t|vnt|tonn?\\p{L}*|tukst\\p{L}*|tys|тыс\\p{L}*|gryn\\p{L}*",
      "workers?|people|persons?|darbuotoj\\p{L}*|zmoni\\p{L}*|asmen\\p{L}*|работник\\p{L}*|человек|osob\\p{L}*|pracownik\\p{L}*|mitarbeiter|personen|mensen|personer",
    ].join("|") +
    ")(?!\\p{L})",
].join("|");

/** The number that may be a year, right after a day and month or a bare month:
 *  "3 January 2028", "sausio 3 d. 2028 m.", "January 3rd, 2028". */
let yearAfter: RegExp | null = null;
const yearAfterPattern = (): RegExp =>
  (yearAfter ??= new RegExp(
    `^(?:st|nd|rd|th)?\\.?(?:\\s*(?:d|dienos?|diena|men|menesio|menesi)(?!\\p{L})\\.?)?\\s*,?\\s*(?:of\\s+)?` +
      `(${YEAR})(?!${AMOUNT_AFTER})(?:\\s*(m\\.|m(?!\\s*[\\p{L}\\d²³])|(?:metu|metai|r|roku|г|год|года|году)(?!\\p{L})\\.?))?`,
    "u",
  ));

/** How far from today a year may lie when an unknown word follows it. */
const NEAR_YEARS = 3;

/** The year stated after a day, with the text it takes. It is one when it says so
 *  ("2028 m."), when the phrase ends there, or when it is near: "from 5 January 2030
 *  masons" and "until 31 March 2030 bricks" state a count. */
function matchYearAfter(rest: string, todayIso: string): RegExpMatchArray | null {
  const m = rest.match(yearAfterPattern());
  if (!m) return null;
  const plain = m[2] === undefined && /^\s*(?:\(\s*)?\p{L}/u.test(restAfter(rest, m));
  const far = Math.abs(Number(m[1]) - Number(todayIso.slice(0, 4))) > NEAR_YEARS;
  return plain && far ? null : m;
}

/** "2028 m. sausio 3 d.": the year first, after a from- or until-word. */
const YEAR_FIRST = `(${YEAR})\\s*(?:(?:m|metu)(?!\\p{L})\\.?)?\\s+(\\p{L}+)(?:\\s+(\\d{1,2})(?!\\d))?`;

/** The year of "from 5 January until 20 February 2028" belongs to both days. */
function yearFromRangeEnd(todayIso: string, rest: string, month: number, day: number, language: GatedLanguage | null): string | null {
  const to = `(?:[-–—]|(?:tot\\s+en\\s+met|bis\\s+zum|по|${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)})(?!\\p{L}))`;
  const lead = rest.match(new RegExp(`^\\.?(?:\\s*d(?!\\p{L})\\.?)?\\s*,?\\s*${to}\\s*`, "u"));
  if (!lead) return null;
  const tail = restAfter(rest, lead);
  const first = tail.match(new RegExp(`^${YEAR_FIRST}`, "u"));
  const end = first ?? tail.match(/^(?:(\d{1,2})\.?\s+(\p{L}+)|(\p{L}+)(?:\s+(\d{1,2})(?!\d))?)/u);
  if (!end) return null;
  const endMonth = monthOf(first ? first[2] : (end[2] ?? end[3]), language);
  const endDayText = first ? first[3] : (end[1] ?? end[4]);
  const year = first ? first[1] : matchYearAfter(tail.slice(end[0].length), todayIso)?.[1];
  if (!endMonth || !year) return null;
  const crossesNewYear = month * 100 + day > endMonth * 100 + Number.parseInt(endDayText ?? "31", 10);
  return String(Number(year) - (crossesNewYear ? 1 : 0));
}

/** The START day a person stated, in the year they stated; without a year, the
 *  next such day. A stated year that puts it in the past gives `null`: a stated
 *  fact is never replaced by another year. */
function startDay(todayIso: string, month: number, dayText: string, rest: string, language: GatedLanguage | null, yearBefore?: string): string | null {
  const day = Number.parseInt(dayText, 10);
  const year = yearBefore ?? matchYearAfter(rest, todayIso)?.[1] ?? yearFromRangeEnd(todayIso, rest, month, day, language);
  if (!year) return nextOccurrence(todayIso, month, day);
  const iso = validIsoDate(year, String(month), dayText);
  return iso !== null && iso >= todayIso ? iso : null;
}

/** The END day a person stated. A stated year is kept also when it has passed,
 *  as a written "2019-03-31" is: an expired paper must not look valid. */
function endDay(todayIso: string, anchor: string, month: number, dayText: string, rest: string): string | null {
  const year = matchYearAfter(rest, todayIso)?.[1];
  return year ? validIsoDate(year, String(month), dayText) : nextOccurrence(anchor, month, Number.parseInt(dayText, 10));
}

/** What stands in the text right after a match. */
const restAfter = (text: string, m: RegExpMatchArray): string => text.slice((m.index ?? 0) + m[0].length);

/**
 * An absolute START date, when the person stated one:
 *   "nuo spalio 5", "nuo spalio 5 d.", "from 5 October", "from October 5",
 *   "с 5 октября", "vanaf 5 oktober", "ab 5. Oktober", "od 5 października",
 *   or an ISO day "2026-10-05" (with or without the from-word).
 * Returns the ISO day or `null`. Deliberately does not read "5/10" — the
 * day/month order differs per country and a wrong guess is worse than a
 * question.
 */
export function parseStartDate(text: string, todayIso: string): string | null {
  const language = gatedLanguage(text);
  const folded = foldText(text ?? "");
  const iso = folded.match(/\b(\d{4})-(\d{2})-(\d{2})\b/u);
  if (iso) {
    const d = utc(`${iso[1]}-${iso[2]}-${iso[3]}`);
    return Number.isNaN(d.getTime()) ? null : toIso(d);
  }
  // year-first: "nuo 2028 m. sausio 3 d.", "nuo 2028 m. sausio"
  const yearFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+${YEAR_FIRST}`, "u"),
  );
  if (yearFirst) {
    const month = monthOf(yearFirst[2], language);
    if (month) {
      const running = !yearFirst[3] && todayIso.startsWith(`${yearFirst[1]}-${String(month).padStart(2, "0")}`);
      return running ? todayIso : startDay(todayIso, month, yearFirst[3] ?? "1", "", language, yearFirst[1]);
    }
  }
  // day-first: "nuo 5 spalio" / "from 5 October" / "с 5 октября" / "ab 5. Oktober"
  // NB: `\b` is ASCII-only in JS, so a Cyrillic from-word ("с") gets an
  // explicit non-letter left edge instead.
  const dayFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+(\\d{1,2})\\.?\\s+([\\p{L}]+)`, "u"),
  );
  if (dayFirst) {
    const month = monthOf(dayFirst[2], language);
    if (month) return startDay(todayIso, month, dayFirst[1], restAfter(folded, dayFirst), language);
  }
  // month-first: "nuo spalio 5" / "from October 5"
  const monthFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+([\\p{L}]+)(?:\\s+|\\.\\s+(?=\\d{1,2},?\\s+${YEAR}))(\\d{1,2})(?!\\d)`, "u"),
  );
  if (monthFirst) {
    const month = monthOf(monthFirst[1], language);
    if (month) return startDay(todayIso, month, monthFirst[2], restAfter(folded, monthFirst), language);
  }
  // A bare month after the from-word — "nuo spalio", "from October", "с
  // октября" — is how an employer states a start most of the time
  // (production 2026-09-06: "reikia suvirintojo nuo spalio" left the start
  // empty). The FIRST of that month is the coarsest honest day; the month
  // already running means "from now". Never a guess at a later day.
  const bareMonth = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+([\\p{L}]+)(?![\\p{L}])`, "u"),
  );
  if (bareMonth) {
    const month = monthOf(bareMonth[1], language);
    if (month) {
      const rest = restAfter(folded, bareMonth);
      const year = matchYearAfter(rest, todayIso)?.[1] ?? yearFromRangeEnd(todayIso, rest, month, 1, language);
      const running = utc(todayIso).getUTCMonth() + 1 === month;
      if (year && !(running && Number(year) === utc(todayIso).getUTCFullYear())) {
        return startDay(todayIso, month, "1", "", language, year);
      }
      if (running) return todayIso;
      return nextOccurrence(todayIso, month, 1);
    }
  }
  // A WEEKDAY with a "next" word — "from next Monday", "nuo kito
  // pirmadienio", "kitą pirmadienį", "со следующего понедельника", "od
  // przyszłego poniedziałku", "ab nächstem Montag", "vanaf volgende maandag",
  // "från nästa måndag" (lane A, 2026-11-22: the start stayed empty). "next"
  // means the one after today; the weekday stems are the availability
  // reader's. A bare "from Monday" is still NOT a start: "nuo pirmadienio iki
  // penktadienio" is a working week, not a first day.
  const nextWord =
    "(?:kit\\p{L}*|ateinant\\p{L}*|next|coming|следующ\\p{L}*|ближаиш\\p{L}*|przyszl\\p{L}*|nastepn\\p{L}*|najblizsz\\p{L}*|nachst\\p{L}*|kommend\\p{L}*|volgend\\p{L}*|aanstaand\\p{L}*|komend\\p{L}*" +
    forLanguage(language, "", { sv: "|nasta|kommande", da: "|naeste" }) +
    ")";
  const weekdayLead = new RegExp(
    `(?:^|[^\\p{L}])(?:(?:${forLanguage(language, FROM_WORD, OWN_FROM_WORD)})\\s+)?(${nextWord})\\s+([\\p{L}]+)`,
    "gu",
  );
  for (const m of folded.matchAll(weekdayLead)) {
    const dow = weekdayIndexOf(m[2], language);
    if (dow !== null) return upcomingWeekdayIso(todayIso, dow, true);
  }
  // "rytoj" / "nuo rytojaus" / "tomorrow" / "завтра" / "morgen" / "jutro".
  if (
    // Danish "om morgenen" is "in the morning": only "i morgen" is tomorrow.
    forLanguage(language, /(?:^|[^\p{L}])(?:rytoj|tomorrow|завтра|morgen|jutro)/u, {
      sv: /(?:^|[^\p{L}])(?:rytoj|tomorrow|завтра|morgen|jutro|i\s?morgon)/u,
      da: /(?:^|[^\p{L}])i\s?morgen(?!\p{L})/u,
    }).test(folded)
  ) {
    return plusDays(todayIso, 1);
  }
  return null;
}

/** "Monday TO Friday": the connector and the word right after it. */
const RANGE_TO =
  /^\s*(?:[-–—]\s*|(?:iki|through|until|till\s+och\s+med|til\s+og\s+med|till|til|tot\s+en\s+met|tot|t\/m|to|по|до|bis|do)\s+)([\p{L}]+)/u;

/** "Monday, 4 January" / "pirmadienio, 2028 m. sausio 4": the date right after the weekday. */
const CALENDAR_DAY =
  /^\s*,?\s*(?:(?:the|den|dem|de)\s+)?(?:(20[2-4]\d)\s*(?:m\.?|metu)?\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?\.?\s+(?:of\s+)?([\p{L}]+)|([\p{L}]+)\s+(\d{1,2})(?!\d))/u;

/**
 * The first day a PERSON says they can work ("I can work from Monday"). The
 * same reader as `parseStartDate`, plus a bare weekday after the from-word:
 * the next such day after today. "nuo pirmadienio iki penktadienio" stays
 * unread — it is a working week, not a first day. Only for an availability
 * statement: in an employer's need a bare weekday is still a question.
 */
export function parseAvailabilityStart(text: string, todayIso: string): string | null {
  const stated = parseStartDate(text, todayIso);
  if (stated !== null) return stated;
  const language = gatedLanguage(text);
  const folded = foldText(text ?? "");
  const lead = new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+([\\p{L}]+)`, "gu");
  for (const m of folded.matchAll(lead)) {
    const dow = weekdayIndexOf(m[1], language);
    if (dow === null) continue;
    const after = folded.slice(m.index + m[0].length);
    const to = after.match(RANGE_TO);
    if (to && weekdayIndexOf(to[1], language) !== null) return null;
    // "from Monday 4 January" states the calendar day; the weekday only names it.
    const day = after.match(CALENDAR_DAY);
    const month = day ? monthOf(day[3] ?? day[4], language) : null;
    if (day && month) return startDay(todayIso, month, day[2] ?? day[5], restAfter(after, day), language, day[1]);
    return upcomingWeekdayIso(todayIso, dow, true);
  }
  return null;
}

/** Any fixed day works as the anchor for a yes/no question: whether a start
 *  date is read never depends on today, only which day it resolves to. */
const PRESENCE_ANCHOR = "2026-01-01";

/**
 * Does the sentence STATE when the work starts? A yes/no reading for the
 * recognizer's "start date" field, built on the same reader as the date
 * itself — `parseStartDate`, the this/next week/month phrases — plus two
 * ways an employer writes a start that are too ambiguous to turn into a day
 * but plainly state one:
 *   - "lapkričio mėn." (a month word followed by "mėn.", "in November");
 *   - "nuo 11-01" (a from-word and a two-part numeric date; which part is the
 *     month differs per country, so `parseStartDate` deliberately does not
 *     resolve it — but it IS a stated start). Hours ("nuo 08-17 val.") are not.
 */
export function mentionsStartTime(text: string): boolean {
  const language = gatedLanguage(text);
  if (parseStartDate(text ?? "", PRESENCE_ANCHOR) !== null) return true;
  const folded = foldText(text ?? "");
  if (forLanguage(language, KIND_NEEDLES, OWN_KIND_NEEDLES).some(({ res }) => res.some((re) => re.test(folded)))) return true;
  for (const m of folded.matchAll(/(?:^|[^\p{L}])([\p{L}]+)\s+men(?![\p{L}])/gu)) {
    if (monthOf(m[1], language)) return true;
  }
  const numeric = folded.match(
    new RegExp(
      `(?:^|[^\\p{L}])${forLanguage(language, FROM_WORD, OWN_FROM_WORD)}\\s+(\\d{2})-(\\d{2})(?![\\d-])(?!\\s*(?:val|h(?![\\p{L}])|час|uhr|godz|uur))`,
      "u",
    ),
  );
  if (numeric) {
    const a = Number.parseInt(numeric[1], 10);
    const b = Number.parseInt(numeric[2], 10);
    const monthDay = (mm: number, dd: number) => mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
    if (monthDay(a, b) || monthDay(b, a)) return true;
  }
  return false;
}

/** "until" across the locales — the word that turns a date into an END. */
// sv: "till den 20 december", "till och med 20 december", "t.o.m. 20
// december", "fram till …", "senast den 20 december" (a deadline). The longer
// Swedish forms come first so the bare English/Swedish "till" cannot stop short
// of the article.
const UNTIL_WORD = "(?:iki|until|till|to|до|tot|t/m|bis|do)";
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_UNTIL_WORD =
  "(?:(?:fram\\s+till|till\\s+och\\s+med|t\\.o\\.m\\.?|senast|till)\\s+den|fram\\s+till|till\\s+och\\s+med|t\\.o\\.m\\.?|senast|iki|until|till|to|до|tot|t/m|bis|do)";
// Danish: "til den 20. december", "til og med", "indtil", "senest den", "inden".
const DA_UNTIL_WORD =
  "(?:(?:frem\\s+til|til\\s+og\\s+med|t\\.?o\\.?m\\.?|indtil|senest|inden|til)(?:\\s+(?:den|d\\.))?|iki|until|to|до|tot|t/m|bis|do)";
const OWN_UNTIL_WORD = { sv: SV_UNTIL_WORD, da: DA_UNTIL_WORD } as const;

/**
 * An absolute END date ("iki spalio 20", "until 20 October", "до 20 октября",
 * "tot 20 oktober", "bis 20. Oktober", "do 20 października") — the same
 * month/day reading as the start, anchored on or after the start day so
 * "nuo spalio 5 iki spalio 20" never reads the end as next year. `null` when
 * none is stated.
 */
export function parseEndDate(text: string, todayIso: string, startIso: string | null): string | null {
  const language = gatedLanguage(text);
  const folded = foldText(text ?? "");
  const anchor = startIso ?? todayIso;
  // A written date — "iki 2027-03-31", "until 31.03.2027", "bis 31.3.2027" —
  // the way a person copies it off a certificate. Prod walk 2026-09-04:
  // "turiu naują A1 pažymą iki 2027-03-31" left the valid-until field empty.
  const iso = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)}\\s+(\\d{4})-(\\d{2})-(\\d{2})(?!\\d)`, "u"),
  );
  if (iso) return validIsoDate(iso[1], iso[2], iso[3]);
  const dmy = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)}\\s+(\\d{1,2})[./](\\d{1,2})[./](\\d{4})(?!\\d)`, "u"),
  );
  if (dmy) return validIsoDate(dmy[3], dmy[2], dmy[1]);
  const yearFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)}\\s+${YEAR_FIRST}`, "u"),
  );
  if (yearFirst?.[3]) {
    const month = monthOf(yearFirst[2], language);
    if (month) return validIsoDate(yearFirst[1], String(month), yearFirst[3]);
  }
  const dayFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)}\\s+(\\d{1,2})\\.?\\s+([\\p{L}]+)`, "u"),
  );
  if (dayFirst) {
    const month = monthOf(dayFirst[2], language);
    if (month) return endDay(todayIso, anchor, month, dayFirst[1], restAfter(folded, dayFirst));
  }
  const monthFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])${forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD)}\\s+([\\p{L}]+)(?:\\s+|\\.\\s+(?=\\d{1,2},?\\s+${YEAR}))(\\d{1,2})(?!\\d)`, "u"),
  );
  if (monthFirst) {
    const month = monthOf(monthFirst[1], language);
    if (month) return endDay(todayIso, anchor, month, monthFirst[2], restAfter(folded, monthFirst));
  }
  return null;
}

/**
 * The deadline phrase parseEndDate read, removed from the ORIGINAL text so a
 * title pre-filled from the same sentence does not keep it as a tail
 * (prod polish 2026-09-04: "pridėk užduotį projektui: sumontuoti pastolius
 * iki 2026-10-03" pre-filled the title WITH "iki 2026-10-03" while the due
 * date was already its own field). Only a phrase this module recognises is
 * removed — a month word must be a real month; anything else stays.
 */
export function stripEndDatePhrase(text: string, todayIso: string = toIso(new Date())): string {
  const language = gatedLanguage(text);
  const until = forLanguage(language, UNTIL_WORD, OWN_UNTIL_WORD);
  const src = text ?? "";
  const forms = [
    `${until}\\s+\\d{4}-\\d{2}-\\d{2}(?!\\d)`,
    `${until}\\s+\\d{1,2}[./]\\d{1,2}[./]\\d{4}(?!\\d)`,
    `${until}\\s+${YEAR}\\s*(?:(?:m|metų)(?!\\p{L})\\.?)?\\s+[\\p{L}]+\\s+\\d{1,2}(?!\\d)`,
    `${until}\\s+\\d{1,2}\\.?\\s+[\\p{L}]+`,
    `${until}\\s+[\\p{L}]+\\s+\\d{1,2}(?!\\d)`,
  ];
  for (const form of forms) {
    const rx = new RegExp(`(^|[^\\p{L}])(${form})`, "iu");
    const m = src.match(rx);
    if (!m || m.index === undefined) continue;
    const phrase = m[2];
    // month-word forms: the word must be a month this module knows
    const word = phrase.match(/[\p{L}]+\s*$/u)?.[0] ?? phrase.match(/\s([\p{L}]+)\s+\d{1,2}$/u)?.[1];
    const numeric = /\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4}/.test(phrase);
    if (!numeric && (!word || !monthOf(foldText(word), language))) continue;
    const start = m.index + m[1].length;
    const rest = src.slice(start + phrase.length);
    const tail = foldText(rest);
    const more = numeric ? null : (matchYearAfter(tail, todayIso) ?? tail.match(/^\s*d(?!\p{L})\.?/u));
    return (src.slice(0, start) + rest.slice(more?.[0].length ?? 0)).replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  }
  return src.trim();
}

/** "2027-3-31" → "2027-03-31" when it is a real calendar day, else null (a
 *  written date that does not exist is never silently "corrected"). */
function validIsoDate(y: string, m: string, d: string): string | null {
  const yy = Number.parseInt(y, 10);
  const mm = Number.parseInt(m, 10);
  const day = Number.parseInt(d, 10);
  if (!Number.isFinite(yy) || mm < 1 || mm > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(yy, mm - 1, day));
  if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== day) return null;
  return `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Duration units, folded stems: weeks / months across the locales. */
// `\w` is ASCII-only in JS — Cyrillic and Lithuanian endings need `\p{L}`.
const WEEK_WORD = /^(savait[\p{L}]*|weeks?|недел[\p{L}]*|weken|week|wochen?|tydzien|tygodn[\p{L}]*)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_WEEK_WORD = /^(savait[\p{L}]*|weeks?|недел[\p{L}]*|weken|week|wochen?|tydzien|tygodn[\p{L}]*|vecka|veckor|veckors)$/u;
const OWN_WEEK_WORD = { sv: SV_WEEK_WORD, da: /^(weeks?|ugen?|ugers?)$/u } as const;
// LT month forms only — "mėn.", "mėnuo", "mėnesį", "mėnesiams" (folded) —
// never a bare "men…" stem: Dutch "4 mensen" (people) read as four months.
const MONTH_WORD = /^(men|menuo|menes[\p{L}]*|months?|месяц[\p{L}]*|maand[\p{L}]*|monat[\p{L}]*|miesi[\p{L}]*)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_MONTH_WORD = /^(men|menuo|menes[\p{L}]*|months?|месяц[\p{L}]*|maand[\p{L}]*|monat[\p{L}]*|miesi[\p{L}]*|manad|manader|manaders)$/u;
const OWN_MONTH_WORD = { sv: SV_MONTH_WORD, da: /^(months?|mdr|maa?ned|maa?neders?)$/u } as const;
/** Years: ONLY the Lithuanian dative "metams" ("for a year", "2 metams").
 *  Every other year word ("3 metų", "3 years", "3 года") is far more often
 *  EXPERIENCE than a duration, and must not turn into an end date. */
const YEAR_DATIVE = /^metams$/u;
/** Year words, folded — EN, RU, DE, PL, NL (read only after a preposition). */
const YEAR_WORD = /^(years?|год|года|лет|jahre?n?|lata|lat|rok|jaar|jaren)$/u;
/** The word that makes "N years" a duration: for / на / für / na / voor. */
const DURATION_PREPOSITION = /^(for|на|fur|na|voor)$/u;
/** Dative plural words that sit before "metams" WITHOUT counting it — "for
 *  the next / this / coming year". Any OTHER dative plural word there is a
 *  count this module cannot read ("dvejems", a typo), and an unread count
 *  must stay unresolved: a silent "1 year" would invent an end date. */
const YEAR_DETERMINERS = new Set(["kitiems", "siems", "tiems", "sitiems", "ateinantiems", "artimiausiems"]);
const DATIVE_PLURAL_WORD = /^\p{L}+(?:iems|ioms|ems|oms)$/u;

/** Days in a "metams" duration whose preceding token is `prev`; `null` when
 *  that token is a count this module cannot read. */
function yearDativeDays(prev: string | undefined, language: GatedLanguage | null): number | null {
  if (prev === undefined) return 365; // a bare "metams" opens the text: one year
  if (/^\d+$/.test(prev)) {
    const n = Number.parseInt(prev, 10);
    return n >= 1 && n <= 10 ? n * 365 : null;
  }
  const word = parseWordNumber(prev, language);
  if (word !== null) return word >= 1 && word <= 10 ? word * 365 : null;
  const folded = foldText(prev);
  if (YEAR_DETERMINERS.has(folded)) return 365;
  if (DATIVE_PLURAL_WORD.test(folded)) return null;
  return 365; // a bare "metams" after an ordinary word: one year
}

/** "for a month", "für einen Monat", "voor een week", "i en måned", "vienam
 *  mėnesiui": ONE unit, said with the article. Only after the word that makes
 *  it a duration, never "om en uge" (in a week) or "a week" as a rate. */
const ONE_ARTICLE = /^(an?|eine[nr]?|een|en|ett?|один|одну|jeden|jedna)$/u;
const ONE_DATIVE = /^(vienam|vienai)$/u;
function isOneUnit(folded: readonly string[], unitAt: number, language: GatedLanguage | null): boolean {
  const one = folded[unitAt - 1] ?? "";
  if (ONE_DATIVE.test(one)) return true;
  const before = folded[unitAt - 2] ?? "";
  return ONE_ARTICLE.test(one) && (DURATION_PREPOSITION.test(before) || (language !== null && /^(i|under)$/u.test(before)));
}

/**
 * A stated DURATION ("3 savaitėms", "for 3 weeks", "на 3 недели", "3 weken",
 * "3 Wochen", "na 3 tygodnie", "2 mėnesiams", "for two months", "metams",
 * "2 metams", "dvejiems metams") → the number of days it spans, or `null`.
 * Word-numbers count too.
 */
export function parseDurationDays(text: string): number | null {
  const language = gatedLanguage(text);
  const tokens = (text ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const folded = tokens.map(foldText);
  for (let i = 0; i < folded.length; i++) {
    if (!YEAR_DATIVE.test(folded[i])) continue;
    return yearDativeDays(i > 0 ? tokens[i - 1] : undefined, language);
  }
  // Years in the other locales only with the duration preposition right
  // before the count — "for 2 years", "на 2 года", "für 2 Jahre", "na 2
  // lata", "voor 2 jaar". Without it ("3 years experience", "опыт 3 года")
  // a year count is experience, never an end date.
  for (let i = 2; i < folded.length; i++) {
    // sv "i 2 år" / "under 2 år": read off the RAW token — folded, "år" is
    // "ar", the Lithuanian "or" ("į 2 ar 3 objektus").
    // Danish writes "i 2 år" the same way.
    const nordicYear = language !== null && /^år$/iu.test(tokens[i]) && /^(i|under)$/u.test(folded[i - 2]);
    if (!nordicYear && (!YEAR_WORD.test(folded[i]) || !DURATION_PREPOSITION.test(folded[i - 2]))) continue;
    const candidate = tokens[i - 1];
    const digits = /^\d{1,2}$/.test(candidate) ? Number.parseInt(candidate, 10) : null;
    const value = digits ?? parseWordNumber(candidate, language);
    if (value !== null && value >= 1 && value <= 10) return value * 365;
  }
  for (let i = 1; i < folded.length; i++) {
    const unit = forLanguage(language, WEEK_WORD, OWN_WEEK_WORD).test(folded[i]) ? 7 : forLanguage(language, MONTH_WORD, OWN_MONTH_WORD).test(folded[i]) ? 30 : 0;
    if (!unit) continue;
    const candidate = tokens[i - 1];
    const digits = /^\d{1,2}$/.test(candidate) ? Number.parseInt(candidate, 10) : null;
    const value = digits ?? parseWordNumber(candidate, language) ?? (isOneUnit(folded, i, language) ? 1 : null);
    if (value !== null && value >= 1 && value <= 52) return value * unit;
  }
  return null;
}

/** Day-count words across the locales (folded stems). */
const DAY_WORD = /^(dien\w*|days?|день|дня|дней|дни|dagen|dag|tage?n?)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_DAY_WORD = /^(dien\w*|days?|день|дня|дней|дни|dagen|dag|tage?n?|dagar|dagars)$/u;
const OWN_DAY_WORD = { sv: SV_DAY_WORD, da: /^(days?|dage?|dages|dagene)$/u } as const;

/** "N days" — digits or word-numbers within two tokens before a day word. */
function findDayCount(text: string): number | null {
  const language = gatedLanguage(text);
  const tokens = (text ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const folded = tokens.map(foldText);
  for (let i = 0; i < folded.length; i++) {
    if (!forLanguage(language, DAY_WORD, OWN_DAY_WORD).test(folded[i])) continue;
    for (let back = 1; back <= 2 && i - back >= 0; back++) {
      const candidate = tokens[i - back];
      const digits = /^\d{1,3}$/.test(candidate)
        ? Number.parseInt(candidate, 10)
        : null;
      const value = digits ?? parseWordNumber(candidate, language);
      if (value !== null && value >= 1 && value <= 366) return value;
    }
  }
  return null;
}

/**
 * Parse the coarse time window a sentence states, relative to `todayIso`.
 *
 * A phrase kind (next week / this week / next month) wins the window bounds;
 * a stated day count rides along as `days`. A bare "N days" with no phrase
 * becomes `days_count` anchored at today — the coarsest honest reading.
 */
export function parseTimeWindow(text: string, todayIso: string): TimeWindow {
  const language = gatedLanguage(text);
  const folded = foldText(text ?? "");
  const days = findDayCount(text ?? "") ?? undefined;

  // An absolute start date is the most precise thing a person can state — it
  // wins over the coarse phrases. No end is invented.
  const startIso = parseStartDate(text ?? "", todayIso);
  if (startIso) {
    // An END is stated as a date ("iki spalio 20"), a duration ("3
    // savaitėms") or a day count — in that order of precision. Nothing is
    // invented when none is stated.
    const duration = parseDurationDays(text ?? "");
    const endIso =
      parseEndDate(text ?? "", todayIso, startIso) ??
      (duration ? plusDays(startIso, duration - 1) : days ? plusDays(startIso, days - 1) : undefined);
    return { kind: "from_date", startIso, ...(endIso ? { endIso } : {}), days };
  }

  for (const { kind, res } of forLanguage(language, KIND_NEEDLES, OWN_KIND_NEEDLES)) {
    if (!res.some((re) => re.test(folded))) continue;
    if (kind === "next_week") {
      const start = plusDays(mondayOf(todayIso), 7);
      return { kind, startIso: start, endIso: plusDays(start, 6), days };
    }
    if (kind === "this_week") {
      const start = mondayOf(todayIso);
      return { kind, startIso: start, endIso: plusDays(start, 6), days };
    }
    // next_month: first to last day of the following calendar month (UTC).
    const d = utc(todayIso);
    const start = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1),
    );
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0));
    return { kind, startIso: toIso(start), endIso: toIso(end), days };
  }

  if (days !== undefined) {
    return {
      kind: "days_count",
      startIso: todayIso,
      endIso: plusDays(todayIso, days - 1),
      days,
    };
  }
  return { kind: "none" };
}
