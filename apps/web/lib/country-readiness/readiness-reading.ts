/**
 * COUNTRY READINESS READING — the pure half (owner decision 2026-10-25,
 * registry row 10.11: integrate `country_readiness`, do not build a second
 * answer system).
 *
 * The matrix in this directory IS the answer. It is rendered first, in full,
 * with a source and a review date on every row, and it is complete without
 * anything in this file. What a model can add — and the matrix cannot — is a
 * reading: one scope's rows explained back in plain language, in the order
 * that matters, as a suggestion. This module holds the two deterministic
 * walls around that reading:
 *
 *   1. WHAT LEAVES (`buildCountryReadingPayload`). Only matrix rows: key,
 *      level, risk, provenance grade, source title and the statement the
 *      reader already sees. Never a person, a document, a user id or text a
 *      human typed. A country without researched content produces NO payload
 *      — the honest absence the page already shows, never a neighbour's rows.
 *
 *   2. WHAT IS SHOWN (`acceptCountryReading`) — STRICT MODE (decision 0035).
 *      Only per-row steps are shown; the model's free-text summary and
 *      limitations are never shown (free-form AI interpretation is not
 *      shown at all). Every step and every evidence ref must name a row that
 *      was actually sent, and every step must be a close restatement of
 *      exactly that one row (`stepMatchesRow`):
 *        - content overlap both ways: at least STEP_ROW_COVERAGE of the row's
 *          content stems are in the step, and at least STEP_ROW_PRECISION of
 *          the step's content stems are in the row;
 *        - identical polarity and order markers: the negation, temporal-order
 *          and modality markers in the step equal those in the row (none
 *          added, none dropped), so "after" for "before", "without filing",
 *          or "may" for "must" fail;
 *        - no obligation, deadline or sanction word the row does not use;
 *        - no number the row does not hold (`introducesNumbers`).
 *      The source a step displays is resolved FROM THE MATRIX, never from
 *      model text, and the "needs a legal check" flag is the matrix's own
 *      (the model may add it, never remove it). Any violation voids the WHOLE
 *      reading, and the matrix is shown alone: showing "most of it" would
 *      hide which part was wrong.
 *
 *      Known limit: a paraphrase that keeps the row's words and markers but
 *      still changes its meaning is possible, if unlikely; the AI label, the
 *      attribution and each step's source link stay on screen for that.
 *
 * Pure. No IO, no env, no AI import — the server action owns the call.
 */
import type {
  ReadinessConfidence,
  ReadinessRequirement,
  ReadinessScope,
} from "./types";
import { getCountryReadinessOrNull } from "./index";
import { foldText } from "@/lib/structuring/normalize";

/** One matrix row as it travels. Field names are the agent's input schema. */
export interface CountryReadingRecord {
  readonly ref: string;
  readonly level: ReadinessRequirement["level"];
  readonly risk: ReadinessRequirement["riskLevel"];
  readonly grade: ReadinessConfidence;
  readonly source: string;
  readonly statement: string;
}

export interface CountryReadingPayload {
  readonly country: string;
  readonly scope: ReadinessScope;
  readonly sourceRecords: readonly CountryReadingRecord[];
}

/**
 * The rows of one scope, as the agent receives them. `explain` returns the
 * localized statement for an explanation key — the same text the page shows.
 * Null when the country has no researched content or the scope has no rows.
 */
export function buildCountryReadingPayload(
  country: string,
  scope: ReadinessScope,
  explain: (explanationKey: string) => string,
): CountryReadingPayload | null {
  const readiness = getCountryReadinessOrNull(country.toUpperCase());
  if (!readiness) return null;
  const seen = new Set<string>();
  const sourceRecords: CountryReadingRecord[] = [];
  for (const r of readiness.requirements) {
    if (r.scope !== scope || seen.has(r.key)) continue;
    seen.add(r.key);
    sourceRecords.push({
      ref: r.key,
      level: r.level,
      risk: r.riskLevel,
      grade: r.confidence,
      source: r.sourceTitle,
      statement: explain(r.explanationKey),
    });
  }
  if (sourceRecords.length === 0) return null;
  return { country: readiness.country, scope, sourceRecords };
}

