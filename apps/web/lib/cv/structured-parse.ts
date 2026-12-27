/**
 * Structured CV section parsing — the M2 wiring of the CV import flow
 * (Full CV System v1; lib/cv/types.ts declared the M2 contract).
 *
 * PURE + DETERMINISTIC (no IO, no server-only): regex/lexicon heuristics over
 * the already-extracted CV text (lib/cv/extract.ts). It PROPOSES section
 * entries — work history, education, languages, certificates, achievements,
 * salary expectation, availability hints — with an HONEST confidence tag.
 * Nothing here persists anything: every proposal goes through the per-item
 * human confirm in the review panel (PLATFORM_DOCTRINE §7.1 — extraction
 * suggests, the user disposes), and confirmed items are written by the server
 * actions in lib/profile/cv-section-import-actions.ts into their CANONICAL
 * tables. No value is ever invented: a language without a stated level keeps
 * `level: null` (the user must pick one); an hourly wage is NEVER converted
 * into a monthly expectation.
 */

import { spokenLanguageNamed } from "@/lib/worker/spoken-language-names";
import { WORKER_LANGUAGES } from "@/lib/worker/worker-languages-model";
import { periodEndIso, periodStartIso } from "./period-dates";

// ── Proposal shapes ──────────────────────────────────────────────────────────

export type CvProposalConfidence = "high" | "medium" | "low";

/** A period endpoint at the precision the CV actually stated — never more.
 *  A bare year keeps month/day null; "2021-03" keeps day null. Downstream
 *  persistence (lib/cv/period-dates.ts) expands to first/last day of the
 *  STATED unit, so the worker's real precision is preserved, not invented. */
export interface CvDatePart {
  year: number;
  month: number | null;
  day: number | null;
}

export interface CvWorkPeriodReading {
  startYear: number | null;
  endYear: number | null;
  /** Full-precision period endpoints (deterministic parser only — the AI
   *  enhancement path still proposes bare years and leaves these unset). */
  start?: CvDatePart | null;
  end?: CvDatePart | null;
  isCurrent: boolean;
}

