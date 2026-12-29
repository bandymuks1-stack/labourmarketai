import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { MANAGED_PROJECT_VIEWS, MANAGED_PROJECTS_BUCKET_LIMIT } from "./projects";

export type ProjectListFilters = {
  archived?: unknown;
  status?: unknown;
  page?: unknown;
  responsibilityPage?: unknown;
};

export function projectListPage(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const n = Number(value);
  return n > 0 && Number.isSafeInteger(n) && Number.isSafeInteger(n * MANAGED_PROJECTS_BUCKET_LIMIT) ? n : null;
}

/** The two pagers share the same list filters but move independently. */
export function projectListHref(filters: ProjectListFilters, scope: string | null | undefined, responsibilities = false): string {
  const params = new URLSearchParams();
  if (filters.archived === "1") params.set("archived", "1");
  else {
    const status = MANAGED_PROJECT_VIEWS.find((v) => v === filters.status);
    if (status) params.set("status", status);
  }
  for (const key of ["page", "responsibilityPage"] as const) {
    const page = projectListPage(filters[key]);
    if (page !== null) params.set(key, String(page));
  }
  const query = params.toString();
  return keepWorkspaceParam(`/dashboard/projects${query ? "?" + query : ""}${responsibilities ? "#responsibilities" : ""}`, scope);
}

export const PROJECT_LIST_BACK_PARAM = "fromProjects";

/** Only accept the exact address our list can produce. The row can belong to
 * an organization even when its originating list was account-wide. */
export function readProjectListBack(raw: unknown, detailOrg: string | null): string | null {
  if (typeof raw !== "string" || raw.length > 512) return null;
  const match = /^\/dashboard\/projects(?:\?([^#]*))?(#responsibilities)?$/u.exec(raw);
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const scope = params.get("org");
  if (scope !== null && scope !== detailOrg) return null;
  const href = projectListHref(Object.fromEntries(params), scope, Boolean(match[2]));
  return href === raw ? href : null;
}

/** Carry the validated list independently of the detail's workspace, map and area. */
export function carryProjectListBack(path: string, back: string | null | undefined): string {
  if (!back) return path;
  const hashAt = path.indexOf("#");
  const base = hashAt < 0 ? path : path.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : path.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}${PROJECT_LIST_BACK_PARAM}=${encodeURIComponent(back)}${hash}`;
}
