/**
 * Deterministic work-log extractor — parses a worker's free-text sentence into
 * the fields a work-journal entry needs, WITHOUT any LLM (doctrine §7 / brief
 * §10: the deterministic layer must cover work-time on its own).
 *
 * IMPORTANT — what is a claim vs. a display aid:
 *   - The worker's ORIGINAL sentence (`notes`) is the legal evidence and is
 *     saved verbatim as the journal entry's `original_text`. Skills are
 *     recognized from it by the canonical journal pipeline — nothing here
 *     declares a skill.
 *   - `date` and `site` map to real `journal_entry_metrics` rows.
 *   - `start` / `end` / `breakMinutes` / `hoursLabel` / `task` are a PARSE
 *     PREVIEW shown so the worker can verify the system understood them; they
 *     are NOT persisted as separate structured claims (they already live inside
 *     the evidence text). This keeps the preview honest: "I understood it this
 *     way" — confirm to save the real fields.
 *
 * Pure module: no IO. `today` (YYYY-MM-DD) is passed in so the function stays
 * deterministic and unit-testable; the client supplies the real current date.
 */
import { isExplicitJournalRequest, withoutJournalRequest } from "./intent-router";
import { recognizeSkills } from "@/lib/structuring/skill-recognition";
import { forLanguage, gatedLanguage, ownMatch, type GatedLanguage } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";
import { DENIED_REACH_WORD_SOURCE, NOT_ONLY_SOURCE } from "@/lib/structuring/not-only";
import { parseWordNumber } from "@/lib/structuring/word-numbers";
import { weekdayIndexOf } from "./availability-day";

