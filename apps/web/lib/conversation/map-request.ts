/**
 * MAP REQUEST — what a sentence asks the world map to show. PURE, no model.
 *
 *   "parodyk projektus Vilniuje kovo mėnesį"  → projects · Vilnius, LT · March
 *   "show demand for tilers in Germany"        → demand · DE
 *   "kur dabar dirba mano žmonės"              → projects · now
 *   "what is coming up next month"             → next month
 *
 * The reading is the map's own address (`lib/market-map/world-address.ts`):
 * a layer, a place and a time the map restores, and nothing else. The router
 * (`intent-router.ts`) decides THAT a sentence is a map request; this module
 * reads WHAT it asks for.
 *
 * UNKNOWN STAYS UNKNOWN. A place is one country the canonical dictionaries
 * name (`COUNTRY_RULES` + `CITY_LABELS`, the need intake's own; any other
 * country through `resolveCountryCode`). Two countries, or a place-looking
 * word no dictionary knows, is no place: the words are handed back
 * (`unreadPlace`) so the answer can say so. A time the map has no choice for
 * (a week, a bare year, tomorrow) is handed back the same way.
 *
 * WORDS, NOT SUBSTRINGS. The need intake matches its country stems anywhere
 * in the text; here a stem must START a word, so "задание" is not Denmark
 * ("дани") and "brigada" is not Riga. A city stem is short and begins
 * everyday words too ("graz" opens the Lithuanian "gražus"), so a city the
 * map's own table cannot place counts only when it is written as a name.
 */

import { resolveCity } from "@/lib/location/city-coordinates";
import { resolveCountryCode } from "@/lib/location/country-model";
import { worldMapHref, worldPlace, type WorldPlace } from "@/lib/market-map/world-address";
import type { WorldLayer } from "@/lib/market-map/world-model";
import { isWorldMonth, type WorldMonth, type WorldTime } from "@/lib/market-map/world-time";
import { looksSwedish } from "@/lib/structuring/looks-swedish";
import { foldText } from "@/lib/structuring/normalize";
import { CITY_LABELS, COUNTRY_RULES } from "@/lib/structuring/structure-need";
import { monthOf, saysNextMonth } from "@/lib/structuring/time-window";

export interface MapRequest {
  readonly layer: WorldLayer | null;
  readonly place: WorldPlace | null;
  readonly time: WorldTime | null;
  /** The person's own words for a place that could not be read. */
  readonly unreadPlace: string | null;
  /** The person's own words for a time the map has no choice for. */
  readonly unreadTime: string | null;
}

/** The map opened on what was read. */
export function mapRequestHref(request: MapRequest): string {
  return worldMapHref({ layer: request.layer, time: request.time, place: request.place });
}

/** Did the sentence say anything about what the map should show? */
export function isSpecificMapRequest(request: MapRequest): boolean {
  return (
    request.layer !== null ||
    request.place !== null ||
    request.time !== null ||
    request.unreadPlace !== null ||
    request.unreadTime !== null
  );
}

// ── Words ───────────────────────────────────────────────────────────────────

interface Word {
  /** As written, without surrounding punctuation. */
  readonly raw: string;
  readonly folded: string;
  readonly capital: boolean;
  /** First word of the text or of a sentence in it. */
  readonly opening: boolean;
}

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  let opening = true;
  for (const piece of text.split(/\s+/u)) {
    const raw = piece.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (raw === "") continue;
    out.push({ raw, folded: foldText(raw), capital: /^\p{Lu}/u.test(raw), opening });
    opening = /[.!?:]$/u.test(piece);
  }
  return out;
}

const escapeRx = (literal: string): string => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── Layer ───────────────────────────────────────────────────────────────────

const PROJECT_RX = /projekt|project|проект/u;
/** The speaker's own work, first person. */
const OWN_WORK_RX =
  /\b(dirbu|dirbau|dirbsiu)\b|\bmano\s+darb|\bi\s+(work|worked|am\s+working|have\s+worked|will\s+work)\b|\bmy\s+(work|jobs?)\b|я\s+(работаю|работал|работала)|моя\s+работа|мои\s+работы|\b(arbeite|arbeitete)\s+ich\b|\bich\s+(arbeite|gearbeitet)\b|\bhabe\s+ich\s+gearbeitet\b|\bmeine\s+arbeit\b|\bwerk\s+ik\b|\bik\s+werk\b|\bheb\s+ik\s+gewerkt\b|\bmijn\s+werk\b|\b(pracowalem|pracowalam)\b|\bmoja\s+praca\b/u;