/** A step as the surface renders it: model text + matrix-resolved source. */
export interface CountryReadingStep {
  readonly ref: string;
  readonly text: string;
  readonly sourceTitle: string;
  readonly sourceUrl: string;
  /** The MATRIX's grade for this row, not the model's opinion of it. */
  readonly needsLegalCheck: boolean;
}

/** What the surface may show: per-row steps only. The model's summary and
 *  limitations are free-form interpretation and never leave this module. */
export interface CountryReading {
  readonly steps: readonly CountryReadingStep[];
  /** True when the model says so OR any row sent is graded needs_legal_review. */
  readonly needsLegalCheck: boolean;
}

export type CountryReadingVerdict =
  | { readonly ok: true; readonly reading: CountryReading }
  | { readonly ok: false; readonly reason: "unsourced" | "malformed" };

interface ReadingEnvelope {
  readonly evidence_refs?: readonly { readonly ref?: unknown }[];
  readonly data?: {
    readonly steps?: readonly { readonly ref?: unknown; readonly step?: unknown }[];
    readonly needs_legal_review?: unknown;
  };
}

/**
 * Whole number tokens, leading zeros dropped. A digit group joined by
 * thousands separators is ONE token ("1,500" = "1 500" = "1.500" = "1500"),
 * never "1" and "500". Digits glued to a preceding letter are an identifier,
 * not a number ("A1", "a1_certificate", "H2"), and are not tokens at all, so
 * they neither ground nor make a claim.
 */
const NUMBER_TOKEN =
  /(?<![\p{L}\p{Nd}])\p{Nd}{1,3}(?:[,.\u00A0\u202F ]\p{Nd}{3})+(?!\p{Nd})|(?<![\p{L}\p{Nd}])\p{Nd}+/gu;

export function numberTokens(text: string): string[] {
  return (text.match(NUMBER_TOKEN) ?? []).map((t) =>
    t.replace(/[^\p{Nd}]/gu, "").replace(/^0+(?=\d)/, ""),
  );
}

/**
 * Removes list markers at line start: ONLY a 1–2 digit number followed by
 * ") ". "N. " is never a marker: it is an ordinal date in several languages
 * ("1. Mai", "5. janvārī") and stays a number to check.
 */
function stripListMarkers(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^(\s*)\d{1,2}\) +/, "$1"))
    .join("\n");
}

/**
 * True when `text` carries a number that `grounding` does not. Grounding is
 * the human-readable text of the cited row (statement and source title, never
 * a row key). "183 days", "2026-01-01" and "€1,500" must each appear there as
 * the same whole tokens. A leading "N) " list marker is not a claim; "N. " is
 * (an ordinal date). Numbers written out as words are not seen by this check.
 */
export function introducesNumbers(text: string, grounding: readonly string[]): boolean {
  const known = new Set(grounding.flatMap(numberTokens));
  return numberTokens(stripListMarkers(text)).some((d) => !known.has(d));
}

// ── Meaning check, strict (owner 2026-12-04; decision 0035) ──
// A step shown without a manager's review must restate its cited row. Four
// deterministic tests, across all 12 UI languages at once (the payload carries
// no locale; the statement and the step are in the same language):
//   1. content overlap both ways (coverage of the row, precision of the step);
//   2. identical negation, temporal-order and modality markers;
//   3. no obligation, deadline or sanction word the row does not use;
//   4. no number the row does not hold (`introducesNumbers`, in the caller).

/** Folded with the one shared `foldText` (lower case, diacritics removed) and
 *  apostrophes dropped, so "Frist"/"frist", "privalomas"/"privalomąs" and
 *  "обов'язок"/"обовязок" compare equal. */
