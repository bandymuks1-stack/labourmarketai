import "server-only";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { canLinkFinanceToCompany } from "@/lib/finance/finance-model";
import { isIsoDay } from "@/lib/journal/hours-export";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import type { AcceptanceAct } from "@/lib/work-hours/acceptance-act";
import { readAcceptanceAct } from "@/lib/work-hours/acceptance-act-read";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ActDraftContext = {
  projectId: string;
  organizationId: string;
  from: string;
  to: string;
  readonly reviewedTotal: AcceptanceAct["total"];
};

/** The link supplies identifiers and dates only. Read authority and evidence again
 * when opening the form and when the user explicitly saves their manual draft. */
export async function readActDraftPreparation(input: {
  projectId?: unknown;
  organizationId?: unknown;
  from?: unknown;
  to?: unknown;
}) {
  const { projectId, organizationId, from, to } = input;
  if (typeof projectId !== "string" || !UUID.test(projectId) ||
      typeof organizationId !== "string" || !UUID.test(organizationId) ||
      !isIsoDay(from) || !isIsoDay(to)) return { status: "unavailable" } as const;

  // Journal rows carry lowercase database UUIDs; the act compares those IDs exactly.
  const canonicalProjectId = projectId.toLowerCase();
  const employer = await resolveEmployerCompanyContext();
  if (employer.kind !== "ok" || employer.organizationId !== organizationId.toLowerCase() ||
      !canLinkFinanceToCompany(employer) || !(await callerManagesProject(canonicalProjectId))) {
    return { status: "unavailable" } as const;
  }
  // The download accepts either order of the two dates.
  const range = from <= to ? { start: from, end: to } : { start: to, end: from };
  const act = await readAcceptanceAct(canonicalProjectId, range, employer.organizationId);
  if (act.status !== "ok") {
    return { status: act.status === "empty" ? "empty" : "unavailable" } as const;
  }

  return {
    status: "ok",
    context: {
      projectId: canonicalProjectId,
      organizationId: employer.organizationId,
      from: range.start,
      to: range.end,
      reviewedTotal: act.act.total,
    },
    companyId: employer.companyId,
    contractor: act.contractor,
  } as const;
}
