import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { listReceivedOffers, OPEN_TEAM_OFFER_SCAN_LIMIT } from "@/lib/company/team-offer";
import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";
import { readCompanyDemandsResult } from "@/lib/scouting/scouting";
import { createClient } from "@/lib/supabase/server";

/**
 * WHICH COMPANY the crews and people of one project come from (3.42), from
 * records that already exist and the caller already reads:
 *   - a crew that came through a COMPANY offer on one of the organization's
 *     own needs: the offer names its direct supplier and nobody further down
 *     (decision 0033). A brigade offer records no company, so it names none;
 *   - a person on the active roster of the project's own company.
 * Asked only while acting for the project's own organization. Anything not
 * recorded, not read or past the bound names no company.
 */
export interface ProjectCompanies {
  /** Team assignment id → the company whose offer brought that crew. One read
   *  per need, so it is a promise the page streams and never waits for; a
   *  failed read names no company. */
  readonly suppliers: Promise<ReadonlyMap<string, string>>;
  readonly own: { readonly name: string; readonly workerIds: ReadonlySet<string> } | null;
}

const NONE: ProjectCompanies = { suppliers: Promise.resolve(new Map()), own: null };

/** What list_team_offers_for_request_v1/v2 answers for an organization with no
 *  recorded display name: the function's own word, never a company's name. */
const UNNAMED_ORGANIZATION = "Team";

export async function readProjectCompanies(
  projectOrganizationId: string | null,
  teamRows: readonly TeamAssignmentRow[],
  workerIds: readonly string[],
): Promise<ProjectCompanies> {
  if (!projectOrganizationId) return NONE;
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok" || ctx.organizationId !== projectOrganizationId) return NONE;
  const suppliers = readSuppliers(teamRows).catch(() => new Map<string, string>());
  const own = await readOwnRoster(ctx.companyId, workerIds).catch(() => new Set<string>());
  return { suppliers, own: own.size > 0 ? { name: ctx.organizationName, workerIds: own } : null };
}

async function readSuppliers(teamRows: readonly TeamAssignmentRow[]): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  if (teamRows.length === 0) return out;
  const demands = await readCompanyDemandsResult();
  if (!demands) return out;
  // A need recorded after the last crew came cannot have brought it. Closed
  // needs stay in: closing a need does not end the work it started.
  const lastAssigned = Math.max(...teamRows.map((r) => Date.parse(r.assignedAt)));
  const needs = demands.rows
    .filter((d) => d.status !== "draft" && Date.parse(d.createdAt) <= lastAssigned)
    .slice(0, OPEN_TEAM_OFFER_SCAN_LIMIT);
  const assignments = new Set(teamRows.map((r) => r.id));
  for (const read of await Promise.all(needs.map((d) => listReceivedOffers(d.id)))) {
    if (read.status !== "ok") continue;
    for (const offer of read.rows) {
      const name = offer.teamName.trim();
      if (offer.offerKind !== "organization" || !name || name === UNNAMED_ORGANIZATION) continue;
      if (offer.assignmentId && assignments.has(offer.assignmentId)) out.set(offer.assignmentId, name);
    }
  }
  return out;
}

async function readOwnRoster(companyId: string, workerIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(workerIds)].filter(Boolean);
  const out = new Set<string>();
  const supabase = (await createClient()) as SupabaseClient;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from("company_workers")
      .select("worker_id")
      .eq("company_id", companyId)
      .eq("status", "active")
      .in("worker_id", ids.slice(i, i + 100));
    if (error) return new Set();
    for (const r of (data ?? []) as { worker_id: string }[]) out.add(r.worker_id);
  }
  return out;
}