export interface CvWorkHistoryProposal extends CvWorkPeriodReading {
  title: string;
  /** Contradictory dates for this role. One must be selected before confirmation. */
  periodAlternatives?: (CvWorkPeriodReading & { sourceLine: string; aiOrigin: boolean })[];
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvEducationProposal {
  institution: string;
  program: string | null;
  /** Best-guess registry slug (education_types seed set); 'other' when unsure. */
  educationTypeSlug: string;
  startYear: number | null;
  endYear: number | null;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvLanguageProposal {
  /** Canonical worker_languages code (ISO 639-1). */
  lang: string;
  /** CEFR level or 'native' when the text states one — otherwise null and the
   *  user must choose (no invented levels). */
  level: string | null;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvCertificateProposal {
  title: string;
  year: number | null;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvAchievementProposal {
  title: string;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvSalaryProposal {
  minEur: number | null;
  maxEur: number | null;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export type CvAvailabilityHintKey =
  | "willingToRelocate"
  | "hasTransport"
  | "nightShiftsOk"
  | "weekendShiftsOk";

export interface CvAvailabilityHint {
  key: CvAvailabilityHintKey;
  confidence: CvProposalConfidence;
  sourceLine: string;
}

export interface CvSectionProposals {
  workHistory: CvWorkHistoryProposal[];
  education: CvEducationProposal[];
  languages: CvLanguageProposal[];
  certificates: CvCertificateProposal[];
  achievements: CvAchievementProposal[];
  /** At most one — a CV states one expectation; conflicting lines lower it to
   *  the FIRST plausible monthly figure (honest: never averaged/merged). */
  salary: CvSalaryProposal | null;
  availability: CvAvailabilityHint[];
  /** The CV's own lines that became no proposal at all, for the person to place
   *  or discard, so nothing they wrote silently disappears. Never a contact
   *  line, a heading or a bare date. */
  unplaced: string[];
}

const MAX_PER_SECTION = 20;
const MAX_LINE = 300;

// ── Lexicons (lt / en / ru / de / nl / pl / sv / da — the active locale set) ──────

const YEAR = "(?:19|20)\\d{2}";
const MONTH = "(?:0[1-9]|1[0-2])";
const DAY = "(?:0[1-9]|[12]\\d|3[01])";
/** A period endpoint as CVs actually write it: "2021", "2021-03", "2021.03",
 *  "2021/03", "2021-03-15", month-first "03/2021" or day-first "15.03.2021".
 *  Only the YEAR is ever extracted as data (the proposal contract is
 *  year-granular) — but month/day parts must be RECOGNISED, otherwise
 *  "2021-03 - 2024-11" neither parses as a range nor strips cleanly, and the
 *  saved title keeps residue like "03 - -11 - …" while both years are
 *  silently lost. */
const MONTH_FIRST = `(?:(?:${DAY}\\s?[./-]\\s?)?${MONTH}\\s?[./-]\\s?)?`;
const MONTH_AFTER = `(?:\\s?[./-]\\s?${MONTH}(?:\\s?[./-]\\s?${DAY})?(?!\\d))?`;
/** One period endpoint, whole token (no inner captures — parsed by
 *  parseDateToken so the STATED precision survives into the proposal). */
const DATE_TOKEN = `${MONTH_FIRST}${YEAR}${MONTH_AFTER}`;
const RANGE_END =
  `(?:${DATE_TOKEN}` +
  "|dabar|šiuo metu|iki dabar|now|present|current|heute|heden|nuvarande|pågående|nuværende|igangværende|i dag|nu(?!\\p{L})|наст\\.?|настоящее время)";
const YEAR_RANGE_RE = new RegExp(
  `(${DATE_TOKEN})\\s*(?:[–—-]|iki|to|until|bis|tot|till|til|по|до)\\s*(${RANGE_END})`,
  "iu",
);
/** Standalone date tokens left over once the range fragment is removed. */
const YEAR_MONTH_TOKEN_RE = new RegExp(
  `(?:\\b${DAY}\\s?[./-]\\s?)?(?:\\b${MONTH}\\s?[./-]\\s?)?\\b${YEAR}\\b${MONTH_AFTER}`,
  "g",
);
const CURRENT_RE =
  /dabar|šiuo metu|now|present|current|heute|heden|nuvarande|pågående|nuværende|igangværende|^i dag$|^nu$|наст|настоящее/i;

const COMPANY_MARKER_RE =
  /\b(UAB|MB|AB|VšĮ|IĮ|GmbH|B\.?V\.?|Sp\.\s*z\s*o\.?o\.?|Ltd\.?|SIA|OÜ|OOO|ООО|LLC|Inc\.?|ApS|A\/S)\b/;

const EDUCATION_RE =
  /universit|kolegij|college|hochschule|gimnazij|mokykl|school|schule|школ|университет|колледж|bakalaur|bachelor|magistr|master|мастер|магистр|doktor|doctor|доктор|profesin|vocational|berufsschule|akademij|academy|академ|institut|kursai|course|курс|opleiding|studij|rengimo cent|mokymo cent|training cent|technikum|liceum|лицей|техникум|училищ|szkoł|högskol|gymnasie|grundskol|yrkesutbild|komvux|folkeskole|grundskole|erhvervsskole|erhvervsuddannelse|erhvervsakademi|professionshøjskole|teknisk skole|handelsskole|kandidatuddannelse|svendeprøve/i;

const CERTIFICATE_RE =
  /sertifikat|certificate|certificaat|zertifikat|сертификат|pažymėjim|licencij|licentie|licen[cs]e|lizenz|лиценз|atestat|attest|удостоверен|certifikat|intyg|körkort|behörighetsbevis|kursusbevis|uddannelsesbevis|svendebrev|kørekort/i;

const ACHIEVEMENT_RE =
  /apdovanoj|award|auszeichnung|наград|laimėj|winner|prijs gewonnen|pasiekim|achievement|достижен|utmärkelse/i;

/** keyword → education_types slug (registry seed set). Order matters — the
 *  first match wins, so more specific degrees precede generic "school". */
const EDUCATION_TYPE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/doktor|doctor|phd|доктор/i, "doctorate"],
  [/magistr|master|kandidatuddannelse|kandidatgrad|\bcand\.|магистр/i, "university_master"],
  [/bakalaur|bachelor|kandidatexamen|бакалавр/i, "university_bachelor"],
  [/universit|университет/i, "university_bachelor"],
  // Before "college": "Yrkeshögskolan" contains "högskol" but is vocational.
  [/yrkeshögskol/i, "vocational"],
  [/erhvervsskole|erhvervsuddannelse|teknisk skole|svendeprøve/i, "vocational"],
  [/kolegij|college|hogeschool|högskol|professionshøjskole|erhvervsakademi|колледж/i, "college"],
  [/profesin|vocational|berufs|yrkesutbild|профессиональн|rengimo cent|technikum|техникум|училищ/i, "vocational"],
  [/gimnazij|vidurin|secondary|gymnasium|gymnasie|гимназ|средн/i, "secondary"],
  [/pradin|primary|grundschule|grundskol|folkeskole|начальн/i, "primary"],
  [/kursai|course|kurs|курс|training|mokym/i, "course_certificate"],
];

/** language-name lexicon → canonical worker_languages code. */
const LANGUAGE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/lietuvi|lithuanian|litauisch|litouws|литовск/i, "lt"],
  [/angl[ųuo]|english|englisch|engels|английск/i, "en"],
  [/rus[ųuo]|russian|russisch|русск/i, "ru"],
  [/vokie|german|deutsch|duits|немецк/i, "de"],
  [/oland|nyderland|dutch|nederlands|голландск|нидерланд/i, "nl"],
  [/lenk|polish|polski|польск/i, "pl"],
  [/latvi|latvian|латышск/i, "lv"],
  [/est[ųuo]|estonian|эстонск/i, "et"],
  [/norveg|norwegian|norsk|норвежск/i, "no"],
  [/šved|swedish|svenska|шведск/i, "sv"],
  [/dan[ųuo]|danish|dansk|датск/i, "da"],
];

/** The SWEDISH names of the same languages ("engelska", "svenska", "norska"
 *  and "danska" are already read above). Kept apart and read only AFTER the
 *  rules above, and only on a line that also states a level: several of them
 *  are words in other languages too — "Polska" is the country in every Polish
 *  address — so a Swedish needle must never change how another language's CV
 *  is read (review #3389 P2-1). */
const SV_LANGUAGE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/litauisk/i, "lt"],
  [/\bryska\b/i, "ru"],
  [/\btyska\b/i, "de"],
  [/nederländsk|holländsk/i, "nl"],
  [/\bpolska\b/i, "pl"],
  [/lettisk/i, "lv"],
  [/estnisk/i, "et"],
];
/** The DANISH names, on the same terms ("engelsk", "norsk" and "dansk" are
 *  read by the base rules, "litauisk" and "lettisk" by the Swedish ones). */
const DA_LANGUAGE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\brussisk\b/i, "ru"],
  [/\btysk\b/i, "de"],
  [/nederlandsk|hollandsk/i, "nl"],
  [/\bpolsk\b/i, "pl"],
  [/\bestisk\b/i, "et"],
  [/\bsvensk\b/i, "sv"],
];
const NORDIC_LANGUAGE_RULES: ReadonlyArray<[RegExp, string]> = [...SV_LANGUAGE_RULES, ...DA_LANGUAGE_RULES];
const ALL_LANGUAGE_RULES: ReadonlyArray<[RegExp, string]> = [...LANGUAGE_RULES, ...NORDIC_LANGUAGE_RULES];

/** Names this lexicon reads ONLY for one whole declared language field (never
 *  inside CV prose): a partner form may answer in French or Spanish. */
const DECLARED_LANGUAGE_EXTRA_RULES: ReadonlyArray<[RegExp, string]> = [
  [/ukrain|украин|україн/i, "uk"],
  [/anglais|ingl[eé]s|inglese/i, "en"],
];

/**
 * ONE declared language field ("English", "русский", "Turkish", "ru") → an
 * ISO 639-1 code, or null: first the exact CLDR name of any ISO 639-1 language,
 * then the lexicon the CV import reads. The exact name comes first because the
 * lexicon reads parts of words: "белорусский" contains "русск" and is not
 * Russian. Only a LOWER-CASE two-letter value is read as a code (a form's "No"
 * is an answer, not Norwegian); the caller still checks it against what the
 * database admits (`WORKER_RECORDABLE_LANGUAGES`). A value that names no
 * language is null.
 */
