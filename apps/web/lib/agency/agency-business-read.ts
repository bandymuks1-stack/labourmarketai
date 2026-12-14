import "server-only";

import { getTranslations } from "next-intl/server";

import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import {
  listAgencyConnections,
  listAgencyOfferProgress,
  listSharedRequestsForAgency,
} from "@/lib/agency/bridge-read";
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

    const [connections, shared, progress, placements, roster, finance, tProf, tChat] = await Promise.all([
      listAgencyConnections(agencyCompanyId),
      listSharedRequestsForAgency(),
      listAgencyOfferProgress(),
      listAgencyPlacements(),
      listActiveCompanyWorkers(agencyCompanyId),
      listMyFinanceRecords({ companyId: agencyCompanyId }),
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
      now: new Date(),
    });
    return { kind: "ok", view, agencyCompanyId };
  } catch {
    return { kind: "none" };
  }
}
