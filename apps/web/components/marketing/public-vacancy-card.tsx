import { Link } from "@/lib/i18n/navigation";
import type { ActiveLocale } from "@/lib/i18n/config";
import type { PublicVacancyPreview } from "@/lib/vacancy-store/public-vacancy-preview";
import { formatUtcDate } from "@/lib/time/display";
import { PlaceTimeStamp } from "@/components/app/work-world/primitives";
import { publicJobCatalogueName } from "@/lib/seo/public-job-json-ld";
import { vacancyPayLabel } from "@/lib/vacancy-store/vacancy-pay-label";
import {
  publicVacancyForeignLanguage,
  publicVacancyLanguage,
} from "./public-vacancy-card-facts";

/**
 * One anonymous vacancy row.
 *
 * Renders ONLY the fields the anonymous projection returns. There is no
 * employer, no location and no apply link to render here — the database
 * function never sends them — so this component cannot leak them by mistake.
 *
 * `employment_form` is `unknown` on ~half of production rows. An "unknown"
 * chip is noise pretending to be information, so unknown values are simply not
 * rendered rather than shown as a label.
 *
 * LANGUAGE OF PARTS (WCAG 3.1.2). The title and the occupation label are the
 * PUBLISHER'S own words — today 100% Swedish — rendered inside a page whose
 * document language is the reader's (`/lt`, `/ru`, …). Without a `lang` of
 * their own, a screen reader pronounces Swedish with Lithuanian or Russian
 * phonetics, which is not an accent but genuinely unintelligible speech. The
 * projection already carries `sourceLanguage`; it had no consumer until now.
 * Everything else on the card — the chips, the date — is OUR text in the
 * reader's language and is deliberately left alone.
 */

type L = Record<ActiveLocale, string>;

const EMPLOYMENT_FORM: Record<string, L> = {
  permanent: {
    en: "Permanent",
    lt: "Neterminuota",
    ru: "Постоянная",
    nl: "Vast",
    de: "Unbefristet",
    pl: "Na czas nieokreślony",
    sv: "Tillsvidare",
  },
  temporary: {
    en: "Temporary",
    lt: "Terminuota",
    ru: "Временная",
    nl: "Tijdelijk",
    de: "Befristet",
    pl: "Na czas określony",
    sv: "Visstid",
  },
  seasonal: {
    en: "Seasonal",
    lt: "Sezoninis",
    ru: "Сезонная",
    nl: "Seizoenswerk",
    de: "Saisonal",
    pl: "Sezonowa",
    sv: "Säsongsarbete",
  },
};

const WORKING_TIME: Record<string, L> = {
  full_time: {
    en: "Full time",
    lt: "Visa darbo diena",
    ru: "Полная занятость",
    nl: "Voltijd",
    de: "Vollzeit",
    pl: "Pełny etat",
    sv: "Heltid",
  },
  part_time: {
    en: "Part time",
    lt: "Ne visa darbo diena",
    ru: "Частичная занятость",
    nl: "Deeltijd",
    de: "Teilzeit",
    pl: "Niepełny etat",
    sv: "Deltid",
  },
};

const POSITIONS: L = {
  en: "positions",
  lt: "vietos",
  ru: "мест",
  nl: "plaatsen",
  de: "Stellen",
  pl: "miejsc",
  sv: "platser",
};

/**
 * The anonymous fact chips (pay · employment form · working time · positions),
 * in the reader's language from the fixed maps above. ONE builder for the card
 * and `/jobs/[id]`, so the detail page never shows less than its own card.
 * Pay is part of the anonymous projection, shown first when the publisher
 * supplied it (owner P0-3, 2026-11-03).
 */
export function vacancyFactChips(
  vacancy: Pick<
    PublicVacancyPreview,
    | "employmentForm"
    | "workingTime"
    | "positions"
    | "compensationCurrency"
    | "compensationMin"
    | "compensationMax"
  >,
  locale: ActiveLocale,
): string[] {
  const chips: string[] = [];

  const pay = vacancyPayLabel(vacancy, locale);
  if (pay) chips.push(pay);

  const form = vacancy.employmentForm
    ? EMPLOYMENT_FORM[vacancy.employmentForm]?.[locale]
    : undefined;
  if (form) chips.push(form);

  const time = vacancy.workingTime
    ? WORKING_TIME[vacancy.workingTime]?.[locale]
    : undefined;
  if (time) chips.push(time);

  if (vacancy.positions && vacancy.positions > 1) {
    chips.push(`${vacancy.positions} ${POSITIONS[locale]}`);
  }
  return chips;
}

/** The language's name in the reader's language ("švedų"), for assistive
 *  technology; the chip itself shows the code. */