export function declaredLanguageCode(value: string): string | null {
  const s = value.trim();
  if (/^[a-z]{2}$/.test(s)) return s;
  const named = spokenLanguageNamed(s);
  if (named) return named;
  for (const [re, code] of [...LANGUAGE_RULES, ...DECLARED_LANGUAGE_EXTRA_RULES]) {
    if (re.test(s)) return code;
  }
  return null;
}

const CEFR_RE = /\b([ABC][12])\b/;
const NATIVE_RE = /gimtoji|gimtąja|native|moedertaal|muttersprache|modersmål|родной/i;
const FLUENT_RE = /laisvai|fluent|fließend|vloeiend|flytande|flydende|свободно/i;

/** The languages the lexicon above reads (all but Ukrainian have a rule). */
const LEXICON_LANGUAGES: ReadonlySet<string> = new Set(WORKER_LANGUAGES.filter((c) => c !== "uk"));
/** Between two languages of a list: "Turkų B1, arabų A2", "Arabic and Farsi". */
const LANGUAGE_LIST_RE = /[,;/|•·]|\s(?:and|ir|und|en|och|og|i|и|та)\s/iu;
/** Between a language's name and what the line says of it: "Arabic: native". */
const LANGUAGE_NAME_END_RE = /[:()\t–—]|\s-\s/u;
/** Words that only say "language" or a level, beside the name itself. */
const LANGUAGE_FILLER_RE =
  /(?<![\p{L}\d])(?:kalb(?:a|os)|languages?|sprachen?|taal|talen|języki?|язык|языки|språk|sprog|мова|gimtoji|gimtąja|native|moedertaal|muttersprache|modersmål|родной|laisvai|fluent|fließend|vloeiend|flytande|flydende|свободно|[abc][12])(?![\p{L}\d])/giu;

/**
 * Every OTHER spoken language a CV line names (Turkish, Arabic, Ukrainian, …):
 * the languages the lexicon has no rule for. Only a WHOLE part of the line that
 * is exactly a language's name counts ("Turkų kalba – B1"), never a word inside
 * a sentence ("Turkish restaurant"). `rest` is the line without those parts, so
 * a lexicon rule cannot read a piece of the name ("белорусский" as Russian).
 */
function otherLanguagesIn(line: string): { found: { code: string; segment: string }[]; rest: string } {
  const found: { code: string; segment: string }[] = [];
  let rest = line;
  for (const segment of line.split(LANGUAGE_LIST_RE)) {
    for (const part of segment.split(LANGUAGE_NAME_END_RE)) {
      const name = part.replace(LANGUAGE_FILLER_RE, " ").replace(/^[\s\-*.]+|[\s\-*.]+$/gu, "");
      if (name.length < 3) continue;
      const code = spokenLanguageNamed(name);
      if (!code || LEXICON_LANGUAGES.has(code)) continue;
      found.push({ code, segment });
      rest = rest.replace(name, " ");
    }
  }
  return { found, rest };
}

const SALARY_LINE_RE =
  /atlyginim|alga|salary|wage|loon|gehalt|lön|\bløn|зарплат|lūkest|expectation|€|eur/i;
const SALARY_RANGE_RE =
  /(\d{3,5})\s*[–—-]\s*(\d{3,5})\s*(?:€|eur)/i;
const SALARY_SINGLE_RE = /(\d{3,5})\s*(?:€|eur)/i;
const HOURLY_RE = /val\.|\/\s*val|per hour|hourly|\/\s*h\b|stunde|в час|per uur|per timme|pr\. time|i timen|\/\s*tim\b/i;

const AVAILABILITY_RULES: ReadonlyArray<[RegExp, CvAvailabilityHintKey]> = [
  [
    /galiu persikelti|galiu išvykti|willing to relocate|umzugsbereit|bereid te verhuizen|kan flytta|beredd att flytta|kan flytte|villig til at flytte|готов.{0,4}переехать|galiu dirbti užsienyje/i,
    "willingToRelocate",
  ],
  [
    /nuosav\w* automobil|turiu automobil|own car|own vehicle|eigenes auto|eigen auto|egen bil|своя машина|собственный автомобиль/i,
    "hasTransport",
  ],
  [
    /naktin\w* pamain|night shift|nachtschicht|nachtdienst|nattskift|natarbejde|nathold|nattevagt|ночн\w* смен/i,
    "nightShiftsOk",
  ],
  [
    /savaitgal|weekend|wochenende|helgarbete|helgpass|\b(?:arbeta|jobba|på|under)\s+helger(?:na)?\b|выходны/i,
    "weekendShiftsOk",
  ],
];

/** The education_types slug of a course or training, as opposed to a school. */
export const TRAINING_TYPE_SLUG = "course_certificate";

/** Bare section-header lines ("Sertifikatai", "Education", …) are structure,
 *  not content — they must never become proposals themselves. */
const SECTION_HEADER_RE =
  /^(sertifikatai|sertifikatas|pažymėjimai|certificates?|zertifikate|certificaten|сертификаты|certyfikaty|išsilavinimas|education|ausbildung|opleiding|образование|wykształcenie|kalbos|languages|sprachen|talen|языки|języki|pasiekimai|achievements|erfolge|prestaties|достижения|osiągnięcia|apdovanojimai|awards|darbo patirtis|work (history|experience)|berufserfahrung|werkervaring|опыт работы|doświadczenie( zawodowe)?|mokymai|kursai|kvalifikacijos kėlimas|training|trainings|courses|weiterbildung|fortbildung|kurse|cursussen|trainingen|курсы|обучение|szkolenia|kursy|certifikat|utbildning|språk|meriter|arbetslivserfarenhet|arbetserfarenhet|yrkeserfarenhet|kurser|vidareutbildning|certifikater|beviser|uddannelser?|sprog|sprogkundskaber|erhvervserfaring|arbejdserfaring|joberfaring|efteruddannelse|resultater)\s*:?$/i;
const LANGUAGES_HEADER_RE = /^(kalbos|languages|sprachen|talen|языки|języki|språk|sprog|sprogkundskaber)\s*:?$/i;
const TRAINING_HEADER_RE =
  /^(mokymai|kursai|kvalifikacijos kėlimas|training|trainings|courses|weiterbildung|fortbildung|kurse|cursussen|trainingen|курсы|обучение|szkolenia|kursy|kurser|vidareutbildning|efteruddannelse)\s*:?$/i;