export type WorkLogParse = {
  /** ISO date (YYYY-MM-DD) — parsed or defaulted to `today`. */
  date: string;
  /** HH:MM 24h — null when no span was stated. */
  start: string | null;
  end: string | null;
  /** Minutes of break, 0 when none stated. */
  breakMinutes: number;
  /** Worked-time in minutes, when derivable (span − break, or explicit hours). */
  workedMinutes: number | null;
  /** Human label for worked time, e.g. "8 val. 15 min." — null when unknown. */
  hoursLabel: string | null;
  /** Best-effort context — the entry's ONE `site_name` slot ("Objektas /
   *  vieta"): the word after "objekte"/"site"/"на объекте", a NAME after a
   *  place noun ("sandėlyje Kaune", "projekte LabourMarket.ai") or after
   *  the work verb ("dirbau LabourMarket.ai"). Shown for correction, never
   *  saved unseen. */
  site: string | null;
  /** Best-effort activity phrase (trailing clause) — display only. */
  task: string | null;
  /** The worker's own words — saved verbatim as the entry evidence. */
  notes: string;
  /** True when we parsed at least a date-defining or time-defining signal, so
   *  the flow can decide whether to ask ONE clarifying question first. */
  hasSignal: boolean;
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Parse "8", "8:30", "8.30", "0830" → minutes since midnight, or null. */
function toMinutes(h: string, m?: string): number | null {
  const hh = Number(h);
  const mm = m != null ? Number(m) : 0;
  if (!Number.isInteger(hh) || hh < 0 || hh > 23) return null;
  if (!Number.isInteger(mm) || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function hhmm(mins: number): string {
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
}

/** "8 val. 15 min." in the worker's shorthand (locale-neutral units). */
function durationLabel(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h} val. ${m} min.`;
  if (h > 0) return `${h} val.`;
  return `${m} min.`;
}

// "nuo 8 iki 17", "from 8:30 to 17", "с 8 до 17", or a bare "8-17" / "8:00–17:00".
// A clock span is a number PAIR standing on its own: a digit run glued to a
// letter, another digit or a connector is a reference, a date or a code, not
// a working day — measured on production (2026-09-11), "QA-S13-1789111905948"
// was read as 13:00–17:00 and became four worked hours. So the first number
// may not follow a letter / digit / connector, and the last may not run on
// into more digits or a further "-NN" segment ("2026-09-11", "12-13-14",
// "A-7-12" are none of them spans).
const SPAN_RE =
  /(?<![\p{L}\p{N}_\-–—/.:])(?:nuo|from|с|von|van)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:iki|to|до|bis|tot|[-–—])\s*(\d{1,2})(?:[:.](\d{2}))?(?!\p{N}|[-–—/]\p{N})/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_SPAN_RE =
  /(?<![\p{L}\p{N}_\-–—/.:])(?:nuo|from|с|von|van|från)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:iki|to|до|bis|tot|till|[-–—])\s*(\d{1,2})(?:[:.](\d{2}))?(?!\p{N}|[-–—/]\p{N})/iu;
// da twin — a Danish sentence only.
const DA_SPAN_RE = /(?<![\p{L}\p{N}_\-–—/.:])(?:nuo|from|с|von|van|fra)?\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:iki|to|до|bis|tot|til|[-–—])\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?(?!\p{N}|[-–—/]\p{N})/iu;
const OWN_SPAN_RE = { sv: SV_SPAN_RE, da: DA_SPAN_RE } as const;
// Polish "od 7 do 16" — read ONLY as the od…do PAIR: a bare "2 do 3 godzin"
// is a range of hours (2–3 h), never the clock span 02:00–03:00. Measured
// 2026-10-11: without it a Polish welder's "od 7 do 16, 30 min przerwy"
// saved the 30-minute break as the day's work.
const PL_SPAN_RE =
  /(?<![\p{L}\p{N}_])od\s*(\d{1,2})(?:[:.](\d{2}))?\s*do\s*(\d{1,2})(?:[:.](\d{2}))?(?!\p{N}|[-–—/]\p{N})/iu;

const DAY_MINUTES = 24 * 60;
/** A span may run past midnight only when it STARTS in the afternoon or
 *  evening: "nuo 22 iki 6" is a night shift, while "8-5" could as well be a
 *  12-hour clock day (8 am–5 pm) — that reading is left unparsed, never
 *  guessed (the person states the time instead). */
const OVERNIGHT_EARLIEST_START = 12 * 60;
/** What may stand between two spans for the second to be part of the SAME
 *  working day: a comma/semicolon/plus or one "and" word, nothing else.
 *  "8-12 ir 13-17" is a split shift; "8-17, sumontavau 3-4 langus" is one
 *  span followed by a count. */
const SPAN_JOINER_RE = /^\s*(?:[,;+&/]\s*)?(?:(?:ir|and|и|und|en|i|oraz|a|bei)\s+)?$/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_SPAN_JOINER_RE = /^\s*(?:[,;+&/]\s*)?(?:(?:ir|and|и|und|en|i|oraz|a|bei|och)\s+)?$/iu;
// da twin — a Danish sentence only.
const DA_SPAN_JOINER_RE = /^\s*(?:[,;+&/]\s*)?(?:(?:ir|and|и|und|en|i|oraz|a|bei|og)\s+)?$/iu;
const OWN_SPAN_JOINER_RE = { sv: SV_SPAN_JOINER_RE, da: DA_SPAN_JOINER_RE } as const;

type ResolvedSpans = {
  /** Minutes since midnight of the first span's start. */
  readonly start: number;
  /** Minutes since the first span's day midnight — may exceed 24 h - 1 when
   *  the work ran past midnight; read `% DAY_MINUTES` for the clock time. */
  readonly end: number;
  /** Sum of the spans' own minutes (the gaps between them are not in it). */
  readonly worked: number;
  /** Sum of the gaps between joined spans. */
  readonly gap: number;
  readonly count: number;
};

/**
 * Every clock span the sentence states for ONE working day, resolved on one
 * time line: a night shift ends on the next day ("nuo 22 iki 6" = 8 h, was
 * 0 h), and joined spans add up ("8-12 ir 13-17" = 8 h, was the first 4 h).
 * The second and later spans count only while they are joined to the
 * previous one (SPAN_JOINER_RE) and follow it in time; the first span that
 * does not ends the chain, so a later stray range is never added. `null` when
 * no span resolves.
 */
function resolveClockSpans(raw: string, language: GatedLanguage | null): ResolvedSpans | null {
  const pick = (re: RegExp) => [...raw.matchAll(new RegExp(re.source, "giu"))];
  let matches = pick(forLanguage(language, SPAN_RE, OWN_SPAN_RE));
  if (matches.length === 0) matches = pick(PL_SPAN_RE);
  if (matches.length === 0) return null;

  let first = 0;
  let prevEnd = 0;
  let prevIndexEnd = 0;
  let worked = 0;
  let gap = 0;
  let count = 0;
  for (const m of matches) {
    const s = toMinutes(m[1]!, m[2]);
    const e = toMinutes(m[3]!, m[4]);
    if (s == null || e == null || s === e) break;
    // Past midnight only from the afternoon on, and only when the span reads
    // as clock time — written with minutes ("22:00-06:00") or with words
    // ("nuo 22 iki 6") — so a bare descending pair ("20-5 cm") stays a range.
    if (e < s && (s < OVERNIGHT_EARLIEST_START || (m[2] == null && m[4] == null && /[-–—]/u.test(m[0])))) break;
    if (count > 0 && !forLanguage(language, SPAN_JOINER_RE, OWN_SPAN_JOINER_RE).test(raw.slice(prevIndexEnd, m.index))) break;
    // Place the span on the time line of the day the previous one ended on
    // (the first span on its own day); it may itself cross midnight.
    const ls = Math.floor(prevEnd / DAY_MINUTES) * DAY_MINUTES + s;
    const le = ls + (e > s ? e - s : e + DAY_MINUTES - s);
    if (count > 0 && (ls < prevEnd || le - first > DAY_MINUTES)) break;
    if (count === 0) first = ls;
    else gap += ls - prevEnd;
    worked += le - ls;
    prevEnd = le;
    prevIndexEnd = m.index + m[0].length;
    count += 1;
  }
  if (count === 0) return null;
  return { start: first, end: prevEnd, worked, gap, count };
}

// "45 min", "45 minučių", "45 мин", optionally near a break word.
const BREAK_RE =
  /(\d{1,3})\s*(?:min|минут|мин)\w*/iu;
// `\b` bounds the ASCII "break" only — "breakdown" is work, not a pause.
const BREAK_CONTEXT_RE = /(pertrauk|piet[uū]|\bbreaks?\b|lunch|обед|перерыв|pauze|pause|przerw|mittag)/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_BREAK_CONTEXT_RE = /(pertrauk|piet[uū]|\bbreaks?\b|lunch|обед|перерыв|pauze|pause|przerw|mittag|(?<!\p{L})paus(?!\p{L})|(?<!\p{L})rast(?:en)?(?!\p{L}))/iu;
// da twin — a Danish sentence only.
const DA_BREAK_CONTEXT_RE = /(pertrauk|piet[uū]|\bbreaks?\b|lunch|обед|перерыв|pauze|pause|przerw|mittag|frokost)/iu;
const OWN_BREAK_CONTEXT_RE = { sv: SV_BREAK_CONTEXT_RE, da: DA_BREAK_CONTEXT_RE } as const;
// A break stated in HOURS — "1 h break", "1 val. pertrauka", "перерыв 1 час".
// Read only when the hour figure stands BESIDE the break word, so the day's
// own "9 valandas" is never taken for the break.
const BREAK_HOUR_UNIT = String.raw`(\d{1,2})(?:[.,](\d))?\s*(?:h(?!\p{L})|hrs?(?!\p{L})|hour\w*|val\.?|valand\w*|ч(?!\p{L})|час\w*)`;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_BREAK_HOUR_UNIT = String.raw`(\d{1,2})(?:[.,](\d))?\s*(?:h(?!\p{L})|hrs?(?!\p{L})|hour\w*|val\.?|valand\w*|ч(?!\p{L})|час\w*|timm(?:e|es|ar|ars)|tim\.?(?!\p{L}))`;
// da twin — a Danish sentence only.
const DA_BREAK_HOUR_UNIT = String.raw`(\d{1,2})(?:[.,](\d))?\s*(?:h(?!\p{L})|hrs?(?!\p{L})|hour\w*|val\.?|valand\w*|ч(?!\p{L})|час\w*|time(?:s|r|rs)?(?!\p{L})|t\.?(?!\p{L}))`;
const BREAK_WORD = String.raw`(?:pertrauk\w*|piet\w*|\bbreaks?\b|lunch|обед\w*|перерыв\w*|pauze|pause|przerw\w*|mittag\w*)`;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_BREAK_WORD = String.raw`(?:pertrauk\w*|piet\w*|\bbreaks?\b|lunch|обед\w*|перерыв\w*|pauze|pause|przerw\w*|mittag\w*|(?<!\p{L})paus(?!\p{L})|(?<!\p{L})rast(?:en)?(?!\p{L}))`;
// da twin — a Danish sentence only.
const DA_BREAK_WORD = String.raw`(?:pertrauk\w*|piet\w*|\bbreaks?\b|lunch|обед\w*|перерыв\w*|pauze|pause|przerw\w*|mittag\w*|frokost\w*)`;
const BREAK_HOURS_RE = new RegExp(
  `${BREAK_HOUR_UNIT}\\s*${BREAK_WORD}|${BREAK_WORD}\\s*(?:of\\s+|for\\s+|[:–—-]\\s*)?${BREAK_HOUR_UNIT}`,
  "iu",
);
const SV_BREAK_HOURS_RE = new RegExp(
  `${SV_BREAK_HOUR_UNIT}\\s*${SV_BREAK_WORD}|${SV_BREAK_WORD}\\s*(?:of\\s+|for\\s+|[:–—-]\\s*)?${SV_BREAK_HOUR_UNIT}`,
  "iu",
);
// da twin — a Danish sentence only.
const DA_BREAK_HOURS_RE = new RegExp(
  `${DA_BREAK_HOUR_UNIT}\\s*${DA_BREAK_WORD}|${DA_BREAK_WORD}\\s*(?:på\\s+|of\\s+|for\\s+|[:–—-]\\s*)?${DA_BREAK_HOUR_UNIT}`,
  "iu",
);
const OWN_BREAK_HOURS_RE = { sv: SV_BREAK_HOURS_RE, da: DA_BREAK_HOURS_RE } as const;
// "pusvalandžio pertrauka", "half an hour break", "halbe Stunde Pause", "en halv
// times pause": half an hour in words BESIDE the break word, every language.
const HALF_HOUR = String.raw`(?:pusvaland\p{L}*|pus(?:ę|ės|es)\s+valandos|half\s+an\s+hour(?:['’]?s)?|half[-\s]hour|полчаса|получасов\p{L}*|halbe[nr]?\s+stunden?|halbst(?:ü|ue)ndig\p{L}*|p[óo][łl]\s?godzin\p{L}*|half\s*uur(?:tje)?|halve?\s?tim\p{L}*)`;
const ANY_BREAK = String.raw`(?:pertrauk\p{L}*|piet(?:ų|u|us|ūs|ums|av\p{L}*)|breaks?|lunch|обед\p{L}*|перерыв\p{L}*|pauzes?|paus(?:e|en|er|erne)?|rast(?:en|er)?|przerw\p{L}*|mittag\p{L}*|frokost(?:en|paus\p{L}*)?)(?!\p{L})`;
/** What may stand between the figure and the break word; never "before". */
const BREAK_QUALIFIER = String.raw`(?:of|long|unpaid|paid|lunch|coffee|tea|piet[ųu]|kavos|poilsio|neapmokam\p{L}*|apmokam\p{L}*|обеденн\p{L}*|на|lange|unbezahlte|bezahlte|betaalde|onbetaalde|długiej|bezpłatnej|lång|obetald|betald|lang|ubetalt|betalt)`;
/** "after lunch half an hour of cleaning", "po pietų pusvalandį valiau": the meal is only a time. */
const NOT_AROUND_IT = String.raw`(?<!(?<!\p{L})(?:after|before|during|over|po|prie[šs]|per|nach|vor|после|до|перед|во\s+время|na|voor|przed|efter|före|før|under)\s+(?:the\s+|der\s+|dem\s+|de\s+|my\s+)?)`;
// The figure after the break word must end the phrase: never "lunch half an hour ago".
const HALF_HOUR_BREAK_RE = new RegExp(
  String.raw`(?<!\p{L})(?:${HALF_HOUR}\s+(?:${BREAK_QUALIFIER}\s+)?${ANY_BREAK}|${NOT_AROUND_IT}${ANY_BREAK}\s*(?:[:–—-]\s*|(?:of|for|på|von|van|в|på\s+en|en|eine)\s+)?${HALF_HOUR}(?=\s*(?:$|[,.;!?)])))`,
  "iu",
);
/** "no half hour break", "be pusvalandžio pertraukos", "pusvalandžio pertraukos
 *  nebuvo": the break is denied, in its own clause. */
const DENIED_BEFORE_RE = new RegExp(
  String.raw`(?<!\p{L})(?:no|not|without|never|didn['’]?t|be|ne|nebuvo|netur[ėe]j\p{L}*|nedar\p{L}*|без|не|kein\p{L}*|ohne|nicht|geen|zonder|niet|bez|nie|ingen|inte|(?<!(?:inte|ikke)\s[^,.;]*)utan|uden|ikke)${NOT_ONLY_SOURCE}\s+(?:${DENIED_REACH_WORD_SOURCE}\s+){0,2}$`,
  "iu",
);
const DENIED_AFTER_RE = new RegExp(
  String.raw`^\s+(?:${DENIED_REACH_WORD_SOURCE}\s+){0,2}(?:nebuvo|netur[ėe]j\p{L}*|nedar\p{L}*|не\s+было|не\s+делал\p{L}*|nie\s+by[łl]o|nicht|niet|inte|ikke|(?:was|were|is)\s+(?:not|never)|(?:was|were|is)n['’]?t|not\s+taken|did(?:\s+not|n['’]?t)\s+(?:happen|take)|(?:was\s+)?skipped)(?!\p{L})(?!\s+(?:paid|included|counted|deducted|bezahlt|betaald|betald|betalt|оплач|zapłac))${NOT_ONLY_SOURCE}`,
  "iu",
);
/** "one and a half", "one-and-a-half", "en og en": the whole hours before the
 *  half. The end of a shift is none ("from 18 to 2 and a half hour break"). */
const HOURS_AND_HALF_RE = /(?<![\p{L}\d:.]|(?:(?<!\p{L})(?:to|till?|until|iki|bis|tot|do|до|по)|[-–—])\s*)([\p{L}\d]+)[\s-]+(?:and|und|en|og|och|ir|i|и)[\s-]+(?:(?:an?|eine?|en)[\s-]+)?$/iu;
/** "two half-hour breaks", "dvi pusvalandžio pertraukos". */
const HALF_HOUR_TIMES_RE = /(?<![\p{L}\d:.]|(?:(?<!\p{L})(?:to|till?|until|iki|bis|tot|do|до|по)|[-–—])\s*)(\p{L}+|\d+)\s+$/iu;
function halfHourBreakMinutes(raw: string, language: GatedLanguage | null): number {
  // Each break stated on its own is counted: "… in the morning and half an hour break …".
  return [...raw.matchAll(new RegExp(HALF_HOUR_BREAK_RE, "giu"))].reduce((sum, m) => sum + oneHalfHourBreak(raw, m, language), 0);
}
function oneHalfHourBreak(raw: string, m: RegExpMatchArray, language: GatedLanguage | null): number {
  const before = raw.slice(0, m.index);
  if (DENIED_BEFORE_RE.test(before) || DENIED_AFTER_RE.test(raw.slice(m.index! + m[0].length))) return 0;
  const word = HOURS_AND_HALF_RE.exec(before)?.[1] ?? "";
  const hours = /^\d+$/.test(word) ? Number(word) : /^(?:en|ett?|eine?|één)$/iu.test(word) ? 1 : parseWordNumber(word, language);
  if (hours !== null && hours <= 9) {
    // The denial stands before the whole figure: "did not take a one-and-a-half-hour break".
    return DENIED_BEFORE_RE.test(before.replace(HOURS_AND_HALF_RE, " ")) ? 0 : hours * 60 + 30;
  }
  const count = HALF_HOUR_TIMES_RE.exec(before)?.[1] ?? "";
  const times = /^\d+$/.test(count) ? Number(count) : parseWordNumber(count, language);
  return (times !== null && times >= 2 && times <= 9 ? times : 1) * 30;
}
// "an hour's lunch", "valandos pertrauka", "eine Stunde Pause", "en times frokost",
// "pusantros valandos pertrauka": whole hours in words beside the break word.
const HOUR_WORD = String.raw`(?:hours?(?:['’]s?)?(?:[-\s]long)?|valand(?:os|ą|a|ų|ėlės)|valandin\p{L}*|час(?:а|ов|овой|ового)?|stunden?|uur|uren|godzin(?:a|y|ę|n\p{L}*)?|time(?:s|r|rs)?|timm(?:es?|ars?))(?!\p{L})`;
/** The hour word alone says one hour ("valandos pertrauka", "часовой перерыв"). */
const ONE_HOUR_WORD_RE = /^(?:hour\b|valandos|valandą|valanda|valandėlės|valandin|час(?!а|ов(?!о))|stunde$|uur$|godzin(?:a|ę|n)|times?$|timmes?$)/iu;
const ONE_WORD_RE = /^(?:an?|one|vien\p{L}{1,3}|один|одн\p{L}{1,3}|eine?[rs]?|een|één|jedn(?:a|ą|ej)|e[nt]|[ée]n|ett)$/iu;
const HOUR_AND_HALF_WORD_RE = /^(?:pusantr\p{L}*|anderthalb|eineinhalb|p[óo][łl]torej|полтора|полутора|anderhalf|halvanden|halvandet)$/iu;
/** A half stands before it (read above), the hour closes a span ("to five hours lunch"),
 *  or it is a rhythm ("every hour break"). */
const NOT_THIS_HOUR_RE = /(?:(?<!\p{L})(?:hal[fv]\p{L}*|halb\p{L}*|pus(?:ė|ę|ės|es|e)?|пол|p[óo][łl]|to|till?|until|iki|bis|tot|do|до|по|after|before|po|prieš|nach|vor|после|перед|efter|före|før|every|each|hver|varje|kas|kiekvien\p{L}*|jede\p{L}*|elke?|co|кажд\p{L}*|per|за|than|(?:quarters?|third|ketvir\p{L}*|viertel|четверт\p{L}*|треть|kwart\p{L}*|kvart\p{L}*)(?:\s+of)?|(?:till|until|iki|bis|tot|do|до)\s+\p{L}+)|\d|[-–—])[\s-]*$/iu;
const HOUR_BREAK_RE = new RegExp(
  String.raw`(?<!\p{L})(?:(\p{L}+)[\s-]+)?(${HOUR_WORD})\s+(?:${BREAK_QUALIFIER}\s+)?${ANY_BREAK}(?!\s+(?:rooms?|areas?|shifts?|duty|service|prep\p{L}*))|${NOT_AROUND_IT}(?<!\p{L})${ANY_BREAK}\s*(?:[:–—-]\s*|(?:of|for|på|i|von|van|в)\s+)?(?:(\p{L}+)[\s-]+)?(${HOUR_WORD})(?=\s*(?:$|[,.;!?)]))`,
  "giu",
);
/** "worked 8 hours lunch included", with no clock times: the figure is the day, not its break. */
const BREAK_INCLUDED_RE = /^\s*(?:(?:is|was|yra|buvo)\s+)?(?:includ\p{L}*|incl|į?skai[čt]\p{L}*|включ\p{L}*|inklusiv\p{L}*|inkl|inbegriffen|eingerechnet|inbegrepen|meegerekend|wliczon\p{L}*|inräkna\p{L}*|inkludera\p{L}*|inkludere\p{L}*|medregne\p{L}*)(?!\p{L})/iu;
function isDayWithBreakIncluded(raw: string, index: number, figure: string, language: GatedLanguage | null): boolean {
  const before = raw.slice(0, index);
  // "9 hours, 1 hour lunch included": the day is stated already, so this figure is the break.
  const dayStated = forLanguage(language, EXPLICIT_HOURS_RE, OWN_EXPLICIT_HOURS_RE).test(before) || wordHours(before, language) !== null;
  return !dayStated && BREAK_INCLUDED_RE.test(raw.slice(index + figure.length));
}
/** Words that may stand before a bare "hour break" without changing it; any
 *  other ("a quarter hour break") leaves the length unread, never one hour. */
const HOUR_BREAK_LEAD_RE = /^(?:with|the|and|had|took|have|my|su|ir|buvo|turėjau|dariau|padariau|dar|с|со|и|был|была|mit|und|met|en|z|ze|i|był|była|miałem|miałam|med|och|og|hade|havde|tog|holdt)$/iu;
function wholeHourBreakMinutes(raw: string, language: GatedLanguage | null, hasSpan: boolean): number {
  return [...raw.matchAll(HOUR_BREAK_RE)].reduce((sum, m) => {
    const before = raw.slice(0, m.index);
    const word = m[1] ?? m[3] ?? "";
    const count = word ? parseWordNumber(word, language) : null;
    // A word that is no count belongs to the sentence ("su valandos pertrauka").
    const isCount = count !== null || ONE_WORD_RE.test(word) || HOUR_AND_HALF_WORD_RE.test(word);
    const lead = m[1] && !isCount ? `${before}${m[1]} ` : before;
    if (NOT_THIS_HOUR_RE.test(lead) || DENIED_BEFORE_RE.test(lead)) return sum;
    const after = raw.slice(m.index + m[0].length);
    if (DENIED_AFTER_RE.test(after) || (!hasSpan && m[2] && isDayWithBreakIncluded(raw, m.index, m[0], language))) return sum;
    if (HOUR_AND_HALF_WORD_RE.test(word)) return sum + 90;
    // "two one-hour breaks"
    const times = parseWordNumber(HALF_HOUR_TIMES_RE.exec(before)?.[1] ?? "", language);
    if (ONE_WORD_RE.test(word)) return sum + 60 * (times !== null && times >= 2 && times <= 3 ? times : 1);
    // More than three hours of break is a misreading ("worked eight hours, lunch").
    if (count !== null) return count >= 1 && count <= 3 ? sum + count * 60 : sum;
    if (m[1] && !HOUR_BREAK_LEAD_RE.test(word)) return sum;
    // After the break word only a verb may stand there: "pertrauka buvo valanda".
    if (m[3] && !/^(?:buvo|was|lasted|truko|была?|był[ay]?|war|dauerte|var|duurde|varede|varade)$/iu.test(m[3])) return sum;
    return ONE_HOUR_WORD_RE.test(m[2] ?? m[4] ?? "") ? sum + 60 : sum;
  }, 0);
}
// explicit "8 valandas / hours / часов"
// pl "8,5 godziny" / "8 godz." and de "8 Std." were not read (walk 2026-10-11:
// a Polish entry saved with no duration). sv "8 timmar" / "8 tim" are read by
// the Swedish twin below (2026-11-12).
const EXPLICIT_HOURS_RE = /(?<![\p{L}\p{N}_])(?<!\d[.,])(\d{1,2})(?:[:.,](\d{1,2}))?\s*(?:val\.?|valand\w*|hour\w*|hrs?|час\w*|uur|stunden?|godz\w*|std\.?(?!\p{L}))/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_EXPLICIT_HOURS_RE = /(?<![\p{L}\p{N}_])(?<!\d[.,])(\d{1,2})(?:[:.,](\d{1,2}))?\s*(?:val\.?|valand\w*|hour\w*|hrs?|час\w*|uur|stunden?|godz\w*|std\.?(?!\p{L})|timm(?:e|es|ar|ars)(?!\p{L})|tim\.?(?!\p{L}))/iu;
// da twin — a Danish sentence only.
const DA_EXPLICIT_HOURS_RE = /(?<![\p{L}\p{N}_])(?<!\d[.,])(\d{1,2})(?:[:.,](\d{1,2}))?\s*(?:val\.?|valand\w*|hour\w*|hrs?|час\w*|uur|stunden?|godz\w*|std\.?(?!\p{L})|time(?:s|r|rs)?(?!\p{L})|t\.?(?!\p{L}))/iu;
const OWN_EXPLICIT_HOURS_RE = { sv: SV_EXPLICIT_HOURS_RE, da: DA_EXPLICIT_HOURS_RE } as const;
// site after "objekte X" / "statyboje X" / "site X" / "на объекте в X" —
// the locative forms only: "Statyba" inside a company name is a NAME, not
// a place word (the context rules below read it)
//
// THE WORD AFTER A PLACE WORD IS NOT ALWAYS A PLACE (local UX review
// 2026-10-24, row 8.2): "on site for 6 hours" filled the site with "for",
// "… auf der Baustelle gemauert" with "gemauert" — a function word and a
// verb, saved unless the person noticed. So the place word may be followed
// by one preposition ("auf der Baustelle in Berlin", "на объекте в Kaunas",
// "na budowie w Gdańsku"), and the captured word must pass `isSiteWord`: not
// a function word, not a time word, not a number, not a verb form.
// `(?<!\p{L})` keeps "website" from reading as "site".
const SITE_RE =
  /(?<!\p{L})(?:objekt\p{L}*|statybo(?:je|se)|site|на\s+объекте|op\s+de\s+locatie|op\s+de\s+bouwplaats|auf\s+der\s+baustelle|na\s+budowie|na\s+obiekcie)(?:\s+(?:in|at|в|w|we|im|in\s+der|bei|op|te|ant|prie))?\s+(\p{L}[\p{L}\p{N}'’-]{1,40})/giu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_SITE_RE =
  /(?<!\p{L})(?:objekt\p{L}*|statybo(?:je|se)|site|на\s+объекте|op\s+de\s+locatie|op\s+de\s+bouwplaats|auf\s+der\s+baustelle|na\s+budowie|na\s+obiekcie|på\s+bygget|på\s+byggarbetsplatsen|på\s+arbetsplatsen)(?:\s+(?:in|at|в|w|we|im|in\s+der|bei|op|te|ant|prie|i|vid))?\s+(\p{L}[\p{L}\p{N}'’-]{1,40})/giu;
// da twin — a Danish sentence only.
const DA_SITE_RE = /(?<!\p{L})(?:objekt\p{L}*|statybo(?:je|se)|site|на\s+объекте|op\s+de\s+locatie|op\s+de\s+bouwplaats|auf\s+der\s+baustelle|na\s+budowie|na\s+obiekcie|på\s+(?:bygge)?pladsen|på\s+byggeriet|på\s+arbejdspladsen)(?:\s+(?:in|at|в|w|we|im|in\s+der|bei|op|te|ant|prie|i|ved))?\s+(\p{L}[\p{L}\p{N}'’-]{1,40})/giu;
const OWN_SITE_RE = { sv: SV_SITE_RE, da: DA_SITE_RE } as const;
/** Words that follow a place word in ordinary work sentences and are never
 *  the place itself: prepositions, articles, conjunctions, day words, the
 *  hours units and generic quantifiers, in the six active languages. */
const SITE_STOP_WORDS: ReadonlySet<string> = new Set([
  // en
  "for", "at", "in", "on", "the", "a", "an", "with", "from", "to", "until", "till", "and", "or",
  "today", "yesterday", "all", "whole", "day", "morning", "afternoon", "evening", "hours", "hour",
  "doing", "working", "again", "too", "also",
  // lt
  "ir", "su", "nuo", "iki", "per", "visą", "visa", "šiandien", "vakar", "valandas", "valandų",
  "val", "dieną", "rytą", "vakare", "dar", "taip", "pat",
  // ru
  "и", "с", "до", "для", "весь", "всю", "сегодня", "вчера", "часов", "часа", "час", "день",
  "утром", "вечером", "тоже", "ещё", "еще",
  // nl
  "en", "met", "van", "tot", "voor", "de", "het", "een", "vandaag", "gisteren", "uur", "uren",
  "hele", "dag", "ook",
  // de
  "und", "mit", "von", "bis", "für", "den", "die", "das", "der", "ein", "eine", "heute",
  "gestern", "stunden", "stunde", "ganzen", "tag", "auch",
  // pl
  "i", "z", "od", "do", "przez", "dla", "dzisiaj", "dziś", "wczoraj", "godzin", "godziny",
  "cały", "dzień", "też", "także",
]);
/** Swedish words that are never the place itself — a Swedish sentence only. */
const SV_SITE_STOP_WORDS: ReadonlySet<string> = new Set([
  "och", "med", "från", "till", "för", "på", "vid", "en", "ett", "hela", "dagen", "idag",
  "igår", "timmar", "timme", "tim", "också", "även",
]);
/** Danish ones — a Danish sentence only. */
const DA_SITE_STOP_WORDS: ReadonlySet<string> = new Set([
  "og", "med", "fra", "til", "for", "på", "ved", "en", "et", "hele", "dagen", "idag", "igår",
  "timer", "time", "også", "hvor", "som",
]);
const OWN_SITE_STOP_WORDS = { sv: SV_SITE_STOP_WORDS, da: DA_SITE_STOP_WORDS } as const;
/** A past-tense / participle shape (LT -au, EN -ed/-ing, DE/NL ge…t/en,
 *  RU -л/-ла/-ли, PL -łem/-łam/-ł…) — a verb, never a place. A lower-case
 *  LT word ending in -au is a first-person verb ("mūrijau", "dirbau"), not a
 *  locative place (-e, -oje, -uose, -yje). */
const SITE_VERB_SHAPE_RE =
  /^(?:\p{L}{2,}(?:au|ome|ėme)|[a-z]{2,}(?:ed|ing)|ge\p{L}{3,}(?:t|en)|\p{L}{2,}(?:ал|ала|али|ил|ила|или|ял|яла|яли|ел|ела|ели)|\p{L}{2,}(?:łem|łam|łeś|łaś|ł|ła|li|ły))$/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_SITE_VERB_SHAPE_RE =
  /^(?:\p{L}{2,}(?:au|ome|ėme)|[a-z]{2,}(?:ed|ing)|ge\p{L}{3,}(?:t|en)|\p{L}{2,}(?:ал|ала|али|ил|ила|или|ял|яла|яли|ел|ела|ели)|\p{L}{2,}(?:łem|łam|łeś|łaś|ł|ła|li|ły)|\p{L}{3,}ade)$/iu;
// da twin — a Danish sentence only.
const DA_SITE_VERB_SHAPE_RE = /^(?:\p{L}{2,}(?:au|ome|ėme)|[a-z]{2,}(?:ed|ing)|ge\p{L}{3,}(?:t|en)|\p{L}{2,}(?:ал|ала|али|ил|ила|или|ял|яла|яли|ел|ела|ели)|\p{L}{2,}(?:łem|łam|łeś|łaś|ł|ła|li|ły)|\p{L}{3,}ede)$/iu;
const OWN_SITE_VERB_SHAPE_RE = { sv: SV_SITE_VERB_SHAPE_RE, da: DA_SITE_VERB_SHAPE_RE } as const;

/** True when the word after a place word can be a site name. A capitalised
 *  word ("Berlin", "Roterdame", "Kaunas") always can; a lower-case one only
 *  when it is no function word, time word or verb form. */
function isSiteWord(word: string, language: GatedLanguage | null): boolean {
  const w = word.toLowerCase();
  if (SITE_STOP_WORDS.has(w) || (language !== null && OWN_SITE_STOP_WORDS[language].has(w))) return false;
  // A word that NAMES WORK is the work, not the place — German capitalises
  // every noun, so "auf der Baustelle Fliesen verlegt" must not read
  // "Fliesen" as the site. Exact / synonym tiers only: a fuzzy guess never
  // takes a real place name away.
  if (recognizeSkills(word, 1).some((s) => s.via !== "fuzzy")) return false;
  if (/^\p{Lu}/u.test(word)) return true;
  if (forLanguage(language, SITE_VERB_SHAPE_RE, OWN_SITE_VERB_SHAPE_RE).test(word)) return false;
  return w.length >= 3;
}

/** The first place-word reading whose word passes `isSiteWord`. */
function siteAfterPlaceWord(raw: string, language: GatedLanguage | null): string | null {
  for (const m of raw.matchAll(forLanguage(language, SITE_RE, OWN_SITE_RE))) {
    const word = trimName(m[1] ?? "");
    if (word && isSiteWord(word, language)) return word;
  }
  return null;
}
// ── the CONTEXT slot (issue #1689, re-audit line 0) ────────────────────────
// The entry carries ONE free context — `site_name`, "Objektas / vieta": the
// object, place, project or client the work was for. The owner's own
// sentence, "Šiandien 9 valandas dirbau LabourMarket.ai: …", named its
// context and the flow captured nothing, so the person had to retype it.
// Two further readings, both a PARSE PREVIEW the person corrects before
// the save (never a silent claim):
//   · a place noun the sentence names — warehouse / office / project /
//     company / shop / at the client — followed by a NAME: a capitalised
//     token or a dotted one ("LabourMarket.ai"), optionally two words
//     ("UAB Statyba"). The name requirement is what keeps "sandėlyje
//     iškroviau" from reading the verb as the place;
//   · the work verb itself followed by such a NAME — "dirbau LabourMarket.ai",
//     "worked at Acme", "работал в Maxima", "gewerkt bij Bol", "gearbeitet
//     bei Bosch". A digit after the verb ("dirbau 8 valandas", "nuo 8") is
//     never a name, so the time reading is untouched.
// A proper NAME: starts with an upper-case letter; may carry dots, digits,
// "&", an apostrophe or a hyphen; a second capitalised word may follow.
const NAME = String.raw`(\p{Lu}[\p{L}\p{N}.&'’-]{1,40}(?:\s\p{Lu}[\p{L}\p{N}.&'’-]{1,40})?)`;
const SITE_PLACE_NOUN_RE = new RegExp(
  String.raw`(?<!\p{L})(?:[Ss]andėl\p{L}*|[Bb]iur\p{L}*|[Pp]rojekt\p{L}*|[Įį]mon\p{L}*|[Ff]irm\p{L}*|[Pp]arduotuv\p{L}*|[Kk]lientui|[Pp]as\s+klient\p{L}*|[Ww]arehouse|[Oo]ffice|[Pp]roject|[Cc]ompany|[Ss]hop|[Ss]tore|[Aa]t\s+the\s+client|[Ff]or\s+client|[Нн]а\s+складе|[Вв]\s+офисе|[Нн]а\s+проекте|[Вв]\s+компании|[Вв]\s+фирме|[Вв]\s+магазине|[Уу]\s+клиента|[Ii]n\s+het\s+magazijn|[Oo]p\s+kantoor|[Ii]n\s+het\s+project|[Bb]ij\s+de\s+klant|[Ii]m\s+Lager|[Ii]m\s+Büro|[Ii]m\s+Projekt|[Ii]n\s+der\s+Firma|[Bb]eim\s+Kunden)\s+` + NAME,
  "u",
);
const SITE_AFTER_WORK_VERB_RE = new RegExp(
  String.raw`(?<!\p{L})(?:[Dd]irbau|[Dd]irbome|[Ww]orked\s+(?:at|for|on)|[Рр]аботал[аи]?\s+(?:в|на|у|для)|[Gg]ewerkt\s+(?:bij|voor|aan)|[Gg]earbeitet\s+(?:bei|für|an))\s+` + NAME,
  "u",
);
/** Trailing sentence punctuation is never part of a name ("LabourMarket.ai:"). */
function trimName(name: string): string {
  return name.replace(/[.,:;!?]+$/u, "").trim();
}
// "šiandien" today, "vakar" yesterday, explicit ISO, "liepos 24"/"24 d."
const TODAY_RE = /(šiandien|today|сегодня|vandaag|heute|dzisiaj|dziś)/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_TODAY_RE = /(šiandien|today|сегодня|vandaag|heute|dzisiaj|dziś|(?<!\p{L})i\s?dag(?!\p{L}))/iu;
// da twin — a Danish sentence only.
const DA_TODAY_RE = /(šiandien|today|сегодня|vandaag|heute|dzisiaj|dziś|(?<!\p{L})i\s?dag(?!\p{L}))/iu;
const OWN_TODAY_RE = { sv: SV_TODAY_RE, da: DA_TODAY_RE } as const;
const YESTERDAY_RE = /(vakar|yesterday|вчера|gisteren|gestern|wczoraj)/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_YESTERDAY_RE = /(vakar|yesterday|вчера|gisteren|gestern|wczoraj|(?<!\p{L})i\s?går(?!\p{L}))/iu;
// da twin — a Danish sentence only.
const DA_YESTERDAY_RE = /(vakar|yesterday|вчера|gisteren|gestern|wczoraj|(?<!\p{L})i\s?g(?:å|aa)r(?!\p{L}))/iu;
const OWN_YESTERDAY_RE = { sv: SV_YESTERDAY_RE, da: DA_YESTERDAY_RE } as const;
// Checked FIRST: every one of these CONTAINS its language's "yesterday"
// (už-VAKAR, поза-ВЧЕРА, vor-GESTERN, eer-GISTEREN, przed-WCZORAJ), so a
// day-before-yesterday sentence used to be filed one day late.
const DAY_BEFORE_YESTERDAY_RE =
  /(užvakar|uzvakar|day\s+before\s+yesterday|позавчера|vorgestern|eergisteren|przedwczoraj)/iu;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_DAY_BEFORE_YESTERDAY_RE =
  /(užvakar|uzvakar|day\s+before\s+yesterday|позавчера|vorgestern|eergisteren|przedwczoraj|(?<!\p{L})(?:i\s+)?förrgår(?!\p{L}))/iu;
// da twin — a Danish sentence only.
const DA_DAY_BEFORE_YESTERDAY_RE = /(užvakar|uzvakar|day\s+before\s+yesterday|позавчера|vorgestern|eergisteren|przedwczoraj|(?<!\p{L})(?:i\s+)?forg(?:å|aa)rs(?!\p{L}))/iu;
const OWN_DAY_BEFORE_YESTERDAY_RE = { sv: SV_DAY_BEFORE_YESTERDAY_RE, da: DA_DAY_BEFORE_YESTERDAY_RE } as const;
const ISO_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

/** Add `deltaDays` to an ISO date string, staying pure (no Date.now). */
function shiftIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = Date.UTC(y, m - 1, d) + deltaDays * 86_400_000;
  const dt = new Date(base);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * A DAY WRITTEN AS NUMBERS — "15.11", "15/11", "15.11.", "15.11.2026",
 * "15/11/26" — day first, as every active locale writes it (2026-11-22: "Am
 * 15.11. habe ich 8 Stunden gearbeitet" was filed today). A figure that is a
 * TIME or a MEASURE is never a day: one beside a span or a from/at word ("nuo
 * 8.30", "7.30-16"), one followed by a unit ("7.5 val.", "1/2 dienos", "3.5
 * m2"), or one whose month is not 1–12 ("8.30", "15.50 eur"). No year → this
 * year, or last year when the day is still ahead: a journal day has happened.
 */
const DAY_MONTH_RE = /(?<![\p{L}\p{N}.:/,-])(\d{1,2})([./])(\d{1,2})(?:\2(\d{4}|\d{2}))?\.?(?![\p{N}:/])/gu;
const DAY_MONTH_TIME_BEFORE_RE =
  /(?:^|[^\p{L}])(?:nuo|iki|from|at|till|until|to|с|со|до|по|в|von|ab|bis|um|van|vanaf|tot|om|od|do|o|kl|fran|klockan)\.?\s*$/u;
const DAY_MONTH_UNIT_AFTER_RE =
  /^\s*(?:[-–—+%€]|val|hour|uur|uren|godz|час|stund|timm|dien|day|дн|tag|dag|dni|dzie|(?:h|hrs?|std|tim|min|iki|till|until|to|до|bis|tot|do|m2|m3|m|kg|eur|km|t|vnt)(?![\p{L}]))/u;
function statedNumericDay(raw: string, today: string): string | null {
  for (const m of raw.matchAll(DAY_MONTH_RE)) {
    const at = m.index ?? 0;
    if (DAY_MONTH_TIME_BEFORE_RE.test(raw.slice(0, at).toLowerCase())) continue;
    if (/[-–—]\s*$/u.test(raw.slice(0, at))) continue;
    if (DAY_MONTH_UNIT_AFTER_RE.test(raw.slice(at + m[0].length).toLowerCase())) continue;
    const day = Number(m[1]);
    const month = Number(m[3]);
    if (day < 1 || day > 31 || month < 1 || month > 12) continue;
    // "7.5" / "12.5" are decimals ("not 7.5 but 8 hours") and "1/2" a half:
    // a dotted day needs a two-digit month, a slashed one a two-digit part,
    // unless a year or the closing dot ("15.11.") makes it a date.
    const dated = Boolean(m[4]) || m[0].endsWith(".");
    if (!dated && m[2] === "." && m[3]!.length < 2) continue;
    if (!dated && m[2] === "/" && m[1]!.length < 2 && m[3]!.length < 2) continue;
    const thisYear = Number(today.slice(0, 4));
    let year = m[4] ? Number(m[4].length === 2 ? `20${m[4]}` : m[4]) : thisYear;
    const iso = (y: number) => `${y}-${pad2(month)}-${pad2(day)}`;
    const valid = (y: number) => {
      const d = new Date(Date.UTC(y, month - 1, day));
      return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
    };
    if (!m[4] && iso(year) > today) year -= 1;
    if (!valid(year)) continue;
    return iso(year);
  }
  return null;
}

/**
 * A WEEKDAY THE WORK HAPPENED ON — "pirmadienį", "on Monday", "в понедельник",
 * "am Montag", "maandag", "w poniedziałek", "i måndags" — and the same with a
 * LAST word ("praėjusį pirmadienį", "last Monday", "в прошлый понедельник",
 * "letzten Montag", "afgelopen maandag", "w zeszły poniedziałek", "förra
 * måndagen"). A journal day has happened: the weekday is the latest one up to
 * today; with a last word, never today itself. The weekday stems are the
 * availability reader's (`weekdayIndexOf`). Not a day: a NEXT weekday (the
 * future), two weekdays (a range: "nuo pirmadienio iki penktadienio"), or a
 * habitual plural ("pirmadieniais", "on Mondays", "montags").
 */
const WEEKDAY_LAST_WORD_RE =
  /^(?:praejus\p{L}*|pereit\p{L}*|last|past|прошл\p{L}*|letzt\p{L}*|vorig\p{L}*|vergangen\p{L}*|afgelopen|zeszl\p{L}*|ubiegl\p{L}*|poprzedni\p{L}*)$/u;
const SV_WEEKDAY_LAST_WORD_RE = /^forra$/u;
// da twin — a Danish sentence only.
const DA_WEEKDAY_LAST_WORD_RE = /^(?:sidste|forrige)$/u;
const OWN_WEEKDAY_LAST_WORD_RE = { sv: SV_WEEKDAY_LAST_WORD_RE, da: DA_WEEKDAY_LAST_WORD_RE } as const;
const WEEKDAY_NEXT_WORD_RE =
  /^(?:kit\p{L}*|ateinant\p{L}*|next|coming|следующ\p{L}*|ближаиш\p{L}*|nachst\p{L}*|kommend\p{L}*|volgend\p{L}*|aanstaand\p{L}*|komend\p{L}*|nastepn\p{L}*|przyszl\p{L}*|najblizsz\p{L}*)$/u;
const WEEKDAY_HABITUAL_RE = /(?:dieniais|days|ам|ами|tags|dags|ki)$/u;
/** Stems shared with ordinary words: "среди" (among), "środek" (middle). */
const WEEKDAY_WORD_FALSE_FRIEND_RE = /^(?:сред(?!(?:а|у|ы|е|ои)$)|srod(?![aey]$))/u;
/** A weekday after a FROM / UNTIL word starts or ends a period ("from
 *  Monday", "until Friday", "ab Montag"): availability, never a work day. */
const WEEKDAY_PERIOD_WORD_RE =
  /^(?:nuo|iki|from|since|until|till|starting|с|со|до|ab|bis|seit|vanaf|tot|sinds|od|do|fran|till)$/u;
/** The sentence is said in the PAST — the work happened. The journal's own
 *  past-verb reader, plus the Polish (-łem / -łam / -liśmy) and Swedish (-ade)
 *  past it does not hold. "Negaliu penktadienį", "Ich bin ab Montag frei",
 *  "Kas laisvas pirmadienį?" are not a work day. */
const PL_PAST_VERB_RE = /(?<![\p{L}])[\p{L}]{2,}[aeiy](?:łem|łam|lem|lam|liśmy|lismy|łyśmy|lysmy)(?![\p{L}])/iu;
const SV_PAST_VERB_RE = /(?<![\p{L}])[\p{L}]{3,}(?:ade|ades)(?![\p{L}])/iu;
// da twin — a Danish sentence only.
const DA_PAST_VERB_RE =
  /(?<![\p{L}])(?!allerede(?![\p{L}]))(?:[\p{L}]{3,}(?:ede|edes)|(?:ud|på)?førte|støbte|lagde|kørte|gjorde|skar|satte|hjalp|arbejdet)(?![\p{L}])/iu;
const OWN_PAST_VERB_RE = { sv: SV_PAST_VERB_RE, da: DA_PAST_VERB_RE } as const;
function statedWeekday(raw: string, today: string, language: GatedLanguage | null): string | null {
  if (/\?\s*$/u.test(raw)) return null;
  const past =
    PAST_WORK_VERB_RE.test(raw) || PL_PAST_VERB_RE.test(raw) || ownMatch(language, OWN_PAST_VERB_RE, raw);
  const tokens = foldText(raw).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const hits: { dow: number; last: boolean }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const dow = weekdayIndexOf(tok, language);
    if (dow === null || WEEKDAY_WORD_FALSE_FRIEND_RE.test(tok)) continue;
    // sv "i måndags" IS the past form (last Monday); elsewhere "-dags" /
    // "-tags" / "-days" is habitual ("maandags", "montags", "on Mondays").
    // da "i mandags" says the same.
    const lastPast = language !== null && /dags$/u.test(tok);
    if (!lastPast && WEEKDAY_HABITUAL_RE.test(tok)) continue;
    const before = tokens.slice(Math.max(0, i - 2), i);
    if (before.some((w) => WEEKDAY_NEXT_WORD_RE.test(w) || ownMatch(language, { sv: /^nasta$/u, da: /^naeste$/u }, w))) return null;
    if (before.some((w) => WEEKDAY_PERIOD_WORD_RE.test(w) || (language === "da" && /^(?:fra|til)$/u.test(w)))) return null;
    const last = lastPast || before.some((w) => WEEKDAY_LAST_WORD_RE.test(w) || ownMatch(language, OWN_WEEKDAY_LAST_WORD_RE, w));
    // A bare weekday is a work day only in a past statement; a LAST word
    // ("last Monday", "i måndags") is past by itself.
    if (!past && !last) continue;
    hits.push({ dow, last });
  }
  if (hits.length === 0 || hits.some((h) => h.dow !== hits[0]!.dow)) return null;
  const [y, m, d] = today.split("-").map(Number);
  const todayDow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // 0 = Monday
  let back = (todayDow - hits[0]!.dow + 7) % 7;
  if (back === 0 && hits.some((h) => h.last)) back = 7;
  return shiftIso(today, -back);
}

/**
 * HOURS SAID AS A WORD — "aštuonias valandas", "eight hours", "восемь
 * часов", "acht Stunden", "acht uur", "osiem godzin", "åtta timmar"
 * (2026-11-22: the draft opened with no time). The number words are the
 * shared reader's (`parseWordNumber`). "Half a day" is NOT turned into hours:
 * how long the person's day is, the sentence does not say.
 */
const HOUR_UNIT_WORD_RE = /^(?:val|valand\p{L}*|hours?|hrs?|час|часа|часов|uur|uren|stunde|stunden|std|godzin\p{L}*|godz)$/u;
const SV_HOUR_UNIT_WORD_RE = /^(?:timme|timmar|tim)$/u;
// da twin — a Danish sentence only.
const DA_HOUR_UNIT_WORD_RE = /^timer?$/u;
const OWN_HOUR_UNIT_WORD_RE = { sv: SV_HOUR_UNIT_WORD_RE, da: DA_HOUR_UNIT_WORD_RE } as const;
function wordHours(raw: string, language: GatedLanguage | null): number | null {
  const tokens = foldText(raw).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (let i = 0; i + 1 < tokens.length; i++) {
    const unit = tokens[i + 1]!;
    if (!HOUR_UNIT_WORD_RE.test(unit) && !ownMatch(language, OWN_HOUR_UNIT_WORD_RE, unit)) continue;
    const n = parseWordNumber(tokens[i]!, language);
    if (n !== null && n >= 1 && n <= 24) return n;
  }
  return null;
}

/**
 * `defaultDay` is the day the person already chose (the journal calendar's
 * selected day). It is used ONLY when the sentence names no day of its own;
 * "vakar"/"šiandien" stay relative to the real `today`. Omitted → `today`.
 */
export function extractWorkLog(
  text: string,
  today: string,
  defaultDay: string = today,
): WorkLogParse {
  const raw = (text ?? "").trim();
  const q = raw.toLowerCase();
  // Swedish words are read in a Swedish sentence only. They sat inside the
  // shared patterns, where `i` after a place word swallowed the English "I"
  // and the Polish "i": "Today on site I built a wall" got the site "built",
  // "Byłem na budowie i Marek mi pomagał" the site "Marek" — a colleague's
  // name in the journal draft (review finding 8).
  const language = gatedLanguage(raw);

  // ── date ────────────────────────────────────────────────────────────────
  let date = defaultDay;
  let dateSignal = false;
  const iso = raw.match(ISO_RE);
  if (iso) {
    date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    dateSignal = true;
  } else if (forLanguage(language, DAY_BEFORE_YESTERDAY_RE, OWN_DAY_BEFORE_YESTERDAY_RE).test(q)) {
    date = shiftIso(today, -2);
    dateSignal = true;
  } else if (forLanguage(language, YESTERDAY_RE, OWN_YESTERDAY_RE).test(q)) {
    date = shiftIso(today, -1);
    dateSignal = true;
  } else if (forLanguage(language, TODAY_RE, OWN_TODAY_RE).test(q)) {
    date = today;
    dateSignal = true;
  } else {
    const stated = statedNumericDay(raw, today) ?? statedWeekday(raw, today, language);
    if (stated) {
      date = stated;
      dateSignal = true;
    }
  }

  // ── time span ─────────────────────────────────────────────────────────────
  let start: string | null = null;
  let end: string | null = null;
  let spanMinutes: number | null = null;
  // Gap between joined spans ("8-12 ir 13-17" → 60), read as the break.
  let spanGapMinutes: number | null = null;
  const spans = resolveClockSpans(raw, language);
  if (spans) {
    start = hhmm(spans.start);
    end = hhmm(spans.end % DAY_MINUTES);
    spanMinutes = spans.worked;
    if (spans.count > 1) spanGapMinutes = spans.gap;
  }

  // ── break ─────────────────────────────────────────────────────────────────
  let breakMinutes = 0;
  // Only treat a "NN min" as a break when a break word is present anywhere in
  // the sentence — otherwise a stray "45 min" (e.g. travel) is left alone.
  if (forLanguage(language, BREAK_CONTEXT_RE, OWN_BREAK_CONTEXT_RE).test(q)) {
    const br = raw.match(BREAK_RE);
    if (br) {
      const n = Number(br[1]);
      if (Number.isFinite(n) && n >= 0 && n <= 600) breakMinutes = n;
    } else {
      const bh = raw.match(forLanguage(language, BREAK_HOURS_RE, OWN_BREAK_HOURS_RE));
      if (bh) {
        const h = Number(bh[1] ?? bh[3]);
        const tenth = Number(bh[2] ?? bh[4] ?? 0);
        const n = Math.round((h + tenth / 10) * 60);
        // Only a figure BEFORE the break word can be the day; "a break of 1 hour included" is the break.
        const isDay = spanMinutes == null && bh[1] != null && isDayWithBreakIncluded(raw, bh.index!, bh[0], language);
        if (Number.isFinite(n) && n >= 0 && n <= 600 && !isDay) breakMinutes = n;
      }
    }
  }
  if (breakMinutes === 0) breakMinutes = halfHourBreakMinutes(raw, language) + wholeHourBreakMinutes(raw, language, spanMinutes != null);

  // Joined spans already leave the pause OUT ("8-12 ir 13-17": the hour
  // between them is the break). A break stated on top of them may be that
  // same pause or another one — the sentence does not say, so no span figure
  // is recorded at all (never a guess; the person states the time instead).
  if (spanGapMinutes != null) {
    if (breakMinutes > 0) {
      start = null;
      end = null;
      spanMinutes = null;
    } else {
      breakMinutes = spanGapMinutes;
    }
  }

  // ── worked minutes ────────────────────────────────────────────────────────
  let workedMinutes: number | null = null;
  if (spanMinutes != null && spanGapMinutes != null) {
    // the spans' own sum — the gap between them is already not in it
    workedMinutes = spanMinutes;
  } else if (spanMinutes != null) {
    workedMinutes = Math.max(0, spanMinutes - breakMinutes);
  } else {
    const eh = raw.match(forLanguage(language, EXPLICIT_HOURS_RE, OWN_EXPLICIT_HOURS_RE));
    if (eh) {
      const h = Number(eh[1]);
      const frac = eh[2] != null ? Number(`0.${eh[2]}`) : 0;
      if (Number.isFinite(h) && h >= 0 && h <= 24) {
        workedMinutes = Math.round((h + frac) * 60) - breakMinutes;
        if (workedMinutes < 0) workedMinutes = Math.round((h + frac) * 60);
      }
    } else {
      const wh = wordHours(raw, language);
      if (wh !== null) {
        workedMinutes = wh * 60 - breakMinutes;
        if (workedMinutes < 0) workedMinutes = wh * 60;
      }
    }
  }
  const hoursLabel = workedMinutes != null ? durationLabel(workedMinutes) : null;

  // ── site ──────────────────────────────────────────────────────────────────
  let site: string | null = null;
  site = siteAfterPlaceWord(raw, language);
  if (site === null) {
    const siteM = raw.match(SITE_PLACE_NOUN_RE) ?? raw.match(SITE_AFTER_WORK_VERB_RE);
    if (siteM) site = trimName(siteM[1]!) || null;
  }

  // ── task (best effort, display only) ──────────────────────────────────────
  // Trailing clause after the last comma, when it looks like an activity
  // (contains letters and isn't just a time/break token). Never a hard claim.
  let task: string | null = null;
  const parts = raw.split(/[,.;]/).map((s) => s.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  if (
    last &&
    parts.length > 1 &&
    /[A-Za-zÀ-ÿА-Яа-яĀ-ž]/.test(last) &&
    !forLanguage(language, SPAN_RE, OWN_SPAN_RE).test(last) &&
    !PL_SPAN_RE.test(last) &&
    !BREAK_RE.test(last) &&
    !forLanguage(language, BREAK_HOURS_RE, OWN_BREAK_HOURS_RE).test(last) &&
    !HALF_HOUR_BREAK_RE.test(last) &&
    wholeHourBreakMinutes(last, language, true) === 0 &&
    last.length <= 80
  ) {
    task = last;
  }

  const hasSignal = dateSignal || start != null || workedMinutes != null;

  return {
    date,
    start,
    end,
    breakMinutes,
    workedMinutes,
    hoursLabel,
    site,
    task,
    notes: raw,
    hasSignal,
  };
}

/**
 * IS THIS SENTENCE THE WORK, OR A REQUEST ABOUT THE JOURNAL?
 *
 * Production 2026-09-06 (real-person join walk): "Užpildyk darbo žurnalą"
 * opened the journal flow — correctly, it is an explicit request — but the
 * flow carried the REQUEST SENTENCE as the entry's evidence, and two taps
 * later `journal_entries.original_text = 'Užpildyk darbo žurnalą'`. The
 * request became the record.
 *
 * A draft may persist only when the sentence carries WORK CONTENT — at
 * least one of:
 *   - a time span or a worked duration ("nuo 8 iki 17", "8 valandas");
 *   - a place ("objekte Kaune");
 *   - a recognised activity (the canonical skill recogniser reads it — the
 *     same one the journal pipeline uses — or a past-tense work verb in the
 *     person's own language: "montavau", "dirbau", "installed", "работал",
 *     "gearbeitet").
 * Otherwise the flow ASKS what was done. A sentence that names the journal
 * and carries nothing else is a META REQUEST and is refused at the schema
 * floor too, so no path can save it.
 *
 * `today` does not matter here (a date alone is not work content), so the
 * function takes none and stays trivially pure.
 */
export type JournalDraftReadiness = "ok" | "meta-request" | "no-content";

// Past-tense work verbs. LT: the explicit "dirbau/dirbome" plus the regular
// 1st-person past endings (-avau, -ojau, -ėjau/-ejau, -iau, -inau, -ovau,
// -uvau, -davau and their plurals) — NEVER a bare "-au", which is also the
// present tense ("taisau", "valau", "pildau"). EN: a regular "-ed" verb. RU: the
// -л/-ла/-ли past, with the journal word itself ("журнал" ends in "-ал")
// excluded. DE/NL: a "ge…t / ge…en" participle.
const PAST_WORK_VERB_RE =
  /(?<![\p{L}])(?:dirbau|dirbome|dirbom|worked|работал|работала|работали|gewerkt|gearbeitet)(?![\p{L}])|(?<![\p{L}])[\p{L}]{2,}(?:avau|ojau|ėjau|ejau|iau|inau|ovau|uvau|davau|avome|ojome|ėjome|ejome|iome|inome|ovome|uvome)(?![\p{L}])|(?<![\p{L}])[a-z]{3,}ed(?![\p{L}])|(?<![\p{L}])(?!журнал)[\p{L}]{3,}(?:ал|ала|али|ил|ила|или|ял|яла|яли)(?![\p{L}])|(?<![\p{L}])ge[\p{L}]{3,}(?:t|en)(?![\p{L}])/iu;

export function journalDraftReadiness(text: string): JournalDraftReadiness {
  const raw = (text ?? "").trim();
  if (!raw) return "no-content";
  const parse = extractWorkLog(raw, "2000-01-01");
  const request = isExplicitJournalRequest(raw);
  // A request's own words are not work: "užpildyti darbo ATASKAITAS" names
  // report writing, a real catalogue skill, so the skill recogniser reads
  // only what is left once the request is taken out (owner P1 2026-11-21).
  const hasContent =
    parse.start !== null ||
    parse.workedMinutes !== null ||
    parse.site !== null ||
    PAST_WORK_VERB_RE.test(raw) ||
    recognizeSkills(request ? withoutJournalRequest(raw) : raw, 1).length > 0;
  if (hasContent) return "ok";
  return request ? "meta-request" : "no-content";
}

/** The server-floor form of the rule: a sentence that only ASKS for the
 *  journal is never evidence. Used by the log-work input schema. */
export function isJournalMetaRequest(text: string): boolean {
  return journalDraftReadiness(text) === "meta-request";
}
