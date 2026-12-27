import "server-only";

import { getTranslations } from "next-intl/server";

import { createClient } from "@/lib/supabase/server";

import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import {
  listAgencyConnections,
  listAgencyOfferProgress,
  listSharedRequestsForAgency,
} from "@/lib/agency/bridge-read";
import { isMissingTableCode } from "@/lib/agency/clients-model";
import { listAgencyPlacements } from "@/lib/agency/delegation-read";
import { listMyFinanceRecords } from "@/lib/finance/finance";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import {
  buildAgencyBusinessView,
  type AgencyBusinessView,
  type BusinessFinanceRecord,
  type BusinessRosterWorker,
  type ReadOf,
} from "@/lib/agency/agency-business-model";

export type AgencyBusinessRead =
  | { kind: "ok"; view: AgencyBusinessView; agencyCompanyId: string }
  /** Not an agency workspace (or no company): the home shows nothing extra. */
  | { kind: "none" };

/**
 * THE AGENCY HOME'S BUSINESS READ — the SAME canonical reads the partners
 * page, the bell and the agency chat already perform (bridge connections,
 * shared requests, offer progress, placements, roster), plus the agency's own
 * finance register, handed to the pure `buildAgencyBusinessView`. All reads
 * run under the signed-in person's RLS; nothing is read with a service key,
 * nothing is written. Any failure degrades that part to "unknown".
 */
export async function loadAgencyBusiness(): Promise<AgencyBusinessRead> {
  try {
    const company = await requireEmployerCompany();
    if (!company.ok) return { kind: "none" };
    const companyRead = await getAccessibleCompanyById(company.companyId);
    if (companyRead.kind !== "ok" || !companyRead.row) return { kind: "none" };
    // The ONE agency rule (lib/company/agency-capability): type OR declared role.
    if (!(await readActsAsAgency(companyRead.row.companyType, company.organizationId))) return { kind: "none" };
    const agencyCompanyId = companyRead.row.id;

    const [connections, shared, progress, placements, roster, finance, ownOfferIds, tProf, tChat] = await Promise.all([
      listAgencyConnections(agencyCompanyId),
      listSharedRequestsForAgency(),
      listAgencyOfferProgress(),
      listAgencyPlacements(),
      listActiveCompanyWorkers(agencyCompanyId),
      listMyFinanceRecords({ companyId: agencyCompanyId }),
      readOwnOfferIds(agencyCompanyId),
      getTranslations("professions"),
      getTranslations("conversation.chat"),
    ]);

    const rosterRead: ReadOf<BusinessRosterWorker> =
      roster.kind === "ok"
        ? {
            kind: "ok",
            rows: roster.rows.map((w) => ({
              workerId: w.workerId,
              label: w.displayName ?? (w.email ? w.email.split("@")[0]! : tChat("unnamedPerson")),
              status: w.status,
              availabilityStatus: w.availabilityStatus,
              locationCountry: w.locationCountry,
              professionNames: w.professions
                .flatMap((e) => [
                  professionDisplayName(e, (slug) => (tProf.has(slug as never) ? tProf(slug as never) : null)),
                  e.slug ? e.slug.replace(/[_-]+/g, " ") : null,
                ])
                .filter((n): n is string => !!n),
            })),
          }
        : { kind: "error" };

    const financeRead: ReadOf<BusinessFinanceRecord> =
      finance.status === "ok" && !finance.error
        ? {
            kind: "ok",
            rows: finance.records.map((r) => ({
              recordType: r.recordType,
              status: r.status,
              amountCents: r.amountCents,
              currency: r.currency,
              companyId: r.companyId,
            })),
          }
        : { kind: "error" };

    const view = buildAgencyBusinessView({
      agencyCompanyId,
      connections,
      shared,
      progress,
      placements: placements.kind === "ok" ? { kind: "ok", rows: placements.rows } : { kind: "error" },
      roster: rosterRead,
      finance: financeRead,
      ownOfferIds,
      now: new Date(),
    });
    return { kind: "ok", view, agencyCompanyId };
  } catch {
    return { kind: "none" };
  }
}

/** The most offers one agency's pipeline counts read; above it, "unknown". */
/** Kept under the server's 1000-row cap (the read asks for one more). */
const OWN_OFFER_READ_LIMIT = 999;

/**
 * Which offers THIS agency made: `agency_candidate_offers` rows of this agency
 * company, under the person's session (RLS `agency_candidate_offers_select`:
 * owns_company(agency_company_id)). The progress RPC covers every agency the
 * account owns, so the pipeline counts only these. A failed or truncated read
 * is null — the counts then say "could not read", never a mixed figure.
 */
async function readOwnOfferIds(agencyCompanyId: string): Promise<ReadonlySet<string> | null> {
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any)
      .from("agency_candidate_offers")
      .select("id")
      .eq("agency_company_id", agencyCompanyId)
      .limit(OWN_OFFER_READ_LIMIT + 1);
    if (error || !Array.isArray(data) || data.length > OWN_OFFER_READ_LIMIT) return null;
    const ids = new Set((data as { id: unknown }[]).map((r) => String(r.id)));
    // A partner's candidate this agency forwarded: its offer row is closed to a direct read until the
    // worker accepts (20261210121000), so its id comes from the proposal. Before that migration the
    // table does not exist and there is nothing to add.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const forwarded = await (supabase as any)
      .from("agency_partner_candidate_proposals")
      .select("offer_id, agency_partner_request_shares!inner(agency_partnerships!inner(lead_company_id))")
      .eq("agency_partner_request_shares.agency_partnerships.lead_company_id", agencyCompanyId)
      .not("offer_id", "is", null)
      .limit(OWN_OFFER_READ_LIMIT + 1);
    if (forwarded.error) return isMissingTableCode(forwarded.error.code) ? ids : null;
    if (!Array.isArray(forwarded.data) || forwarded.data.length > OWN_OFFER_READ_LIMIT) return null;
    for (const r of forwarded.data as { offer_id: unknown }[]) ids.add(String(r.offer_id));
    return ids;
  } catch {
    return null;
  }
}