const WORK_HEADER_RE =
  /^(darbo patirtis|work (history|experience)|berufserfahrung|werkervaring|опыт работы|doświadczenie( zawodowe)?|arbetslivserfarenhet|arbetserfarenhet|yrkeserfarenhet|erhvervserfaring|arbejdserfaring|joberfaring)\s*:?$/i;
const EDUCATION_HEADER_RE =
  /^(išsilavinimas|education|ausbildung|opleiding|образование|wykształcenie|utbildning|uddannelser?)\s*:?$/i;

/** Month names, whole words only and only beside a year: "Kovalenko 2019" is
 *  not March. */
const MONTH_WORDS: ReadonlyArray<readonly [number, string]> = [
  [1, "sausis|sausio|saus|january|jan|januar|januari|styczeń|stycznia|sty|январь|января|янв"],
  [2, "vasaris|vasario|vas|february|feb|februar|februari|luty|lutego|lut|февраль|февраля|фев"],
  [3, "kovas|kovo|kov|march|mar|märz|mars|marts|maart|mrt|marzec|marca|март|марта|мар"],
  [4, "balandis|balandžio|bal|april|apr|kwiecień|kwietnia|kwi|апрель|апреля|апр"],
  [5, "gegužė|gegužės|geg|may|mai|mei|maj|maja|май|мая"],
  [6, "birželis|birželio|bir|june|jun|juni|czerwiec|czerwca|cze|июнь|июня|июн"],
  [7, "liepa|liepos|lie|july|jul|juli|lipiec|lipca|lip|июль|июля|июл"],
  [8, "rugpjūtis|rugpjūčio|rgp|august|aug|augusti|augustus|sierpień|sierpnia|sie|август|августа|авг"],
  [9, "rugsėjis|rugsėjo|rgs|september|sep|sept|wrzesień|września|wrz|сентябрь|сентября|сен"],
  [10, "spalis|spalio|spl|october|oct|okt|oktober|październik|października|paź|октябрь|октября|окт"],
  [11, "lapkritis|lapkričio|lap|november|nov|listopad|listopada|lis|ноябрь|ноября|ноя"],
  [12, "gruodis|gruodžio|grd|december|dec|dez|dezember|grudzień|grudnia|gru|декабрь|декабря|дек"],
];
const MONTH_NUMBER = new Map<string, number>(
  MONTH_WORDS.flatMap(([n, words]) => words.split("|").map((w) => [w, n] as const)),
);
const MONTH_ALT = [...MONTH_NUMBER.keys()].sort((a, b) => b.length - a.length).join("|");
const YEAR_MARK = "(?:\\s?(?:m|г|r)\\.?(?![\\p{L}]))?";
const MONTH_MARK = "(?:\\.|\\s?mėn\\.?)?";
const YEAR_THEN_MONTH_RE = new RegExp(
  `(?<![\\p{L}\\d])((?:19|20)\\d{2})${YEAR_MARK}\\s+(${MONTH_ALT})(?![\\p{L}])${MONTH_MARK}`,
  "giu",
);
const MONTH_THEN_YEAR_RE = new RegExp(
  `(?<![\\p{L}])(${MONTH_ALT})(?![\\p{L}])${MONTH_MARK}\\s+((?:19|20)\\d{2})(?!\\d)${YEAR_MARK}`,
  "giu",
);
const BULLET_RE = /^[•·▪●◦*–—-]\s/;
/** A phone number starts on its own: a run of digits glued to a letter is part
 *  of a name or a code ("UAB QASYNTHETICB42464955148", UF-3), not a contact.
 *  Read as a phone, such an employer line could not join its job title and
 *  period, so the job lost both. */
// No lookbehind: this file runs in the browser, and a browser without lookbehind (Safari
// before 16.4) would only get the shim's looser fallback (see lib/compat/regexp-lookbehind-shim).
const CONTACT_RE = /@|https?:|(?:^|[^\p{L}\d])\+?\d[\d\s()-]{6,}/u;
const MAX_UNPLACED = 40;

// ── Helpers ──────────────────────────────────────────────────────────────────

function clampLine(line: string): string {
  return line.length > MAX_LINE ? line.slice(0, MAX_LINE) : line;
}

/** Days in a calendar month (leap-aware); pure — no clock access. */
function daysInMonthOf(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parse one matched DATE_TOKEN at its STATED precision. Calendar-invalid
 *  input (e.g. "2021-02-30") is REJECTED (null) — never silently clamped. */
function parseDateToken(token: string): CvDatePart | null {
  const parts = token.replace(/\s+/g, "").split(/[./-]/).filter(Boolean);
  const isYear = (s: string) => /^(?:19|20)\d{2}$/.test(s);
  let year: number, month: number | null = null, day: number | null = null;
  if (parts.length === 1 && isYear(parts[0])) {
    year = Number.parseInt(parts[0], 10);
  } else if (parts.length === 2 && isYear(parts[0])) {
    year = Number.parseInt(parts[0], 10);
    month = Number.parseInt(parts[1], 10);
  } else if (parts.length === 2 && isYear(parts[1])) {
    month = Number.parseInt(parts[0], 10);
    year = Number.parseInt(parts[1], 10);
  } else if (parts.length === 3 && isYear(parts[0])) {
    year = Number.parseInt(parts[0], 10);
    month = Number.parseInt(parts[1], 10);
    day = Number.parseInt(parts[2], 10);
  } else if (parts.length === 3 && isYear(parts[2])) {
    day = Number.parseInt(parts[0], 10);
    month = Number.parseInt(parts[1], 10);
    year = Number.parseInt(parts[2], 10);
  } else {
    return null;
  }
  if (month !== null && (month < 1 || month > 12)) return null;
  if (day !== null) {
    if (month === null) return null;
    if (day < 1 || day > daysInMonthOf(year, month)) return null;
  }
  return { year, month, day };
}

/** One typed date at its stated precision; null when it is not a real date. */
export function parseCvDate(text: string): CvDatePart | null {
  return new RegExp(`^${DATE_TOKEN}$`).test(text.trim()) ? parseDateToken(text.trim()) : null;
}

function parseYearRange(line: string): {
  start: CvDatePart;
  end: CvDatePart | null;
  isCurrent: boolean;
} | null {
  const m = YEAR_RANGE_RE.exec(line);
  if (!m) {
    // single year — end-of-study / certificate style ("2018")
    return null;
  }
  const start = parseDateToken(m[1]);
  if (!start) return null;
  const isCurrent = CURRENT_RE.test(m[2]);
  const end = isCurrent ? null : parseDateToken(m[2]);
  if (!isCurrent && !end) return null;
  if (end) {
    // Reject only clearly reversed ranges: compare the end's latest possible
    // day against the start's earliest possible day at stated precision.
    const startLower = start.year * 10000 + (start.month ?? 1) * 100 + (start.day ?? 1);
    const endUpper = end.year * 10000 + (end.month ?? 12) * 100 + (end.day ?? 31);
    if (endUpper < startLower) return null;
  }
  return { start, end, isCurrent };
}

function firstYear(line: string): number | null {
  const m = new RegExp(`\\b(${YEAR})\\b`).exec(line);
  return m ? Number.parseInt(m[1], 10) : null;
}

/** Strip the recognised date-range fragment so titles stay clean. */
function stripDates(line: string): string {
  return line
    .replace(YEAR_RANGE_RE, " ")
    .replace(YEAR_MONTH_TOKEN_RE, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;·—–-]+|[\s,;·—–-]+$/g, "")
    .trim();
}

