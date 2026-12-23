/**
 * Whether the capped project list leaves projects out, ended ones included.
 * An older server sends no total: then only the active count can tell.
 *
 * Its own module with a structural parameter, so the web guard test can import
 * it without loading `capability-shapes.ts` (which imports
 * `@labourmarket/client-core`, a package the web app does not depend on).
 */
export function projectsCapped(data: {
  readonly projects: readonly { readonly assignmentStatus: string }[];
  readonly activeCount: number;
  readonly totalCount?: number;
}): boolean {
  if (typeof data.totalCount === "number") return data.totalCount > data.projects.length;
  return data.activeCount > data.projects.filter((p) => p.assignmentStatus === "active").length;
}
