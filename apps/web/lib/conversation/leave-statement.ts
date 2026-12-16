import { foldText } from "@/lib/structuring/normalize";
import { looksSwedish } from "@/lib/structuring/looks-swedish";
import {
  monthOf,
  parseDurationDays,
  parseEndDate,
  parseStartDate,
  parseTimeWindow,
} from "@/lib/structuring/time-window";
import { readAvailabilityDay, upcomingWeekdayIso } from "@/lib/conversation/availability-day";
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
 *   - the days, through the SAME date readers the chat and the need intake
 *     use (`parseStartDate` / `parseEndDate` / `parseTimeWindow` /
 *     `readAvailabilityDay`), plus the two range shapes people write for a
 *     holiday ("22–24 December", "gruodžio 22–24") that those readers leave;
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
      `${B}(?:nemokam\\p{L}*|unpaid|without\\s+pay|unbezahlt\\p{L}*|onbetaald\\p{L}*|bezplatn\\p{L}*|за\\s+сво\\p{L}*\\s+сч\\p{L}*|без\\s+сохранени\\p{L}*|без\\s+збереженн\\p{L}*|за\\s+власн\\p{L}*|tjanstledig\\p{L}*|obetald\\p{L}*|ulonn\\p{L}*|bezalg\\p{L}*|palgata\\p{L}*)`,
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
      `${B}(?:atostog\\p{L}*|leave|holiday\\p{L}*|vacation\\p{L}*|time\\s*off|days?\\s+off|urlaub\\p{L}*|verlof\\p{L}*|vakantie\\p{L}*|urlop\\p{L}*|отпуск\\p{L}*|відпустк\\p{L}*|видпустк\\p{L}*|semester\\p{L}*|ledighet\\p{L}*|ferie\\p{L}*|atvalinajum\\p{L}*|puhkus\\p{L}*)`,
      "u",
    ),
  },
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

/** The days the shared reader does not know (da / no / lv / et / uk), read
 *  only here for the same reason as the months above. Monday first. */
const EXTRA_WEEKDAYS: ReadonlyArray<string> = [
  "mandag|pirmdien|esmaspaev|понеділ",
  "tirsdag|otrdien|teisipaev|вівтор|вівтір",
  "onsdag|tresdien|kolmapaev|серед[ауи](?![\\p{L}])",
  "torsdag|ceturtdien|neljapaev|четвер",
  "fredag|piektdien|reede|п['’ʼ]?ятниц",
  "lordag|sestdien|laupaev|субот",
  "sondag|svetdien|puhapaev|неділ",
];
const EXTRA_DAY_AFTER_TOMORROW = new RegExp(`${B}(?:parit|ulehomme|післязавтра)(?![\\p{L}])`, "u");
const EXTRA_TOMORROW = new RegExp(`${B}(?:rit|ritdien|homme)(?![\\p{L}])`, "u");
const EXTRA_TODAY = new RegExp(`${B}(?:i\\s?dag|sodien|tana|сьогодні)(?![\\p{L}])`, "u");

function readExtraDay(folded: string, todayIso: string): string | null {
  if (EXTRA_DAY_AFTER_TOMORROW.test(folded)) return plusDays(todayIso, 2);
  if (EXTRA_TOMORROW.test(folded)) return plusDays(todayIso, 1);
  if (EXTRA_TODAY.test(folded)) return todayIso;
  for (let dow = 0; dow < 7; dow++) {
    if (new RegExp(`${B}(?:${EXTRA_WEEKDAYS[dow]})`, "u").test(folded)) {
      return upcomingWeekdayIso(todayIso, dow, false);
    }
  }
  return null;
}

/** The month one folded word names, across every served language, or null. */
export function leaveMonthOf(word: string, swedish = false): number | null {
  const shared = monthOf(word, swedish);
  if (shared) return shared;
  for (let m = 0; m < EXTRA_MONTH_WORDS.length; m++) {
    if (EXTRA_MONTH_WORDS[m].test(word)) return m + 1;
  }
  return null;
}

