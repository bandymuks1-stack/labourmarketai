import { DashboardSectionSkeleton } from "@/components/app/skeleton";

/**
 * Communication (the list and one conversation): the section's own loading boundary. The dashboard boundary
 * (`dashboard/loading.tsx`) answers a click that changes the dashboard's
 * child segment; a click between two pages INSIDE this section kept the
 * segment and found no boundary, so the old page stayed frozen until the new
 * one had rendered on the server (ux-metrics phone 2026-12-02: journal ->
 * journal/voice 0.7-1.3 s, voice -> journal 7.3 s). The same section frame
 * now answers at once. Synchronous server component, like every loader.
 */
export default function CommunicationSectionLoading() {
  return <DashboardSectionSkeleton />;
}
