import { foldText } from "@/lib/structuring/normalize";
import { gatedLanguage, type GatedLanguage } from "@/lib/structuring/sentence-language";
import {
  monthOf,
  parseDurationDays,
  parseTimeWindow,
} from "@/lib/structuring/time-window";
import { upcomingWeekdayIso, weekdayIndexOf } from "@/lib/conversation/availability-day";
import type { AbsenceStatus, AbsenceType } from "@/lib/leave/absences-model";

/**
 * A LEAVE REQUEST IN THE PERSON'S OWN WORDS — pure, UTC calendar days.
 *
 * "Noriu atostogų gruodžio 22–24" used to get one answer: a link to the
 * requests area, where leave is deliberately NOT filed (the requests engine
 * keeps leave out of its vocabulary; `worker_absences` is the one leave flow).
 * The person then had to find the leave page and type the dates again.
 *
 * This module only READS what the sentence already says, so the conversation
 * can PREPARE the request on the one leave form for the person to check:
 *   - the kind of absence (annual leave, sickness, unpaid, training), when a
 *     word names it — otherwise `null`, and the form asks;
 *   - the days: every day the sentence names, with its year when one is said,
 *     and whether it was said as a first day, a last day or a range
 *     (`readDays`); length and "next week" through the shared
 *     `parseDurationDays` / `parseTimeWindow`;
 *   - "half a day".
 *
 * NOTHING IS GUESSED. A sentence that names no day returns no days; a stated
 * start with no stated end ("from 22 December") returns no end. Nothing here
 * writes: the request is sent only by the person, on the leave form, through
 * the canonical `requestAbsenceAction`.
 */

export interface LeaveStatement {
  /** The kind the sentence names, or `null` when it names none. */
  readonly absenceType: AbsenceType | null;
  /** First day (YYYY-MM-DD), or `null` when the sentence states none. */
  readonly startDate: string | null;
  /** Last day, inclusive, or `null` when the sentence states none. */
  readonly endDate: string | null;
  readonly halfDay: boolean;
}

const B = "(?:^|[^\\p{L}])";

/** Folded stems, one list per kind, checked in this order (a sentence that
 *  says "unpaid leave" is unpaid, not annual leave). */
const KIND_WORDS: ReadonlyArray<{ kind: AbsenceType; re: RegExp }> = [
  {
    kind: "sickness",
    re: new RegExp(
      `${B}(?:serg\\p{L}*|lig(?:a|os|oje)|nedarbingum\\p{L}*|biuletenis|sick\\p{L}*|ill(?:ness)?(?![\\p{L}])|krank\\p{L}*|ziek\\p{L}*|chor\\p{L}*|zwolnieni\\p{L}*\\s+lekarsk\\p{L}*|бол(?:ен|ею|еет|ьн|ьничн)\\p{L}*|хвор\\p{L}*|лікарнян\\p{L}*|sjuk\\p{L}*|syk\\p{L}*|syg\\p{L}*|slim(?:s|a|ib|oj)\\p{L}*|haige\\p{L}*)`,
      "u",
    ),
  },
  {
    kind: "unpaid",
    re: new RegExp(
      `${B}(?:nemokam\\p{L}*|be\\s+(?:darbo\\s+)?(?:atlyginim|atlygi|uzmokes|apmokej)\\p{L}*|unpaid|without\\s+(?:any\\s+)?pay|ohne\\s+(?:lohn|gehalt|bezahlung)|zonder\\s+(?:loon|salaris|betaling)|bez\\s+(?:wynagrodz|zaplat)\\p{L}*|без\\s+оплат\\p{L}*|utan\\s+lon|unbezahlt\\p{L}*|onbetaald\\p{L}*|bezplatn\\p{L}*|за\\s+сво\\p{L}*\\s+сч\\p{L}*|без\\s+сохранени\\p{L}*|без\\s+збереженн\\p{L}*|за\\s+власн\\p{L}*|tjanstledig(?!\\p{L}*\\s+med\\s+lon)\\p{L}*|obetald\\p{L}*|ulonn\\p{L}*|uden\\s+lon|bezalg\\p{L}*|palgata\\p{L}*)`,
      "u",
    ),
  },
  {
    kind: "training",
    re: new RegExp(
      `${B}(?:mokym\\p{L}*|kursai|kursu|kursus|training|schulung\\p{L}*|fortbildung\\p{L}*|weiterbildung\\p{L}*|opleiding\\p{L}*|cursus|szkoleni\\p{L}*|kurs\\p{L}*|обучени\\p{L}*|навчанн\\p{L}*|utbildning\\p{L}*|opplaering\\p{L}*|uddannelse\\p{L}*|apmacib\\p{L}*|koolitus\\p{L}*)`,
      "u",
    ),
  },
  {
    kind: "annual_leave",
    re: new RegExp(
      `${B}(?:atostog\\p{L}*|(?<!(?:^|[^\\p{L}])(?:to|will|can|i|we|you|they|he|she|must|may|could|should|would|not|ll)\\s)leave(?!\\s+the\\s+(?:office|house|building|site|country|company|job|meeting)(?![\\p{L}]))|holiday\\p{L}*|vacation\\p{L}*|time\\s*off|days?\\s+off|urlaub\\p{L}*|verlof\\p{L}*|vakantie\\p{L}*|urlop\\p{L}*|отпуск\\p{L}*|відпустк\\p{L}*|видпустк\\p{L}*|semester\\p{L}*|ledighet\\p{L}*|ferie\\p{L}*|atvalinajum\\p{L}*|puhkus\\p{L}*)`,
      "u",
    ),
  },
  // Leave whose pay the word itself does not state; the person picks the kind.
  { kind: "other", re: new RegExp(`${B}(?:orlov|tjanstledig)\\p{L}*`, "u") },
];

