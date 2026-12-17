import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { CardRail } from "@/components/navigation/card-rail";
import { NavigationBack } from "@/components/navigation/navigation-back";
import { PremiumActionCard } from "@/components/ui/premium-action-card";
import { dashboardGoalHref } from "@/lib/navigation/dashboard-goal";
import { ORGANIZATION_DOOR_ICONS } from "@/lib/navigation/nav-card-icons";

import {
  loadOrganizationDoors,
  ORGANIZATION_DOOR_ROUTES,
} from "@/lib/company/organization-doors";
import {
  OrganizationDoors,
  type OrganizationDoorItem,
} from "@/components/app/organization/organization-doors";

/**
 * Server half of the organization doors: resolves WHICH doors this
 * organization has (request-cached) and their labels in the active locale,
 * and presents the same admitted destinations in the dashboard directory
 * and the contextual navigation on organization screens.
 */
export async function renderOrganizationDoors({
  ariaLabel,
  className,
  presentation = "context",
}: {
  presentation?: "context" | "menu" | "directory";
  ariaLabel?: string;
  className?: string;
}) {
  const menuOpenerId = "organization-areas-link";
  const [state, t] = await Promise.all([
    loadOrganizationDoors(),
    getTranslations("organizationDoors"),
  ]);
  if (state.organizationId === null) {
    if (presentation === "directory") redirect(`/${await getLocale()}${dashboardGoalHref("menu")}`);
    return null;
  }
  const label = ariaLabel ?? t("label");
  if (presentation === "menu") {
    return <PremiumActionCard href={dashboardGoalHref("organization")} label={label} icon={Building2}
      size="compact" id={menuOpenerId} testId={menuOpenerId} documentLink className={className} />;
  }
  // SEP-4 (DEMAND ≠ SUPPLY): a staffing agency's intake declares what it
  // OFFERS (`agency_offer`), so its door is named for supply, not for need.
  const doors: OrganizationDoorItem[] = state.doors.map((id) => ({
    id,
    href: ORGANIZATION_DOOR_ROUTES[id],
    label: id === "needs" && state.isStaffingAgency ? t("needsAgency") : t(id),
  }));
  if (presentation === "directory") {
    const nav = await getTranslations();
    return (
      <section data-navigation-screen="organization" data-testid="organization-door-directory" className="mx-auto grid w-full max-w-5xl gap-4">
        <NavigationBack href={`${dashboardGoalHref("menu")}#${menuOpenerId}`} label={nav("auth.onboarding.back")} testId="navigation-back" />
        <h1 className="font-display text-2xl font-bold">{label}</h1>
        <CardRail layout="grid" size="compact" horizontalPhoneCards label={label} testId="function-rail"
          prevLabel={nav("common.nav.previous")} nextLabel={nav("common.nav.next")}
          cards={doors.map(door => ({ ...door, iconKey: ORGANIZATION_DOOR_ICONS[door.id] }))} />
      </section>
    );
  }
  return (
    <OrganizationDoors
      doors={doors}
      ariaLabel={label}
      className={className}
    />
  );
}

// Contextual screens render the same server view as a component.
export const OrganizationDoorsServer = renderOrganizationDoors;