/** A from-word before the start ("nuo", "from", "с", "ab", "od", "vanaf",
 *  "från"): the person stated a FIRST day, not the only one. */
const FROM_WORD = new RegExp(`${B}(?:nuo|from|starting|с|со|vanaf|ab|od|fran)\\s`, "u");

/** The same from-word in da / no / lv / et / uk, only right before a day
 *  ("fra 22", "no 22.", "alates", "з 22"), and the Estonian case ending that
 *  says it ("22. detsembrist"). The shared start reader does not know them,
 *  so without this a first day would be filled in as the only day. */
const EXTRA_FROM_WORD = new RegExp(
  `${B}(?:fra\\s+(?:den\\s+)?(?:\\d|i\\s|imorgen|\\p{L}+dag)|no\\s+(?:\\d|rit|\\p{L}+dien)|alates\\s|(?:з|із|від)\\s+(?:\\d|завтра|понеділ|вівтор|серед|четвер|п['’ʼ]?ятниц|субот|неділ))|\\d{1,2}\\.?\\s+\\p{L}+ist(?![\\p{L}])`,
  "u",
);

/** The words that join the two ends of a day range ("22–24", "22 to 24"). */
const RANGE_JOIN =
  "(?:-|–|—|to|until|till|til|iki|до|по|bis|tot|t/m|do|lidz|kuni)";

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

/** "22–24 December", "nuo 22 iki 24 gruodžio", "gruodžio 22–24",
 *  "December 22 to 24" — one month, two days. */