const HALF_DAY = new RegExp(
  `${B}(?:puse\\s+dien\\p{L}*|pus\\s+dien\\p{L}*|pusdien\\p{L}*|half\\s+(?:a\\s+)?day|half-day|halbe[nr]?\\s+tag\\p{L}*|halve\\s+dag|pol\\s+dnia|пол\\s*дня|полдня|півдня|пивдня|halv\\s+dag\\p{L}*|pool\\s+paeva)`,
  "u",
);

/**
 * Month words the shared `monthOf` does not read (da / no / lv / et / uk),
 * whole folded words, one row per month. Only this module reads them: adding
 * them to the shared reader would change how every other intake reads a
 * sentence, which is not this slice's to decide.
 */
const EXTRA_MONTH_WORDS: ReadonlyArray<RegExp> = [
  /^(?:januar|janvar\p{L}*|jaanuar\p{L}*|січ\p{L}*)$/u,
  /^(?:februar\p{L}*|veebruar\p{L}*|лют\p{L}*)$/u,
  /^(?:marts|mars|marta|martam|marti|martsi(?:st|ni)?|берез\p{L}*)$/u,
  /^(?:april|aprili\p{L}*|aprila|aprill\p{L}*|квіт\p{L}*)$/u,
  /^(?:maj|mai|mai(?:st|ni)|maij\p{L}*|травн\p{L}*|травен\p{L}*)$/u,
  /^(?:juni|junij\p{L}*|juuni\p{L}*|червн\p{L}*|черве\p{L}*)$/u,
  /^(?:juli|julij\p{L}*|juuli\p{L}*|липн\p{L}*|липе\p{L}*)$/u,
  /^(?:august|august[aisu]\p{L}*|серпн\p{L}*|серпе\p{L}*)$/u,
  /^(?:september|septembr\p{L}*|вересн\p{L}*|вересе\p{L}*)$/u,
  /^(?:oktober|oktobr\p{L}*|oktoob\p{L}*|жовтн\p{L}*|жовте\p{L}*)$/u,
  /^(?:november|novembr\p{L}*|листопад\p{L}*)$/u,
  /^(?:december|desember|decembr\p{L}*|detsemb\p{L}*|грудн\p{L}*|груде\p{L}*)$/u,
];

/** The weekday words the shared reader does not know (da / no / lv / et / uk),
 *  read only here for the same reason as the months above. Monday first. */
const EXTRA_WEEKDAYS: ReadonlyArray<RegExp> = [
  /^(?:mandag|pirmdien|esmaspaev|понеділ)/u,
  /^(?:tirsdag|otrdien|teisipaev|вівтор|вівтір)/u,
  /^(?:onsdag|tresdien|kolmapaev|серед[ауи]$)/u,
  /^(?:torsdag|ceturtdien|neljapaev|четвер)/u,
  /^(?:fredag|piektdien|reede|п['’ʼ]?ятниц)/u,
  /^(?:lordag|sestdien|laupaev|субот)/u,
  /^(?:sondag|svetdien|puhapaev|неділ)/u,
];
/** Two shared stems are also the start of ordinary words ("средство",
 *  "środek"); here they count only as the weekday's own forms. */
const NOT_A_WEEKDAY = /^(?:сред(?![ауые]$)|srod(?!(?:a|y|e|zie)$))/u;

function leaveWeekdayOf(word: string): number | null {
  if (NOT_A_WEEKDAY.test(word)) return null;
  const shared = weekdayIndexOf(word, "sv");
  if (shared !== null) return shared;
  const extra = EXTRA_WEEKDAYS.findIndex((re) => re.test(word));
  return extra >= 0 ? extra : null;
}

/** The month one folded word names, across every served language, or null. */
export function leaveMonthOf(word: string, language: GatedLanguage | null = null): number | null {
  const shared = monthOf(word, language);
  if (shared) return shared;
  for (let m = 0; m < EXTRA_MONTH_WORDS.length; m++) {
    if (EXTRA_MONTH_WORDS[m].test(word)) return m + 1;
  }
  return null;
}

/** A from-word right before a day: the person stated a FIRST day. */
const FROM_BEFORE =
  /(?:^|[^\p{L}])(?:nuo|from|starting(?:\s+(?:on|from))?|as\s+of|since|sinds|sedan|siden|kops|с|со|з|із|від|vanaf|van|ab|vom|von|seit|od|fran(?:\s+och\s+med)?|fra(?:\s+og\s+med)?|no|alates)(?:\s+(?:the|den|dem|de|der))?\s+$/u;
/** An until-word right before a day: the person stated a LAST day. */
const UNTIL_BEFORE =
  /(?:^|[^\p{L}])(?:iki|until|till|til(?:\s+og\s+med)?|to|through|до|по|bis(?:\s+zum)?|tot(?:\s+en\s+met)?|t\/m|do|(?:fram\s+)?till(?:\s+och\s+med)?|lidz|kuni)(?:\s+(?:the|den|dem|de|der|pat))?\s+$/u;
/** Estonian says both with an ending: "22. detsembrist", "reedeni". */
const FROM_ENDING = /(?:\d|\s)\s*(?:\p{L}+(?:ri|li|i|u)st|\p{L}*paevast|reedest)$|^(?:homsest|tanasest|\p{L}*paevast|reedest)$/u;
const UNTIL_ENDING = /\d\.?\s+\p{L}+ini$|^(?:homseni|\p{L}*paevani|reedeni)$/u;
/** "next" before a weekday: the one after today, never today itself. */
const NEXT_BEFORE =
  /(?:^|[^\p{L}])(?:kit\p{L}*|ateinant\p{L}*|next|coming|следующ\p{L}*|наступн\p{L}*|volgend\p{L}*|komend\p{L}*|nachst\p{L}*|kommend\p{L}*|przyszl\p{L}*|nastepn\p{L}*|nasta|naeste|neste|nakam\p{L}*|jargmi\p{L}*)\s+$/u;

/** The words that join the two ends of a day range ("22–24", "22 to 24"). */
const RANGE_JOIN =
  "(?:-|–|—|to|until|till|til|iki|до|по|bis|tot|t/m|do|lidz|kuni)";

/** What may stand between two days that are ONE range. */
const RANGE_GAP = new RegExp(
  `^\\s*(?:d(?:\\.|ienos))?[\\s,]*(?:ir\\s+)?${RANGE_JOIN}(?:\\s+(?:og|och|en)\\s+(?:med|met))?(?:\\s+(?:the|den|dem|der|zum|de|pat))?\\s*$`,
  "u",
);

const JOIN_AFTER = new RegExp(`^\\s*(?:d\\.\\s*)?${RANGE_JOIN}\\s`, "u");

/** A range that runs over new year is real; one that needs most of a year to
 *  close ("22 December to 20 December") is a slip — the form asks instead. */
const LONGEST_UNDATED_RANGE_DAYS = 183;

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

/** month/day on or after today (a day already past this year means next
 *  year), or null when the day does not exist in that month. */
function nextOccurrence(todayIso: string, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const today = utc(todayIso);
  for (const year of [today.getUTCFullYear(), today.getUTCFullYear() + 1]) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1) return null;
    if (d.getTime() >= today.getTime()) return toIso(d);
  }
  return null;
}

