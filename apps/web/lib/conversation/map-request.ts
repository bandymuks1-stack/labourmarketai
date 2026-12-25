/**
 * MAP REQUEST — what a sentence asks the world map to show. PURE, no model.
 *
 *   "parodyk projektus Vilniuje kovo mėnesį"  → projects · Vilnius, LT · March
 *   "show demand for tilers in Germany"        → demand · DE
 *   "what is coming up next month"             → next month
 *
 * The reading is the map's own address (`lib/market-map/world-address.ts`):
 * a layer, a place and a time the map restores, and nothing else. The router
 * (`intent-router.ts`) decides THAT a sentence is a map request; this module
 * reads WHAT it asks for.
 *
 * A PLACE IS READ WHERE A SENTENCE PUTS ONE. The dictionaries are the need
 * intake's own (`COUNTRY_RULES` + `CITY_LABELS`; any other country through
 * `resolveCountryCode`), but their stems begin names and everyday words too:
 * "Даниила" begins like Denmark, "Германа" like Germany, "Gražina" like Graz,
 * "задание" holds "дани". So a word is a place only
 *   - after a place word ("in Germany", "в Германии", "w Berlinie"), or
 *   - in the Lithuanian locative of that very place ("Vilniuje", "Kaune"), or
 *   - written as the place's own whole name ("Vilnius", "Germany").
 * Capitals decide nothing: "in paris" and "rygoje" are read like "in Paris".
 *
 * UNKNOWN STAYS UNKNOWN. Two countries choose none; two cities of one country
 * leave the country. A word standing where a place stands that no dictionary
 * knows is handed back (`unreadPlace`), and so is a time the map has no
 * choice for (`unreadTime`: a week, a bare year, a month too far away), so
 * the answer can say it instead of opening something else in silence.
 */

import { resolveCity } from "@/lib/location/city-coordinates";
import { resolveCountryCode } from "@/lib/location/country-model";
import { worldMapHref, worldPlace, type WorldPlace } from "@/lib/market-map/world-address";
import type { WorldLayer } from "@/lib/market-map/world-model";
import { isOfferableWorldMonth, type WorldMonth, type WorldTime } from "@/lib/market-map/world-time";
import { gatedLanguage, ownMatch, type GatedLanguage } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";
import { CITY_LABELS, COUNTRY_RULES } from "@/lib/structuring/structure-need";
import { monthOf, saysNextMonth } from "@/lib/structuring/time-window";

export interface MapRequest {
  readonly layer: WorldLayer | null;
  readonly place: WorldPlace | null;
  /** The city as it is written back to the person, when the place has one. */
  readonly placeName: string | null;
  readonly time: WorldTime | null;
  /** The person's own words for a place that could not be read. */
  readonly unreadPlace: string | null;
  /** The person's own words for a time the map has no choice for. */
  readonly unreadTime: string | null;
}

const NOTHING: MapRequest = {
  layer: null,
  place: null,
  placeName: null,
  time: null,
  unreadPlace: null,
  unreadTime: null,
};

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

/** Who said the sentence is a map request: the typed rule, or the model's proposal. */
export type MapRequestSource = "typed" | "model";

/**
 * May the map be opened at once? Only for a typed request that was read in
 * full. Anything said back ("I did not understand the place …") must stay on
 * screen to be read, and a proposal of the model is offered, never followed:
 * in both cases the answer keeps the line and the chip and the person opens
 * the map.
 */
