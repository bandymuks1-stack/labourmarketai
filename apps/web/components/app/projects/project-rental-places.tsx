import { getTranslations } from "next-intl/server";

import { FoldedRows } from "@/components/app/folded-rows";
import { RentalPeople } from "@/components/app/listing-purchases-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { getActiveOrganizationContext, governedActiveOrganizationId } from "@/lib/company/active-organization";
import { Link } from "@/lib/i18n/navigation";
import { listProjectRentalPlaces, readProjectRentalPurchase, type ProjectRentalScope } from "@/lib/marketplace/listing-purchases-read";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { isUuid } from "@/lib/organization-evidence/evidence-media-model";
import { listRentalWorkerOptions } from "@/lib/planning/work-plan";
import { formatUtcDateRange } from "@/lib/time/display";

/** Agreed quantity, never a guess at capacity from the number of people. */
function RentalQuantity({ row, label, locale }: {
  row: { quantity: number | null; unit: string | null }; label: string; locale: string;
}) {
  if (row.quantity === null || row.quantity <= 0) return null;
  return (
    <dl className="flex flex-wrap gap-x-2 text-sm text-text-secondary" data-testid="project-rental-quantity">
      <dt>{label}</dt>
      <dd className="min-w-0 break-words text-text-primary">
        <bdi>{new Intl.NumberFormat(locale).format(row.quantity)}{row.unit && <> {row.unit}</>}</bdi>
      </dd>
    </dl>
  );
}

export async function ProjectRentalPlaces({ projectId, organizationId, locale }: ProjectRentalScope & { locale: string }) {
  const places = await listProjectRentalPlaces({ projectId, organizationId });
  if (places !== "unavailable" && places.length === 0) return null;
  const t = await getTranslations("listingPurchases");
  const disclosure = await getTranslations("common.disclosure");
  return (
    <section className="card-border flex min-w-0 flex-col gap-2 p-4" data-testid="project-rental-places">
      <h2 className="text-base font-semibold text-text-primary">{t("rental.projectPlaces")}</h2>
      {places === "unavailable" ? <p role="status">{t("unavailable")}</p> : (
        <FoldedRows rows={places} testId="project-rental-more" showAll={(count) => disclosure("showAll", { count })}
          render={(place) => (
            <li key={place.id} className="flex min-w-0 flex-col gap-1 border-t border-border-subtle py-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 break-words">
                <p className="font-medium text-text-primary">{place.title}</p>
                <RentalQuantity row={place} label={t("quantityLabel")} locale={locale} />
                <p className="text-sm text-text-secondary">{formatUtcDateRange(place.startsOn, place.endsOn, locale)}</p>
              </div>
              <Link className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue underline"
                href={keepWorkspaceParam(`/dashboard/listings?tab=purchases&project=${projectId}&purchase=${place.id}`, organizationId) as "/dashboard"}
                data-testid="project-rental-assignment-link">
                {t("rental.managePeople")}<span className="sr-only"> — {place.title}</span>
              </Link>
            </li>
          )} />
      )}
    </section>
  );
}

type QueryValue = string | string[] | undefined;

export async function ProjectRentalAssignment({ tab, purchase, project, org, locale, surface = "project" }: {
  tab: QueryValue; purchase: QueryValue; project: QueryValue; org: QueryValue; locale: string; surface?: "project" | "purchases";
}) {
  const t = await getTranslations("listingPurchases");
  const unavailable = <div role="status" className="card-border p-4" data-testid="project-rental-unavailable">{t("rental.placeUnavailable")}</div>;
  if (tab !== "purchases" || !isUuid(purchase) || !isUuid(project) || !isUuid(org)) return unavailable;
  const scope = { projectId: project.toLowerCase(), organizationId: org.toLowerCase() };
  const row = await readProjectRentalPurchase(scope, purchase.toLowerCase());
  if (!row?.rental) return unavailable;
  // The unfiltered legacy candidates belonged only to the original marketplace's governed publisher.
  // Merely changing the URL must never give its roster to another project or workspace.
  const originalPickerAvailable = governedActiveOrganizationId(await getActiveOrganizationContext()) === scope.organizationId;
  if (surface === "purchases" && !originalPickerAvailable) return unavailable;
  const roster = await listRentalWorkerOptions(scope.organizationId, surface);
  return (
    <div className="flex min-w-0 flex-col gap-3 break-words" data-testid="project-rental-assignment">
      <PageTitle>{row.listingTitle}</PageTitle>
      <RentalQuantity row={row} label={t("quantityLabel")} locale={locale} />
      <p className="text-sm text-text-secondary">{formatUtcDateRange(row.rental.startsOn, row.rental.endsOn, locale)}</p>
      <RentalPeople key={row.id} row={row} rental={row.rental} options={roster.people} rosterIncomplete={roster.incomplete} locale={locale} scope={scope} />
      {!roster.incomplete && roster.people.length === 0 && row.rental.people.length === 0 && <p className="text-sm text-text-secondary">{t("rental.noPeopleOptions")}</p>}
      {surface === "project" && roster.legacyAgency && originalPickerAvailable && (
        <Link href={keepWorkspaceParam(`/dashboard/listings?tab=purchases&project=${scope.projectId}&assignment=${row.id}`, scope.organizationId) as "/dashboard"}
          className="inline-flex min-h-11 items-center text-sm text-brand-blue underline">{t("rental.openPurchase")}</Link>
      )}
      <Link href={keepWorkspaceParam(`/dashboard/projects/${scope.projectId}/operations`, scope.organizationId) as "/dashboard"}
        className="inline-flex min-h-11 items-center text-sm text-brand-blue underline">{t("rental.backToProject")}</Link>
    </div>
  );
}