/** The same month and year as `anchorIso`, on `day`; null if no such day. */
function sameMonth(anchorIso: string, day: number): string | null {
  const a = utc(anchorIso);
  const d = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), day));
  return d.getUTCMonth() === a.getUTCMonth() ? toIso(d) : null;
}

/** The date `year-month-day`, or null when there is no such day. */
function exactDay(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? toIso(d) : null;
}

const ORDINAL = "(?:-?(?:st|nd|rd|th|го|е)(?![\\p{L}]))?";

/** "22–24 December 2027", "nuo 22 iki 24 gruodžio", "gruodžio 22–24",
 *  "December 22 to 24" — one month, two days. */
function readDayRange(
  folded: string,
  todayIso: string,
  language: GatedLanguage | null,
  sick: boolean,
): { start: string; end: string | null } | null {
  const join = `\\s*(?:d\\.\\s*)?${RANGE_JOIN}\\s*(?:(?:the|den|zum)\\s+)?`;
  const dayFirst = folded.match(
    new RegExp(
      `([\\p{L}]*)(?:^|[^\\p{L}\\d])(\\d{1,2})${ORDINAL}\\.?${join}(\\d{1,2})${ORDINAL}\\.?\\s+(?:of\\s+)?([\\p{L}]+)(?:,?\\s+(\\d{4})(?!\\d))?`,
      "u",
    ),
  );
  const monthFirst = folded.match(
    new RegExp(
      `(?:(?<!\\d)(\\d{4})\\s*(?:m\\.?\\s*)?)?(?:^|[^\\p{L}])([\\p{L}]+)\\s+(\\d{1,2})${ORDINAL}\\.?${join}(\\d{1,2})(?!\\d)${ORDINAL}(?:,?\\s+(\\d{4})(?!\\d))?(?:\\.?\\s+([\\p{L}]+))?`,
      "u",
    ),
  );
  const candidates: Array<{ word: string; a: string; b: string; year?: string }> = [];
  // "November 22 to 24 December" / "December 22 to 3 January" are two dates,
  // each with its own month — read by `readDays`, not here.
  if (dayFirst && !leaveMonthOf(dayFirst[1], language)) {
    candidates.push({ word: dayFirst[4], a: dayFirst[2], b: dayFirst[3], year: dayFirst[5] });
  }
  if (monthFirst && !(monthFirst[6] && leaveMonthOf(monthFirst[6], language))) {
    candidates.push({ word: monthFirst[2], a: monthFirst[3], b: monthFirst[4], year: monthFirst[5] ?? monthFirst[1] });
  }
  for (const { word, a, b, year } of candidates) {
    const month = leaveMonthOf(word, language);
    if (!month) continue;
    const from = Number.parseInt(a, 10);
    const start = year ? exactDay(Number(year), month, from) : undatedDay(todayIso, month, from, sick);
    if (!start) continue;
    const to = Number.parseInt(b, 10);
    return { start, end: to >= from ? sameMonth(start, to) : null };
  }
  return null;
}

/** One day a sentence names, with where it stands. */
interface SaidDay {
  readonly at: number;
  readonly to: number;
  readonly said:
    | { readonly kind: "exact"; readonly iso: string }
    | { readonly kind: "month-day"; readonly month: number; readonly day: number }
    | { readonly kind: "weekday"; readonly dow: number; readonly next: boolean };
  /** The weekday said beside a date ("Friday, December 25"), 0 = Monday. */
  readonly besideDow?: number;
}

/** The date, unless the weekday said beside it is another day: "Thursday,
 *  December 25, 2026" is a Friday, and only the person knows which was meant. */
function agreed(day: SaidDay, iso: string | null): string | null {
  if (!iso || day.besideDow === undefined) return iso;
  return (utc(iso).getUTCDay() + 6) % 7 === day.besideDow ? iso : null;
}

const RELATIVE_DAYS: ReadonlyArray<{ plus: number; re: RegExp }> = [
  {
    plus: 2,
    re: /(?<![\p{L}])(?:poryt\p{L}*|(?:the\s+)?day\s+after\s+tomorrow|послезавтра|overmorgen|ubermorgen|pojutrze|parit|ulehomme|післязавтра|i\s?overmorg[eo]n)(?![\p{L}])/gu,
  },
  {
    plus: 1,
    re: /(?<![\p{L}])(?:rytoj|rytojaus|tomorrow|завтра(?:шн\p{L}*\s+дня)?|i\s?morg[eo]n|(?<!heute\s)morgen|jutr[oa]|rit|ritdien\p{L}*|homme|homse(?:st|ni))(?![\p{L}])/gu,
  },
  {
    plus: 0,
    re: /(?<![\p{L}])(?:siandien|siandienos|today|сегодня(?:шн\p{L}*\s+дня)?|сьогодні|vandaag|heute|dzis|dzisiaj|i\s?dag|sodien|tana|tanasest)(?![\p{L}])/gu,
  },
];