const SV_OWN_WORK_RX = /\bjag\s+(jobbar|arbetar|jobbade|arbetade)\b|\b(jobbar|arbetar|jobbade|arbetade)\s+jag\b|\bmitt\s+(jobb|arbete)\b/u;
/** The market's need, by its own noun. */
const DEMAND_RX =
  /poreik|paklaus|\bdemand\b|\bneeds\b|shortage|спрос|потребност|nachfrage|\bbedarf\b|\bvraag\s+naar\b|behoefte|tekort|popyt|zapotrzebowan/u;
const SV_DEMAND_RX = /efterfrag|\bbehov/u;
/** People said to be lacking: a need, not the people who are there. */
const LACK_RX =
  /truksta|\breikia\b|\bneed(s|ed)?\b|\black(s|ing)?\b|нужн|не\s+хватает|требу|\bgesucht\b|\bfehl(t|en)\b|\bnodig\b|potrzeb|brakuje/u;
const SV_LACK_RX = /\bsaknas\b|\bbrist\b/u;
const PEOPLE_RX =
  /zmon|zmog|darbuotoj|komand|brigad|\bpeople\b|\bworkers\b|\bemployees\b|\bteam\b|\bcrew\b|\bstaff\b|люди|людеи|работник|сотрудник|команд|бригад|\bleute\b|mitarbeiter|\bmensen\b|medewerker|\bploeg\b|ludzie|pracownic|pracownik|zespol|brygad/u;
const SV_PEOPLE_RX = /medarbetare|anstallda|arbetslag|\bfolk\b/u;
/** Somebody else at work, present tense. */
const AT_WORK_RX = /\bdirba\b|\bdarbuojasi\b|\bwork(s|ing)?\b|работают|работает|\barbeite[nt]\b|\bwerk(en|t)\b|\bpracuja\b|\bpracuje\b/u;
const SV_AT_WORK_RX = /\b(jobbar|arbetar)\b/u;

function readLayer(folded: string, swedish: boolean): WorldLayer | null {
  const has = (rx: RegExp, sv: RegExp | null = null) => rx.test(folded) || (swedish && sv !== null && sv.test(folded));
  if (has(PROJECT_RX)) return "projects";
  if (has(OWN_WORK_RX, SV_OWN_WORK_RX)) return "work";
  if (has(DEMAND_RX, SV_DEMAND_RX)) return "demand";
  if (has(PEOPLE_RX, SV_PEOPLE_RX)) {
    if (has(LACK_RX, SV_LACK_RX)) return "demand";
    // Where the team works is where its projects are; people themselves are
    // only ever shown as groups.
    return has(AT_WORK_RX, SV_AT_WORK_RX) ? "projects" : "supply";
  }
  return null;
}

// ── Place ───────────────────────────────────────────────────────────────────

interface NeedleMatcher {
  readonly country: string;
  readonly city: string | null;
  /** Tested on one folded word; `null` when the needle spans words. */
  readonly word: RegExp | null;
  /** Tested on the folded sentence, for a needle that spans words. */
  readonly phrase: RegExp | null;
  readonly label: string;
}

let needleMatchers: NeedleMatcher[] | null = null;

