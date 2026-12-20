import type { PublicVacancyPreview } from "@/lib/vacancy-store/public-vacancy-preview";
import { utcDayKey } from "@/lib/time/display";
import { vacancyPayLabel } from "@/lib/vacancy-store/vacancy-pay-label";

/**
 * WHAT `<PublicVacancyCard>` PAINTS FROM A ROW — a pure projection beside
 * the card, with no React and no navigation in it, so the server-only
 * landing reader (`lib/market/live-market-landing.ts`) can ask "would these
 * two rows paint the same card?" without pulling the card's `Link` and its
 * client navigation into its module graph.
 *
 * The card paints an employment-form or working-time chip ONLY for the keys
 * of its two label tables, listed here as the rendered key sets. Any other
 * value — `unknown`, which is about half of production rows, or
 * `assignment` — paints no chip, exactly as `null` does, and so projects to
 * `null` here. The positions chip exists only above one. The date is the
 * UTC day the card prints (`formatUtcDate`, whose day key this is), never
 * the time. The heading is NOT here: it is the caller's `headingFallback`
 * (the profession in the reader's language) or the occupation, so a caller
 * that needs to compare headings compares what it passed.
 *
 * WHY THE KEY SETS ARE DECLARED HERE AND NOT EXPORTED BY THE CARD. The card
 * file is a waived product-gate surface bound to specific pull requests
 * (`.github/scripts/owner-waivers.mjs`, the /jobs record): a PR outside
 * that list which modifies it — even by one export — is rejected as
 * `pr-not-covered`. So the card exports nothing new and this module states
 * what it paints. The two are held together mechanically, not by memory:
 * `lib/guards/landing-open-jobs-band.test.ts` renders the real card over
 * every combination of the varying facts and proves two rows paint the
 * same markup exactly when they project the same facts, and it pins these
 * key sets to the card's own table keys read from its source. A label added
 * to the card without a key added here fails both.
 */

/** The keys of the card's `EMPLOYMENT_FORM` table — a chip exists for these. */
export const PUBLIC_VACANCY_CARD_EMPLOYMENT_FORMS: readonly string[] = [
  "permanent",
  "temporary",
  "seasonal",
];

/** The keys of the card's `WORKING_TIME` table — a chip exists for these. */
export const PUBLIC_VACANCY_CARD_WORKING_TIMES: readonly string[] = [
  "full_time",
  "part_time",
];

export type PublicVacancyCardFacts = {
  /** The pay chip's identity (currency + the amounts it prints), `null` when
   *  the card paints no pay chip. Locale-free: same row, same facts. */
  readonly pay: string | null;
  readonly employmentForm: string | null;
  readonly workingTime: string | null;
  readonly positions: number | null;
  readonly publishedDay: string | null;
};

/** The key itself when the card has a label for it, else `null`. */
const renderedKey = (
  painted: readonly string[],
  key: string | null,
): string | null => (key !== null && painted.includes(key) ? key : null);

export function publicVacancyCardFacts(
  vacancy: PublicVacancyPreview,
): PublicVacancyCardFacts {
  return {
    pay: vacancyPayLabel(vacancy, "en"),
    employmentForm: renderedKey(
      PUBLIC_VACANCY_CARD_EMPLOYMENT_FORMS,
      vacancy.employmentForm,
    ),
    workingTime: renderedKey(
      PUBLIC_VACANCY_CARD_WORKING_TIMES,
      vacancy.workingTime,
    ),
    positions:
      vacancy.positions && vacancy.positions > 1 ? vacancy.positions : null,
    publishedDay: utcDayKey(vacancy.publishedAt),
  };
}

/**
 * THE ADVERT'S LANGUAGE, AS THE CARD READS IT — one predicate for the card and
 * for the landing's look-alike check, so the two never disagree on a value
 * such as "SV", "sv_SE" or "sv-SE". The primary subtag, lowercased; `null`
 * when the value is missing or not a language tag ("we do not know", which
 * is not the same as "the reader's language").
 */
export function publicVacancyLanguage(code: string | null | undefined): string | null {
  const m = /^([A-Za-z]{2,3})(?:[-_][A-Za-z0-9]{1,8})*$/.exec(code?.trim() ?? "");
  return m ? m[1].toLowerCase() : null;
}

/**
 * Whether the advert is in a known language other than the reader's. Such a
 * card paints no second line in the publisher's words under its localized
 * heading, and nothing on the card names the language: no chip, no sentence
 * (owner rule 2026-12-20). The publisher's own words keep `lang=`.
 */
export function publicVacancyIsForeign(
  code: string | null | undefined,
  locale: string,
): boolean {
  const lang = publicVacancyLanguage(code);
  return lang !== null && lang !== locale.slice(0, 2).toLowerCase();
}

/** Names come only from the recorded publisher, never from language or country. */
export function vacancySourceName(attributionCode: string | null | undefined): string | null {
  switch (attributionCode) {
    case "vacancySources.attribution.nav": return "NAV";
    case "vacancySources.attribution.arbetsformedlingen": return "Arbetsförmedlingen";
    default: return null;
  }
}

const ORIGIN_LABELS = {
  lt: { external: "Išorinis šaltinis", platform_internal: "Kandidatavimas platformoje", source_original: "Kandidatavimas išorinėje svetainėje", unavailable: "Kandidatavimo nuoroda nepateikta" },
  en: { external: "External source", platform_internal: "Apply on this platform", source_original: "Apply on an external website", unavailable: "Application link not provided" },
  de: { external: "Externe Quelle", platform_internal: "Bewerbung auf dieser Plattform", source_original: "Bewerbung auf externer Website", unavailable: "Kein Bewerbungslink angegeben" },
  nl: { external: "Externe bron", platform_internal: "Solliciteren op dit platform", source_original: "Solliciteren op externe website", unavailable: "Geen sollicitatielink opgegeven" },
  pl: { external: "Źródło zewnętrzne", platform_internal: "Aplikowanie na platformie", source_original: "Aplikowanie w zewnętrznym serwisie", unavailable: "Nie podano linku do aplikowania" },
  ru: { external: "Внешний источник", platform_internal: "Отклик на платформе", source_original: "Отклик на внешнем сайте", unavailable: "Ссылка для отклика не указана" },
  sv: { external: "Extern källa", platform_internal: "Ansök på plattformen", source_original: "Ansök på extern webbplats", unavailable: "Ansökningslänk saknas" },
} as const;

export function vacancyOriginLabels(locale: string): (typeof ORIGIN_LABELS)[keyof typeof ORIGIN_LABELS] {
  return ORIGIN_LABELS[locale as keyof typeof ORIGIN_LABELS] ?? ORIGIN_LABELS.en;
}