function languageName(code: string, locale: ActiveLocale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function PublicVacancyCard({
  vacancy,
  locale,
  savedLabel,
  headingFallback,
  genericTitle,
  memberFacts,
}: {
  readonly vacancy: PublicVacancyPreview;
  /**
   * MEMBER-ONLY facts (owner P0-3, 2026-11-03): the employer and the place,
   * read by the caller under the signed-in person's OWN client from the
   * member read path. Never passed for an anonymous viewer; the anonymous
   * projection cannot carry them (owner directive 2026-08-24).
   */
  readonly memberFacts?: { readonly employer: string | null; readonly place: string | null } | null;
  readonly locale: ActiveLocale;
  /** Localized profession name for the anonymous heading (owner directive
   *  2026-08-24): the raw title is member-only because it embeds employer and
   *  location wording, so anonymous cards head with the profession in the
   *  reader's language, falling back to the source occupation label. */
  readonly headingFallback?: string;
  /** Localized generic noun ("Darbo pasiūlymas") for the last case: an ad with
   *  no profession match AND no source occupation label (a Norwegian stream ad
   *  can carry only its raw title, which is member-only). Without it the card
   *  headed with a bare "—" (production /lt/jobs, 2026-10-18). */
  readonly genericTitle?: string;
  /** Rendered only when the viewer has this ad in their OWN private bookmark
   *  list. It is a note to the person looking at their own screen — it reaches
   *  no employer and is never rendered for anyone else. */
  readonly savedLabel?: string;
}) {
  const chips = vacancyFactChips(vacancy, locale);
  const memberLine = memberFacts
    ? [memberFacts.employer, memberFacts.place].filter((x): x is string => Boolean(x)).join(" · ")
    : "";

  const published = formatUtcDate(vacancy.publishedAt, locale);
  // Only a plausible language subtag is emitted: a malformed value in the data
  // would produce invalid markup, and `undefined` correctly means "we do not
  // know", which is a different statement from "it is the page's language".
  const sourceLang = publicVacancyLanguage(vacancy.sourceLanguage) ?? undefined;
  // An advert in another language than the reader's carries its language as
  // a chip ("SV"), so a reader sees which adverts they can read.
  const foreignLang = publicVacancyForeignLanguage(vacancy.sourceLanguage, locale);
  const foreignLangName = foreignLang ? languageName(foreignLang, locale) : null;

  // Anonymous rows carry no title (member-only since 2026-08-24). The heading
  // is then the localized profession, or the source occupation label. When the
  // occupation had to become the heading, repeating it as the subline below
  // would say the same thing twice, so it is suppressed there.
  const occupation = vacancy.occupation?.trim() || null;
  const localizedProfession = publicJobCatalogueName(vacancy, headingFallback);
  const heading = vacancy.title ?? localizedProfession ?? occupation ?? genericTitle ?? "—";
  // The generic noun is OUR text in the reader's language, never the publisher's.
  const headingIsPublisherText =
    vacancy.title !== null || (!localizedProfession && occupation !== null);
  // An ad in another language than the reader's shows no second line in the
  // publisher's words under a localized heading: its language chip says what
  // that line would (owner rule 2026-12-20). `/jobs/[id]` keeps the original
  // wording.
  const occupationSubline = occupation !== heading && !foreignLang ? occupation : null;

  return (
    <Link
      href={`/jobs/${vacancy.id}`}
      data-testid="public-vacancy-card"
      className="block rounded-lg border p-4 transition-colors hover:bg-surface-2/60 focus-visible:outline focus-visible:outline-2"
    >
      <div className="flex items-start justify-between gap-3">
        <h2
          lang={headingIsPublisherText ? sourceLang : undefined}
          className="text-base font-medium sm:text-lg"
        >
          {heading}
        </h2>
        {savedLabel && (
          <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs text-text-muted">
            {savedLabel}
          </span>
        )}
      </div>

      {occupationSubline && (
        <p lang={sourceLang} className="mt-1 text-sm text-text-muted">
          {occupationSubline}
        </p>
      )}

      {memberLine && (
        <p className="mt-1 text-sm text-text-secondary" data-testid="public-vacancy-member-facts">
          {memberLine}
        </p>
      )}

      {(chips.length > 0 || foreignLang) && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <li
              key={c}
              className="rounded-full border px-2 py-0.5 text-xs text-text-muted"
            >
              {c}
            </li>
          ))}
          {foreignLang && (
            <li
              data-testid="public-vacancy-language"
              className="rounded-full border px-2 py-0.5 font-mono text-xs uppercase text-text-muted"
            >
              <span aria-hidden>{foreignLang}</span>
              <span className="sr-only">{foreignLangName}</span>
            </li>
          )}
        </ul>
      )}

      {published && (
        <p className="mt-2">
          <PlaceTimeStamp>{published}</PlaceTimeStamp>
        </p>
      )}
    </Link>
  );
}
