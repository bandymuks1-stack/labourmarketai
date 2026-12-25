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
 * no-workspace case goes to the buyer room, never to "gone". An employer
 * viewer's own request that the workspace read does not carry (a buyer-kind
 * request, or one made under another organization — the market map still
 * offers it as theirs) falls back to the buyer room's read before "gone", and
 * then opens as the buyer room shows it, with no organization fact.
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
  let branch: "employer" | "buyer" = employer.ok ? "employer" : "buyer";

  const read = async (
    room: "employer" | "buyer",
  ): Promise<CustomerRequestsListResult | null> => {
    try {
      return room === "employer"
        ? await listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS)
        : await listOwnCustomerRequests();
    } catch {
      return null;
    }
  };

  let list = await read(branch);
  if (!list || list.kind !== "ok") return unreadable;
  let row = list.rows.find((r) => r.id === requestId);
  if (!row && branch === "employer") {
    if (list.rows.length >= OWN_REQUESTS_READ_LIMIT) return unreadable;
    // The viewer's OWN request that this workspace's needs read does not
    // carry (a buyer-kind request, or one made under another organization)
    // is still theirs, and the market map offers it to them as their own.
    // It opens as the buyer room shows it — the author's own row, with no
    // organization fact (no progress, no waiting hands, no candidates).
    list = await read("buyer");
    if (!list || list.kind !== "ok") return unreadable;
    row = list.rows.find((r) => r.id === requestId);
    if (row) branch = "buyer";
  }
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
