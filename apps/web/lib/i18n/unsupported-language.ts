import { activeLocales, isActiveLocale, locales, regionalLocaleTags, type Locale } from "./config";
import { NON_UI_TAXONOMY_LOCALES } from "./launch-language-scope";

/**
 * A LANGUAGE CODE IN THE URL THAT WE DO NOT ROUTE IS NOT A PAGE NAME.
 *
 * THE DEFECT
 * ---------------------------------------------------------------------------
 * `localePrefix: "always"` means every real page lives under `/{activeLocale}/`.
 * next-intl therefore treats a first segment it does not recognise as an
 * ordinary path and prefixes the default locale. Measured on production
 * 2026-09-09, redirects not followed:
 *
 *     /sv  →  307  →  /lt/sv
 *     /pl  →  307  →  /lt/pl
 *     /uk  →  307  →  /lt/uk
 *
 * `/sv` does not 404. It resolves, and it resolves into LITHUANIAN. A Swedish
 * reader who follows a Swedish-language acquisition post lands on a Lithuanian
 * page at a URL that reads like a mistake. That is worse than an English
 * landing page: English is a language they may not have, Lithuanian is one they
 * certainly do not, and the URL now contains their language code as evidence
 * that we thought about them and got it wrong anyway.
 *
 * Nothing could have told us. There is no broken link, no 404 and no failing
 * test — the route "works". It was found from outside, by the system that
 * writes the Swedish copy.
 *
 * WHY THE FIX IS A REDIRECT AND NOT A NEW LOCALE
 * ---------------------------------------------------------------------------
 * The obvious repair is to activate `/sv`. Measured against the catalogs on
 * this commit:
 *
 *     active (lt/en/ru/nl/de)   11,610 leaf strings   0 "[EN] " placeholders
 *     sv.json                    4,741 leaf strings   2,475 placeholders (52%)
 *     pl.json                    4,741 leaf strings   2,472 placeholders (52%)
 *     uk.json                    does not exist
 *
 * Activating `sv` today would ship a product missing 59% of its strings, half
 * of the remainder rendered in English inside a page claiming to be Swedish.
 * `config.ts` already forbids exactly this: a locale is promoted only after
 * full catalog parity, which is how NL and DE were activated. So the honest
 * destination for a Swedish reader today is the English product, and this file
 * is the smallest thing that gets them there.
 *
 * Activation stays a one-row change in `config.ts` when the catalog is real.
 * This file needs no edit when that happens — the list is DERIVED from the
 * active set, so promoting `sv` removes it from here automatically.
 *
 * WHY 307 AND NOT 308
 * ---------------------------------------------------------------------------
 * A permanent redirect is cached by browsers and search engines and outlives
 * the reason it was issued. `/sv → /en` is true only until the Swedish catalog
 * is finished, and the day it is, a 308 issued today would still be sending
 * Swedish readers to English out of a cache nobody can reach. The condition is
 * temporary, so the status code is temporary.
 *
 * WHY EVERY LANGUAGE FALLS BACK TO ENGLISH, INCLUDING UKRAINIAN
 * ---------------------------------------------------------------------------
 * The mechanically clever answer for `uk` is `ru` — an active locale, and the
 * nearest language by lexical distance. It is the wrong answer. A large number
 * of Ukrainian speakers actively reject being addressed in Russian, and a
 * product that redirects `/uk` to `/ru` has made a statement about its reader
 * that it did not intend and cannot take back. English is neutral, complete,
 * and nobody reads it as a claim about who they are.
 */

/** Languages we publish acquisition copy in but hold no UI catalog for.
 *
 * `ka` (Georgian) is the same case: a communication-only language (config.ts
 * communicationLocales) with no UI catalog, so `/ka` must not fall through to
 * `/lt/ka`.
 *
 * `uk` was listed here until the owner decision of 2026-12-01 made Ukrainian a
 * §2.4 catalog locale (`locales` in config.ts). It is still unrouted until it
 * is activated, so `/uk` keeps going to English through source (1) below —
 * never to Russian. Adding a code here is not a §2.4 catalog change and creates
 * no claim of language support anywhere in the product. */
