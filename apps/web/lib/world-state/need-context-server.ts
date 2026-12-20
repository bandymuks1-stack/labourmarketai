import "server-only";

import { getTranslations } from "next-intl/server";

import {
  EMPLOYER_DEMAND_KINDS,
  listOwnCustomerRequests,
  type CustomerRequestsListResult,
} from "@/lib/buyer/customer-requests";
import { readDemandReadbackLabels } from "@/lib/company/company-section-labels";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { loadNeedProgress } from "@/lib/demand/need-progress-read";
import { listPendingInterestCountsForCompany } from "@/lib/opportunities/interest";
import { createClient } from "@/lib/supabase/server";
import type { EntityContextResult } from "./entity-context";
import { deriveNeedContextView, type NeedProgressFacts } from "./need-context-model";

/**
 * `need` entity → Context Panel, server half.
 *
 * WHAT THIS CLOSES. An organization's own need was a row in a list: to read
 * where it stood, the owner left the workspace for the needs page. It is now
 * an entity of the same world — selecting it opens it here.
 *
 * WHERE THE ROW COMES FROM. The read of the page that already shows it, never
 * a query of its own:
 *  - an employer workspace → `listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS)`,
 *    the active workspace's needs page read (its own organization filter);
 *  - no employer workspace → `listOwnCustomerRequests()`, the buyer room's own
 *    read (`profile_id = auth.uid()`).
 * `requireEmployerCompany` is asked first only to tell those two apart; the
 * no-workspace case goes to the buyer room, never to "gone".
 *
 * ONLY A NEED. A row that is not demand (an agency's offer, an unrecognised
 * kind) is not this entity — the same market-direction rule every surface
 * uses — and is answered as an unknown type rather than shown as a need.
 *
 * THE EMPLOYER BRANCH ONLY reads the waiting hands
 * (`listPendingInterestCountsForCompany`) and the pipeline progress
 * (`loadNeedProgress`): the buyer room has neither surface, so those facts
 * are omitted there, never zero.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `listOwnCustomerRequests`' own bound. A row past it is unknown, not gone. */
const OWN_REQUESTS_READ_LIMIT = 50;

export async function resolveNeedContext(requestId: string): Promise<EntityContextResult> {
  const tPanel = await getTranslations("workspace.panel");
  const gone: EntityContextResult = { kind: "unavailable", reason: tPanel("unavailableGone") };
  const unreadable: EntityContextResult = {
    kind: "unavailable",
    reason: tPanel("unavailableGeneric"),
  };

  if (!UUID.test(requestId)) return gone;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unreadable;

  const employer = await requireEmployerCompany();
  if (!employer.ok && employer.reason === "error") return unreadable;
  const branch: "employer" | "buyer" = employer.ok ? "employer" : "buyer";

  let list: CustomerRequestsListResult;
  try {
    list =
      branch === "employer"
        ? await listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS)
        : await listOwnCustomerRequests();
  } catch {
    return unreadable;
  }
  if (list.kind !== "ok") return unreadable;
  const row = list.rows.find((r) => r.id === requestId);
  if (!row) return list.rows.length >= OWN_REQUESTS_READ_LIMIT ? unreadable : gone;
  if (row.direction !== "demand") {
    return { kind: "unavailable", reason: tPanel("unavailableUnknownType") };
  }

  let progress: NeedProgressFacts | null = null;
  let interested: number | null = null;
  if (branch === "employer") {
    const [progressRead, pending] = await Promise.all([
      loadNeedProgress([row.id]).catch(() => ({ kind: "unreadable" as const })),
      listPendingInterestCountsForCompany().catch(() => null),
    ]);
    progress =
      progressRead.kind === "ok"
        ? { kind: "ok", progress: progressRead.byNeed.get(row.id) ?? null }
        : { kind: "unreadable" };
    interested = pending ? (pending.get(row.id) ?? null) : null;
  }

  const [readback, tLifecycle, tBuyerRequests, tOpp] = await Promise.all([
    readDemandReadbackLabels(),
    getTranslations("marketLifecycle.states"),
    getTranslations("roleDashboards.buyer.requests"),
    getTranslations("opportunities"),
  ]);

  const view = deriveNeedContextView({
    row,
    branch,
    progress,
    interested,
    labels: {
      fields: readback.fields,
      urgencyValues: readback.urgencyValues,
      opportunityTypeValues: readback.opportunityTypeValues,
      syntheticTitle: readback.syntheticTitle,
      statusLabel: tBuyerRequests("statusLabel"),
      lifecycleState: (key) =>
        tLifecycle.has(key) ? (tLifecycle(key as never) as string) : readback.statusOther,
      status: readback.status,
      statusOther: readback.statusOther,
      teamLabel: tOpp("fieldTeam"),
      capacityNeeded: readback.capacityNeeded,
      capacityInterested: readback.capacityInterested,
      progress: readback.progress,
      created: readback.created,
      scoutLink: readback.scoutLink,
      contactNote: tPanel("contactNote"),
    },
  });
  return { kind: "context", view };
}