function educationTypeSlugFor(line: string): string {
  for (const [re, slug] of EDUCATION_TYPE_RULES) {
    if (re.test(line)) return slug;
  }
  return "other";
}

function languageLevelFor(line: string): {
  level: string | null;
  confidence: CvProposalConfidence;
} {
  const cefr = CEFR_RE.exec(line);
  if (cefr) return { level: cefr[1], confidence: "high" };
  if (NATIVE_RE.test(line)) return { level: "native", confidence: "high" };
  // "fluent" is a real statement but not a CEFR fact — propose C1 with LOW
  // confidence so the user sees it needs their judgement.
  if (FLUENT_RE.test(line)) return { level: "C1", confidence: "low" };
  return { level: null, confidence: "medium" };
}

/** The part of a list line that belongs to the language `re` matches: the
 *  comma/semicolon/slash/pipe segment that names it, when the line names more
 *  than one language (`otherLanguages` of them outside the lexicon). Otherwise
 *  the whole line. `rules` is the lexicon that
 *  counts as "naming a language" — the base rules for a base match, base plus
 *  Swedish for a Swedish match (so a base reading never depends on Swedish). */
function languageSegment(
  line: string,
  re: RegExp,
  rules: ReadonlyArray<[RegExp, string]> = LANGUAGE_RULES,
  otherLanguages = 0,
): string {
  const named = rules.filter(([r]) => r.test(line)).length + otherLanguages;
  if (named < 2) return line;
  return line.split(/[,;/|]/).find((seg) => re.test(seg)) ?? line;
}

/** "2019 m. kovas" / "March 2019" as the numeric form the range grammar reads. */
function numericMonthDates(line: string): string {
  const num = (w: string) => String(MONTH_NUMBER.get(w.toLowerCase()) ?? 0).padStart(2, "0");
  return line
    .replace(YEAR_THEN_MONTH_RE, (_, y: string, m: string) => `${y}-${num(m)}`)
    .replace(MONTH_THEN_YEAR_RE, (_, m: string, y: string) => `${num(m)}/${y}`);
}

/** "training" reads like "education" and saves through the same records; it
 *  only fixes the type, so a course never reads as a school. */
type CvSection = "work" | "education" | "training" | "other" | null;

interface CvLine {
  /** Text the classifier reads; a stacked entry is its lines joined. */
  text: string;
  /** What the person's CV says, for the review ("title / employer / dates"). */
  source: string;
  section: CvSection;
  /** Joined from several lines: a reading of the layout, never high confidence. */
  stacked: boolean;
  isHeader: boolean;
  /** Under a "Languages" heading. */
  inLanguages: boolean;
}

function isLearningSection(section: CvSection): boolean {
  return section === "education" || section === "training";
}

/** A line that states an entry's period and nothing of its own: "03/2019 –
 *  12/2023", or under an education heading a lone year or "Program, 2016". */
function isPeriodLine(l: CvLine): boolean {
  if (l.isHeader) return false;
  if (isLearningSection(l.section) && /^(?:19|20)\d{2}$/.test(l.text)) return true;
  // "Program, 2016" under a school. Under a training heading it is a whole entry.
  if (l.section === "education" && !EDUCATION_RE.test(l.text) && /\s(?:19|20)\d{2}$/.test(l.text)) return true;
  return parseYearRange(l.text) !== null && stripDates(l.text).replace(/[^\p{L}]/gu, "").length === 0;
}

/** Could this line be the title or the employer of an entry? Not a duty bullet,
 *  a sentence, a contact line, or a line with its own period. */
function isEntryLine(l: CvLine): boolean {
  return (
    !l.isHeader &&
    !isPeriodLine(l) &&
    !BULLET_RE.test(l.text) &&
    l.text.length <= 90 &&
    !/[.!?]$/.test(l.text) &&
    !CONTACT_RE.test(l.text) &&
    parseYearRange(l.text) === null
  );
}

/**
 * PDF CVs usually stack an entry: title / employer / period, in any order, and
 * the classifier below reads ONE line at a time. This joins each period line
 * with the entry lines that belong to it, into the one-line form the classifier
 * already understands, so there is one parser and one set of rules.
 *
 * Lines before a period belong to it; a CV that opens each entry with the
 * period has them after it. One line after is also taken when it names an
 * employer (title / period / employer). Outside a known section, and under a
 * training heading (a course has a name, not an employer), only ONE line
 * is taken: a name or a headline above the first job is not part of that job.
 * Languages, certificates and the like are never grouped.
 */
