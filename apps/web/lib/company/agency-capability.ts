/**
 * ONE meaning of "this organization acts as an agency" (owner decision
 * 2026-09-28, AGENCY CAPABILITY CONSISTENCY).
 *
 *   acts as agency = company_type 'staffing_agency'
 *                    OR the organization declared a workforce role
 *                       (workforce_provider / talent_provider / recruitment_partner)
 *
 * Production walk 2026-09-28: QA-SYNTHETIC Gama (a construction company that
 * declared workforce_provider + recruitment_partner) saw "Pakviesti klientą"
 * on Home — Home used the union — while the chat, the partners page and the
 * two SECURITY DEFINER RPCs accepted only company_type, so the invite ended
 * in "not an agency workspace". A construction company may legitimately also
 * provide workforce; its type is not rewritten to satisfy old code.
 *
 * The SQL twin is `public.company_acts_as_agency(uuid)` (migration
 * 20260928180000); both read the same two facts. This is a CAPABILITY rule,
 * never an authorization: membership / ownership / RLS still decide who may
 * act for the organization.
 */
export const AGENCY_CAPABILITY_ROLES = [
  "workforce_provider",
  "talent_provider",
  "recruitment_partner",
] as const;

export function actsAsAgency(
  companyType: string | null | undefined,
  capabilities: readonly string[],
): boolean {
  if (companyType === "staffing_agency") return true;
  return AGENCY_CAPABILITY_ROLES.some((r) => capabilities.includes(r));
}

/**
 * The declared roles that make an organization a client (a buyer of people or
 * of a subcontractor). OI-195: a declared `client` counts as well as
 * `employer` — an agency that also buys must not have to call itself an
 * employer to post a need.
 */
export const CLIENT_CAPABILITY_ROLES = ["employer", "client"] as const;

/**
 * Does the organization ALSO act as a client (a buyer of people)? An agency by
 * company type only is agency-only; any other type, or one that declared the
 * `employer` or `client` role, is a client as well. Capability answer, never
 * authority.
 */
export function actsAsClient(
  companyType: string | null | undefined,
  capabilities: readonly string[],
): boolean {
  return companyType !== "staffing_agency" || CLIENT_CAPABILITY_ROLES.some((r) => capabilities.includes(r));
}

export type NeedsAudience = "need" | "offer";

/**
 * The SIDES the /dashboard/company/needs page shows (OI-195, owner
 * 2026-12-09: one organization may look for workers and subcontractors AND
 * offer its own capacity at the same time, with no limit by its type or by a
 * single role). EVERY organization gets the `need` side, so an agency can also
 * publish a need of its own; an agency-capable one gets the `offer` side as
 * well, side by side — never an either/or switch. `primary` is
 * the side whose intake the page opens (the `?audience=` deep link when it
 * names an available side, else each organization's previous default).
 * Capability answer only: it selects an already-allowed demand kind and
 * grants nothing.
 */
export function resolveNeedsSides(input: {
  companyType: string | null | undefined;
  capabilities: readonly string[];
  requested?: string | null;
}): { sides: readonly NeedsAudience[]; primary: NeedsAudience } {
  const agency = actsAsAgency(input.companyType, input.capabilities);
  const sides: NeedsAudience[] = agency ? ["need", "offer"] : ["need"];
  const fallback: NeedsAudience =
    input.companyType === "staffing_agency" ? "offer" : "need";
  const requested = input.requested === "offer" || input.requested === "need" ? input.requested : null;
  const primary = requested && sides.includes(requested) ? requested : fallback;
  return { sides, primary };
}

/**
 * The /dashboard/company/needs PRIMARY side (ORG-2). Not an agency -> "need".
 * Agency-only -> "offer" (unchanged: its home and scouting doors keep leading
 * to what it offers; the needs page itself also holds the need side, OI-195:
 * `resolveNeedsSides`). BOTH agency and client (a construction company that
 * also supplies people) -> both doors are available; the primary one keeps what each organization saw
 * before (type staffing_agency -> offer, any other type -> need) unless a
 * deep link asks for the other. It grants nothing.
 */
export function resolveNeedsAudience(input: {
  companyType: string | null | undefined;
  capabilities: readonly string[];
  requested?: string | null;
}): { audience: NeedsAudience; canChoose: boolean } {
  // The shape the home and scouting doors read. An organization that declared
  // only supply roles keeps its one offer door there.
  const agency = actsAsAgency(input.companyType, input.capabilities);
  if (agency && !actsAsClient(input.companyType, input.capabilities)) return { audience: "offer", canChoose: false };
  return { audience: resolveNeedsSides(input).primary, canChoose: agency };
}
