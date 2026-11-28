import { isPublicIntentId, type PublicIntentId } from "./public-intents";

export function dashboardGoalHref(id: PublicIntentId): string {
  return `/dashboard?category=${id}`;
}

/** Existing result, notice and conversation deep links retain their own screen. */
export function selectedDashboardGoal(
  query: Record<string, string | string[] | undefined>,
): PublicIntentId | null {
  const category = query.category;
  return Object.keys(query).length === 1 && typeof category === "string" && isPublicIntentId(category)
    ? category
    : null;
}