function joinStackedEntries(input: readonly CvLine[]): CvLine[] {
  const used = new Set<number>();
  const joined = new Map<number, CvLine>();
  input.forEach((line, i) => {
    if (line.section === "other" || !isPeriodLine(line)) return;
    const reach = line.section === null || line.section === "training" ? 1 : 2;
    const before: number[] = [];
    for (let k = i - 1; k >= 0 && before.length < reach; k--) {
      if (used.has(k) || !isEntryLine(input[k]) || input[k].section !== line.section) break;
      before.unshift(k);
    }
    // A line with words of its own only completes the line before it.
    const hasWords = /\p{L}/u.test(line.text);
    const after: number[] = [];
    for (let k = i + 1; !hasWords && k < input.length && before.length + after.length < reach; k++) {
      if (!isEntryLine(input[k]) || input[k].section !== line.section) break;
      if (before.length > 0 && !COMPANY_MARKER_RE.test(input[k].text)) break;
      after.push(k);
    }
    const parts = [...before, ...after];
    if (parts.length === 0) return;
    // The school first: "Institution, program" is how education lines split.
    if (isLearningSection(line.section)) {
      parts.sort((a, b) => Number(EDUCATION_RE.test(input[b].text)) - Number(EDUCATION_RE.test(input[a].text)));
    }
    for (const k of parts) used.add(k);
    used.add(i);
    joined.set(i, {
      text: `${parts.map((k) => input[k].text).join(", ")}${/^\p{L}/u.test(line.text) ? ", " : " "}${line.text}`,
      source: [...before, i, ...after].map((k) => input[k].source).join(" / "),
      section: line.section,
      stacked: true,
      isHeader: false,
      inLanguages: false,
    });
  });
  return input.flatMap((line, i) => joined.get(i) ?? (used.has(i) ? [] : [line]));
}

function workPeriod(row: CvWorkPeriodReading) {
  const yearOnly = (year: number | null) => year === null ? null : { year, month: null, day: null };
  const startPart = row.start ?? yearOnly(row.startYear);
  const endPart = row.end ?? yearOnly(row.endYear);
  const start = periodStartIso(startPart);
  const end = periodEndIso(endPart);
  if ((startPart && !start) || (endPart && (!end || row.isCurrent))) return null;
  if (start && end && end < start) return null;
  return start || end ? { start, end } : null;
}

type WorkPeriod = ReturnType<typeof workPeriod>;

function separatePeriods(a: WorkPeriod, b: WorkPeriod): boolean {
  return Boolean(a && b && ((a.end && b.start && a.end < b.start) || (b.end && a.start && b.end < a.start)));
}

function workMention(row: CvWorkHistoryProposal) {
  return { row, title: row.title.trim().toLowerCase(), period: workPeriod(row) };
}
type WorkMention = ReturnType<typeof workMention>;

// More detail within the same stated year or month is compatible. Compare
// only dates the source actually states; an ongoing role has an explicit open end.
function competingDates(a: WorkMention, b: WorkMention): boolean {
  if (!a.period || !b.period || separatePeriods(a.period, b.period)) return false;
  function differs(part: "start" | "end") {
    const year = part === "start" ? "startYear" : "endYear";
    const left = a.row[part], right = b.row[part];
    const ly = left?.year ?? a.row[year], ry = right?.year ?? b.row[year];
    if (ly == null || ry == null) return false;
    return ly !== ry || (left?.month != null && right?.month != null &&
      (left.month !== right.month || (left.day != null && right.day != null && left.day !== right.day)));
  }
  return differs("start") || differs("end") ||
    (a.row.isCurrent && !!b.period.end) || (b.row.isCurrent && !!a.period.end);
}

function readingKey(row: CvWorkPeriodReading) {
  return JSON.stringify([row.start?.year ?? row.startYear, row.start?.month, row.start?.day,
    row.end?.year ?? row.endYear, row.end?.month, row.end?.day, row.isCurrent]);
}

function withCompetingDates(base: WorkMention, evidence: readonly WorkMention[], aiOrigin: boolean) {
  const alternatives = [...(base.row.periodAlternatives ?? [])];
  const seen = new Set([base.row, ...alternatives].map(readingKey));
  for (const { row } of evidence) {
    const key = readingKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    alternatives.push({
      startYear: row.startYear, endYear: row.endYear, start: row.start, end: row.end,
      isCurrent: row.isCurrent, sourceLine: row.sourceLine, aiOrigin,
    });
  }
  const readings = [base, ...alternatives.map((r) => workMention({ ...base.row, ...r }))];
  // A coarse first mention can agree with both finer readings while the two
  // finer ones disagree. No choice may depend on which source line came first.
  return readings.some((a, i) => readings.slice(i + 1).some((b) => competingDates(a, b)))
    ? { ...base.row, periodAlternatives: alternatives } : base.row;
}

function attachWorkEvidence(stints: readonly WorkMention[], evidence: readonly WorkMention[], aiOrigin: boolean) {
  const assigned = new Map<WorkMention, WorkMention[]>();
  for (const candidate of evidence) {
    if (!candidate.period) continue;
    // A broad mention covering two proven stints belongs to neither of them.
    const possible = stints.filter((s) => s.title === candidate.title && s.period &&
      !separatePeriods(s.period, candidate.period));
    if (possible.length !== 1) continue;
    const matched = possible[0];
    const group = assigned.get(matched);
    if (group) group.push(candidate);
    else assigned.set(matched, [candidate]);
  }
  return stints.map((s) => withCompetingDates(s, assigned.get(s) ?? [], aiOrigin));
}

/** Choose the largest set of provably separate stints for each title. Taking
 * the earliest stated end leaves room for later stints. At equal ends the
 * later start selects the narrower evidence. An unknown end sorts last. */
function distinctWorkHistory(mentions: WorkMention[], aiOrigin = false): CvWorkHistoryProposal[] {
  const groups = new Map<string, WorkMention[]>();
  for (const mention of mentions) {
    const group = groups.get(mention.title);
    if (group) group.push(mention);
    else groups.set(mention.title, [mention]);
  }

  const selected = new Map<WorkMention, CvWorkHistoryProposal>();
  for (const group of groups.values()) {
    const dated = group.filter((mention) => mention.period !== null);
    const byEnd = [...dated].sort((a, b) => {
      const aEnd = a.period?.end;
      const bEnd = b.period?.end;
      if (aEnd !== bEnd) {
        if (!aEnd) return 1;
        if (!bEnd) return -1;
        return aEnd.localeCompare(bEnd);
      }
      return (b.period?.start ?? "").localeCompare(a.period?.start ?? "");
    });
    const separate: WorkMention[] = [];
    for (const mention of byEnd) {
      const previous = separate.at(-1);
      if (!previous || separatePeriods(previous.period, mention.period)) separate.push(mention);
    }
    // When no second stint is proven, retain the first dated source (or the
    // first original wording if everything is undated), as before.
    const stints = separate.length < 2 ? [dated[0] ?? group[0]] : separate;
    const rows = attachWorkEvidence(stints, dated, aiOrigin);
    stints.forEach((s, i) => selected.set(s, rows[i]));
  }
  return mentions.flatMap((m) => selected.has(m) ? [selected.get(m)!] : []);
}