function readDayRange(folded: string, todayIso: string, swedish: boolean): { start: string; end: string } | null {
  const dayFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}\\d])(\\d{1,2})\\.?\\s*${RANGE_JOIN}\\s*(\\d{1,2})\\.?\\s+([\\p{L}]+)`, "u"),
  );
  const monthFirst = folded.match(
    new RegExp(`(?:^|[^\\p{L}])([\\p{L}]+)\\s+(\\d{1,2})\\.?\\s*${RANGE_JOIN}\\s*(\\d{1,2})(?!\\d)`, "u"),
  );
  const candidates: Array<[string, string, string]> = [];
  if (dayFirst) candidates.push([dayFirst[3], dayFirst[1], dayFirst[2]]);
  if (monthFirst) candidates.push([monthFirst[1], monthFirst[2], monthFirst[3]]);
  for (const [word, a, b] of candidates) {
    const month = leaveMonthOf(word, swedish);
    if (!month) continue;
    const from = Number.parseInt(a, 10);
    const to = Number.parseInt(b, 10);
    if (!(from >= 1 && to >= from)) continue;
    const start = nextOccurrence(todayIso, month, from);
    if (!start) continue;
    const end = sameMonth(start, to);
    if (end) return { start, end };
  }
  return null;
}

/** "22 december til 3 januar", "22. detsembrist 3. jaanuarini" — two named
 *  days, each with its own month. */
function readTwoDates(folded: string, todayIso: string, swedish: boolean): { start: string; end: string } | null {
  const m = folded.match(
    new RegExp(
      `(?:^|[^\\p{L}\\d])(\\d{1,2})\\.?\\s+([\\p{L}]+)\\s*(?:(${RANGE_JOIN})\\s*)?(\\d{1,2})\\.?\\s+([\\p{L}]+)`,
      "u",
    ),
  );
  // Two dates side by side are a range only when something says so: a joining
  // word, or the Estonian "until" ending.
  if (!m || (!m[3] && !m[5].endsWith("ni"))) return null;
  const startMonth = leaveMonthOf(m[2], swedish);
  const endMonth = leaveMonthOf(m[5], swedish);
  if (!startMonth || !endMonth) return null;
  const start = nextOccurrence(todayIso, startMonth, Number.parseInt(m[1], 10));
  const end = start ? nextOccurrence(start, endMonth, Number.parseInt(m[4], 10)) : null;
  return start && end ? { start, end } : null;
}

/** One stated day with no from/until word: "22 December", "gruodžio 22",
 *  "22.12.2026". Numeric "22.12" without a year is NOT read — the order of
 *  day and month differs per country. */
function readSingleDate(folded: string, todayIso: string, swedish: boolean): string | null {
  const dmy = folded.match(/(?:^|[^\d])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/u);
  if (dmy) {
    const y = Number.parseInt(dmy[3], 10);
    const m = Number.parseInt(dmy[2], 10);
    const d = Number.parseInt(dmy[1], 10);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCMonth() === m - 1 && date.getUTCDate() === d) return toIso(date);
  }
  for (const m of folded.matchAll(/(?:^|[^\p{L}\d])(\d{1,2})\.?\s+([\p{L}]+)/gu)) {
    const month = leaveMonthOf(m[2], swedish);
    if (month) return nextOccurrence(todayIso, month, Number.parseInt(m[1], 10));
  }
  for (const m of folded.matchAll(/(?:^|[^\p{L}])([\p{L}]+)\s+(\d{1,2})(?!\d)/gu)) {
    const month = leaveMonthOf(m[1], swedish);
    if (month) return nextOccurrence(todayIso, month, Number.parseInt(m[2], 10));
  }
  return null;
}

/** The kind of absence a sentence names, or null. */
export function readAbsenceKind(text: string): AbsenceType | null {
  const folded = foldText(text ?? "");
  for (const { kind, re } of KIND_WORDS) {
    if (re.test(folded)) return kind;
  }
  return null;
}

/**
 * Read a leave request out of a sentence. `null` when the sentence names no
 * absence at all — the caller then answers as it did before.
 */
export function readLeaveStatement(text: string, todayIso: string): LeaveStatement | null {
  const absenceType = readAbsenceKind(text);
  if (!absenceType) return null;
  const folded = foldText(text ?? "");
  const swedish = looksSwedish(text ?? "");
  const halfDay = HALF_DAY.test(folded);
  const { startDate, endDate } = readLeaveDays(text ?? "", folded, todayIso, swedish);
  return { absenceType, startDate, endDate: halfDay && startDate ? startDate : endDate, halfDay };
}

function readLeaveDays(
  text: string,
  folded: string,
  todayIso: string,
  swedish: boolean,
): { startDate: string | null; endDate: string | null } {
  const range = readDayRange(folded, todayIso, swedish) ?? readTwoDates(folded, todayIso, swedish);
  if (range) return { startDate: range.start, endDate: range.end };

  const window = parseTimeWindow(text, todayIso);
  const days = parseDurationDays(text) ?? window.days ?? null;

  // A START the person stated with a from-word ("nuo gruodžio 22", "from
  // next Monday"). Its end is the stated end, or the stated length, or —
  // when neither is said — unknown: the form asks for it.
  const statedStart = parseStartDate(text, todayIso);
  if (statedStart && FROM_WORD.test(folded)) {
    const end =
      parseEndDate(text, todayIso, statedStart) ?? (days ? plusDays(statedStart, days - 1) : null);
    return { startDate: statedStart, endDate: end };
  }

  // ONE named day ("rytoj", "on Friday", "22 December") is that day, or the
  // first of the stated number of days.
  const day =
    statedStart ??
    readAvailabilityDay(text, todayIso) ??
    readSingleDate(folded, todayIso, swedish) ??
    readExtraDay(folded, todayIso);
  if (day) {
    // Whichever reader found the day: "fra i morgen" states a FIRST day, and
    // the shared reader knows "morgen" without knowing "fra".
    const onlyDay = EXTRA_FROM_WORD.test(folded) ? null : day;
    const end = parseEndDate(text, todayIso, day) ?? (days ? plusDays(day, days - 1) : onlyDay);
    return { startDate: day, endDate: end && end >= day ? end : null };
  }

  // A coarse window the person named: next week, this week, next month.
  if (
    (window.kind === "next_week" || window.kind === "this_week" || window.kind === "next_month") &&
    window.startIso &&
    window.endIso
  ) {
    return { startDate: window.startIso, endDate: window.endIso };
  }
  return { startDate: null, endDate: null };
}

/** Words that may stand between "I am" and "sick" without changing who is
 *  sick or whether they are. Anything else ("I am a nurse for sick people",
 *  "ich bin nicht krank") is not this statement. */
const BETWEEN =
  "(?:(?:tomorrow|today|now|very|really|feeling|still|home|and|morgen|heute|leider|jetzt|noch|uber|ubermorgen|sehr|vandaag|nu|helaas|erg|overmorgen|jutro|dzis|dzisiaj|teraz|niestety|pojutrze|i|idag|imorgon|morgon|tyvarr|mycket|desverre|desvaerre|meget|veldig|rit|sodien|diemzel|loti|homme|tana|kahjuks|vaga|завтра|сегодня|сьогодні|сейчас|зараз|очень|дуже|к|до|сожалению|жаль|[\\p{L}]*(?:dag|tag|day|dien|paeval?))\\s+){0,4}";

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

/** A question, or a holiday JOB — neither is a request for leave. */
const NOT_A_REQUEST = new RegExp(`\\?|${B}(?:holiday|ferie|vacation|summer|semester)[\\s-]*(?:jobb?|work|arbe)`, "u");

/** Asking to cancel, withdraw or change leave already filed, or saying leave is
 *  NOT wanted. "I want to cancel my leave tomorrow" asks, names leave and a
 *  day, and means the opposite of a new request. Checked only for asked-for
 *  leave: "I'm sick tomorrow, cancel my shift" is still a sickness. */
const NOT_NEW_LEAVE = new RegExp(
  `${B}(?:` +
    `atsauk\\p{L}*|atsiim\\p{L}*|anuliuo\\p{L}*|atsisak\\p{L}*|istrin\\p{L}*|pakeis\\p{L}*|perkel\\p{L}*|` +
    `cancel\\p{L}*|withdraw\\p{L}*|revoke|delete|change|shorten|extend|reschedule|move\\s+(?:my|the)|` +
    `отмен\\p{L}*|отозв\\p{L}*|перенес\\p{L}*|измен\\p{L}*|скас\\p{L}*|відклик\\p{L}*|змін\\p{L}*|` +
    `stornier\\p{L}*|absag\\p{L}*|zuruckzieh\\p{L}*|verschieb\\p{L}*|(?:ver)?andern|annull?er\\p{L}*|annuleer|intrek\\p{L}*|wijzig\\p{L}*|verzett\\p{L}*|` +
    `anulow\\p{L}*|odwol\\p{L}*|wycof\\p{L}*|zmien\\p{L}*|przesun\\p{L}*|przeloz\\p{L}*|` +
    `avbok\\p{L}*|stalla\\s+in|ta\\s+tillbaka|andra|aflys\\p{L}*|avlys\\p{L}*|avbestill\\p{L}*|tr(?:e|ae)kke|(?:a?e)ndre|flytte|` +
    `atcel\\p{L}*|mainit|parcel\\p{L}*|tuhista\\p{L}*|muuta|` +
    `(?:не|nie)\\s+(?:хочу|хотел[аи]?|прошу|нуж(?:ен|на|но)|беру|возьму|хотів|хотіла|потріб(?:ен|на|но|ні)|треба|візьму|бажаю|chce|chcial\\p{L}*|prosze|potrzebuje|biore)|` +
    `kein\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}urlaub|geen\\s+(?:\\p{L}+\\s+){0,2}(?:verlof|vakantie)|` +
    `(?:vill|behover|vil|onsker|trenger|skal|tar|tager)\\s+(?:inte|ikke)` +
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
    return read.startDate || /^\s*(?:[.,!;:–—-]|$)/u.test(after) ? read : null;
  }
  if (!read.startDate || !I_ASK.test(folded) || NOT_NEW_LEAVE.test(folded)) return null;
  if (read.absenceType !== "annual_leave" && read.absenceType !== "unpaid") return null;
  // "Semester" is leave in Swedish only; elsewhere it is a study term.
  if (/semester/u.test(folded) && !looksSwedish(text ?? "")) return null;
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
