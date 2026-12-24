import { looksDanish } from "./looks-danish";
import { looksSwedish } from "./looks-swedish";

/**
 * WHICH GATED LANGUAGE IS THIS SENTENCE? (pure)
 *
 * Swedish and Danish vocabulary counts only in a sentence that is Swedish or
 * Danish (see `looks-swedish.ts` / `looks-danish.ts` for why). Every reader
 * asks HERE, so a sentence is never read with both vocabularies and the next
 * gated language has one place to join.
 *
 * Danish is asked first: the two neighbours share words that `looksSwedish`
 * counts ("projektet", "på", "kandidater"), and `looksDanish` refuses every
 * sentence with a plainly Swedish word, never the other way round.
 *
 * `null` is every other language's sentence: read with the shared vocabulary
 * alone.
 */
export type GatedLanguage = "sv" | "da";

export function gatedLanguage(text: string | null | undefined): GatedLanguage | null {
  if (looksDanish(text)) return "da";
  if (looksSwedish(text)) return "sv";
  return null;
}

/** The language's own value, or the shared one for every other sentence. */
export function forLanguage<T>(language: GatedLanguage | null, shared: T, own: Readonly<Record<GatedLanguage, T>>): T {
  return language === null ? shared : own[language];
}

/** Does the language's OWN pattern match? Never, when no gated language is read. */
export function ownMatch(
  language: GatedLanguage | null,
  own: Readonly<Record<GatedLanguage, RegExp>>,
  text: string,
): boolean {
  return language !== null && own[language].test(text);
}
