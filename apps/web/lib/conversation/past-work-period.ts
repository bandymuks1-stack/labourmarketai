import { gatedLanguage, ownMatch } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";

/**
 * PAST WORK STATED WITH ITS YEARS (owner continuation 2026-09-29 §6).
 *
 * Walked on production: "2019–2022 dirbau įmonėje Baumeister GmbH
 * Vokietijoje." opened TODAY's work-journal card with the current employer
 * preselected — a job from years ago was one click from becoming today's
 * evidence for an unrelated organization. "2018–2020 dirbau stogdengiu
 * Norvegijoje." got the generic fallback.
 *
 * A dated past job has one home: the person's self-declared work history
 * (`worker.add-work-history` → `save_self_declared_work_history_v1`), which
 * stores title, relationship and the period — as a CLAIM, never as
 * employer-confirmed evidence. This reads the period and the person's own
 * words so that form opens prefilled; nothing here writes.
 *
 * The store has no organization or country field: those stay in the
 * person's own words (the title), and the answer says so.
 *
 * Pure: no IO; the current year is a parameter.
 */

export interface PastWorkPeriod {
  readonly startYear: number;
  /** null when ongoing ("iki dabar"). */
  readonly endYear: number | null;
  readonly isCurrent: boolean;
}

const PAST_VERB = /(dirbau|dirbo|dirbome|worked|работал|arbeitete|werkte|pracowa)/u;
// sv: "jobbade" / "arbetade" and the perfect "har jobbat" / "har arbetat".
// da: "arbejdede" / "jobbede" and the perfect "har arbejdet".
// Every OWN_ reader below applies to a sentence of that language only.
const OWN_PAST_VERB = {
  sv: /(jobbade|arbetade|jobbat|arbetat)/u,
  da: /(jobbede|arbejdede|jobbet|arbejdet)/u,
} as const;
const NOW_WORDS = "dabar|siol|now|present|today|сейчас|настоящее|heute|jetzt|nu|teraz|obecnie";
// A year that is part of a calendar date (2026-09-28, 28.09.2026) is not a period.
// (a separator + 1–2 digits that END is a month/day; "2019-2022" stays a range)
const YEAR = String.raw`((?:19|20)\d{2})(?![-./]\d{1,2}(?!\d))`;
const RANGE = new RegExp(
  String.raw`(?<![-./\d])${YEAR}\s*(?:m\.?\s*)?(?:-|–|—|iki|to|until|до|по|bis|tot|do)\s*(?:${YEAR}|(${NOW_WORDS}))`,
  "u",
);
const SV_RANGE = new RegExp(
  String.raw`(?<![-./\d])${YEAR}\s*(?:-|–|—|till)\s*(?:${YEAR}|(${NOW_WORDS}))`,
  "u",
);
const OWN_RANGE = {
  sv: SV_RANGE,
  // "mellem 2019 og 2022" is a range, "i 2019 og 2022" names two years.
  da: new RegExp(String.raw`(?<![-./\d])${YEAR}\s*(?:-|–|—|til|(?<=mellem\s+\d{4}\s*)og)\s*(?:${YEAR}|(${NOW_WORDS}|i\s?dag))`, "u"),
} as const;
const SINGLE = new RegExp(
  String.raw`(?:(?<![-./\d])${YEAR}\s*(?:m\.|metais|metu)|\bin\s+${YEAR}\b|(?:^|\s)в\s+${YEAR}\s*(?:году|г\.)|\bim\s+jahr\s+${YEAR}|\bin\s+${YEAR}|\bw\s+${YEAR}\s*r)`,
  "u",
);
/** "i 2019 og 2022", "2019 och 2022": two years named, not the time between. */
const OWN_YEARS_LISTED = /(?<!mellem\s+)(?<![-./\d])(?:19|20)\d{2},?\s+(?:og|och)\s+(?:i\s+)?(?:19|20)\d{2}(?!\d)/iu;
/** sv "år 2019" (folded "ar 2019"); da "i 2019", "i år 2019". */
const OWN_SINGLE = {
  sv: new RegExp(String.raw`(?:^|\s)ar\s+${YEAR}`, "u"),
  da: new RegExp(String.raw`(?:^|\s)(?:i|ar|aret)\s+${YEAR}`, "u"),
} as const;

