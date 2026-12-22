import "server-only";

import type { BookingRow } from "@/lib/booking/booking-actions";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { opportunityBoardHref } from "@/lib/home/opportunity-focus";
import { ownNeedHref } from "@/lib/market-map/demand-locations";
import { listVisibleDemandsForCaller } from "@/lib/opportunities/interest";
import { createClient } from "@/lib/supabase/server";

/**
 * WHERE A BOOKING'S ROLE OPENS: the need it was proposed for, by booking id.
 * The person asked opens it on their own board, and only while the board's one
 * visibility gate shows it to them; the side that proposed opens the need in
 * its organization, and only when their own session may read it. A need this
 * viewer cannot open has no address here.
 */
export async function bookingNeedHrefs(rows: {
  readonly incoming: readonly Pick<BookingRow, "id" | "requestId">[];
  readonly outgoing: readonly Pick<BookingRow, "id" | "requestId">[];
}): Promise<ReadonlyMap<string, string>> {
  const hrefs = new Map<string, string>();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return hrefs;
  const outgoingIds = [...new Set(rows.outgoing.map((r) => r.requestId).filter(Boolean))];
  // As many ids as one address safely carries.
  const idGroups = Array.from({ length: Math.ceil(outgoingIds.length / 100) }, (_, i) => outgoingIds.slice(i * 100, (i + 1) * 100));
  const [visible, own] = await Promise.all([
    rows.incoming.length > 0 ? listVisibleDemandsForCaller({ supabase, userId: user.id }) : null,
    Promise.all(idGroups.map((ids) => supabase.from("customer_requests").select("id, organization_id").in("id", ids))),
  ]);
  const onBoard = new Set((visible ?? []).map((need) => String(need.id)));
  for (const row of rows.incoming) if (onBoard.has(row.requestId)) hrefs.set(row.id, opportunityBoardHref(row.requestId));

  const organizationOf = new Map(own.flatMap((read) => read.data ?? []).map((need) => [need.id, need.organization_id]));
  if (organizationOf.size === 0) return hrefs;
  const [employer, { workspaces }] = await Promise.all([requireEmployerCompany(), getWorkspaceContext()]);
  for (const row of rows.outgoing) {
    const organizationId = organizationOf.get(row.requestId);
    if (organizationId !== undefined) hrefs.set(row.id, ownNeedHref(row.requestId, organizationId, { employer: employer.ok, workspaces }));
  }
  return hrefs;
}
