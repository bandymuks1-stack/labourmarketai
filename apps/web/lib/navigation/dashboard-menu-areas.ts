import type { NavItem } from "@/lib/config/navigation";
import { PEOPLE_MENU_HREF } from "@/lib/navigation/work-areas";

export function menuAreaHref(item: NavItem): string {
  return item.id === "area:people" ? PEOPLE_MENU_HREF : item.href;
}

/** Exact destinations offered by the current organization directory already have a door. */
export function phoneMenuAreas(
  primary: readonly NavItem[],
  allItems: readonly NavItem[],
  organizationAreas: readonly NavItem[],
  organizationRoutes: readonly string[],
) {
  const core = primary.filter(item => item.id !== "overview");
  // Keep the customer request list and the directories offering further functions one tap from Menu.
  const directDirectories = allItems.filter(item =>
    item.id === "area:people" || item.id === "area:buyer" || item.id === "area:buyer-menu" || item.id === "admin");
  const remaining = allItems.filter(item =>
    !primary.includes(item) && !directDirectories.includes(item) && !organizationRoutes.includes(menuAreaHref(item)));
  const company = organizationRoutes.length ? [] : remaining.filter(item => organizationAreas.includes(item));
  const places = remaining.filter(item => !company.includes(item));
  return { core, directDirectories, company, places };
}