function normalizeWords(text: string): string[] {
  return foldText(text).replace(/['’ʼ]/g, "").match(/\p{L}+/gu) ?? [];
}

/** Function words of the 12 UI languages: never a content term. */
const STOPWORDS = new Set(
  normalizeWords(
    [
      // en
      "the and for with from that this your you are was were will can may not have has into before after when then than they their them its also any all only each other such",
      // lt
      "ir ar kad su be iki nuo per prie apie del dėl jei jeigu kai tai tas ta jie jūs jus savo yra bus buvo gali tik kiti kita kitų arba bet",
      // lv
      "un vai ka par uz pie no ar bez līdz pēc kad tas tā šis šī jūs viņi savu ir būs bija var tikai arī",
      // et
      "ja või et kui see need on oli saab ka ainult enne pärast teie oma kõik",
      // de
      "der die das und oder mit für von vor nach bei aus ist sind wird werden kann können nicht ein eine einen dem den des zu im in auf als auch nur ihr ihre sie",
      // nl
      "de het een en of met voor van na bij uit is zijn wordt worden kan niet dat dit die u uw ook alleen",
      // da / no / sv
      "og eller med for fra til ved af av det den der som er var kan ikke en et de deres jeres også kun och att från till vid är som inte ett dem deras också bara",
      // pl
      "i lub oraz że z ze w we na do od po przed przy dla jest są był być może nie to ten ta te ich tylko także",
      // ru / uk
      "и или что с со в во на до от по перед при для это этот эта эти их только также не есть быть і або що з зі у в на до від по перед при для це цей ця ці їх тільки також не є бути",
    ].join(" "),
  ),
);

/** Content stems: words of 3+ letters that are not stopwords, cut to their
 *  first 5 letters so inflections of one word meet ("documents"/"document",
 *  "pranešimas"/"pranešimą"). */
function contentStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of normalizeWords(text)) {
    if (w.length < 3 || STOPWORDS.has(w)) continue;
    out.add(w.slice(0, 5));
  }
  return out;
}

/**
 * Obligation, deadline and sanction words, all 12 languages. `word*` matches
 * any word starting with `word`; a bare entry matches that word only.
 */
const OBLIGATION_TERMS: readonly string[] = [
  // en
  "must", "shall", "mandator*", "required", "obligat*", "oblige*", "deadline*", "within", "fine", "fines", "fined",
  "penalt*", "sanction*", "prohibit*", "forbid*", "illegal*", "liable", "latest",
  // lt
  "privalo", "privalom*", "privalai", "privalot*", "privaloma*", "terminas", "termino", "terminą", "bauda*", "baudos",
  "baudž*", "draudžiam*", "įpareig*", "sankc*", "vėliausiai",
  // lv
  "obligāt*", "termiņ*", "sods", "soda", "sodu", "naudassod*", "aizliegt*", "jāiesniedz", "jāpaziņo", "vēlākais",
  // et
  "peab", "peavad", "kohustu*", "tähtaeg*", "trahv*", "keelatud", "jooksul", "hiljemalt",
  // de
  "muss", "müssen", "pflicht*", "verpflicht*", "frist*", "innerhalb", "bußgeld*", "strafe*", "verboten", "spätestens",
  // nl
  "moet", "moeten", "verplicht*", "termijn*", "binnen", "boete*", "sanctie*", "verboden", "uiterlijk",
  // da / no / sv
  "skal", "skall", "ska", "måste", "pligt*", "plikt*", "forpligt*", "forplikt*", "skyldig*", "inden", "innen", "inom",
  "bøde*", "bøter", "böter", "forbudt", "förbjud*", "senest", "senast",
  // pl
  "musi*", "obowiąz*", "termin", "terminie", "terminu", "kara", "kary", "karę", "grzywn*", "zakaz*", "ciągu", "najpóźniej",
  // ru
  "должен", "должна", "должны", "обязан*", "обязатель*", "срок*", "штраф*", "запрещ*", "течение", "позднее",
  // uk
  "повинен", "повинні", "повинна", "зобовязан*", "обовязк*", "строк*", "термін*", "заборон*", "протягом", "пізніше",
];

const OBLIGATION_MATCHERS = OBLIGATION_TERMS.map((t) => {
  const prefix = t.endsWith("*");
  const [norm] = normalizeWords(prefix ? t.slice(0, -1) : t);
  return { norm: norm ?? "", prefix };
}).filter((m) => m.norm !== "");

function obligationTermsOf(words: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) {
    for (const m of OBLIGATION_MATCHERS) {
      if (m.prefix ? w.startsWith(m.norm) : w === m.norm) out.add(m.norm);
    }
  }
  return out;
}

