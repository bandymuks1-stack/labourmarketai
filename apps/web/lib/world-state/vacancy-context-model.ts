/**
 * `vacancy` entity → Context Panel, the PURE half.
 *
 * An imported public advertisement, read against the person looking at it,
 * reduced to exactly what the member side of its public page states — and
 * nothing else. This module is where "nothing else" is decided, so it is a
 * closed projection: a field that is not named in `VacancyContextModel` cannot
 * reach the panel, whatever the stored row carries.
 *
 * WHAT IS LEFT OUT, ON PURPOSE. The stored row also holds the employer's
 * homepage and registry id, coordinates, the recognised skill slugs, the
 * content hash, the provider's own ids and the capture time. The public page
 * shows none of them, so the panel shows none of them.
 *
 * THE PUBLISHER'S OWN TEXT IS CARRIED. The member side of the public page
 * prints it, and it is often the only place the ad says what the work is and
 * how to apply: an ad that published no application address (an e-mail-only
 * application, say) has no original advertisement to open. Without the text
 * the panel would show a title and a place, and the person would have to
 * leave the workspace to read the job. It is the publisher's words exactly as
 * the public reader returns them (plain text, never markup), never a
 * rendering: nothing is translated on the way to the panel, as on the page.
 *
 * UNKNOWN STAYS UNKNOWN. A fact the publisher did not state is `null` here and
 * the server words it as "not stated" — never as zero, never as a default. A
 * comparison the engine could not make is `not_compared`, never "no fit".
 *
 * No IO, no translation, no clock.
 */

import type { FitBand } from "@/lib/opportunities/fit-band";
import type { InterestStatus } from "@/lib/opportunities/interest-snapshot";
import type { PublicJobReading } from "@/lib/opportunities/public-job-reading";
import { toCanonicalOpportunityView } from "@/lib/vacancy-sources/vacancy-presentation";
import type {
  StoredPublicVacancyV1,
  VacancyLocaleTranslationV1,
} from "@/lib/vacancy-store/vacancy-read";

/** The person's reading of the ad, as the panel may state it. */
export type VacancyContextComparison =
  /** No reading at all (the read failed): the panel says nothing about fit. */
  | { readonly kind: "not_compared" }
  /** No worker profile, or one the engine cannot compare yet: the honest next
   *  step is the profile, exactly as the public page says. */
  | { readonly kind: "profile_needed" }
  /** The ONE engine's categorical verdict — a band and its own codes, the
   *  weighted criteria that were met and the hard ones that failed. Never a
   *  score. Facts nobody stated are NOT listed as failures. */
  | {
      readonly kind: "assessed";
      readonly band: FitBand;
      readonly whyCodes: readonly string[];
      readonly metCriteria: readonly string[];
      readonly unmetCriteria: readonly string[];
    };

export interface VacancyContextModel {
  /** The ad's row id in the public vacancy store — the entity id. */
  readonly vacancyId: string;
  /** The title as presented: a stored rendering in the reader's language when
   *  one exists, the publisher's own words otherwise. */
  readonly title: string;
  /** The publisher's own title, set ONLY when `title` is a rendering. */
  readonly titleOriginal: string | null;
  /** The language `title` is written in, when known. */
  readonly titleLanguage: string | null;
  /** The publisher's language (two letters), or null when it is not known. */
  readonly sourceLanguage: string | null;
  /** How the ad's words relate to the reader's language:
   *  `own` — already the reader's language, or the language is unknown;
   *  `original` — foreign, shown in the publisher's own words;
   *  `rendered` — foreign, the title shown is an automatic rendering. */
  readonly language: "own" | "original" | "rendered";
  /** The employer exactly as published — a name, never a contact. */
  readonly employerName: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly country: string | null;
  readonly payCurrency: string | null;
  readonly payMin: number | null;
  readonly payMax: number | null;
  readonly employmentForm: string | null;
  readonly workingTime: string | null;
  readonly positions: number | null;
  /** When the source published the ad — its freshness. */
  readonly publishedAt: string | null;
  /** The publisher's own text of the advertisement, in its own words and
   *  language (`sourceLanguage`), or null when the ad carries none. */
  readonly text: string | null;
  /** The publisher's own application address, or null when it published none.
   *  The only route to the employer an unclaimed ad has. */
  readonly applicationUrl: string | null;
  /** The source that must be credited whenever the ad is shown. */
  readonly attributionCode: string;
  readonly comparison: VacancyContextComparison;
  /** "I want this job": offered only when the interest store admits a public
   *  ad and the person has a worker profile. Never a dead button. */
  readonly interest: {
    readonly offered: boolean;
    readonly status: InterestStatus | null;
    readonly handoff: {
      readonly status: string;
      readonly outreachState: string;
      readonly consentGiven: boolean;
    } | null;
  };
}