export function readPastWorkPeriod(text: string, currentYear: number): PastWorkPeriod | null {
  const q = foldText(text ?? "");
  const language = gatedLanguage(text);
  if (!PAST_VERB.test(q) && !ownMatch(language, OWN_PAST_VERB, q)) return null;
  const ok = (y: number) => y >= 1950 && y <= currentYear;
  const r = RANGE.exec(q) ?? (language ? OWN_RANGE[language].exec(q) : null);
  if (r) {
    const start = Number(r[1]);
    if (r[3]) return ok(start) ? { startYear: start, endYear: null, isCurrent: true } : null;
    const end = Number(r[2]);
    return ok(start) && ok(end) && start <= end ? { startYear: start, endYear: end, isCurrent: false } : null;
  }
  const one = SINGLE.exec(q) ?? (language ? OWN_SINGLE[language].exec(q) : null);
  if (one) {
    const y = Number(one.slice(1).find((g) => g !== undefined));
    return ok(y) ? { startYear: y, endYear: y, isCurrent: false } : null;
  }
  return null;
}

/**
 * The person's own words for the job, with the years and the work verb taken
 * out: "2019–2022 dirbau įmonėje Baumeister GmbH Vokietijoje." →
 * "įmonėje Baumeister GmbH Vokietijoje". Their words, never a generated label.
 */
export function pastWorkOwnWords(text: string): string {
  const language = gatedLanguage(text);
  let out = text ?? "";
  // The Swedish joiner first, so "2019 till 2022" leaves as ONE span.
  if (language === "sv") out = out.replace(/(?<![-./\d])(?:19|20)\d{2}\s*till\s*(?:(?:19|20)\d{2}|nu)/giu, " ");
  if (language === "da") {
    out = out.replace(/(?<![-./\d])(?:19|20)\d{2}\s*(?:til|(?<=mellem\s+\d{4}\s*)og)\s*(?:(?:19|20)\d{2}|nu|i\s?dag)/giu, " ");
  }
  // Both listed years stay in the person's words: the period holds one of them.
  const listed = language !== null && OWN_YEARS_LISTED.test(out);
  out = (listed ? out : out
    .replace(/(?<![-./\d])(?:19|20)\d{2}\s*(?:m\.|metais|metų)?\s*(?:-|–|—|iki|to|until|до|по|bis|tot|do)?\s*(?:(?:19|20)\d{2}|dabar|šiol|now|present|сейчас|heute|nu|teraz)?/giu, " "))
    .replace(/(?<![\p{L}])(nuo|from|с|von|van|od|in|в|im jahr|w)\s+(?=\s|$)/giu, " ")
    .replace(/(?<![\p{L}])(dirbau|dirbo|dirbome|i\s+worked|worked|я\s+работал[аи]?|работал[аи]?|ich\s+arbeitete|arbeitete|ik\s+werkte|werkte|pracowa[lł][\p{L}]*)(?![\p{L}])/giu, " ");
  if (language === "sv") {
    out = out
      .replace(/(?<![\p{L}])(från|sedan|år)\s+(?=\s|$)/giu, " ")
      .replace(/(?<![\p{L}])(jag\s+(?:jobbade|arbetade)|(?:jobbade|arbetade)\s+jag|jag\s+har\s+(?:jobbat|arbetat)|jobbade|arbetade)(?![\p{L}])/giu, " ");
  }
  if (language === "da") {
    out = out
      .replace(/(?<![\p{L}])(fra|siden|mellem|år|i)\s+(?=\s|$)/giu, " ")
      .replace(/(?<![\p{L}])(jeg\s+(?:jobbede|arbejdede)|(?:jobbede|arbejdede)\s+jeg|jeg\s+har\s+(?:jobbet|arbejdet)|har\s+jeg\s+(?:jobbet|arbejdet)|jobbede|arbejdede)(?![\p{L}])/giu, " ");
  }
  return out
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, "")
    .slice(0, 200);
}
