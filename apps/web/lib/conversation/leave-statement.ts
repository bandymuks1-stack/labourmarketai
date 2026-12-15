import { foldText } from "@/lib/structuring/normalize";
import { looksSwedish } from "@/lib/structuring/looks-swedish";
import {
  monthOf,
  parseDurationDays,
  parseEndDate,
  parseStartDate,
  parseTimeWindow,
} from "@/lib/structuring/time-window";
import { readAvailabilityDay } from "@/lib/conversation/availability-day";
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
      `${B}(?:serg\\p{L}*|lig(?:a|os|oje)|nedarbingum\\p{L}*|biuletenis|sick\\p{L}*|ill(?:ness)?(?![\\p{L}])|krank\\p{L}*|ziek\\p{L}*|chor\\p{L}*|zwolnieni\\p{L}*\\s+lekarsk\\p{L}*|бол(?:ен|ею|еет|ьн|ьничн)\\p{L}*|хвор\\p{L}*|лікарнян\\p{L}*|sjuk\\p{L}*|syk\\p{L}*|syg\\p{L}*|slim(?:s|a|ib)\\p{L}*|haige\\p{L}*)`,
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
  /^(?:januar|janvar(?:is|a|i)|jaanuar\p{L}*|січ\p{L}*)$/u,
  /^(?:februar|februar(?:is|a|i)|veebruar\p{L}*|лют\p{L}*)$/u,
  /^(?:marts|mars|marta|marti|берез\p{L}*)$/u,
  /^(?:april|aprilis|aprili|aprila|aprill\p{L}*|квіт\p{L}*)$/u,
  /^(?:maj|mai|maijs|maija|maiji|травн\p{L}*|травен\p{L}*)$/u,
  /^(?:juni|junijs|junija|juuni\p{L}*|червн\p{L}*|черве\p{L}*)$/u,
  /^(?:juli|julijs|julija|juuli\p{L}*|липн\p{L}*|липе\p{L}*)$/u,
  /^(?:august|augusts|augusta|augusti|серпн\p{L}*|серпе\p{L}*)$/u,
  /^(?:september|septembris|septembra|septembri|вересн\p{L}*|вересе\p{L}*)$/u,
  /^(?:oktober|oktobris|oktobra|oktobri|oktoober\p{L}*|жовтн\p{L}*|жовте\p{L}*)$/u,
  /^(?:november|novembris|novembra|novembri|листопад\p{L}*)$/u,
  /^(?:december|desember|decembris|decembra|decembri|detsember\p{L}*|грудн\p{L}*|груде\p{L}*)$/u,
];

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
  const range = readDayRange(folded, todayIso, swedish);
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
    statedStart ?? readAvailabilityDay(text, todayIso) ?? readSingleDate(folded, todayIso, swedish);
  if (day) {
    const end = parseEndDate(text, todayIso, day) ?? (days ? plusDays(day, days - 1) : day);
    return { startDate: day, endDate: end >= day ? end : null };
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