function buildNeedleMatchers(): NeedleMatcher[] {
  const out: NeedleMatcher[] = [];
  for (const rule of COUNTRY_RULES) {
    for (const needle of rule.needles) {
      const wholeWord = needle.endsWith("$");
      const core = foldText(needle.replace(/^\^/, "").replace(/\$$/, ""));
      if (core === "") continue;
      const spans = /[\s.]/u.test(core);
      out.push({
        country: rule.code,
        city: CITY_LABELS[needle] ?? null,
        word: spans ? null : new RegExp(`^${escapeRx(core)}${wholeWord ? "$" : ""}`, "u"),
        phrase: spans ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRx(core)}`, "u") : null,
        label: CITY_LABELS[needle] ?? core,
      });
    }
  }
  return out;
}

interface PlaceHit {
  readonly country: string;
  readonly city: string | null;
  /** The person's word (or the phrase) that named it. */
  readonly said: string;
}

const PLACE_LEAD = new Set(["in", "at", "near", "around", "в", "во", "на", "w", "we", "na", "i"]);
const ARTICLES = new Set(["the", "den", "der", "die", "das", "dem", "de", "het"]);
const LT_LOCATIVE_RX = /(oje|eje|yje|uje|uose|ose|ese|yse)$/u;
const MAP_WORD_RX = /^(zemelap|map|mapa|mapie|карт|kart|kaart)/u;
/** Lithuanian is the one product language that names a place with an ending
 *  and no preposition; a word ending like one is asked about only there. */
const LT_SENTENCE_RX =
  /(?:^|\s)(parodyk|rodyk|kur|kas|mano|musu|kokia|koks|kiek|zemelap\p{L}*|projektus|projektai|poreik\p{L}*|paklaus\p{L}*|zmon\p{L}*|darbuotoj\p{L}*|dirba|dirbu)(?=\s|$|[?.!,])/u;
/** German writes every noun with a capital: what follows "in" there is often
 *  a state of things, not a place. */
const NOT_A_PLACE = new Set([
  "arbeit", "planung", "bau", "betrieb", "umsetzung", "vorbereitung", "ausfuhrung", "bearbeitung",
  "echtzeit", "summe", "kurze", "zukunft", "vergangenheit", "uitvoering", "voorbereiding",
]);
/** Everyday words that begin like a city stem: Polish "wróć / wrócić" (come
 *  back), and — unless written as a name — "bergen" and "haag". */
const NOT_A_CITY_RX = /^(wroc|wroce|wrocmy|wroccie|wroci\p{L}*)$/u;
const NOT_A_CITY_UNLESS_NAME_RX = /^(bergen|haag)$/u;

/** The forms a country name may hide behind in an inflected language. */
function countryForms(folded: string): string[] {
  const forms = [folded];
  const swap = (ending: string, to: string) => {
    if (folded.endsWith(ending) && folded.length > ending.length + 2) forms.push(folded.slice(0, -ending.length) + to);
  };
  // lt locative
  swap("oje", "a");
  swap("eje", "e");
  swap("yje", "is");
  swap("uje", "us");
  swap("uose", "ai");
  swap("ose", "os");
  // ru prepositional
  swap("ии", "ия");
  swap("е", "а");
  swap("е", "я");
  swap("е", "и");
  swap("е", "");
  // pl locative
  swap("ii", "ia");
  swap("ji", "ja");
  swap("ie", "a");
  swap("ach", "y");
  return forms;
}

function countryOf(folded: string): string | null {
  for (const form of countryForms(folded)) {
    const code = resolveCountryCode(form);
    if (code) return code;
  }
  return null;
}

/** A country written in two words: "South Korea", "Jungtinėje Karalystėje". */
function countryOfPair(first: string, second: string): string | null {
  for (const a of countryForms(first)) {
    for (const b of countryForms(second)) {
      const code = resolveCountryCode(`${a} ${b}`);
      if (code) return code;
    }
  }
  return null;
}

/**
 * A short word in capitals after a place word. Three letters are a name
 * ("USA"); two are read only when they are an alias ("UK"), never as a code:
 * "IT", "HR" and "QA" are trades before they are countries.
 */
function countryOfShort(raw: string): string | null {
  const code = resolveCountryCode(raw);
  return code !== null && code !== raw.toUpperCase() ? code : null;
}

function readPlace(
  words: readonly Word[],
  folded: string,
  swedish: boolean,
  isOtherWord: (w: Word) => boolean,
): { place: WorldPlace | null; unread: string | null } {
  needleMatchers ??= buildNeedleMatchers();
  const hits: PlaceHit[] = [];
  const named = new Set<number>();
  for (const m of needleMatchers) {
    if (m.phrase) {
      if (m.phrase.test(folded)) hits.push({ country: m.country, city: m.city, said: m.label });
      continue;
    }
    words.forEach((w, i) => {
      if (!m.word!.test(w.folded)) return;
      if (m.city !== null) {
        const isName = w.capital && !w.opening;
        if (NOT_A_CITY_RX.test(w.folded) || (!isName && NOT_A_CITY_UNLESS_NAME_RX.test(w.folded))) return;
        if (!isName && resolveCity(m.country, m.city) === null) return;
      }
      named.add(i);
      hits.push({ country: m.country, city: m.city, said: w.raw });
    });
  }

  // Any other country, by its name in a product language: the word after a
  // place preposition, or a Lithuanian locative.
  const lithuanian = LT_SENTENCE_RX.test(folded);
  const unknown: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (named.has(i) || MAP_WORD_RX.test(w.folded)) continue;
    let lead = i > 0 && PLACE_LEAD.has(words[i - 1].folded);
    if (!lead && i > 1 && ARTICLES.has(words[i - 1].folded)) lead = PLACE_LEAD.has(words[i - 2].folded);
    const locative = LT_LOCATIVE_RX.test(w.folded) && w.folded.length >= 6;
    if (!lead && !locative) continue;
    if (ARTICLES.has(w.folded) || monthOf(w.folded, swedish) !== null || /^\d/u.test(w.folded)) continue;
    const short = w.folded.length < 4;
    if (short && !(lead && w.folded.length >= 2 && w.raw === w.raw.toUpperCase())) continue;
    const next = words[i + 1];
    const pair = !short && next && !named.has(i + 1) ? countryOfPair(w.folded, next.folded) : null;
    const code = pair ?? (short ? countryOfShort(w.raw) : countryOf(w.folded));
    if (code) {
      hits.push({ country: code, city: null, said: pair ? `${w.raw} ${next!.raw}` : w.raw });
      if (pair) i += 1;
      continue;
    }
    // Not a place this reader knows. It is said back when it is written as a
    // name where a place stands; a locative ending alone counts in Lithuanian.
    if (!w.capital || w.opening || isOtherWord(w) || NOT_A_PLACE.has(w.folded)) continue;
    if (lead || lithuanian) unknown.push(w.raw);
  }

  const countries = [...new Set(hits.map((h) => h.country))];
  if (countries.length === 1) {
    const city = hits.find((h) => h.city !== null)?.city ?? null;
    return { place: worldPlace(countries[0], city), unread: null };
  }
  if (countries.length > 1) {
    // More than one country: the map looks at one place, and none is chosen.
    // Said back in the order the person named them.
    const at = (said: string) => folded.indexOf(foldText(said));
    const said = [...new Set(hits.map((h) => h.said))].sort((a, b) => at(a) - at(b));
    return { place: null, unread: said.join(", ") };
  }
  return { place: null, unread: unknown.length > 0 ? unknown[0] : null };
}

// ── Time ────────────────────────────────────────────────────────────────────

const monthKey = (year: number, month: number): WorldMonth =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}` as WorldMonth;

/** The month `offset` months from today's. */
function monthFromToday(todayIso: string, offset: number): WorldMonth {
  const index = Number(todayIso.slice(0, 4)) * 12 + Number(todayIso.slice(5, 7)) - 1 + offset;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

/** A named month with no year: the one nearest today (half a year away: the coming one). */
function nearestMonth(todayIso: string, month: number): WorldMonth {
  const ahead = (month - Number(todayIso.slice(5, 7)) + 12) % 12;
  return monthFromToday(todayIso, ahead <= 6 ? ahead : ahead - 12);
}

const YEAR_RX = /^(19|20)\d{2}$/u;
/** The word a month name is followed by when it is meant as a month. */
const MONTH_NOUN_RX = /^(men|menesi|menesio|menesyje|menuo|month|месяц|месяце|месяца|monat|monats|maand|miesiac|miesiacu|miesiaca|manad|manaden)$/u;
const NEXT_MONTH_EXTRA_RX = /(przyszl|nastepn)\p{L}*\s+miesiac|kommend\p{L}*\s+monat|komende\s+maand|ateinanci\p{L}*\s+men/u;
const THIS_MONTH_RX =
  /\bsi\s+men|\bsio\s+men|\bsiame\s+men|\bthis\s+month\b|\bcurrent\s+month\b|этом\s+месяце|этот\s+месяц|текущ\p{L}*\s+месяц|\bdiese[nm]?\s+monat|\bdeze\s+maand\b|\btym\s+miesiacu\b|\bten\s+miesiac\b|\bbiezac\p{L}*\s+miesiac/u;
const SV_THIS_MONTH_RX = /\bden\s+har\s+manaden\b|\bdenna\s+manad\b/u;
const LAST_MONTH_RX =
  /\b(praeit|praejus)\p{L}*\s+men|\b(last|previous)\s+month\b|прошл\p{L}*\s+месяц|\b(letzte[nm]?|vorige[nm]?|vergangene[nm]?)\s+monat|\b(vorige|afgelopen)\s+maand\b|\b(zeszl|ubiegl|poprzedni)\p{L}*\s+miesiac/u;
const SV_LAST_MONTH_RX = /\bforra\s+manaden\b/u;

const NOW_RX =
  /\bdabar\b|\bsiuo\s+metu\b|\bsiandien\b|\bnow\b|\bcurrently\b|\btoday\b|\bat\s+the\s+moment\b|сеичас|сегодня|в\s+данныи\s+момент|\bjetzt\b|\bgerade\b|\bderzeit\b|\baktuell\b|\bheute\b|\bmomenteel\b|\bop\s+dit\s+moment\b|\bvandaag\b|\bteraz\b|\bobecnie\b|\bdzisiaj\b|\bdzis\b/u;
const SV_NOW_RX = /\bnu\b|\bidag\b|\bi\s+dag\b|\bfor\s+narvarande\b/u;
const PLANNED_RX =
  /planuojam|suplanuot|numatom|numatyt|\bbusim|\bateit(yje|ies|is)\b|artimiaus|\bupcoming\b|\bcoming\s+up\b|\bplanned\b|\bfuture\b|планиру|запланирован|предсто|будущ|ближаиш|\bgeplant|\bin\s+planung\b|bevorsteh|\bkommend|\bzukunft|\bsteht\s+an\b|\bdemnachst\b|\bgepland|\bkomend|\baankomend|\btoekomst|\bbinnenkort\b|planowan|zaplanowan|nadchodz|\bprzyszl/u;
const SV_PLANNED_RX = /\bplanera|\bkommande\b|\bframtid|\bsnart\b/u;
const PAST_RX =
  /\bpraeit|\bpraejus|\banksciau\b|\bbuvus|\bbaigt|\buzbaigt|\bpast\b|\bfinished\b|\bcompleted\b|\bended\b|\bearlier\b|\bprevious\b|прошл|раньше|завершен|законч|\bvergangen|\bfruher|\babgeschlossen|\bbeendet|\bafgerond|\bverleden\b|\beerder\b|\bafgelopen\b|zakonczon|\bprzeszl|\bwczesniej\b|\bminion/u;
const SV_PAST_RX = /\btidigare\b|\bavslutad|\bforflut/u;

/** Times a person says that the map has no choice for. */
const UNREAD_TIME_RX =
  /^(savait\p{L}*|weeks?|недел\p{L}*|wochen?|weken|tydzien|tygodni\p{L}*|vecka\p{L}*|veckor|rytoj|rytojaus|vakar|tomorrow|yesterday|завтра|вчера|morgen|gestern|gisteren|jutro|wczoraj|ketvir\p{L}*|quarter|квартал\p{L}*|quartal|kwartaal|kwartal\p{L}*|metai|metais|year|years|год|году|года|jahr|jaar|rok|roku)$/u;
const DETERMINER_RX = /^(kita|kitos|sia|sios|praeita|praejusia|next|this|last|следующ\p{L}*|эт\p{L}*|прошл\p{L}*|nachste\p{L}*|diese\p{L}*|letzte\p{L}*|volgende|deze|vorige|przyszl\p{L}*|tym|zeszl\p{L}*|nasta|denna|forra)$/u;

function readTime(
  words: readonly Word[],
  folded: string,
  text: string,
  swedish: boolean,
  todayIso: string,
): { time: WorldTime | null; unread: string | null } {
  const has = (rx: RegExp, sv: RegExp | null = null) => rx.test(folded) || (swedish && sv !== null && sv.test(folded));

  // A month written as numbers: "2027-03".
  const iso = /(?:^|[^\d-])((?:19|20)\d{2})-(0[1-9]|1[0-2])(?![\d-])/u.exec(folded);
  if (iso) return { time: monthKey(Number(iso[1]), Number(iso[2])), unread: null };

  // A month by name, with its year when one stands beside it.
  for (let i = 0; i < words.length; i += 1) {
    const month = monthOf(words[i].folded, swedish);
    if (month === null) continue;
    const near = [words[i - 2], words[i - 1], words[i + 1], words[i + 2]];
    const year = near.find((w) => w && YEAR_RX.test(w.folded));
    const noun = words[i + 1] && MONTH_NOUN_RX.test(words[i + 1].folded);
    // A three-letter Latin word ("may", "mar", "jan") is a month only beside
    // a year or the word "month".
    if (/^[a-z]{1,3}$/u.test(words[i].folded) && !year && !noun) continue;
    return {
      time: year ? monthKey(Number(year.folded), month) : nearestMonth(todayIso, month),
      unread: null,
    };
  }

  if (saysNextMonth(text) || NEXT_MONTH_EXTRA_RX.test(folded)) {
    return { time: monthFromToday(todayIso, 1), unread: null };
  }
  if (has(THIS_MONTH_RX, SV_THIS_MONTH_RX)) return { time: monthFromToday(todayIso, 0), unread: null };
  if (has(LAST_MONTH_RX, SV_LAST_MONTH_RX)) return { time: monthFromToday(todayIso, -1), unread: null };

  // A time the map cannot be set to is said back, and no phase is read past it
  // ("next week" is not "planned", "last year" is not "past").
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const bareYear = YEAR_RX.test(w.folded);
    if (!bareYear && !UNREAD_TIME_RX.test(w.folded)) continue;
    const before = words[i - 1];
    return { time: null, unread: before && !bareYear && DETERMINER_RX.test(before.folded) ? `${before.raw} ${w.raw}` : w.raw };
  }

  if (has(NOW_RX, SV_NOW_RX)) return { time: "now", unread: null };
  if (has(PLANNED_RX, SV_PLANNED_RX)) return { time: "planned", unread: null };
  if (has(PAST_RX, SV_PAST_RX)) return { time: "past", unread: null };
  return { time: null, unread: null };
}

// ── The reading ─────────────────────────────────────────────────────────────

/**
 * Read what a sentence asks the map to show. `todayIso` is the person's own
 * calendar day (`YYYY-MM-DD`): "next month" and a month named without its year
 * are counted from it.
 */
export function readMapRequest(text: string, todayIso: string): MapRequest {
  const sentence = (text ?? "").trim();
  if (sentence === "") return { layer: null, place: null, time: null, unreadPlace: null, unreadTime: null };
  const swedish = looksSwedish(sentence);
  const folded = foldText(sentence);
  const words = wordsOf(sentence);

  const layer = readLayer(folded, swedish);
  const { time, unread: unreadTime } = readTime(words, folded, sentence, swedish, todayIso);
  // A word already read as the layer or the time is never a place left unread.
  const isOtherWord = (w: Word) =>
    readLayer(w.folded, swedish) !== null ||
    readTime([w], w.folded, w.raw, swedish, todayIso).time !== null ||
    UNREAD_TIME_RX.test(w.folded);
  const { place, unread: unreadPlace } = readPlace(words, folded, swedish, isOtherWord);
  return { layer, place, time, unreadPlace, unreadTime };
}

/** Any fixed day: whether a place or a month is NAMED never depends on today. */
const PRESENCE_ANCHOR = "2026-01-01";

/**
 * Does the sentence name a place the map can frame, or a month? The router's
 * question for a list request ("show my projects in Vilnius in March"): with
 * either, it asks WHERE or WHEN, which the map answers and the list does not.
 */
export function namesMapPlaceOrMonth(text: string): boolean {
  const request = readMapRequest(text, PRESENCE_ANCHOR);
  return request.place !== null || isWorldMonth(request.time);
}