/**
 * Polarity and order markers. Each folded word maps to one or more concepts;
 * a step's concept set must EQUAL its row's. Concepts, not raw words, so an
 * inflection or a synonym of the same language ("must"/"shall",
 * "privalo"/"privaloma") does not void a faithful step, while "before" →
 * "after", an added or dropped "not"/"without", or "must" → "may" does.
 * `word*` matches any word starting with `word`.
 */
const MARKERS: Readonly<Record<string, readonly string[]>> = {
  // ── negation ──
  NEG: [
    // en
    "not", "no", "without", "never", "none", "nor", "neither", "cannot", "cant", "dont", "doesnt", "didnt",
    "isnt", "arent", "wasnt", "werent", "wont", "mustnt", "shouldnt", "neednt", "unless",
    // lt
    "ne", "nėra", "nereik*", "negal*", "neprival*", "neturi*", "nebūtin*", "neleid*", "niekada", "be",
    // lv
    "nav", "nevar*", "nedrīkst*", "nevaja*", "neviens", "nekad", "bez",
    // et
    "ei", "ära", "mitte", "pole", "ilma", "kunagi",
    // de
    "nicht", "kein*", "ohne", "nie", "niemals",
    // nl
    "niet", "geen", "zonder", "nooit",
    // da / no / sv
    "ikke", "ingen", "inget", "uden", "uten", "utan", "aldrig", "aldri", "inte",
    // pl
    "nie", "bez", "nigdy", "żaden", "żadne*",
    // ru
    "не", "нет", "без", "никогда", "ни",
    // uk
    "не", "немає", "без", "ніколи", "ні",
  ],
  // ── temporal order ──
  BEFORE: [
    "before", "prior", "beforehand", "ahead", "advance",
    "prieš", "anksčiau", "iš anksto",
    "pirms", "iepriekš",
    "enne", "eelnevalt",
    "vor", "bevor", "vorher", "vorab",
    "voor", "voordat", "vooraf",
    // da/no "før" folds to "for" (the English word), so it is not listed;
    // "inden"/"innan"/"före" carry the Scandinavian "before".
    "inden", "innan", "före", "forud", "forhånd", "förhand",
    "przed", "wcześniej",
    "перед", "прежде", "заранее", "предварительн*",
    "перед", "заздалегідь", "попередньо",
  ],
  AFTER: [
    "after", "afterwards", "following", "later", "once",
    "po", "vėliau", "paskui",
    "pēc", "vēlāk",
    "pärast", "hiljem", "järel",
    "nach", "nachdem", "danach", "später",
    "na", "nadat", "daarna", "later",
    "efter", "etter", "senere", "senare",
    "później",
    "после", "позже", "потом",
    "після", "пізніше", "потім",
  ],
  UNTIL: [
    "until", "till", "by",
    "iki",
    "līdz",
    "kuni",
    "bis",
    "tot", "totdat",
    "indtil", "inntil", "tills", "tilldess",
    "dopóki", "aż",
    "до", "пока",
    "до", "поки",
  ],
  FROM: [
    "from", "since", "starting",
    "nuo",
    "no", "kopš", "sākot",
    "alates", "saadik",
    "ab", "seit", "von",
    "vanaf", "sinds", "van",
    "fra", "siden", "från", "sedan",
    "od", "począwszy",
    "от", "с", "со", "начиная",
    "від", "з", "зі", "починаючи",
  ],
  // ── modality ──
  MUST: [
    "must", "shall", "required", "requires", "require", "need", "needs", "needed", "necessary", "have to", "has to",
    "privalo", "privalai", "privalot*", "privalom*", "turi", "turite", "reikia", "reikės", "būtina", "būtinas", "būtini",
    "jā*", "obligāt*", "nepieciešam*", "vajag", "vajadzēs",
    "peab", "peate", "peavad", "tuleb", "vaja", "kohustuslik*",
    "muss", "müssen", "musst", "müsst", "pflicht*", "erforderlich", "notwendig", "nötig",
    "moet", "moeten", "verplicht*", "nodig", "vereist",
    "skal", "skall", "ska", "måste", "påkrævet", "påkrevd", "nødvendig*", "nödvändig*", "kræver", "krever", "kräver",
    "musi", "muszą", "musisz", "musicie", "należy", "trzeba", "wymagan*", "konieczn*", "obowiązkow*",
    "должен", "должна", "должны", "обязан*", "обязательн*", "нужно", "необходимо", "требуется",
    "повинен", "повинна", "повинні", "мусить", "зобовязан*", "обовязков*", "потрібно", "необхідно", "треба",
  ],
  MAY: [
    "may", "might", "allowed", "permitted", "optional",
    "leidžiama", "leista", "galima",
    "drīkst", "atļaut*",
    "võib", "võite", "tohib", "lubatud",
    "darf", "dürfen", "dürft", "erlaubt", "zulässig",
    "mag", "mogen", "toegestaan",
    "må", "får", "tilladt", "tillatt", "tillåt*",
    "wolno", "dozwolon*",
    "разрешен*", "разрешается", "вправе",
    "дозволен*", "дозволяється", "вправі",
  ],
  CAN: [
    "can", "could", "able", "cannot", "cant",
    "gali", "galite", "galės", "galima",
    "var", "varat", "varēs",
    "saab", "saate", "suudab",
    "kann", "können", "könnt",
    "kan", "kunnen", "kunt", "kunne", "kunna",
    "może", "mogą", "możesz", "można",
    "может", "могут", "можете", "можно",
    "може", "можуть", "можете", "можна",
  ],
};

