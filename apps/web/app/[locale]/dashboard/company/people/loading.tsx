import { DashboardSectionSkeleton } from "@/components/app/skeleton";

/**
 * The organization's people (the list and one person): the section's own loading boundary. A click between two pages
 * INSIDE this segment kept the segment and found no boundary, so the old page
 * stayed frozen until the new one had rendered on the server (ux-metrics
 * phone 2026-12-02). The same section frame now answers at once.
 * Synchronous server component, like every loader.
 */
export default function OrganizationPeopleSectionLoading() {
  return <DashboardSectionSkeleton />;
}
