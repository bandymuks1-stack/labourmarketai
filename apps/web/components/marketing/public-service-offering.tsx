import { Link } from "@/lib/i18n/navigation";
import { countryDisplayName } from "@/lib/location/country-model";
import type { PublicServiceOffering } from "@/lib/services/public-service-offerings-shared";

/** Only the explicit public projection reaches this server component. */
export function PublicServiceOfferingCard({
  offering,
  remoteLabel,
  locale,
  heading: Heading = "h2",
  phoneRow = false,
  listQuery = "",
}: {
  offering: Omit<PublicServiceOffering, "createdAt">;
  remoteLabel: string;
  locale: string;
  /** "h3" inside a section that has its own h2. */
  heading?: "h2" | "h3";
  /** A card of a row that is swiped on a phone (/services). */
  phoneRow?: boolean;
  /** Normalized public search query when this card belongs to a result set. */
  listQuery?: string;
}) {
  const country = offering.locationCountry ? countryDisplayName(offering.locationCountry, locale) : null;
  const facts = [offering.categorySlug, country, offering.remote ? remoteLabel : null];
  return (
    <li
      className={
        phoneRow
          ? "min-w-0 border-ink-500 max-sm:shrink-0 max-sm:basis-[88%] max-sm:snap-start max-sm:snap-always max-sm:rounded-xl max-sm:border max-sm:p-4 max-sm:only:basis-full sm:border-b sm:py-4"
          : "min-w-0 border-b border-ink-500 py-4"
      }
      data-testid="public-service-result"
    >
      <Heading className="font-display text-lg font-semibold text-text-primary">
        <Link
          href={"/services/" + offering.id + listQuery}
          className="inline-flex min-h-11 items-center break-words rounded-sm hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
        >
          {offering.title}
        </Link>
      </Heading>
      {offering.description ? (
        <p className="mt-1 line-clamp-2 break-words text-sm leading-relaxed text-text-secondary">{offering.description}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        {facts.filter(Boolean).map((fact, index) => <span key={index}>{fact}</span>)}
        {offering.rateText ? <span className="text-text-secondary">{offering.rateText}</span> : null}
      </div>
    </li>
  );
}
