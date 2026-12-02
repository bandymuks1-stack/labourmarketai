/**
 * Pure model for the worker's self-stated languages (DRAFT migration
 * 20260711250000, PR #720 — APPLIED, ledger `20260711203623`). No DB, no React —
 * extracted so the honesty rules are guard-testable in isolation.
 *
 * The two vocabularies mirror the SQL CHECK constraints EXACTLY:
 *   * lang — what the database admits (`WORKER_RECORDABLE_LANGUAGES`): the 12
 *     codes of `WORKER_LANGUAGES` today, ISO 639-1 (`SPOKEN_LANGUAGE_CODES`)
 *     once the owner applies the widening (owner decision 2026-12-02). Never
 *     the interface locales of `lib/i18n/config.ts`;
 *   * level — CEFR A1..C2 plus "native".
 *
 * Honesty invariants:
 *   * languages are stated by the worker themselves — nothing here may ever
 *     be rendered as checked/confirmed by the platform;
 *   * until the owner applies the draft migration, the table answers 42P01
 *     and the RPCs 42883/PGRST202 — all of which map to a "needs_migration"
 *     state so the UI explains itself instead of crashing or faking a list.
 */

/** Mirrors the CHECK on worker_languages.lang AS APPLIED (PR #720; 'uk' added
 *  by 20261019170000). It is also the language set an employer can REQUIRE in
 *  a structured demand (`demand_structured_v2_public`), which stays as it is.
 *  A worker's spoken languages widen to `SPOKEN_LANGUAGE_CODES` once
 *  `WORKER_SPOKEN_LANGUAGES_WIDENED` is on (see below). */
export const WORKER_LANGUAGES = [
  "en",
  "lt",
  "lv",
  "et",
  "nl",
  "de",
  "da",
  "no",
  "sv",
  "pl",
  "ru",
  "uk",
] as const;

/** One of the 12 languages the database admits today. */
export type BaseWorkerLanguageCode = (typeof WORKER_LANGUAGES)[number];

/**
 * THE LANGUAGES A PERSON SPEAKS (owner decision 2026-12-02): ISO 639-1, the
 * standard two-letter code set `worker_languages.lang` already stores, every
 * name read from the runtime's CLDR data (`displayLanguageName`), exactly as
 * the country model does for ISO 3166 (`lib/location/country-model.ts`).
 *
 * NOT the interface languages: `lib/i18n/config.ts` (`locales`,
 * `activeLocales`, `communicationLocales`) says which languages the PRODUCT
 * is written and routed in. A worker who speaks Turkish is not a Turkish UI,
 * and adding a UI locale never adds a spoken language — this list imports
 * nothing from i18n, and a guard keeps it so.
 */
export const SPOKEN_LANGUAGE_CODES = [
  "aa", "ab", "ae", "af", "ak", "am", "an", "ar", "as", "av", "ay", "az",
  "ba", "be", "bg", "bi", "bm", "bn", "bo", "br", "bs",
  "ca", "ce", "ch", "co", "cr", "cs", "cu", "cv", "cy",
  "da", "de", "dv", "dz",
  "ee", "el", "en", "eo", "es", "et", "eu",
  "fa", "ff", "fi", "fj", "fo", "fr", "fy",
  "ga", "gd", "gl", "gn", "gu", "gv",
  "ha", "he", "hi", "ho", "hr", "ht", "hu", "hy", "hz",
  "ia", "id", "ie", "ig", "ii", "ik", "io", "is", "it", "iu",
  "ja", "jv",
  "ka", "kg", "ki", "kj", "kk", "kl", "km", "kn", "ko", "kr", "ks", "ku", "kv", "kw", "ky",
  "la", "lb", "lg", "li", "ln", "lo", "lt", "lu", "lv",
  "mg", "mh", "mi", "mk", "ml", "mn", "mr", "ms", "mt", "my",
  "na", "nb", "nd", "ne", "ng", "nl", "nn", "no", "nr", "nv", "ny",
  "oc", "oj", "om", "or", "os",
  "pa", "pi", "pl", "ps", "pt",
  "qu",
  "rm", "rn", "ro", "ru", "rw",
  "sa", "sc", "sd", "se", "sg", "si", "sk", "sl", "sm", "sn", "so", "sq", "sr", "ss", "st", "su", "sv", "sw",
  "ta", "te", "tg", "th", "ti", "tk", "tl", "tn", "to", "tr", "ts", "tt", "tw", "ty",
  "ug", "uk", "ur", "uz",
  "ve", "vi", "vo",
  "wa", "wo",
  "xh",
  "yi", "yo",
  "za", "zh", "zu",
] as const;