/** Preserve every deterministic row. If it could describe two separate AI
 * stints, attach neither set of dates to it. Offer each stint independently. */
export function mergeWorkHistoryForReview(
  originals: readonly CvWorkHistoryProposal[],
  suggestions: readonly CvWorkHistoryProposal[],
): CvWorkHistoryProposal[] {
  const parsed = originals.map(workMention);
  const proposed = suggestions.map(workMention);
  const additions = proposed.filter((candidate) => parsed.every((original) => {
    if (original.title !== candidate.title || separatePeriods(original.period, candidate.period)) return true;
    return proposed.some((other) =>
      other.title === candidate.title &&
      separatePeriods(candidate.period, other.period) &&
      !separatePeriods(original.period, other.period),
    );
  }));
  const added = new Set(additions);
  return [...attachWorkEvidence(parsed, proposed.filter((p) => !added.has(p)), true), ...distinctWorkHistory(additions, true)];
}

const educationText = (value: string | null) => (value ?? "").trim().toLowerCase();

function sameEducationStatement(a: CvEducationProposal, b: CvEducationProposal) {
  return educationText(a.institution) === educationText(b.institution) &&
    educationText(a.program) === educationText(b.program) && a.educationTypeSlug === b.educationTypeSlug &&
    a.startYear === b.startYear && a.endYear === b.endYear;
}

function distinctLearning(a: CvEducationProposal, b: CvEducationProposal): boolean {
  return educationText(a.institution) !== educationText(b.institution) ||
    (!!a.program && !!b.program && educationText(a.program) !== educationText(b.program)) ||
    (a.startYear !== null && b.startYear !== null && a.startYear !== b.startYear) ||
    (a.endYear !== null && b.endYear !== null && a.endYear !== b.endYear) ||
    (a.educationTypeSlug !== "other" && b.educationTypeSlug !== "other" && a.educationTypeSlug !== b.educationTypeSlug);
}

export function mergeEducationForReview(originals: readonly CvEducationProposal[], suggestions: readonly CvEducationProposal[]) {
  // A vague suggestion should not displace two separately stated programs.
  // Prefer evidence with more stated fields, then restore source order for review.
  const detail = (e: CvEducationProposal) => Number(!!e.program) + Number(e.startYear !== null) +
    Number(e.endYear !== null) + Number(e.educationTypeSlug !== "other");
  const distinct: CvEducationProposal[] = [];
  for (const candidate of [...suggestions].sort((a, b) => detail(b) - detail(a))) {
    if (distinct.every((e) => distinctLearning(e, candidate))) distinct.push(candidate);
  }
  const offered = new Set(distinct.filter((candidate) => originals.every((original) =>
    distinctLearning(original, candidate) ||
    (!sameEducationStatement(original, candidate) && distinct.some((other) =>
      distinctLearning(candidate, other) && !distinctLearning(original, other))))));
  return [...originals, ...suggestions.filter((candidate) => offered.delete(candidate))];
}

// ── Main parser ──────────────────────────────────────────────────────────────