export const ACQUISITION_ONLY_LANGUAGES = [
  "ka",
  // Workers and readers from everywhere (2026-11-06: /fr and /bn ended in a Lithuanian 404).
  "fr", "es", "it", "pt", "ro", "bg", "cs", "sk", "hu", "el", "hr", "sr", "sl", "tr", "ar", "hi", "bn", "ur", "ne", "vi", "id", "tl",
] as const;

/**
 * Catalog locales at full parity that the owner has NOT yet released for
 * activation, with the owner's condition. A complete catalog normally means
 * "activate it" (the guard in unsupported-language-destination.test.ts fails
 * on a complete, unrouted catalog). These are the recorded exceptions: the
 * translations exist, but they still await the review the owner named.
 * Activating one is a one-row change in config.ts plus removing it here.
 */
export const CATALOGS_AWAITING_OWNER_VERIFICATION: Readonly<Record<string, string>> = {
  uk:
    "Owner decision 2026-12-01: Ukrainian is a full platform language, but it is not " +
    "activated until the translations are complete and verified (legal texts: " +
    "professional legal review).",
};

/** Where a reader of an unrouted language is sent. */
export const UNSUPPORTED_LANGUAGE_FALLBACK = "en";

/**
 * Every language code that names a real language and is not routed.
 *
 * DERIVED, never hand-listed. Three sources, each already declared elsewhere:
 *
 *   1. UI-catalog locales that are not active (`lv et no uk` since
 *      Danish was activated).
 *   2. Taxonomy/recognition-only languages (`fi`) — we recognise Finnish text
 *      and ship Finnish taxonomy names, so `/fi` is unambiguously a language.
 *   3. Acquisition-only languages (`ka`, …).
 *
 * Because (1) is computed, promoting a locale in `config.ts` removes it from
 * this list in the same edit. A stale redirect for a locale that has since gone
 * live is impossible by construction.
 */
export const UNROUTED_LANGUAGE_CODES: readonly string[] = [
  ...locales.filter(
    (l) => !(activeLocales as readonly string[]).includes(l),
  ),
  ...NON_UI_TAXONOMY_LOCALES,
  ...ACQUISITION_ONLY_LANGUAGES,
];

/** Entry links may name the region or one of Norway's two written languages.
 * The product catalog uses one canonical code per market. */
const REGIONAL_ENTRY_LOCALES: ReadonlyMap<string, Locale> = new Map([
  ...activeLocales.map((locale) => [
    regionalLocaleTags[locale].replace("_", "-").toLowerCase(),
    locale,
  ] as const),
  ["nb", "no"], ["nn", "no"], ["no-no", "no"], ["nb-no", "no"], ["nn-no", "no"],
  ["et-ee", "et"], ["lv-lv", "lv"],
]);

/**
 * The path a regional or unrouted language URL should be sent to, or `null`
 * to leave the request alone.
 *
 * Only the FIRST segment is examined, against the known codes and aliases. This
 * is deliberately narrow: `/lt/sv-tools` and `/en/da` are ordinary pages inside
 * an active locale and must not be touched, and an unknown first segment that
 * is not a language (`/pricing`) keeps its existing behaviour — next-intl
 * prefixes the default locale and the app 404s it, which is correct for a page
 * that does not exist.
 */
export function unsupportedLanguageRedirectPath(
  pathname: string,
): string | null {
  const segments = pathname.split("/").filter((s) => s !== "");
  const first = segments[0]?.toLowerCase();
  if (first === undefined) return null;
  const canonical = REGIONAL_ENTRY_LOCALES.get(first);
  if (!canonical && !UNROUTED_LANGUAGE_CODES.includes(first)) return null;
  const destination = canonical && isActiveLocale(canonical) ? canonical : UNSUPPORTED_LANGUAGE_FALLBACK;
  return `/${[destination, ...segments.slice(1)].join("/")}`;
}