/**
 * Whether the database admits every `SPOKEN_LANGUAGE_CODES` value yet (RED
 * migration `worker_spoken_languages_iso639_v1`: the `worker_languages.lang`
 * CHECK and `save_worker_language_v1`). OFF until the owner applies it: the
 * pickers, the CV import and the referral review keep the 12 the database
 * takes, and a declared Turkish line is recorded but not written (it is
 * offered again once this is on). Turned on by one line, after the apply; a
 * guard refuses `true` while the ledger does not list the migration.
 */
export const WORKER_SPOKEN_LANGUAGES_WIDENED = false;

/** A language a worker can record now. */
export type WorkerLanguageCode = string;

/** The languages a worker can record NOW — the one list every picker,
 *  parser and reader uses. */
export const WORKER_RECORDABLE_LANGUAGES: readonly string[] = WORKER_SPOKEN_LANGUAGES_WIDENED
  ? SPOKEN_LANGUAGE_CODES
  : WORKER_LANGUAGES;

/** Whether a code is an ISO 639-1 language (recordable now or not). */
export function isSpokenLanguage(value: string): boolean {
  return (SPOKEN_LANGUAGE_CODES as readonly string[]).includes(value);
}

/** Mirrors the draft CHECK on worker_languages.level (PR #720). */
export const WORKER_LANGUAGE_LEVELS = [
  "A1",
  "A2",
  "B1",
  "B2",
  "C1",
  "C2",
  "native",
] as const;

export type WorkerLanguageLevel = (typeof WORKER_LANGUAGE_LEVELS)[number];

/** Language display names in their own language — locale-independent by
 *  design (the standard picker convention, same as the demand form's
 *  LANGUAGE_NATIVE_NAMES), so no 11-locale key set is needed. */
export const WORKER_LANGUAGE_NATIVE_NAMES: Record<BaseWorkerLanguageCode, string> = {
  en: "English",
  lt: "Lietuvių",
  lv: "Latviešu",
  et: "Eesti",
  nl: "Nederlands",
  de: "Deutsch",
  da: "Dansk",
  no: "Norsk",
  sv: "Svenska",
  pl: "Polski",
  ru: "Русский",
  uk: "Українська",
};

/** A spoken language named in ITSELF ("Türkçe"), the picker convention of
 *  `WORKER_LANGUAGE_NATIVE_NAMES`, from CLDR for every other code; the code
 *  itself when the runtime has no name. */
export function workerLanguageName(code: string): string {
  const own = (WORKER_LANGUAGE_NATIVE_NAMES as Record<string, string>)[code];
  if (own) return own;
  try {
    const name = new Intl.DisplayNames([code, "en"], { type: "language", fallback: "none" }).of(code);
    return name ? name.charAt(0).toLocaleUpperCase(code) + name.slice(1) : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export function isWorkerLanguage(value: string): value is WorkerLanguageCode {
  return WORKER_RECORDABLE_LANGUAGES.includes(value);
}

export function isWorkerLanguageLevel(
  value: string,
): value is WorkerLanguageLevel {
  return (WORKER_LANGUAGE_LEVELS as readonly string[]).includes(value);
}

/** Raw form value → language code or null. Values the database does not
 *  admit yet (`WORKER_RECORDABLE_LANGUAGES`) are rejected to null, never
 *  coerced. */
export function parseWorkerLanguage(
  raw: string | null | undefined,
): WorkerLanguageCode | null {
  const s = (raw ?? "").trim();
  if (s === "") return null;
  return isWorkerLanguage(s) ? s : null;
}

/** Raw form value → level or null. Same closed-set rejection rule. */
export function parseWorkerLanguageLevel(
  raw: string | null | undefined,
): WorkerLanguageLevel | null {
  const s = (raw ?? "").trim();
  if (s === "") return null;
  return isWorkerLanguageLevel(s) ? s : null;
}

/** One saved language row as the UI sees it (self-stated facts only). */
export interface WorkerLanguageEntry {
  lang: WorkerLanguageCode;
  level: WorkerLanguageLevel;
}

/**
 * Map a Postgres/PostgREST error code to a result code — the same convention
 * as availability-prefs-model.classifyPrefsError:
 *   42883 = undefined_function, PGRST202 = function not in schema cache,
 *   42P01 = undefined_table, 42703 = undefined_column → draft not applied;
 *   42501 = the RPC's own not-authenticated signal;
 *   P0002 = no worker row for this profile.
 */
export function classifyLanguagesError(
  code: string | undefined,
): "needs_migration" | "unauthenticated" | "no_worker" | "error" {
  if (code && ["42883", "PGRST202", "42P01", "42703"].includes(code)) {
    return "needs_migration";
  }
  if (code === "42501") return "unauthenticated";
  if (code === "P0002") return "no_worker";
  return "error";
}
