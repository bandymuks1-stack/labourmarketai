import { isPublicIntentId, type PublicIntentId } from "./public-intents";

type DashboardCategory = PublicIntentId | "menu" | "organization";

export function dashboardGoalHref(id: DashboardCategory): string {
  return `/dashboard?category=${id}`;
}

/** Existing result, notice and conversation deep links retain their own screen. */
export function selectedDashboardGoal(
  query: Record<string, string | string[] | undefined>,
): DashboardCategory | null {
  const { category, group, ...other } = query;
  if (typeof category !== "string" || Object.keys(other).length > 0) return null;
  if (isPublicIntentId(category)) return category;
  return group === undefined && (category === "menu" || category === "organization") ? category : null;
}

/** Preserve duplicate values so they receive the same treatment as on the server. */
export function selectedDashboardGoalFromSearch(search: Pick<URLSearchParams, "getAll" | "size">): DashboardCategory | null {
  const categories = search.getAll("category");
  const groups = search.getAll("group");
  if (categories.length + groups.length !== search.size) return null;
  return selectedDashboardGoal({
    category: categories.length === 1 ? categories[0] : categories,
    group: groups.length <= 1 ? groups[0] : groups,
  });
}