type MarkerMatcher = { readonly norm: string; readonly prefix: boolean; readonly concept: string };

const MARKER_MATCHERS: readonly MarkerMatcher[] = Object.entries(MARKERS).flatMap(([concept, words]) =>
  words.flatMap((t) => {
    const prefix = t.endsWith("*");
    const parts = normalizeWords(prefix ? t.slice(0, -1) : t);
    // A two-word marker ("have to") is matched on its own as a phrase below.
    if (parts.length !== 1) return [];
    return [{ norm: parts[0], prefix, concept }];
  }),
);

const MARKER_PHRASES: readonly { readonly words: readonly string[]; readonly concept: string }[] =
  Object.entries(MARKERS).flatMap(([concept, words]) =>
    words
      .map((t) => normalizeWords(t))
      .filter((parts) => parts.length > 1)
      .map((parts) => ({ words: parts, concept })),
  );

/** The marker concepts `words` carry. The Lithuanian / Latvian `jā-` / `ne-`
 *  fused forms are listed explicitly (a bare prefix would catch ordinary
 *  words), and a word fused with "ne" that the other text uses without it is
 *  caught by `fusedNegationFlip`. */
function markerConcepts(words: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) {
    for (const m of MARKER_MATCHERS) {
      // A two-letter prefix ("jā-") needs a word of 4+ letters, so "ja" (et
      // "and") is not the Latvian debitive.
      const hit = m.prefix
        ? w.startsWith(m.norm) && (m.norm.length > 2 || w.length >= 4)
        : w === m.norm;
      if (hit) out.add(m.concept);
    }
  }
  for (const ph of MARKER_PHRASES) {
    for (let i = 0; i + ph.words.length <= words.length; i++) {
      if (ph.words.every((pw, j) => words[i + j] === pw)) out.add(ph.concept);
    }
  }
  return out;
}

/** A word negated by a fused "ne" prefix in one text and plain in the other
 *  ("reikia" / "nereikia", "var" / "nevar", "galima" / "negalima"). */