export function opensMapAtOnce(request: MapRequest, source: MapRequestSource): boolean {
  return (
    source === "typed" &&
    isSpecificMapRequest(request) &&
    request.unreadPlace === null &&
    request.unreadTime === null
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

/**
 * The market's need, by its own NOUN. Each stem is bound to its noun forms:
 * "спросить", "nachfragen", "popytać" and the English verb are about asking.
 */
const DEMAND_RX =
  /\bporeik(is|io|iui|i|iu|yje|iai|ius|iams|iais|iuose)(?![a-z])|\bpaklaus(a|os|ai|oje|u)(?![a-z])|\bdemand\s+(for|in|is|on|at|near|across)\b|\b(the|a|market|labou?r|show|see|view)\s+demand\b|\b(the|open|show|see|view|market)\s+needs\b|\bneeds\s+(for|in|on)\b|\bshortages?\b|(?:^|[^а-я])спрос(а|у|ом|е)?(?![а-я])|потребност|\bnachfrage(?![a-z])|\bbedarf\b|\bvraag\s+naar\b|\bbehoeften?(?![a-z])|\btekort(en)?\b|\bpopyt(u|em)?(?![a-z])|\bzapotrzebowani/u;
const OWN_DEMAND_RX = {
  sv: /\befterfragan\b|\bbehov(et|en)?\b/u,
  da: /\beftersporgsel\p{L}*|\bbehov(et|ene)?\b/u,
} as const;
const PROJECT_RX = /projekt|project|проект/u;
/** The speaker's own work, first person. "Mano darbuotojai" are people, not "mano darbas". */
const OWN_WORK_RX =
  /\b(dirbu|dirbau|dirbsiu)\b|\bmano\s+darb(as|a|o|ui|e|u|ai|us|uose|ais|ams)(?![a-z])|\bi\s+(work|worked|am\s+working|have\s+worked|will\s+work)\b|\bmy\s+(work|jobs?)\b|я\s+(работаю|работал|работала)(?![а-я])|моя\s+работа(?![а-я])|мои\s+работы(?![а-я])|\b(arbeite|arbeitete)\s+ich\b|\bich\s+(arbeite|gearbeitet)\b|\bhabe\s+ich\s+gearbeitet\b|\bmeine\s+arbeit\b|\bwerk\s+ik\b|\bik\s+werk\b|\bheb\s+ik\s+gewerkt\b|\bmijn\s+werk\b|\b(pracowalem|pracowalam)\b|\bmoja\s+praca\b/u;
const OWN_OWN_WORK_RX = {
  sv: /\bjag\s+(jobbar|arbetar|jobbade|arbetade)\b|\b(jobbar|arbetar|jobbade|arbetade)\s+jag\b|\bmitt\s+(jobb|arbete)\b/u,
  da: /\bjeg\s+(arbejder|arbejdede|jobber)\b|\b(arbejder|arbejdede|jobber)\s+jeg\b|\bhar\s+jeg\s+arbejdet\b|\bmit\s+(job|arbejde)\b/u,
} as const;
const PEOPLE_RX =
  /zmon|zmog|darbuotoj|komand|brigad|\bpeople\b|\bworkers\b|\bemployees\b|\bteam\b|\bcrew\b|\bstaff\b|люди|людеи|работник|сотрудник|команд|бригад|\bleute\b|mitarbeiter|\bmensen\b|medewerker|\bploeg\b|ludzie|pracownic|pracownik|zespol|brygad/u;
const OWN_PEOPLE_RX = {
  sv: /medarbetare|anstallda|arbetslag|\bfolk\b/u,
  da: /medarbejder|\bansatte\b|arbejdshold|\bsjak(ket)?\b|\bfolk\b/u,
} as const;
/** People said to be lacking: a need, not the people who are there. */
const LACK_RX =
  /truksta|\breikia\b|\bneed(s|ed)?\b|\black(s|ing)?\b|нужн|не\s+хватает|\bgesucht\b|\bfehl(t|en)\b|\bnodig\b|brakuje/u;
const OWN_LACK_RX = {
  sv: /\bsaknas\b|\bbrist\b/u,
  da: /\bmangler?\b|\bmangel\b/u,
} as const;
/** Somebody else at work, present tense. */
const AT_WORK_RX = /\bdirba\b|\bdarbuojasi\b|\bwork(s|ing)?\b|работают|работает|\barbeite[nt]\b|\bwerk(en|t)\b|\bpracuja\b|\bpracuje\b/u;
const OWN_AT_WORK_RX = {
  sv: /\b(jobbar|arbetar)\b/u,
  da: /\barbejder\b/u,
} as const;

function readLayer(folded: string, language: GatedLanguage | null): WorldLayer | null {
  const has = (rx: RegExp, own: Readonly<Record<GatedLanguage, RegExp>> | null = null) =>
    rx.test(folded) || (own !== null && ownMatch(language, own, folded));
  // The demand is asked first: "demand for project managers" is the demand.
  if (has(DEMAND_RX, OWN_DEMAND_RX)) return "demand";
  if (has(PROJECT_RX)) return "projects";
  if (has(OWN_WORK_RX, OWN_OWN_WORK_RX)) return "work";
  if (has(PEOPLE_RX, OWN_PEOPLE_RX)) {
    if (has(LACK_RX, OWN_LACK_RX)) return "demand";
    // Where the team works is where its projects are; people themselves are
    // only ever shown as groups.
    return has(AT_WORK_RX, OWN_AT_WORK_RX) ? "projects" : "supply";
  }
  return null;
}

// ── Place ───────────────────────────────────────────────────────────────────

interface NeedleMatcher {
  readonly country: string;
  /** The city as it is written back; `null` for a country word. */
  readonly city: string | null;
  /** The folded stem (or whole word) the dictionary holds. */
  readonly core: string;
  /** The dictionary holds the whole word, not a stem. */
  readonly whole: boolean;
  /** Tested on the folded sentence, for a needle that spans words. */
  readonly phrase: RegExp | null;
}

let needleMatchers: NeedleMatcher[] | null = null;

function buildNeedleMatchers(): NeedleMatcher[] {
  const out: NeedleMatcher[] = [];
  for (const rule of COUNTRY_RULES) {
    for (const needle of rule.needles) {
      const whole = needle.endsWith("$");
      const core = foldText(needle.replace(/^\^/, "").replace(/\$$/, ""));
      if (core === "") continue;
      const spans = /[\s.]/u.test(core);
      out.push({
        country: rule.code,
        city: CITY_LABELS[needle] ?? null,
        core,
        whole,
        // A place of several words ("new york", "u.s.") is its own whole name.
        phrase: spans ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRx(core)}(?![\\p{L}\\p{N}])`, "u") : null,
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
  /** It stands where a sentence puts a place: after a place word, or in the locative. */
  readonly placed: boolean;
}

/** Words a place stands after. */
const PLACE_LEAD = new Set(["in", "at", "near", "around", "bei", "в", "во", "на", "w", "we", "na", "i"]);
const ARTICLES = new Set(["the", "den", "der", "die", "das", "dem", "de", "het"]);
/** The endings the Lithuanian locative adds to a place's stem ("Vilni-uje", "Kaun-e"). */
const LT_PLACE_ENDINGS = ["e", "je", "eje", "yje", "uje", "oje", "iuje", "ijoje", "uose", "iuose", "ose", "ese", "yse"];
/** Dictionary words that are themselves a locative ("Osle" = in Oslo). */
const LT_LOCATIVE_WORDS = new Set(["osle", "utenoj", "alytuj"]);
const LT_LOCATIVE_RX = /(oje|eje|yje|uje|uose|ose|ese|yse)$/u;
const MAP_WORD_RX = /^(zemelap|map|mapa|mapie|mape|карт|kart|kaart)/u;
/** Lithuanian is the one product language that names a place with an ending
 *  and no preposition; a word ending like one is asked about only there. */
const LT_SENTENCE_RX =
  /(?:^|\s)(parodyk|rodyk|kur|kas|mano|musu|kokia|koks|kiek|zemelap\p{L}*|projektus|projektai|poreik\p{L}*|paklaus\p{L}*|zmon\p{L}*|darbuotoj\p{L}*|dirba|dirbu)(?=\s|$|[?.!,])/u;
/**
 * Two capital letters that are a trade, a department or a thing before they
 * are a country: never read as one, and never said back as a place either.
 */
const NOT_A_COUNTRY_CODE = new Set(["IT", "HR", "PR", "QA", "AI", "ID", "TV", "PM", "AM", "PC", "CV", "BI", "VR", "AR"]);
/**
 * Words that stand after "in / в / w / …" or end like a Lithuanian locative
 * and are not places: states of things, times, the person's own things.
 */
const NOT_A_PLACE = new Set([
  // en
  "progress", "total", "general", "detail", "details", "time", "future", "past", "construction", "work", "area",
  "country", "city", "region", "market", "field", "sector", "team", "company", "need", "demand", "place", "question",
  "there", "here", "them", "order", "fact", "case", "charge", "mind", "full", "part", "particular", "addition",
  "short", "more", "most", "less", "least", "both", "which", "what", "where", "when", "this", "that", "these", "those",
  "each", "every", "some", "your", "their", "home", "office", "house", "advance", "person", "pieces", "europe",
  // de
  "arbeit", "planung", "bau", "betrieb", "umsetzung", "vorbereitung", "ausfuhrung", "bearbeitung", "echtzeit",
  "summe", "kurze", "zukunft", "vergangenheit", "vollzeit", "teilzeit", "urlaub", "rente", "zeit", "meiner",
  "meinem", "unserer", "unserem", "diesem", "dieser", "welchem", "welcher", "einem", "einer", "ihrer", "ihrem",
  "deutsch", "ordnung", "frage", "gang", "betracht", "meinen", "unseren", "ruhe", "elternzeit", "kurzarbeit",
  // nl
  "uitvoering", "voorbereiding", "dienst", "tijd", "mijn", "onze", "deze", "welke", "welk", "totaal",
  "behandeling", "loondienst", "voltijd", "deeltijd", "verlof",
  // ru
  "работе", "работу", "моеи", "моем", "нашеи", "нашем", "этом", "этои", "какои", "каком", "каких", "целом",
  "общем", "деталях", "процессе", "планах", "будущем", "прошлом", "отпуске", "отпуск", "наличии", "поиске",
  "команде", "компании", "городе", "стране", "регионе", "мире", "рынке", "проекте", "сфере", "отрасли", "день",
  "неделю", "месяц", "объекте", "объектах", "строике", "площадке", "времени", "данныи", "ближаишее", "ближаишем",
  // pl
  "pracy", "trakcie", "sumie", "ogole", "szczegolach", "planach", "przyszlosci", "przeszlosci", "firmie",
  "zespole", "kraju", "miescie", "regionie", "swiecie", "rynku", "projekcie", "moim", "moje", "mojej", "naszym",
  "naszej", "jakim", "ktorym", "ktorych", "urlopie", "razie", "czasie", "tydzien", "miesiac", "budowie",
  // sv
  "varlden", "landet", "staden", "tiden",
  // lt
  "rinkoje", "imoneje", "statybose", "statyboje", "objekte", "objektuose", "mieste", "miestuose", "salyje",
  "salyse", "pasaulyje", "regione", "vietoje", "srityje", "sektoriuje", "sektoriuose", "profesijoje", "kuriuose",
  "kurioje", "visose", "visuose", "kitose", "kituose", "siuose", "sioje", "viduje", "pradzioje", "pabaigoje",
  "eigoje", "komandoje", "komandose", "brigadoje", "grupeje", "sarase", "kalendoriuje", "zurnale", "sistemoje",
  "programoje", "paskyroje", "sutartyje", "atostogose",
]);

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

/** Does word `i` stand after a place word ("in X", "in the X")? */
function afterPlaceWord(words: readonly Word[], i: number): boolean {
  if (i > 0 && PLACE_LEAD.has(words[i - 1].folded)) return true;
  return i > 1 && ARTICLES.has(words[i - 1].folded) && PLACE_LEAD.has(words[i - 2].folded);
}

/** Is `word` the Lithuanian locative of the place this stem names? */
function isLocativeOf(word: string, m: NeedleMatcher): boolean {
  if (word === m.core) return LT_LOCATIVE_WORDS.has(m.core);
  return word.startsWith(m.core) && LT_PLACE_ENDINGS.includes(word.slice(m.core.length));
}

/** Is `word` the place's own whole name ("vilnius", "germany")? */
function isWholeNameOf(word: string, m: NeedleMatcher): boolean {
  if (m.whole) return true;
  // A stem that happens to be a word ("wróć" folds to the stem of Wrocław) is
  // a name only when the city table knows the word as a city.
  if (m.city !== null) return word === foldText(m.city) || (word === m.core && resolveCity(m.country, word) !== null);
  return resolveCountryCode(word) === m.country;
}

interface PlaceReading {
  readonly place: WorldPlace | null;
  readonly placeName: string | null;
  readonly unread: string | null;
  /** The one place read stands where a sentence puts a place. */
  readonly placed: boolean;
}

function readPlace(
  words: readonly Word[],
  folded: string,
  language: GatedLanguage | null,
  namesMapOrLayer: boolean,
  isOtherWord: (w: Word) => boolean,
): PlaceReading {
  needleMatchers ??= buildNeedleMatchers();
  const hits: PlaceHit[] = [];
  const named = new Set<number>();
  for (const m of needleMatchers) {
    if (m.phrase) {
      if (m.phrase.test(folded)) hits.push({ country: m.country, city: m.city, said: m.city ?? m.core, placed: true });
      continue;
    }
    words.forEach((w, i) => {
      if (m.whole ? w.folded !== m.core : !w.folded.startsWith(m.core)) return;
      const placed = afterPlaceWord(words, i) || isLocativeOf(w.folded, m);
      if (!placed && !isWholeNameOf(w.folded, m)) return;
      named.add(i);
      hits.push({ country: m.country, city: m.city, said: w.raw, placed });
    });
  }

  // Any other country, by its name in a product language: the word after a
  // place word, or a Lithuanian locative.
  const lithuanian = LT_SENTENCE_RX.test(folded);
  const unknown: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (named.has(i) || MAP_WORD_RX.test(w.folded)) continue;
    const lead = afterPlaceWord(words, i);
    const locative = LT_LOCATIVE_RX.test(w.folded) && w.folded.length >= 6;
    if (!lead && !locative) continue;
    if (w.folded.length < 4) {
      // A short word is a country only as letters in capitals after a place
      // word ("in the US", "in DE", "in USA"). It is never said back.
      const code =
        lead && w.raw === w.raw.toUpperCase() && !NOT_A_COUNTRY_CODE.has(w.raw) ? resolveCountryCode(w.raw) : null;
      if (code) hits.push({ country: code, city: null, said: w.raw, placed: true });
      continue;
    }
    if (ARTICLES.has(w.folded) || monthOf(w.folded, language) !== null || /^\d/u.test(w.folded)) continue;
    const next = words[i + 1];
    const pair = next && !named.has(i + 1) ? countryOfPair(w.folded, next.folded) : null;
    const code = pair ?? countryOf(w.folded);
    if (code) {
      hits.push({ country: code, city: null, said: pair && next ? `${w.raw} ${next.raw}` : w.raw, placed: true });
      if (pair) i += 1;
      continue;
    }
    // Not a place this reader knows, standing where a place stands. It is
    // said back, whatever its capitals; a locative ending alone counts in a
    // Lithuanian sentence only.
    if (isOtherWord(w) || NOT_A_PLACE.has(w.folded)) continue;
    if (lead || lithuanian) unknown.push(w.raw);
  }

  const countries = [...new Set(hits.map((h) => h.country))];
  if (countries.length === 1) {
    // Two cities of one country: the country, and no city chosen.
    const cities = [...new Set(hits.map((h) => h.city).filter((c): c is string => c !== null))];
    const place = worldPlace(countries[0], cities.length === 1 ? cities[0] : null);
    return {
      place,
      placeName: place?.city ? cities[0] : null,
      unread: null,
      placed: hits.some((h) => h.placed),
    };
  }
  if (countries.length > 1) {
    // More than one country: the map looks at one place, and none is chosen.
    // Said back in the order the person named them.
    const at = (said: string) => folded.indexOf(foldText(said));
    const said = [...new Set(hits.map((h) => h.said))].sort((a, b) => at(a) - at(b));
    return { place: null, placeName: null, unread: said.join(", "), placed: false };
  }
  // A word is said back only in a sentence that is about the map or one of
  // its layers: elsewhere "in Vollzeit" is no place anybody asked about.
  return { place: null, placeName: null, unread: namesMapOrLayer ? (unknown[0] ?? null) : null, placed: false };
}

// ── Time ────────────────────────────────────────────────────────────────────

const monthKey = (year: number, month: number): WorldMonth =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}` as WorldMonth;

/** The month `offset` months from today's. */
function monthFromToday(todayIso: string, offset: number): WorldMonth {
  const index = Number(todayIso.slice(0, 4)) * 12 + Number(todayIso.slice(5, 7)) - 1 + offset;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

/** Which way a sentence looks when it names a month without its year. */
type Direction = "ahead" | "back" | null;

/**
 * A named month with no year, in the sentence's own direction: the coming one
 * for what is planned, the last one for what is over, and with no direction
 * the one nearest today (half a year away: the coming one).
 */
function monthWithoutYear(todayIso: string, month: number, direction: Direction): WorldMonth {
  const ahead = (month - Number(todayIso.slice(5, 7)) + 12) % 12;
  if (direction === "ahead") return monthFromToday(todayIso, ahead);
  if (direction === "back") return monthFromToday(todayIso, ahead === 0 ? 0 : ahead - 12);
  return monthFromToday(todayIso, ahead <= 6 ? ahead : ahead - 12);
}

const YEAR_RX = /^(19|20)\d{2}$/u;
/** The word a month name is followed by when it is meant as a month. */
const MONTH_NOUN_RX = /^(men|menesi|menesio|menesyje|menuo|month|месяц|месяце|месяца|monat|monats|maand|miesiac|miesiacu|miesiaca|manad|manaden)$/u;
/** The word a month name stands after when it is meant as a time. */
const TIME_LEAD = new Set([
  "in", "im", "for", "during", "from", "until", "since", "by", "of", "в", "во", "на", "за", "с", "до", "к", "w", "we",
  "od", "do", "na", "i", "per", "nuo", "iki", "uz", "ab", "bis", "seit", "van", "tot", "voor", "sinds", "under",
]);
/** A Russian month in its own case endings ("марта", "марте"); "Мартина" is a person. */
const RU_MONTH_ENDING_RX = /^(?:январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр)(?:|а|е|у|ом|ь|я|ю|ем|и)$/u;
const NEXT_MONTH_EXTRA_RX = /(przyszl|nastepn)\p{L}*\s+miesiac|kommend\p{L}*\s+monat|komende\s+maand|ateinanci\p{L}*\s+men/u;
const THIS_MONTH_RX =
  /\bsi\s+men|\bsio\s+men|\bsiame\s+men|\bthis\s+month\b|\bcurrent\s+month\b|этом\s+месяце|этот\s+месяц|текущ\p{L}*\s+месяц|\bdiese[nm]?\s+monat|\bdeze\s+maand\b|\btym\s+miesiacu\b|\bten\s+miesiac\b|\bbiezac\p{L}*\s+miesiac/u;
const OWN_THIS_MONTH_RX = {
  sv: /\bden\s+har\s+manaden\b|\bdenna\s+manad\b/u,
  da: /\bdenne\s+maned\b|\bi\s+denne\s+maned\b/u,
} as const;
const LAST_MONTH_RX =
  /\b(praeit|praejus)\p{L}*\s+men|\b(last|previous)\s+month\b|прошл\p{L}*\s+месяц|\b(letzte[nm]?|vorige[nm]?|vergangene[nm]?)\s+monat|\b(vorige|afgelopen)\s+maand\b|\b(zeszl|ubiegl|poprzedni)\p{L}*\s+miesiac/u;
const OWN_LAST_MONTH_RX = {
  sv: /\bforra\s+manaden\b/u,
  da: /\b(sidste|forrige)\s+maned\b/u,
} as const;

const NOW_RX =
  /\bdabar\b|\bsiuo\s+metu\b|\bsiandien\b|\bnow\b|\bcurrently\b|\btoday\b|\bat\s+the\s+moment\b|сеичас|сегодня|в\s+данныи\s+момент|\bjetzt\b|\bgerade\b|\bderzeit\b|\baktuell\b|\bheute\b|\bmomenteel\b|\bop\s+dit\s+moment\b|\bvandaag\b|\bteraz\b|\bobecnie\b|\bdzisiaj\b|\bdzis\b/u;
const OWN_NOW_RX = {
  sv: /\bnu\b|\bidag\b|\bi\s+dag\b|\bfor\s+narvarande\b/u,
  da: /\bnu\b|\bidag\b|\bi\s+dag\b|\bi\s+ojeblikket\b/u,
} as const;
/** Dutch "nu" (now). Elsewhere the word is a filler ("nu, parodyk"), so the sentence must be Dutch. */
const NL_NOW_RX = /\bnu\b/u;
const NL_SENTENCE_RX = /\b(waar|toon|laat|mijn|onze|projecten|mensen|medewerkers|kaart|werken|werkt|zijn|wie|wat|welke|het)\b/u;
const PLANNED_RX =
  /planuojam|suplanuot|numatom|numatyt|\bbusim|\bateit(yje|ies|is)\b|artimiaus|\bupcoming\b|\bcoming\s+up\b|\bplanned\b|\bfuture\b|планиру|запланирован|предсто|будущ|ближаиш|\bgeplant|\bin\s+planung\b|bevorsteh|\bkommend|\bzukunft|\bsteht\s+an\b|\bdemnachst\b|\bgepland|\bkomend|\baankomend|\btoekomst|\bbinnenkort\b|planowan|zaplanowan|nadchodz|\bprzyszl/u;
const OWN_PLANNED_RX = {
  sv: /\bplanera|\bkommande\b|\bframtid|\bsnart\b/u,
  da: /\bplanlagt|\bplanlaeg|\bkommende\b|\bfremtid|\bsnart\b/u,
} as const;
const PAST_RX =
  /\bpraeit|\bpraejus|\banksciau\b|\bbuvus|\bbaigt|\buzbaigt|\bpast\b|\bfinished\b|\bcompleted\b|\bended\b|\bearlier\b|\bprevious\b|прошл|раньше|завершен|законч|\bvergangen|\bfruher|\babgeschlossen|\bbeendet|\bafgerond|\bverleden\b|\beerder\b|\bafgelopen\b|zakonczon|\bprzeszl|\bwczesniej\b|\bminion/u;
const OWN_PAST_RX = {
  sv: /\btidigare\b|\bavslutad|\bforflut/u,
  da: /\btidligere\b|\bafsluttede?\b|\bafsluttet\b/u,
} as const;
/** A verb in the past tense: what is asked about is over. */
const PAST_TENSE_WORD_RX =
  /^(buvo|buvau|buvome|vyko|ivyko|dirbau|dirbo|dirbome|padareme|was|were|did|worked|happened|had|был|была|было|были|работал|работала|работали|проходил|проходили|war|waren|hatte|hatten|gearbeitet|lief|liefen|werkte|werkten|gewerkt|byl|byla|bylo|byly|pracowal\p{L}*)$/u;

/** Times a person says that the map has no choice for. */
const UNREAD_TIME_RX =
  /^(savait\p{L}*|weeks?|недел\p{L}*|wochen?|weken|tydzien|tygodni\p{L}*|vecka\p{L}*|veckor|rytoj|rytojaus|vakar|tomorrow|yesterday|завтра|вчера|morgen|gestern|gisteren|jutro|wczoraj|ketvir\p{L}*|quarter|квартал\p{L}*|quartal|kwartaal|kwartal\p{L}*|metai|metais|year|years|год|году|года|jahr|jaar|rok|roku)$/u;
const DETERMINER_RX = /^(kita|kitos|sia|sios|praeita|praejusia|next|this|last|следующ\p{L}*|эт\p{L}*|прошл\p{L}*|nachste\p{L}*|diese\p{L}*|letzte\p{L}*|volgende|deze|vorige|przyszl\p{L}*|tym|zeszl\p{L}*|nasta|denna|forra)$/u;

interface TimeReading {
  readonly time: WorldTime | null;
  readonly unread: string | null;
  /** A month was said as a month: by number, with its year, a time word or "month". */
  readonly monthPhrase: boolean;
}

function readTime(
  words: readonly Word[],
  folded: string,
  text: string,
  language: GatedLanguage | null,
  todayIso: string,
): TimeReading {
  const has = (rx: RegExp, own: Readonly<Record<GatedLanguage, RegExp>> | null = null) =>
    rx.test(folded) || (own !== null && ownMatch(language, own, folded));
  // A month the time layer does not offer is a time the map has no choice for.
  const month = (key: WorldMonth, said: string, phrase: boolean): TimeReading =>
    isOfferableWorldMonth(key, todayIso)
      ? { time: key, unread: null, monthPhrase: phrase }
      : { time: null, unread: said, monthPhrase: false };

  // A month written as numbers, alone or inside a date: "2027-03", "2027-03-15".
  const iso = /(?:^|[^\d-])(((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)(?![\d-])/u.exec(folded);
  if (iso) return month(monthKey(Number(iso[2]), Number(iso[3])), iso[1], true);

  const phase: WorldTime | null =
    has(NOW_RX, OWN_NOW_RX) || (NL_NOW_RX.test(folded) && NL_SENTENCE_RX.test(folded))
      ? "now"
      : has(PLANNED_RX, OWN_PLANNED_RX)
        ? "planned"
        : has(PAST_RX, OWN_PAST_RX)
          ? "past"
          : null;
  const direction: Direction =
    phase === "planned"
      ? "ahead"
      : phase === "past" || words.some((w) => PAST_TENSE_WORD_RX.test(w.folded))
        ? "back"
        : null;

  // A month by name, with its year when one stands beside it.
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const named = monthOf(w.folded, language);
    if (named === null) continue;
    const year = [words[i - 2], words[i - 1], words[i + 1], words[i + 2]].find((n) => n && YEAR_RX.test(n.folded));
    const noun = Boolean(words[i + 1] && MONTH_NOUN_RX.test(words[i + 1].folded));
    const led = i > 0 && TIME_LEAD.has(words[i - 1].folded);
    const cyrillic = /^\p{Script=Cyrillic}/u.test(w.folded);
    // A three-letter Latin word ("may", "mar", "jan") is a month only beside
    // a year or the word "month".
    if (/^[a-z]{1,3}$/u.test(w.folded) && !year && !noun) continue;
    // A person is not a month: "Мартина" has no month's ending, and "Марта"
    // written as a name stands after no time word.
    if (cyrillic && !RU_MONTH_ENDING_RX.test(w.folded)) continue;
    if (cyrillic && w.capital && !w.opening && !year && !noun && !led) continue;
    const phrase = Boolean(year) || noun || led;
    return year
      ? month(monthKey(Number(year.folded), named), `${w.raw} ${year.raw}`, phrase)
      : month(monthWithoutYear(todayIso, named, direction), w.raw, phrase);
  }

  if (saysNextMonth(text) || NEXT_MONTH_EXTRA_RX.test(folded)) {
    return { time: monthFromToday(todayIso, 1), unread: null, monthPhrase: true };
  }
  if (has(THIS_MONTH_RX, OWN_THIS_MONTH_RX)) return { time: monthFromToday(todayIso, 0), unread: null, monthPhrase: true };
  if (has(LAST_MONTH_RX, OWN_LAST_MONTH_RX)) return { time: monthFromToday(todayIso, -1), unread: null, monthPhrase: true };

  // A time the map cannot be set to is said back, and no phase is read past it
  // ("next week" is not "planned", "last year" is not "past").
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const bareYear = YEAR_RX.test(w.folded);
    if (!bareYear && !UNREAD_TIME_RX.test(w.folded)) continue;
    const before = words[i - 1];
    return {
      time: null,
      unread: before && !bareYear && DETERMINER_RX.test(before.folded) ? `${before.raw} ${w.raw}` : w.raw,
      monthPhrase: false,
    };
  }

  return { time: phase, unread: null, monthPhrase: false };
}

// ── The reading ─────────────────────────────────────────────────────────────

interface Reading extends MapRequest {
  readonly placed: boolean;
  readonly monthPhrase: boolean;
}

function read(text: string, todayIso: string): Reading {
  const sentence = (text ?? "").trim();
  if (sentence === "") return { ...NOTHING, placed: false, monthPhrase: false };
  const language = gatedLanguage(sentence);
  const folded = foldText(sentence);
  const words = wordsOf(sentence);

  const layer = readLayer(folded, language);
  const time = readTime(words, folded, sentence, language, todayIso);
  // A word already read as the layer or the time is never a place left unread.
  const isOtherWord = (w: Word) =>
    readLayer(w.folded, language) !== null ||
    PROJECT_RX.test(w.folded) ||
    PEOPLE_RX.test(w.folded) ||
    readTime([w], w.folded, w.raw, language, todayIso).time !== null ||
    UNREAD_TIME_RX.test(w.folded) ||
    MONTH_NOUN_RX.test(w.folded) ||
    DETERMINER_RX.test(w.folded);
  const namesMapOrLayer = layer !== null || words.some((w) => MAP_WORD_RX.test(w.folded));
  const place = readPlace(words, folded, language, namesMapOrLayer, isOtherWord);
  return {
    layer,
    place: place.place,
    placeName: place.placeName,
    time: time.time,
    unreadPlace: place.unread,
    unreadTime: time.unread,
    placed: place.place !== null && place.placed,
    monthPhrase: time.monthPhrase,
  };
}

/**
 * Read what a sentence asks the map to show. `todayIso` is the person's own
 * calendar day (`YYYY-MM-DD`): "next month" and a month named without its year
 * are counted from it.
 */
export function readMapRequest(text: string, todayIso: string): MapRequest {
  const { layer, place, placeName, time, unreadPlace, unreadTime } = read(text, todayIso);
  return { layer, place, placeName, time, unreadPlace, unreadTime };
}

/** Any fixed day: whether a place or a month is SAID never depends on today. */
const PRESENCE_ANCHOR = "2026-01-01";

/**
 * What a sentence says about WHERE and WHEN, for the router's question about a
 * list of projects. Stricter than the reading above, because here the map
 * would take a sentence from the list it asked for:
 *   - `place`: one place the map can frame, standing where a sentence puts a
 *     place (after a place word, or in the Lithuanian locative) — never a
 *     bare name, which is as often a person or an owner;
 *   - `month`: a month said as a month (a number, a year beside it, a time
 *     word before it, the word "month" after it) — never a bare month word.
 */
export function mapPlaceAndMonthSaid(text: string): { readonly place: boolean; readonly month: boolean } {
  const reading = read(text, PRESENCE_ANCHOR);
  return { place: reading.placed, month: reading.monthPhrase };
}