/** A two-letter language subtag, or null. Never a guess. */
function languageOf(raw: string | null | undefined): string | null {
  const two = (raw ?? "").toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(two) ? two : null;
}

/** A normalised publisher term, or null when the publisher did not state it. */
function stated(value: string | null | undefined): string | null {
  return value && value !== "unknown" ? value : null;
}

function comparisonOf(reading: PublicJobReading | null): VacancyContextComparison {
  if (reading === null) return { kind: "not_compared" };
  if (reading.kind === "no_worker" || !reading.matchable) return { kind: "profile_needed" };
  const unique = (ids: readonly string[]) => [...new Set(ids)];
  return {
    kind: "assessed",
    band: reading.band,
    whyCodes: reading.whyCodes,
    metCriteria: unique(reading.match.strengths.map((c) => c.criterion)),
    unmetCriteria: unique(reading.match.blocking.map((c) => c.criterion)),
  };
}

export function deriveVacancyContextModel(input: {
  /** The row the PUBLIC read returned (active, not expired, RLS-authorised). */
  readonly vacancy: StoredPublicVacancyV1;
  /** The entity id the row was read by. */
  readonly vacancyId: string;
  /** The reader's locale. */
  readonly readerLocale: string;
  /** A stored, current rendering of the title for the reader's locale, or
   *  null. Applied only to a foreign-language ad. */
  readonly rendering: Pick<VacancyLocaleTranslationV1, "title" | "provider"> | null;
  /** The member reading of this ad, or null when it could not be read. */
  readonly reading: PublicJobReading | null;
}): VacancyContextModel {
  const { vacancy, reading } = input;
  const reader = languageOf(input.readerLocale);
  const source = languageOf(vacancy.sourceLanguage);
  const foreign = source !== null && reader !== null && source !== reader;
  const rendering = foreign && input.rendering?.title ? input.rendering : null;

  // The ONE presentation contract decides the title, the application route
  // and the attribution — the same call the board and its rows make.
  const view = toCanonicalOpportunityView(vacancy, {
    translation: rendering
      ? {
          targetLanguage: reader as string,
          title: rendering.title,
          description: null,
          provider: rendering.provider,
        }
      : null,
  });

  const ready = reading?.kind === "ready" ? reading : null;
  const handoff = ready?.interest.handoff ?? null;

  return {
    vacancyId: input.vacancyId,
    title: view.title,
    titleOriginal: rendering ? view.titleOriginal : null,
    titleLanguage: rendering ? reader : source,
    sourceLanguage: source,
    language: !foreign ? "own" : rendering ? "rendered" : "original",
    employerName: view.employerName?.trim() || null,
    city: vacancy.location.city?.trim() || null,
    region: vacancy.location.region?.trim() || null,
    country: view.country?.trim() || null,
    payCurrency: view.payCurrency,
    payMin: view.payMin,
    payMax: view.payMax,
    // `unknown` is the store's word for "the publisher did not say" — it is
    // an absence here, never a value to print.
    employmentForm: stated(view.employmentForm),
    workingTime: stated(view.workingTime),
    positions: view.positions,
    publishedAt: view.publishedAt || null,
    // The ORIGINAL, never the rendering slot: only a stored title rendering
    // is passed to the presentation contract above, and the page prints the
    // publisher's words too. An empty body is an absence, not a blank section.
    text: view.descriptionOriginal.trim() || null,
    applicationUrl:
      view.provenance.applicationRoute === "source_original"
        ? view.provenance.applicationUrl
        : null,
    attributionCode: view.provenance.attributionCode,
    comparison: comparisonOf(reading),
    interest: {
      offered: ready !== null && ready.interestAvailable,
      status: ready?.interest.status ?? null,
      handoff: handoff
        ? {
            status: handoff.status,
            outreachState: handoff.outreachState,
            consentGiven: handoff.consentGiven,
          }
        : null,
    },
  };
}