function fusedNegationFlip(a: readonly string[], b: readonly string[]): boolean {
  const as = new Set(a);
  const bs = new Set(b);
  const flips = (x: Set<string>, y: Set<string>) => {
    for (const w of x) {
      if (w.length > 4 && w.startsWith("ne") && !y.has(w) && y.has(w.slice(2))) return true;
    }
    return false;
  };
  return flips(as, bs) || flips(bs, as);
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** Share of the ROW's content stems that the step must contain. */
export const STEP_ROW_COVERAGE = 0.7;
/** Share of the STEP's content stems that must be in the row. */
export const STEP_ROW_PRECISION = 0.6;

/**
 * True when `step` is a close restatement of its ONE cited row. `statement`
 * is the row's statement (what the step restates); `sourceTitle` is the row's
 * source title, which a step may also name. The step must:
 *   - contain at least STEP_ROW_COVERAGE of the statement's content stems;
 *   - have at least STEP_ROW_PRECISION of its own content stems in the row
 *     (statement or source title);
 *   - carry exactly the statement's negation, temporal-order and modality
 *     markers (as concepts), with no fused "ne-" negation flipped;
 *   - use no obligation, deadline or sanction word the row does not use.
 */
export function stepMatchesRow(step: string, statement: string, sourceTitle = ""): boolean {
  const stepWords = normalizeWords(step);
  const statementWords = normalizeWords(statement);
  const rowWords = [...statementWords, ...normalizeWords(sourceTitle)];

  const rowObligations = obligationTermsOf(rowWords);
  for (const t of obligationTermsOf(stepWords)) {
    if (!rowObligations.has(t)) return false;
  }

  if (!sameSet(markerConcepts(stepWords), markerConcepts(statementWords))) return false;
  if (fusedNegationFlip(stepWords, statementWords)) return false;

  const stepStems = contentStems(step);
  const statementStems = contentStems(statement);
  const rowStems = contentStems(`${statement} ${sourceTitle}`);
  if (stepStems.size === 0 || statementStems.size === 0) return false;
  let covered = 0;
  for (const st of statementStems) if (stepStems.has(st)) covered++;
  let precise = 0;
  for (const st of stepStems) if (rowStems.has(st)) precise++;
  return (
    covered / statementStems.size >= STEP_ROW_COVERAGE &&
    precise / stepStems.size >= STEP_ROW_PRECISION
  );
}

/**
 * Accept a schema-valid envelope only if every citation names a row that was
 * sent. The run-core has already validated the SHAPE against the agent's
 * strict output schema; this checks the one thing a schema cannot — that the
 * refs are the refs of THIS payload.
 */
export function acceptCountryReading(
  envelope: unknown,
  payload: CountryReadingPayload,
): CountryReadingVerdict {
  const env = (envelope ?? {}) as ReadingEnvelope;
  const data = env.data;
  // The summary and limitations the schema asks for are free-form
  // interpretation: never read, never shown (strict mode, decision 0035).
  if (!data || !Array.isArray(data.steps) || data.steps.length === 0) {
    return { ok: false, reason: "malformed" };
  }

  const readiness = getCountryReadinessOrNull(payload.country);
  if (!readiness) return { ok: false, reason: "unsourced" };
  const rows = new Map<string, ReadinessRequirement>();
  for (const r of readiness.requirements) {
    if (r.scope === payload.scope && !rows.has(r.key)) rows.set(r.key, r);
  }
  const sent = new Set(payload.sourceRecords.map((s) => s.ref));
  const known = (ref: unknown): ref is string =>
    typeof ref === "string" && sent.has(ref) && rows.has(ref);

  const refs = Array.isArray(env.evidence_refs) ? env.evidence_refs : [];
  if (refs.length === 0 || !refs.every((e) => known(e?.ref))) {
    return { ok: false, reason: "unsourced" };
  }

  // What a row says in words: its source title and statement. The row KEY is
  // not evidence: "a1_certificate" holds no "1".
  const sentRows = new Map(payload.sourceRecords.map((r) => [r.ref, r] as const));

  const steps: CountryReadingStep[] = [];
  for (const s of data.steps) {
    if (!known(s?.ref) || typeof s.step !== "string" || s.step.trim() === "") {
      return { ok: false, reason: "unsourced" };
    }
    const sentRow = sentRows.get(s.ref)!;
    if (
      introducesNumbers(s.step, [sentRow.source, sentRow.statement]) ||
      !stepMatchesRow(s.step, sentRow.statement, sentRow.source)
    ) {
      return { ok: false, reason: "unsourced" };
    }
    const row = rows.get(s.ref)!;
    steps.push({
      ref: s.ref,
      text: s.step,
      sourceTitle: row.sourceTitle,
      sourceUrl: row.sourceUrl,
      needsLegalCheck: row.confidence === "needs_legal_review",
    });
  }

  const matrixSaysCheck = payload.sourceRecords.some(
    (s) => s.grade === "needs_legal_review",
  );
  return {
    ok: true,
    reading: {
      steps,
      needsLegalCheck: matrixSaysCheck || data.needs_legal_review === true,
    },
  };
}