export function parseCvSections(text: string): CvSectionProposals {
  const out: CvSectionProposals = {
    workHistory: [],
    education: [],
    languages: [],
    certificates: [],
    achievements: [],
    salary: null,
    availability: [],
    unplaced: [],
  };
  // NFC: pasted or extracted text can carry a letter decomposed ("e" + U+0307
  // for "ė"); the proposals keep it as the one composed letter the person typed.
  const raw = (text ?? "").normalize("NFC").trim();
  if (raw.length === 0) return out;

  let section: CvSection = null;
  let inLanguages = false;
  const lines = joinStackedEntries(
    raw
      .split(/\n+/)
      .map((l) => clampLine(l.trim()))
      .filter((l) => l.length >= 3)
      .slice(0, 400)
      .map((l): CvLine => {
        const isHeader = SECTION_HEADER_RE.test(l);
        if (isHeader) {
          inLanguages = LANGUAGES_HEADER_RE.test(l);
          section = WORK_HEADER_RE.test(l)
            ? "work"
            : EDUCATION_HEADER_RE.test(l)
              ? "education"
              : TRAINING_HEADER_RE.test(l)
                ? "training"
                : "other";
        }
        return { text: numericMonthDates(l), source: l, section, stacked: false, isHeader, inLanguages };
      }),
  );

  const seenLang = new Set<string>();
  const seenAvailability = new Set<CvAvailabilityHintKey>();
  const seenTitles = new Set<string>();

  for (const { text: line, source: sourceLine, section: inSection, stacked, isHeader, inLanguages: underLanguages } of lines) {
    if (isHeader) continue;
    // The heading the line sits under decides when the words alone cannot:
    // "UAB Mokyklų renovacija" under work experience is an employer.
    const isEducation =
      inSection === "training"
        ? line.replace(/[^\p{L}]/gu, "").length >= 3
        : inSection === "education"
        ? EDUCATION_RE.test(line) || stacked || parseYearRange(line) !== null
        : EDUCATION_RE.test(line) && !(inSection === "work" && COMPANY_MARKER_RE.test(line));
    const isCertificate = CERTIFICATE_RE.test(line);
    const isAchievement = ACHIEVEMENT_RE.test(line);
    const range = parseYearRange(line);

    // Languages — a line can carry several ("Anglų C1, rusų gimtoji").
    const others = otherLanguagesIn(line);
    for (const [re, code] of LANGUAGE_RULES) {
      if (!re.test(others.rest)) continue;
      if (seenLang.has(code)) continue;
      // Only treat as a language FACT when the line looks like a language
      // statement (has a level marker) or is short (a list line), otherwise
      // ordinary sentences mentioning a country/language would false-positive.
      // The level is read from THIS language's own part of the line: in
      // "Anglų B2, rusų gimtoji" Russian is native, not B2. A line naming one
      // language keeps the whole line ("Anglų kalba – B2").
      const { level, confidence } = languageLevelFor(languageSegment(line, re, LANGUAGE_RULES, others.found.length));
      if (level === null && line.length > 80) continue;
      seenLang.add(code);
      if (out.languages.length < MAX_PER_SECTION) {
        out.languages.push({ lang: code, level, confidence, sourceLine });
      }
    }
    // Swedish and Danish language names: after the base rules, and only with a stated
    // level on the line — never a bare "Polska" in an address.
    for (const [re, code] of NORDIC_LANGUAGE_RULES) {
      if (!re.test(line) || seenLang.has(code)) continue;
      const { level, confidence } = languageLevelFor(
        languageSegment(line, re, ALL_LANGUAGE_RULES, others.found.length),
      );
      if (level === null) continue;
      seenLang.add(code);
      if (out.languages.length < MAX_PER_SECTION) {
        out.languages.push({ lang: code, level, confidence, sourceLine });
      }
    }

    // Any other spoken language, named exactly: with a stated level, or in the
    // CV's own list of languages.
    for (const { code, segment } of others.found) {
      if (seenLang.has(code)) continue;
      const alone = others.found.length === 1 && !ALL_LANGUAGE_RULES.some(([re]) => re.test(others.rest));
      const { level, confidence } = languageLevelFor(alone ? line : segment);
      if (level === null && !underLanguages) continue;
      seenLang.add(code);
      if (out.languages.length < MAX_PER_SECTION) {
        out.languages.push({ lang: code, level, confidence, sourceLine });
      }
    }

    // Availability hints — positive statements only (never an invented "no").
    for (const [re, key] of AVAILABILITY_RULES) {
      if (!re.test(line) || seenAvailability.has(key)) continue;
      seenAvailability.add(key);
      out.availability.push({ key, confidence: "medium", sourceLine });
    }

    // Salary expectation — first plausible MONTHLY figure only. Hourly wages
    // are never converted (workers.salary_*_eur is a monthly expectation).
    if (out.salary === null && SALARY_LINE_RE.test(line) && !HOURLY_RE.test(line)) {
      const rangeM = SALARY_RANGE_RE.exec(line);
      const single = rangeM ? null : SALARY_SINGLE_RE.exec(line);
      const min = rangeM
        ? Number.parseInt(rangeM[1], 10)
        : single
          ? Number.parseInt(single[1], 10)
          : null;
      const max = rangeM ? Number.parseInt(rangeM[2], 10) : null;
      const plausible = (n: number | null) => n === null || (n >= 300 && n <= 30000);
      if (min !== null && plausible(min) && plausible(max) && (max === null || max >= min)) {
        out.salary = {
          minEur: min,
          maxEur: max,
          confidence: rangeM ? "high" : "medium",
          sourceLine,
        };
      }
    }

    if (isCertificate && out.certificates.length < MAX_PER_SECTION) {
      const title = stripDates(line).slice(0, 160);
      if (title.length >= 3 && !seenTitles.has(`c:${title.toLowerCase()}`)) {
        seenTitles.add(`c:${title.toLowerCase()}`);
        out.certificates.push({
          title,
          year: firstYear(line),
          confidence: "medium",
          sourceLine,
        });
      }
      continue; // a certificate line is not also a job/education line
    }

    if (isAchievement && out.achievements.length < MAX_PER_SECTION) {
      const title = stripDates(line).slice(0, 160);
      if (title.length >= 3 && !seenTitles.has(`a:${title.toLowerCase()}`)) {
        seenTitles.add(`a:${title.toLowerCase()}`);
        out.achievements.push({ title, confidence: "low", sourceLine });
      }
      continue;
    }

    if (isEducation) {
      if (out.education.length >= MAX_PER_SECTION) continue;
      const cleaned = stripDates(line);
      if (cleaned.length >= 3) {
        // "Institution, program" / "Institution — program" split when present.
        const parts = cleaned.split(/\s*[,—–]\s+/);
        const institution = (parts[0] ?? cleaned).slice(0, 200);
        const program =
          parts.length > 1 ? parts.slice(1).join(", ").slice(0, 200) || null : null;
        const proposal: CvEducationProposal = {
          institution,
          program,
          educationTypeSlug: inSection === "training" ? TRAINING_TYPE_SLUG : educationTypeSlugFor(line),
          startYear: range?.start.year ?? null,
          endYear: range?.end?.year ?? firstYear(line),
          confidence: range ? "medium" : "low",
          sourceLine,
        };
        if (!out.education.some((row) => sameEducationStatement(row, proposal))) out.education.push(proposal);
      }
      continue;
    }

    // Work history — a year range plus text, or a company-form marker.
    const hasCompany = COMPANY_MARKER_RE.test(line);
    if (range || hasCompany) {
      const title = stripDates(line).slice(0, 200);
      // Require some real words left after removing dates.
      if (title.replace(/[^\p{L}]/gu, "").length >= 3) {
        out.workHistory.push({
          title,
          startYear: range?.start.year ?? null,
          endYear: range?.end?.year ?? null,
          start: range?.start ?? null,
          end: range?.end ?? null,
          isCurrent: range?.isCurrent ?? false,
          confidence: range && hasCompany && !stacked ? "high" : range ? "medium" : "low",
          sourceLine,
        });
      }
    }
  }

  out.workHistory = distinctWorkHistory(out.workHistory.map(workMention)).slice(0, MAX_PER_SECTION);

  // Read AFTER the classifier, from what it used: no second set of rules.
  const placed = new Set<string>(
    [
      ...out.workHistory,
      ...out.education,
      ...out.languages,
      ...out.certificates,
      ...out.achievements,
      ...out.availability,
      ...(out.salary ? [out.salary] : []),
    ].map((p) => p.sourceLine),
  );
  for (const row of out.workHistory) {
    for (const alternative of row.periodAlternatives ?? []) placed.add(alternative.sourceLine);
  }
  const unplaced = new Set<string>();
  for (const { source, isHeader } of lines) {
    const line = source.replace(BULLET_RE, "").trim();
    if (isHeader || placed.has(source) || CONTACT_RE.test(line)) continue;
    if (line.replace(/[^\p{L}]/gu, "").length >= 3) unplaced.add(line.slice(0, 200));
  }
  out.unplaced = [...unplaced].slice(0, MAX_UNPLACED);

  return out;
}

/** True when the parser found nothing at all — the review panel renders its
 *  honest empty state instead of empty group headers. */
export function hasAnyProposal(p: CvSectionProposals): boolean {
  return (
    p.workHistory.length > 0 ||
    p.education.length > 0 ||
    p.languages.length > 0 ||
    p.certificates.length > 0 ||
    p.achievements.length > 0 ||
    p.salary !== null ||
    p.availability.length > 0 ||
    p.unplaced.length > 0
  );
}
