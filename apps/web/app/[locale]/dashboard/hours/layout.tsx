import { UnconnectedPeopleProvider } from "@/components/app/unconnected-people";
import { countUnconnectedPeople } from "@/lib/billing/plan-caps-gate";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { createClient } from "@/lib/supabase/server";

/**
 * Segment layout of /dashboard/hours.
 *
 * Names the page in the document title (WCAG 2.4.2) without editing page.tsx,
 * which sits under the owner's scoped product-gate waiver
 * `work-hours-allocation-surface` (owner 2026-10-26: fix the title with a
 * separate minimal change, never by widening a waiver).
 *
 * Hands the screen how many imported people are not connected yet, so a
 * company whose people were imported is not met by an unexplained empty
 * worker list. `null` = the count could not be read.
 */
export const generateMetadata = dashboardPageMetadata("/dashboard/hours", "workHours.title");

export default async function HoursLayout({ children }: { children: React.ReactNode }) {
  const ctx = await resolveEmployerCompanyContext();
  const count = ctx.kind === "ok" ? await countUnconnectedPeople(await createClient(), ctx.organizationId) : 0;
  return <UnconnectedPeopleProvider count={count}>{children}</UnconnectedPeopleProvider>;
}
