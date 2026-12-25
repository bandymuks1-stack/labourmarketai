/**
 * THE NAMES OF THE LANGUAGES A PERSON SPEAKS (owner decision 2026-12-02):
 * every code of `SPOKEN_LANGUAGE_CODES`, named from the runtime's CLDR data in
 * the language of the reader, and found again from what a person typed or a
 * partner declared. The country list works the same way
 * (`lib/location/country-options.ts`). Nothing here reads the interface
 * locales. Pure: no IO, no React.
 *
 * BUILD LISTS ON THE SERVER. Browsers ship fewer language names than the
 * server (Chrome has none for about fifty of these codes, in any language), so
 * a list built in the browser would show bare codes and would not match the
 * server HTML. Pages pass the options down; the chat asks for them
 * (`spokenLanguageOptionsAction`).
 */

import { COUNTRY_NAME_LOCALES, countryNameKey } from "@/lib/location/country-model";
import { SPOKEN_LANGUAGE_CODES, WORKER_LANGUAGES, WORKER_RECORDABLE_LANGUAGES } from "./worker-languages-model";

/** CLDR reads "tw" as Akan, so Twi keeps its own name beside it; otherwise two
 *  rows of the list would read the same. */
const OWN_NAME_KEPT: Readonly<Record<string, string>> = { tw: "Twi" };

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** The CLDR name of a code in `locale`, or null when the runtime has none. */
function cldrName(code: string, locale: string): string | null {
  let names = displayNames.get(locale);
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames([locale], { type: "language", fallback: "none" });
    } catch {
      names = null;
    }
    displayNames.set(locale, names);
  }
  try {
    return names?.of(code) ?? null;
  } catch {
    return null;
  }
}

function capitalized(name: string, locale: string): string {
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

/** A spoken language named in the reader's language ("Turkų", "Turkish"); the
 *  code itself when the runtime has no name, never a guess. */
export function spokenLanguageName(code: string, locale: string): string {
  const name = cldrName(code, locale);
  if (!name) return code.toUpperCase();
  const own = OWN_NAME_KEPT[code];
  return own ? `${capitalized(name, locale)} (${own})` : capitalized(name, locale);
}

export interface SpokenLanguageOption {
  readonly value: string;
  /** In the reader's language. */
  readonly label: string;
  /** In the language itself ("Türkçe"), so it is found by that name too. */
  readonly ownName: string;
}

/** Every language a worker can record, named for `locale`: the ones an
 *  employer can require first, then all the others, each group in the reader's
 *  alphabet. An order, never a shorter list. */
export function spokenLanguageOptionsForLocale(locale: string): SpokenLanguageOption[] {
  const collator = new Intl.Collator(locale);
  const option = (code: string): SpokenLanguageOption => ({
    value: code,
    label: spokenLanguageName(code, locale),
    ownName: OWN_NAME_KEPT[code] ?? cldrName(code, code) ?? "",
  });
  const byLabel = (a: SpokenLanguageOption, b: SpokenLanguageOption) => collator.compare(a.label, b.label);
  const first: readonly string[] = WORKER_LANGUAGES;
  return [
    ...WORKER_RECORDABLE_LANGUAGES.filter((c) => first.includes(c)).map(option).sort(byLabel),
    ...WORKER_RECORDABLE_LANGUAGES.filter((c) => !first.includes(c)).map(option).sort(byLabel),
  ];
}

let nameIndex: Map<string, string> | null = null;

/** Each language's name in the product's name languages
 *  (`COUNTRY_NAME_LOCALES`) and in itself, folded the way country names are.
 *  A name two languages share names neither. */
function buildNameIndex(): Map<string, string> {
  const index = new Map<string, string>();
  const ambiguous = new Set<string>();
  const put = (name: string | null, code: string): void => {
    const key = name ? countryNameKey(name) : "";
    if (key === "") return;
    const seen = index.get(key);
    if (seen !== undefined && seen !== code) ambiguous.add(key);
    else index.set(key, code);
  };
  for (const code of SPOKEN_LANGUAGE_CODES) {
    const own = OWN_NAME_KEPT[code];
    if (own) {
      put(own, code);
      continue;
    }
    for (const locale of COUNTRY_NAME_LOCALES) put(cldrName(code, locale), code);
    put(cldrName(code, code), code);
  }
  for (const key of ambiguous) index.delete(key);
  return index;
}

/** The ONE spoken language these words are exactly the name of, in any of the
 *  name languages or its own; null when they name none. Never a substring. */
export function spokenLanguageNamed(words: string): string | null {
  const key = countryNameKey(words);
  if (key === "") return null;
  nameIndex ??= buildNameIndex();
  return nameIndex.get(key) ?? null;
}

/** What a typed search means exactly: a name in any language, or a code. */
function exactCode(query: string): string | null {
  const named = spokenLanguageNamed(query);
  if (named) return named;
  const code = query.trim().toLowerCase();
  return (SPOKEN_LANGUAGE_CODES as readonly string[]).includes(code) ? code : null;
}

/** The languages that answer what the person typed: the start of any word of
 *  the name shown or of the language's own name, and a complete name in any
 *  other language ("Turkish" on a Lithuanian screen). The one named exactly
 *  leads, because Enter takes the first row (as in `filterCountryOptions`). */
export function filterSpokenLanguageOptions<T extends { readonly value: string; readonly label: string }>(
  options: readonly T[],
  query: string,
): T[] {
  const q = countryNameKey(query);
  if (q === "") return [...options];
  const exact = exactCode(query);
  const starts = (name: string): boolean => {
    const folded = countryNameKey(name);
    return folded.startsWith(q) || folded.split(" ").some((word) => word.startsWith(q));
  };
  const matched = options.filter(
    (o) => o.value === exact || starts(o.label) || starts((o as { ownName?: string }).ownName ?? ""),
  );
  return exact ? matched.sort((a, b) => Number(b.value === exact) - Number(a.value === exact)) : matched;
}

/** The row whose name in some language the typed words are, so leaving the
 *  search keeps it. A bare code is taken only by Enter. */
export function exactSpokenLanguageOption<T extends { readonly value: string }>(
  options: readonly T[],
  query: string,
): T | null {
  const code = spokenLanguageNamed(query);
  return code ? (options.find((o) => o.value === code) ?? null) : null;
}
