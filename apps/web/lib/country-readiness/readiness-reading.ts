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
 *   2. WHAT IS SHOWN (`acceptCountryReading`). Every step and every evidence
 *      ref must name a row that was actually sent. One invented ref voids the
 *      whole reading: a paragraph that cites a requirement the matrix does not
 *      hold is exactly the unsourced country answer doctrine §7 forbids, and
 *      showing "most of it" would hide which part was made up. The source a
 *      step displays is resolved FROM THE MATRIX, never from model text, and
 *      the "needs a legal check" flag is the matrix's own (the model may add
 *      it, never remove it). A cited row is not enough on its own: a step may
 *      not bring a number (a date, a deadline, a count of days, an amount)
 *      that its cited row's statement or source title does not hold, nor
 *      the summary or a limitation one that no sent row holds
 *      (`introducesNumbers`). Nor may a step drift from its row's meaning: it
 *      must share the row's key content terms and may add no obligation,
 *      deadline or sanction word the row does not use (`stepMatchesRow`).
 *      Any violation voids the reading like an invented ref, and the matrix
 *      is shown alone.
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

export interface CountryReading {
  readonly summary: string;
  readonly steps: readonly CountryReadingStep[];
  /** True when the model says so OR any row sent is graded needs_legal_review. */
  readonly needsLegalCheck: boolean;
  readonly limitations: readonly string[];
}

export type CountryReadingVerdict =
  | { readonly ok: true; readonly reading: CountryReading }
  | { readonly ok: false; readonly reason: "unsourced" | "malformed" };

interface ReadingEnvelope {
  readonly evidence_refs?: readonly { readonly ref?: unknown }[];
  readonly data?: {
    readonly summary?: unknown;
    readonly steps?: readonly { readonly ref?: unknown; readonly step?: unknown }[];
    readonly needs_legal_review?: unknown;
    readonly limitations?: readonly unknown[];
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
 * Removes list markers at line start: a 1–2 digit number followed by ") " or
 * ". ". A ". " marker counts only when it is the expected list number (the
 * item's position, then +1 per numbered line), so an ordinal date such as
 * "5. Mai" stays a number to check; a 4-digit year ("2026. gada") is never a
 * marker.
 */
function stripListMarkers(text: string, position: number): string {
  let expected = position;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const m = /^(\s*)(\d{1,2})([.)]) +/.exec(line);
      if (!m) return line;
      const n = Number(m[2]);
      if (m[3] === ")" || n === expected) {
        expected = n + 1;
        return m[1] + line.slice(m[0].length);
      }
      return line;
    })
    .join("\n");
}

/**
 * True when `text` carries a number that `grounding` does not. Grounding is
 * the human-readable text of the cited rows (statement and source title, never
 * a row key). "183 days", "2026-01-01" and "€1,500" must each appear there as
 * the same whole tokens. A leading list marker is not a claim (`position` is
 * the item's 1-based place in its list). Numbers written out as words are not
 * seen by this check.
 */
export function introducesNumbers(
  text: string,
  grounding: readonly string[],
  position = 1,
): boolean {
  const known = new Set(grounding.flatMap(numberTokens));
  return numberTokens(stripListMarkers(text, position)).some((d) => !known.has(d));
}

// ── Meaning check (owner 2026-12-04, doctrine §7.2 waiver for this reading) ──
// A step shown without a manager's review must say what its cited row says.
// Two deterministic tests, across all 12 UI languages at once (the payload
// carries no locale; the statement and the step are in the same language):
//   1. the step shares the row's key content terms (stems after stopwords);
//   2. the step introduces no obligation, deadline or sanction word that the
//      row's statement and source title do not already use.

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

/** Share of the smaller content-stem set that the step and its row must have
 *  in common (at least one stem in any case). */
export const STEP_ROW_OVERLAP = 0.3;

/**
 * True when `step` reads as a restatement of its cited row: it shares the
 * row's key content terms, and every obligation, deadline or sanction word it
 * uses is already in the row's own text (`grounding`: statement and source
 * title). A step that fails either says something the row does not.
 */
export function stepMatchesRow(step: string, grounding: readonly string[]): boolean {
  const rowWords = grounding.flatMap(normalizeWords);
  const rowObligations = obligationTermsOf(rowWords);
  for (const t of obligationTermsOf(normalizeWords(step))) {
    if (!rowObligations.has(t)) return false;
  }
  const stepStems = contentStems(step);
  const rowStems = contentStems(grounding.join(" "));
  let shared = 0;
  for (const s of stepStems) if (rowStems.has(s)) shared++;
  const needed = Math.max(1, Math.ceil(STEP_ROW_OVERLAP * Math.min(stepStems.size, rowStems.size)));
  return shared >= needed;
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
  if (
    !data ||
    typeof data.summary !== "string" ||
    data.summary.trim() === "" ||
    !Array.isArray(data.steps) ||
    data.steps.length === 0 ||
    !Array.isArray(data.limitations) ||
    data.limitations.length === 0
  ) {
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
  const rowText = new Map(
    payload.sourceRecords.map((r) => [r.ref, [r.source, r.statement]] as const),
  );
  const allRowText = [...rowText.values()].flat();
  const limitations = data.limitations.filter(
    (l): l is string => typeof l === "string" && l.trim() !== "",
  );
  if (
    introducesNumbers(data.summary, allRowText) ||
    limitations.some((l, i) => introducesNumbers(l, allRowText, i + 1))
  ) {
    return { ok: false, reason: "unsourced" };
  }

  const steps: CountryReadingStep[] = [];
  for (const [i, s] of data.steps.entries()) {
    if (!known(s?.ref) || typeof s.step !== "string" || s.step.trim() === "") {
      return { ok: false, reason: "unsourced" };
    }
    if (
      introducesNumbers(s.step, rowText.get(s.ref) ?? [], i + 1) ||
      !stepMatchesRow(s.step, rowText.get(s.ref) ?? [])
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
      summary: data.summary,
      steps,
      needsLegalCheck: matrixSaysCheck || data.needs_legal_review === true,
      limitations,
    },
  };
}
