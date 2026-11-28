import { isPublicIntentId, type PublicIntentId } from "./public-intents";

type DashboardCategory = PublicIntentId | "menu" | "organization";

export function dashboardGoalHref(id: DashboardCategory): string {
  return `/dashboard?category=${id}`;
}

/** Existing result, notice and conversation deep links retain their own screen. */
export function selectedDashboardGoal(
  query: Record<string, string | string[] | undefined>,
): DashboardCategory | null {
  const category = query.category;
  return Object.keys(query).length === 1 && typeof category === "string" && (category === "menu" || category === "organization" || isPublicIntentId(category))
    ? category
    : null;
}
