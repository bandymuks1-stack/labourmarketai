// Canonical locale set — BINDING per PLATFORM_DOCTRINE §2.4. Exactly 12:
// EN (source) + 9 launch markets + RU (worker language, DI-approved
// amendment 2026-06-12 — most workers on the first real sites operate in
// Russian; see doctrine §9 changelog). The 12 JSON files MUST exist in repo
// at all times (§2.4 file-presence requirement). §2.4 also REQUIRES new
// i18n keys to land in all 11 in the same PR, but measured 2026-08-30 that
// has NOT held in practice: the six unrouted catalogs (lv/et/da/no/sv/pl)
// are structurally truncated at 4,150 leaf strings vs 10,263 in the five
// active ones, and ~31-61% of the leaves they do hold are [EN] placeholders
// — canonical measurement in docs/LANGUAGE_MATRIX.md §2.1. The set itself
// never shrinks.
//
// UK (Ukrainian) joined the catalog set by owner decision 2026-12-01 ("full
// LabourMarket.ai platform language", doctrine §2.4 amendment): the catalog is
// built at full parity, legal texts included, but `uk` is NOT active until the
// translations are complete and verified (owner: "do not activate until the
// translations are finished and checked"). It is a worker language across
// markets, like RU, not a market of its own.
//
// market → locale code: Lithuania=lt, Latvia=lv, Estonia=et, Netherlands=nl,
// Germany=de, Denmark=da, Norway=no, Sweden=sv, Poland=pl. RU is a worker
// language across markets, not a market of its own.
export const locales = [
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
export type Locale = (typeof locales)[number];

// ── ACTIVE LOCALES (owner P0 override 2026-05-28; RU added 2026-06-12;
//    NL + DE activated 2026-07-11, non-landing launch repair Scope D) ──
// Owner-mandated subset: routing / build / static-params / UI selector
// only emit these codes. The other 4 JSON files stay in the repo per §2.4
// (file-presence) but no /lv/... /et/... etc. routes prerender, the
// URL ↔ locale resolver rejects non-active codes, and the language
// selector hides them. Promoting another code to active is a one-row add
// here (no schema, no migration), per §2.5 — PLUS full catalog parity
// first: NL and DE were activated only after their message catalogs (base
// + 6 taxonomy files) reached full parity with EN — zero `[EN]` markers,
// guarded by lib/guards/i18n-lt-en-parity.test.ts and the i18n-debt
// zero baselines. RU/NL/DE are AI-seeded full translations pending human
// review (§7.4). The selector shows plain language names (owner ruling
// 2026-09-22, see components/marketing/locale-switcher.tsx); the Tier 1 vs
// Tier 2 review state is tracked here and in docs/LANGUAGE_MATRIX.md.
// PL activated 2026-09-20 (owner approval, acquisition loop P0): the first
// Polish-language campaign for a Swedish welder job sent every Polish reader
// to /en because /pl was not routed. Same rule as NL/DE: activated only
// after the base catalog + 6 taxonomy files reached full parity with EN
// (AI-seeded, preview-tagged, pending §7.4 human review).
// SV activated by owner decision 2026-11-11 (option A): a large Swedish
// company tests production. Same rule: base catalog + 6 taxonomy files at
// full parity with LT, zero [EN] markers (AI-seeded, pending §7.4 review).
// DA activated under owner decision 21 (2026-11-30: "only fully translated and
// checked languages are activated"; function register FN-8.5). Same rule: base
// catalog + 6 taxonomy files at full parity, zero [EN] markers, then a language
// check of the most-read texts. Tier 2 like the others; the legal texts have not
// been reviewed by a Danish lawyer.
export const activeLocales = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const;
export type ActiveLocale = (typeof activeLocales)[number];

/** Region tags used for shared links and Open Graph. The router uses the short locale. */
export const regionalLocaleTags: Readonly<Record<ActiveLocale, string>> = {
  en: "en_GB",
  lt: "lt_LT",
  ru: "ru_RU",
  nl: "nl_NL",
  de: "de_DE",
  pl: "pl_PL",
  sv: "sv_SE",
  da: "da_DK",
};

export const defaultLocale: ActiveLocale = "lt";

/**
 * Is this a routed UI locale? The ONE membership test against `activeLocales`.
 *
 * Use it instead of a hand-written subset (`new Set(["en", "lt", "ru"])`,
 * `locale === "lt" || locale === "ru" ? … : "en"`): a hard-coded subset
 * silently serves English to every locale it forgot (NL, DE and PL readers
 * got English AI output for exactly that reason) and has to be found and
 * edited again each time a locale is activated. Guarded by
 * lib/guards/locale-subset-hardcode.test.ts. Pure.
 */
export function isActiveLocale(value: string | null | undefined): value is ActiveLocale {
  return typeof value === "string" && (activeLocales as readonly string[]).includes(value);
}

/**
 * Clamp a caller-supplied locale to the closed ACTIVE set, else the default.
 *
 * For any value that is about to be interpolated into a redirect or a link:
 * `redirect(\`/${locale}/…\`)` with a form-supplied `locale` of `/evil.com`
 * yields the protocol-relative `//evil.com/…`, which the browser follows off
 * the site. Every `String(formData.get("locale") ?? "lt")` is that hole; this
 * is the one closing move (agency bridge, 2026-09-24 — the remaining
 * occurrences are listed as residue, not swept). Pure.
 */
export function toActiveLocale(raw: string | null | undefined): ActiveLocale {
  const value = (raw ?? "").trim();
  return (activeLocales as readonly string[]).includes(value)
    ? (value as ActiveLocale)
    : defaultLocale;
}

// Tier 1 = human-verified for M1 (EN source + LT). RU is active but stays
// Tier 2 (AI-seeded full translation pending human review per doctrine
// §7.4) — the language selector tags it as preview until DI promotes it.
export const tier1Locales = ["en", "lt"] as const;

// ── COMMUNICATION LANGUAGES (owner decision RED-1, 2026-09-17) ──
// UI_LANGUAGE ≠ COMMUNICATION_LANGUAGE ≠ TRANSLATION_PROVIDER_CAPABILITY.
// A person may write a work message in a language the product PRESERVES and
// TRANSLATES even though no full `/xx` UI route exists yet. This set is the
// canonical "a message may be AUTHORED in this language" set: the UI `locales`
// PLUS communication-only languages. It is exactly what the `original_language`
// CHECK on conversation_messages / journal_entries / organization_evidence_
// records / candidate_skills admits (kept in lockstep by
// lib/guards/message-language-set.test.ts and the migration
// 20260917140000_widen_original_language_uk_ka.sql).
//
// INVARIANT: every UI locale is communication-valid, so `locales ⊆
// communicationLocales`. Adding a communication-only language here is a
// content-free change; it still needs the owner-gated CHECK widening to be
// applied before rows can carry it (see the migration above).
//
//   uk — Ukrainian: communication-only from 2026-09-17, a catalog locale
//        (in `locales`) since the owner decision of 2026-12-01
//   ka — Georgian  (LLM tier capable; DeepL has no Georgian)
export const communicationLocales = [...locales, "ka"] as const;
export type CommunicationLocale = (typeof communicationLocales)[number];

export function isCommunicationLocale(value: string): value is CommunicationLocale {
  return (communicationLocales as readonly string[]).includes(value);
}

// Every communication language named in ITSELF — the one label a person
// recognises regardless of which UI locale they are reading. Used by the
// message composer's "I am writing in" control and by the translation prompt
// (a target named in words, never only a code). Locale-independent by design,
// like the worker-languages and demand-form pickers.
export const communicationLanguageNames: Record<CommunicationLocale, string> = {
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
  ka: "ქართული",
};