const SAME_DAY_GAP = /^[\s,.(]*(?:(?:the|den|dem|de|d\.?)\s+)?$/u;

/** Every day the sentence names, in order, each read once. */
function readDays(folded: string, todayIso: string, language: GatedLanguage | null): SaidDay[] {
  const found: SaidDay[] = [];
  const add = (m: RegExpMatchArray, said: SaidDay["said"] | null) => {
    if (said && m.index !== undefined) found.push({ at: m.index, to: m.index + m[0].length, said });
  };
  const monthDay = (word: string, day: string, year: string | undefined): SaidDay["said"] | null => {
    const month = leaveMonthOf(word, language);
    const d = Number.parseInt(day, 10);
    if (!month || d < 1 || d > 31) return null;
    if (!year) return { kind: "month-day", month, day: d };
    const iso = exactDay(Number(year), month, d);
    return iso ? { kind: "exact", iso } : null;
  };
  const exact = (y: string, m: string, d: string): SaidDay["said"] | null => {
    const iso = exactDay(Number(y), Number(m), Number(d));
    return iso ? { kind: "exact", iso } : null;
  };
  for (const m of folded.matchAll(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/gu)) add(m, exact(m[1], m[2], m[3]));
  // "22.12" without a year is NOT read: the order of day and month differs.
  for (const m of folded.matchAll(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})(?!\d)/gu)) {
    // With slashes the order is certain only when one number cannot be a month.
    if (m[0].includes("/") && Number(m[1]) <= 12 && Number(m[2]) <= 12 && m[1] !== m[2]) continue;
    add(m, Number(m[2]) > 12 ? exact(m[3], m[1], m[2]) : exact(m[3], m[2], m[1]));
  }
  for (const m of folded.matchAll(
    new RegExp(`(?<![\\p{L}\\d])(\\d{1,2})${ORDINAL}\\.?\\s+(?:of\\s+)?([\\p{L}]+)(?:,?\\s+(\\d{4})(?!\\d))?`, "gu"),
  )) {
    add(m, monthDay(m[2], m[1], m[3]));
  }
  // Every word start is tried, so "leave December 22" does not stop at "leave".
  for (const m of folded.matchAll(
    new RegExp(
      `(?<![\\p{L}\\d])(?:(\\d{4})\\s*(?:m\\.?\\s*)?)?([\\p{L}]+)\\s+(\\d{1,2})(?!\\d)${ORDINAL}(?:,?\\s+(\\d{4})(?!\\d))?(?:\\s*d(?:\\.|ien\\p{L}*)?(?![\\p{L}]))?`,
      "gu",
    ),
  )) {
    add(m, monthDay(m[2], m[3], m[4] ?? m[1]));
  }
  for (const m of folded.matchAll(/\p{L}+(?:['’ʼ]\p{L}+)?/gu)) {
    const dow = leaveWeekdayOf(m[0]);
    if (dow !== null) add(m, { kind: "weekday", dow, next: NEXT_BEFORE.test(folded.slice(0, m.index)) });
  }
  for (const { plus, re } of RELATIVE_DAYS) {
    for (const m of folded.matchAll(re)) add(m, { kind: "exact", iso: plusDays(todayIso, plus) });
  }
  found.sort((a, b) => a.at - b.at || b.to - a.to);
  const days: SaidDay[] = [];
  for (const day of found) {
    const last = days[days.length - 1];
    if (day.at < (last?.to ?? 0)) continue;
    // "Friday, December 25" / "25 December (Friday)" is ONE day, said twice:
    // the date names it, and the weekday must agree with it (`agreed`).
    const beside = last && SAME_DAY_GAP.test(folded.slice(last.to, day.at));
    if (beside && last.said.kind === "weekday" && day.said.kind !== "weekday") {
      days[days.length - 1] = { at: last.at, to: day.to, said: day.said, besideDow: last.said.dow };
    } else if (beside && last.said.kind !== "weekday" && last.besideDow === undefined && day.said.kind === "weekday") {
      days[days.length - 1] = { at: last.at, to: day.to, said: last.said, besideDow: day.said.dow };
    } else {
      days.push(day);
    }
  }
  return days;
}

/** How far back a sickness already running may have begun and still be what
 *  the person means by a day without a year. */
const SICK_SINCE_DAYS = 31;

/** A month and day without a year: on or after today, or — for a sickness,
 *  which is usually told once it has begun — the same day just gone by. */
function undatedDay(todayIso: string, month: number, day: number, sick: boolean): string | null {
  if (sick) {
    const year = utc(todayIso).getUTCFullYear();
    const recent = [exactDay(year, month, day), exactDay(year - 1, month, day)].find(
      (iso) => iso !== null && iso < todayIso && iso >= plusDays(todayIso, -SICK_SINCE_DAYS),
    );
    if (recent) return recent;
  }
  return nextOccurrence(todayIso, month, day);
}

/** The first day a said day can be. `since`: a sickness told "from Monday"
 *  began on the Monday gone by, not on the next one. */
function asStart(day: SaidDay, todayIso: string, sick = false, since = false): string | null {
  const { said } = day;
  if (said.kind === "exact") return agreed(day, said.iso);
  if (said.kind === "month-day") return agreed(day, undatedDay(todayIso, said.month, said.day, sick));
  const coming = upcomingWeekdayIso(todayIso, said.dow, said.next);
  return sick && since && !said.next && coming > todayIso ? plusDays(coming, -7) : coming;
}

/** The last day, counted from the start; null when the two do not close. */
function asEnd(day: SaidDay, start: string): string | null {
  const { said } = day;
  if (said.kind === "exact") return said.iso >= start ? agreed(day, said.iso) : null;
  if (said.kind === "weekday") return upcomingWeekdayIso(start, said.dow, true);
  const end = nextOccurrence(start, said.month, said.day);
  return end && utc(end).getTime() - utc(start).getTime() <= LONGEST_UNDATED_RANGE_DAYS * 86_400_000
    ? agreed(day, end)
    : null;
}

/** The kind of absence a sentence names, or null. */
export function readAbsenceKind(text: string): AbsenceType | null {
  const folded = foldText(text ?? "");
  for (const { kind, re } of KIND_WORDS) {
    if (re.test(folded)) return kind;
  }
  return null;
}

/** What a cancellation must name to be about leave, not about a shift. */
const LEAVE_OR_REQUEST = new RegExp(
  `${KIND_WORDS.map(({ re }) => re.source).join("|")}|${B}(?:request|prasym\\p{L}*|заявл\\p{L}*|заяв[ауи]|запрос\\p{L}*|antrag|aanvraag|wnios\\p{L}*|anso[kg]\\p{L}*|soknad\\p{L}*|pieteikum\\p{L}*|iesniegum\\p{L}*|taotlus\\p{L}*)`,
  "u",
);

const CLAUSE_EDGE = /[,;.!?]|\s(?:and|but|ir|bet|и|но|und|aber|en|maar|i|ale|och|men|og|un|ja|aga|та|і|але)\s/u;

/** The sentence names leave, and asks to cancel, change or not have it.
 *  What is cancelled is read in its own clause: "I want leave tomorrow, cancel
 *  my shift" and "I'm sick tomorrow, cancel my shift" still ask for new leave;
 *  "my leave tomorrow, cancel it" does not. */
function isNotNewLeave(folded: string, kind: AbsenceType): boolean {
  if (LEAVE_DENIED.test(folded)) return true;
  if (LEAVE_DECIDED.test(folded) && !OWN_WORD.test(folded) && !I_ASK.test(folded)) return true;
  if (!CHANGE_WORD.test(folded)) return false;
  const sick = kind === "sickness" && I_AM_SICK.test(folded);
  const clauses = (sick ? folded.replace(I_AM_SICK, " ") : folded).split(CLAUSE_EDGE);
  if (clauses.some((c) => CHANGE_WORD.test(c) && LEAVE_OR_REQUEST.test(c))) return true;
  return !(sick || clauses.some((c) => I_ASK.test(c) && KIND_WORDS.some(({ re }) => re.test(c))));
}

/** A decision on SOMEONE ELSE'S leave — "patvirtink Jono atostogas",
 *  "approve Anna's leave", "отклони отпуск Ивана": a manager deciding a
 *  request, never new leave for the speaker. Said with the speaker's own
 *  possessive or ask ("approve my leave", "prašau patvirtinti atostogas") it
 *  keeps the reading it had. */
const LEAVE_DECIDED = new RegExp(
  `${B}(?:patvirtink\\p{L}*|atmesk\\p{L}*|approve|reject|deny|одобри\\p{L}*|утверди\\p{L}*|отклони\\p{L}*|схвали\\p{L}*|genehmige|lehne|keur|zatwierdz\\p{L}*|odrzuc\\p{L}*|godkann|avsla)(?![\\p{L}])`,
  "u",
);
const OWN_WORD = new RegExp(
  `${B}(?:mano|savo|my|mine|мо[иеяю]\\p{L}*|mein\\p{L}*|mijn|moj\\p{L}*|min|mitt|mina)(?![\\p{L}])`,
  "u",
);

/** Whether the sentence is about leave already filed (cancel, withdraw,
 *  change): it belongs to the person's own leave list, not to a new card. */
export function isExistingLeaveChange(text: string): boolean {
  const kind = readAbsenceKind(text);
  return kind !== null && isNotNewLeave(foldText(text ?? ""), kind);
}

/**
 * Read a NEW leave request out of a sentence — the one entry both the filing
 * route and `readOwnLeaveRequest` use. Cancelling or changing leave is `null`
 * here, so no caller can open a new card for it. `null` when the sentence names no
 * absence at all — the caller then answers as it did before.
 */
export function readLeaveStatement(text: string, todayIso: string): LeaveStatement | null {
  const absenceType = readAbsenceKind(text);
  if (!absenceType) return null;
  const folded = foldText(text ?? "");
  if (isNotNewLeave(folded, absenceType)) return null;
  const language = gatedLanguage(text ?? "");
  const halfDay = HALF_DAY.test(folded);
  const days = readLeaveDays(text ?? "", leaveClause(folded, todayIso, language), todayIso, language, absenceType === "sickness");
  const { endDate } = days;
  // "This week" asked for on a Tuesday does not ask for the Monday gone by; a
  // sickness may well have started then.
  const startDate =
    days.thisWeek && absenceType !== "sickness" && days.startDate && days.startDate < todayIso
      ? todayIso
      : days.startDate;
  return { absenceType, startDate, endDate: halfDay && startDate ? startDate : endDate, halfDay };
}

/**
 * The days a sentence about leave ALREADY FILED names ("atšauk mano atostogas
 * gruodžio 22", "cancel my leave on Friday") — read by the same day reader a
 * new request uses, so the chat's cancel door can tell which of the person's
 * own requests is meant. Decides nothing about the change itself.
 */
export function readLeaveChangeDays(text: string, todayIso: string): { startDate: string | null; endDate: string | null } {
  const folded = foldText(text ?? "");
  const language = gatedLanguage(text ?? "");
  const days = readLeaveDays(text ?? "", leaveClause(folded, todayIso, language), todayIso, language, false);
  return { startDate: days.startDate, endDate: days.endDate };
}

/** The words the days are read from. "I work tomorrow, I need leave on Friday":
 *  the day beside the leave word is the one asked for, not the first day in
 *  the sentence. A clause that says only a last day keeps the whole sentence. */
function leaveClause(folded: string, todayIso: string, language: GatedLanguage | null): string {
  const days = readDays(folded, todayIso, language);
  if (days.length < 2) return folded;
  const clauses: string[] = [];
  let from = 0;
  for (const edge of folded.matchAll(/[;!?]|,\s|(?<=\p{L})\.\s/gu)) {
    // A comma inside one day ("Friday, December 25, 2026") parts nothing.
    if (days.some((d) => edge.index >= d.at && edge.index < d.to)) continue;
    clauses.push(folded.slice(from, edge.index));
    from = edge.index + edge[0].length;
  }
  clauses.push(folded.slice(from));
  const own = clauses.find((c) => KIND_WORDS.some(({ re }) => re.test(c)) && readDays(c, todayIso, language).length > 0);
  if (!own) return folded;
  const [said] = readDays(own, todayIso, language);
  return UNTIL_BEFORE.test(own.slice(0, said.at)) || asStart(said, todayIso) === asStart(days[0], todayIso)
    ? folded
    : own;
}

function readLeaveDays(
  text: string,
  folded: string,
  todayIso: string,
  language: GatedLanguage | null,
  sick: boolean,
): { startDate: string | null; endDate: string | null; thisWeek?: boolean } {
  const range = readDayRange(folded, todayIso, language, sick);
  if (range) return { startDate: range.start, endDate: range.end };

  const window = parseTimeWindow(text, todayIso);
  const length = parseDurationDays(text) ?? window.days ?? null;
  const days = readDays(folded, todayIso, language);
  const first = days[0];
  if (first) {
    const second = days[1];
    const before = folded.slice(0, first.at);
    const own = folded.slice(first.at, first.to);
    const fromOnly =
      FROM_BEFORE.test(before.replace(NEXT_BEFORE, " ").replace(/\s+$/u, " ")) || FROM_ENDING.test(own);
    const start = asStart(first, todayIso, sick, fromOnly);
    if (second) {
      const gap = folded.slice(first.to, second.at);
      const isRange =
        RANGE_GAP.test(gap) ||
        UNTIL_BEFORE.test(folded.slice(0, second.at)) ||
        UNTIL_ENDING.test(folded.slice(second.at, second.to));
      if (isRange) {
        // "22 December to 3 January 2028": the year said once is the end's.
        // It never moves the start into the past year: "25 December until
        // tomorrow" does not close, so the end stays for the person to say.
        if (first.said.kind === "month-day" && second.said.kind === "exact") {
          const { month, day } = first.said;
          const end = second.said.iso;
          const year = Number(end.slice(0, 4));
          const sameYear = exactDay(year, month, day);
          // Within the year the person named, or close by; never most of a
          // year that nobody stated.
          const close = (from: string) =>
            from <= end &&
            utc(end).getTime() - utc(from).getTime() <= LONGEST_UNDATED_RANGE_DAYS * 86_400_000;
          if (sameYear && (close(sameYear) || (sameYear >= todayIso && sameYear <= end))) {
            return { startDate: agreed(first, sameYear), endDate: agreed(second, end) };
          }
          const yearBefore = exactDay(year - 1, month, day);
          if (yearBefore && yearBefore >= todayIso && close(yearBefore)) {
            return { startDate: agreed(first, yearBefore), endDate: agreed(second, end) };
          }
          if (sameYear && sameYear >= todayIso) return { startDate: agreed(first, sameYear), endDate: null };
          return { startDate: start, endDate: null };
        }
        return { startDate: start, endDate: start ? asEnd(second, start) : null };
      }
      // Two days that nothing joins ("sick today, back on Friday"): the first
      // is read, the last one is the person's to say.
      const other = asStart(second, todayIso);
      if (other !== start) return { startDate: start, endDate: null };
    }
    // Only a LAST day was said: the first is not guessed.
    if (UNTIL_BEFORE.test(before) || UNTIL_ENDING.test(own)) return { startDate: null, endDate: start };
    if (length && start) return { startDate: start, endDate: plusDays(start, length - 1) };
    // "1 March to 2027-02-31": a last day was said but is not a real day.
    if (JOIN_AFTER.test(folded.slice(first.to))) return { startDate: start, endDate: null };
    return { startDate: start, endDate: fromOnly ? null : start };
  }

  // A whole month after a from-word ("nuo spalio"), with no day beside it:
  // its first day, or today when that month is running. A day that does not
  // exist ("2027-02-31", "30 February") is nothing, never the nearest one.
  for (const m of folded.matchAll(/(?<![\p{L}\d]|\d[.\s]{1,2})\p{L}+(?!\p{L}|\s*\d)/gu)) {
    const month = leaveMonthOf(m[0], language);
    if (!month || !FROM_BEFORE.test(folded.slice(0, m.index))) continue;
    const from = utc(todayIso).getUTCMonth() + 1 === month ? todayIso : nextOccurrence(todayIso, month, 1);
    return { startDate: from, endDate: from && length ? plusDays(from, length - 1) : null };
  }

  // A coarse window the person named: next week, this week, next month.
  if (
    (window.kind === "next_week" || window.kind === "this_week" || window.kind === "next_month") &&
    window.startIso &&
    window.endIso
  ) {
    return { startDate: window.startIso, endDate: window.endIso, thisWeek: window.kind === "this_week" };
  }
  return { startDate: null, endDate: null };
}

/** Words that may stand between "I am" and "sick" without changing who is
 *  sick or whether they are. Anything else ("I am a nurse for sick people",
 *  "ich bin nicht krank") is not this statement. */
const BETWEEN =
  "(?:(?:since|seit|ab|sinds|vanaf|sedan|siden|fran|fra|mittwoch|tomorrow|today|now|very|really|feeling|still|home|and|morgen|heute|leider|jetzt|noch|uber|ubermorgen|sehr|vandaag|nu|helaas|erg|overmorgen|jutro|dzis|dzisiaj|teraz|niestety|pojutrze|i|idag|imorgon|morgon|tyvarr|mycket|desverre|desvaerre|meget|veldig|rit|sodien|diemzel|loti|homme|tana|kahjuks|vaga|завтра|сегодня|сьогодні|сейчас|зараз|очень|дуже|к|до|сожалению|жаль|[\\p{L}]*(?:dag|tag|day|dien|paeval?))\\s+){0,4}";

/** "I am sick" in the first person, every served language, folded. Third
 *  persons ("serga", "is sick", "болеет", "slimo") are deliberately absent:
 *  a manager telling us about somebody else is not asking for their own leave. */
const I_AM_SICK = new RegExp(
  `${B}(?:sergu|susirgau|apsirgau|болею|заболел[аи]?|приболел[аи]?|хворію|захворів|захворіла|slimoju|saslimu|zachorowal[ae]m|jaan\\s+haigeks|haigestusin|` +
    `(?:i\\s+am|i['’]m|im|i\\s+feel)\\s+${BETWEEN}(?:sick|ill)|` +
    `bin\\s+(?:ich\\s+)?${BETWEEN}krank|` +
    `(?:ik\\s+ben|ben\\s+ik)\\s+${BETWEEN}ziek|` +
    `jestem\\s+${BETWEEN}chor[ya]|` +
    `(?:jag\\s+ar|ar\\s+jag)\\s+${BETWEEN}sjuk|` +
    `(?:jeg\\s+er|er\\s+jeg)\\s+${BETWEEN}sy[gk]|` +
    `esmu\\s+${BETWEEN}slim[sa]|olen\\s+${BETWEEN}haige|` +
    `я\\s+${BETWEEN}(?:болен|больна|хвории|хвора)` +
    `)(?![\\p{L}])(?!\\s+(?:of|and\\s+tired)(?![\\p{L}]))`,
  "u",
);

/** The person asks for something themselves. */
const I_ASK = new RegExp(
  `${B}(?:noriu|noreciau|prasau|prasyciau|reikia|imu|imsiu|` +
    `i\\s+(?:want|need|would\\s+like|am\\s+taking|will\\s+take)|i['’]d\\s+like|` +
    `хочу|хотел[аи]?|прошу|нуж(?:ен|на|но)|беру|возьму|хотів|хотіла|потріб(?:ен|на|но|ні)|треба|візьму|бажаю|` +
    `ich\\s+(?:mochte|will|brauche|nehme|hatte)|ik\\s+(?:wil|neem|heb)|chce|chcial[ae]?bym|chcial[ae]?m|prosze|potrzebuje|biore|` +
    `jag\\s+(?:vill|behover|tar|onskar)|jeg\\s+(?:vil|onsker|trenger|skal|tager|tar|har\\s+brug)|` +
    `velos|gribu|gribetu|ludzu|vajag|nemsu|soovin|sooviksin|tahan|palun|vajan|votan)(?![\\p{L}])`,
  "u",
);

const UNPAID_LEAVE = new RegExp(
  `${KIND_WORDS[3].re.source}|${B}(?:за\\s+сво|за\\s+власн|без\\s+(?:сохранени|збереженн)|tjanstledig|obetald\\p{L}*\\s+ledig|ledig|fri(?![\\p{L}])|permisjon|orlov|pra(?:vdnik|nest))`,
  "u",
);

/** A question, or a holiday JOB — neither is a request for leave. */
const NOT_A_REQUEST = new RegExp(`\\?|${B}(?:holiday|ferie|vacation|summer|semester)[\\s-]*(?:jobb?|work|arbe)`, "u");

/** Asking to cancel, withdraw or change leave already filed, or saying leave is
 *  NOT wanted. "I want to cancel my leave tomorrow" asks, names leave and a
 *  day, and means the opposite of a new request. The one
 *  exception: "I'm sick tomorrow, cancel my shift" is still a sickness. */
const CHANGE_WORD = new RegExp(
  `${B}(?:` +
    `atsauk\\p{L}*|atsiim\\p{L}*|anuliuo\\p{L}*|atsisak\\p{L}*|istrin\\p{L}*|pakeis\\p{L}*|perkel\\p{L}*|` +
    `cancel\\p{L}*|withdraw\\p{L}*|revoke|delete|change|shorten|extend|reschedule|move\\s+(?:my|the)|` +
    `отмен\\p{L}*|отозв\\p{L}*|перенес\\p{L}*|измен\\p{L}*|скас\\p{L}*|відклик\\p{L}*|змін\\p{L}*|` +
    `stornier\\p{L}*|absag\\p{L}*|zuruckzieh\\p{L}*|verschieb\\p{L}*|(?:ver)?andern|annull?er\\p{L}*|annuleer|intrek\\p{L}*|wijzig\\p{L}*|verzett\\p{L}*|` +
    `anulow\\p{L}*|odwol\\p{L}*|wycof\\p{L}*|zmien\\p{L}*|przesun\\p{L}*|przeloz\\p{L}*|` +
    `avbok\\p{L}*|stalla\\s+in|ta\\s+tillbaka|andra|aflys\\p{L}*|avlys\\p{L}*|avbestill\\p{L}*|tr(?:e|ae)kke|(?:a?e)ndre|flytte|` +
    `atcel\\p{L}*|mainit|parcel\\p{L}*|tuhista\\p{L}*|muuta` +
    `)(?![\\p{L}])`,
  "u",
);

/** Leave itself is not wanted. The denial must reach the LEAVE word: "leave
 *  tomorrow, no hotel needed" denies the hotel and still asks for leave. */
const LEAVE_DENIED = new RegExp(
  `${B}(?:` +
    [
      // lt / lv / et
      "ne(?:be)?(?:nor|reik|pras|im)\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}atostog\\p{L}*|atostog\\p{L}*\\s+(?:\\p{L}+\\s+)?ne(?:be)?(?:nor|reik|pras|im)\\p{L}*",
      "(?:negrib\\p{L}*|nevajag|nevelos)\\s+(?:\\p{L}+\\s+){0,2}atvalinajum\\p{L}*|atvalinajum\\p{L}*\\s+(?:\\p{L}+\\s+)?(?:negrib\\p{L}*|nevajag|nevelos)",
      "ei\\s+(?:soovi\\p{L}*|taha|vaja|vota)\\s+(?:\\p{L}+\\s+){0,2}puhkus\\p{L}*|puhkus\\p{L}*\\s+(?:\\p{L}+\\s+)?(?:ei\\s+(?:soovi\\p{L}*|taha|vaja|vota)|pole\\s+vaja)",
      // en
      "(?:no\\s+(?:\\p{L}+\\s+)?|(?:don['’]?t|do\\s+not|not)\\s+(?:want|need|take|taking|request|ask\\p{L}*\\s+for|going?\\s+on)\\s+(?:\\p{L}+\\s+){0,2})(?:leave|holiday\\p{L}*|vacation|time\\s*off)",
      // de / nl
      "(?:kein\\p{L}*\\s+(?:\\p{L}+\\s+)?|nicht\\s+(?:\\p{L}+\\s+){0,2})urlaub\\p{L}*|(?:geen\\s+(?:\\p{L}+\\s+)?|niet\\s+(?:\\p{L}+\\s+){0,2})(?:verlof|vakantie)",
      // sv / da / no
      "(?:ingen\\s+(?:\\p{L}+\\s+)?|inte\\s+(?:\\p{L}+\\s+){0,3})(?:semester|ledig\\p{L}*)|(?:ingen\\s+(?:\\p{L}+\\s+)?|ikke\\s+(?:\\p{L}+\\s+){0,3})(?:ferie\\p{L}*|fri|orlov)",
      // ru / uk / pl
      "(?:не|nie)\\s+(?:\\p{L}+\\s+){0,2}(?:отпуск\\p{L}*|відпустк\\p{L}*|видпустк\\p{L}*|urlop\\p{L}*)",
      "(?:отпуск|відпустк|видпустк|urlop)\\p{L}*\\s+(?:\\p{L}+\\s+)?(?:мне\\s+)?(?:не|nie)\\s+(?:хочу|нуж\\p{L}*|потріб\\p{L}*|треба|chce|potrzebuje)",
    ].join("|") +
    `)(?![\\p{L}])`,
  "u",
);

/**
 * THE SPEAKER'S OWN LEAVE, said without the word "request" — "rytoj sergu",
 * "ich bin morgen krank", "jeg vil gerne have ferie 22–24 december". The
 * router knows only the filing words, so these sentences never opened the
 * leave card by themselves and went on to the language model — a sentence
 * about the person's health.
 *
 * Deliberately narrow, because it takes the sentence before anything else
 * can: the speaker must be the subject, a question is never taken, and
 *   - "I am sick" counts with a day, or when the statement ends there
 *     ("sergu diabetu" describes a condition, not an absence);
 *   - leave counts only with a word of asking AND a day.
 * Returns what `readLeaveStatement` reads, or `null`.
 */
export function readOwnLeaveRequest(text: string, todayIso: string): LeaveStatement | null {
  const folded = foldText(text ?? "");
  if (NOT_A_REQUEST.test(folded)) return null;
  const read = readLeaveStatement(text, todayIso);
  if (!read) return null;
  const sick = folded.match(I_AM_SICK);
  if (sick && read.absenceType === "sickness") {
    const after = folded.slice((sick.index ?? 0) + sick[0].length);
    return read.startDate || read.endDate || /^\s*(?:[.,!;:–—-]|$)/u.test(after) ? read : null;
  }
  // Days that contradict each other still open the card, with them empty.
  const namesDays =
    read.startDate !== null ||
    read.endDate !== null ||
    readDays(folded, todayIso, gatedLanguage(text ?? "")).length > 0;
  if (!namesDays || !I_ASK.test(folded)) return null;
  if (read.absenceType === "sickness" || read.absenceType === "training") return null;
  // "The unpaid invoice" is not leave: unpaid needs a leave word beside it.
  if (read.absenceType === "unpaid" && !UNPAID_LEAVE.test(folded)) return null;
  // "Semester" is leave in Swedish only; elsewhere it is a study term.
  if (/semester/u.test(folded) && !gatedLanguage(text ?? "")) return null;
  return read;
}

/** Inclusive calendar days between two ISO days; 0 when the range is not one. */
export function leaveCalendarDays(startDate: string | null, endDate: string | null): number {
  if (!startDate || !endDate || endDate < startDate) return 0;
  return Math.round((utc(endDate).getTime() - utc(startDate).getTime()) / 86_400_000) + 1;
}

export interface LeaveRowLike {
  readonly startDate: string;
  readonly endDate: string;
  readonly status: AbsenceStatus;
}

/** The person's OWN live requests (requested or approved) that share at
 *  least one day with the prepared one — shown before sending, never used to
 *  refuse: the database decides what it accepts. */
export function overlappingLeave<T extends LeaveRowLike>(
  rows: readonly T[],
  startDate: string | null,
  endDate: string | null,
): T[] {
  if (!startDate || !endDate || endDate < startDate) return [];
  return rows.filter(
    (r) =>
      (r.status === "requested" || r.status === "approved") &&
      r.startDate <= endDate &&
      r.endDate >= startDate,
  );
}

/** Whether a stored row is exactly the request that was just sent — the
 *  read-back that lets the chat say "sent" from the database, not from hope. */
export function isSentLeave(
  row: LeaveRowLike & { readonly absenceType: AbsenceType },
  sent: { absenceType: AbsenceType; startDate: string; endDate: string },
): boolean {
  return (
    row.status === "requested" &&
    row.absenceType === sent.absenceType &&
    row.startDate === sent.startDate &&
    row.endDate === sent.endDate
  );
}
