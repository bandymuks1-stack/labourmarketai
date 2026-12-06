import { isPublicIntentId, type PublicIntentId } from "./public-intents";

type DashboardCategory = PublicIntentId | "menu" | "organization";
export type DashboardMenuGroup = "company" | "places";

export function selectedDashboardMenuGroup(group: string | string[] | undefined): DashboardMenuGroup | undefined {
  return group === "company" || group === "places" ? group : undefined;
}

// Only a scheduling hint for the initial HTML. Never a source of authorization.
export const DASHBOARD_DIRECTORY_HEADER = "x-lm-dashboard-directory";

export function dashboardDocumentDirectory(
  path: string,
  search: URLSearchParams,
  headers: Pick<Headers, "get" | "has">,
): "menu" | "organization" | null {
  if (path !== "/dashboard" || headers.has("rsc")) return null;
  const dest = headers.get("sec-fetch-dest");
  if (dest ? dest !== "document" : !headers.get("accept")?.includes("text/html")) return null;
  return dashboardDirectoryFromSearch(search);
}

/** Initial HTML and hydration must agree on the exact, ungrouped directory. */
export function dashboardDirectoryFromSearch(search: URLSearchParams): "menu" | "organization" | null {
  if (search.has("group")) return null;
  const category = selectedDashboardGoalFromSearch(search);
  return category === "organization" || category === "menu" ? category : null;
}

export function dashboardMenuGroupHref(group: DashboardMenuGroup): string {
  return `${dashboardGoalHref("menu")}&group=${group}`;
}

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
  if (category === "menu" && (group === undefined || selectedDashboardMenuGroup(group))) return category;
  return category === "organization" && group === undefined ? category : null;
}

/** Preserve duplicate values so they receive the same treatment as on the server. */
export function selectedDashboardGoalFromSearch(search: Pick<URLSearchParams, "getAll" | "forEach">): DashboardCategory | null {
  const categories = search.getAll("category");
  const groups = search.getAll("group");
  // Safari before 17 lacks URLSearchParams.size. Count every entry, including duplicates.
  let entries = 0;
  search.forEach(() => { entries += 1; });
  if (categories.length + groups.length !== entries) return null;
  return selectedDashboardGoal({
    category: categories.length === 1 ? categories[0] : categories,
    group: groups.length <= 1 ? groups[0] : groups,
  });
}
