import { workspaceHref } from "@/lib/navigation/workspace-href";

/**
 * The address of the organization's journal report (`/dashboard/reports`),
 * narrowed to the entries a figure counts. Pure; the page re-checks every id
 * under the reader's own rights, and `org` against the active workspace.
 */
export function journalReportHref(to: {
  /** The organization whose entries the figure counts. */
  readonly organizationId: string | null;
  readonly window: "today" | "week" | "month" | "all";
  /** One project's assigned workers. */
  readonly projectId?: string | null;
  /** The entries recorded on one project. */
  readonly recordedOn?: string | null;
  /** One person's entries, listed one by one. */
  readonly personId?: string | null;
  /** Only the approved entries. */
  readonly confirmed?: boolean;
}): string {
  const query = new URLSearchParams({ view: "journal", journalWindow: to.window });
  if (to.projectId) query.set("project", to.projectId);
  if (to.recordedOn) query.set("recordedOn", to.recordedOn);
  if (to.personId) query.set("person", to.personId);
  if (to.confirmed) query.set("entries", "confirmed");
  return workspaceHref(`/dashboard/reports?${query}#journal`, to.organizationId);
}
