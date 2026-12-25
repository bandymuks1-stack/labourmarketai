import "server-only";

import { resolveCountryCode } from "@/lib/location/country-model";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { isEmptyDraftRow, marketDirection, type MarketDirection } from "@/lib/demand/market-direction";

/**
 * Customer/Buyer demand request service (Stage 2).
 *
 * Backed by public.customer_requests + public.save_customer_request
 * RPC (migration 0028). Gracefully returns kind: "needs-migration"
 * when the table/RPC are absent (42P01 / 42883).
 *
 * Privacy / safety:
 *   - User-scoped supabase client only. RLS limits SELECT/UPDATE to
 *     `profile_id = auth.uid() OR is_admin()`.
 *   - INSERT routes through the SECURITY DEFINER RPC.
 *   - Admin-only status promotions ('in_review', 'needs_followup',
 *     'approved', 'closed') are silently downgraded to 'submitted'
 *     inside the RPC when invoked by a non-admin owner.
 */

const RPC_NOT_FOUND_CODE = "42883";
const RELATION_NOT_FOUND_CODE = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

export type CustomerRequestStatus =
  | "draft"
  | "submitted"
  | "in_review"
  | "needs_followup"
  | "approved"
  | "closed";

export interface CustomerRequestRow {
  readonly id: string;
  readonly profileId: string;
  readonly customerId: string | null;
  readonly title: string;
  readonly needSummary: string | null;
  readonly country: string | null;
  readonly location: string | null;
  readonly roleOrWorkType: string | null;
  readonly teamSize: number | null;
  readonly startPeriod: string | null;
  readonly duration: string | null;
  readonly languageRequirement: string | null;
  readonly notes: string | null;
  /** Per-type fields with no dedicated column (the dashboard demand form stores
   *  role / location / skills / urgency / notes here via submit_demand_request). */
  readonly payload: Record<string, unknown> | null;
  readonly status: CustomerRequestStatus;
  readonly manualReviewNote: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * WHICH SIDE OF THE MARKET this row is. `kind` was always selectable on this
   * own-rows read and was simply never selected, so every consumer treated a
   * `"turime 20 suvirintojų"` OFFER as one more thing the organisation had
   * ASKED FOR. Derived through the one closed-set rule in
   * `@/lib/demand/market-direction`; `"other"` means an unrecognised kind and
   * is never rendered as either direction.
   */
  readonly direction: MarketDirection;
  /** Why a closed row is closed (lifecycle contract: completed / withdrawn /
   *  discarded); null when open or closed before outcomes were recorded. */
  readonly closedOutcome?: string | null;
  /** The organization the need is recorded for; null on a row that predates it. */
  readonly organizationId?: string | null;
  /** The viewer created this row. The organization-scoped list also shows
   *  colleagues' rows, whose DRAFTS only their creator can edit or discard. */
  readonly ownedByCaller?: boolean;
}

export type CustomerRequestsListResult =
  | { kind: "ok"; rows: readonly CustomerRequestRow[] }
  | { kind: "needs-migration" }
  | { kind: "error"; message: string };

export interface SaveCustomerRequestInput {
  readonly requestId?: string | null;
  readonly title: string;
  readonly needSummary?: string;
  readonly country?: string;
  readonly location?: string;
  readonly roleOrWorkType?: string;
  readonly teamSize?: number;
  readonly startPeriod?: string;
  readonly duration?: string;
  readonly languageRequirement?: string;
  readonly notes?: string;
  readonly status?: CustomerRequestStatus;
}

export type SaveCustomerRequestResult =
  | { kind: "ok"; requestId: string }
  | { kind: "needs-migration" }
  | { kind: "invalid"; message: string }
  | { kind: "error"; message: string };

function mapRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r: any,
): CustomerRequestRow {
  return {
    id: r.id as string,
    profileId: r.profile_id as string,
    customerId: (r.customer_id as string | null) ?? null,
    title: r.title as string,
    needSummary: (r.need_summary as string | null) ?? null,
    country: (r.country as string | null) ?? null,
    location: (r.location as string | null) ?? null,
    roleOrWorkType: (r.role_or_work_type as string | null) ?? null,
    teamSize: (r.team_size as number | null) ?? null,
    startPeriod: (r.start_period as string | null) ?? null,
    duration: (r.duration as string | null) ?? null,
    languageRequirement: (r.language_requirement as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    payload:
      r.payload && typeof r.payload === "object"
        ? (r.payload as Record<string, unknown>)
        : null,
    status: r.status as CustomerRequestStatus,
    manualReviewNote: (r.manual_review_note as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    // The stored `kind` is the market DIRECTION, not a label. Resolved once,
    // here, so no consumer has to know the kind vocabulary.
    direction: marketDirection((r.kind as string | null) ?? null),
    closedOutcome: (r.closed_outcome as string | null | undefined) ?? null,
    organizationId: (r.organization_id as string | null | undefined) ?? null,
  };
}

/** The demand kinds that belong to the EMPLOYER spine, both directions: the
 *  company's needs and an agency's offers. The company room and its needs door
 *  read exactly these, so a dual-role user's buyer service requests stay in
 *  the buyer room. ONE list (duplication audit ORG-4): the pages import it. */
export const EMPLOYER_DEMAND_KINDS = ["company_request", "agency_offer"] as const;

/** How many of an organization's rows its demand figures are counted from. */
export const DEMAND_READ_LIMIT = 500;

/** A list scoped to any of these is an employer read and must pass the Stage A
 *  workspace gate. */
const EMPLOYER_REQUEST_KINDS: ReadonlySet<string> = new Set(EMPLOYER_DEMAND_KINDS);

export async function listOwnCustomerRequests(
  /** Optional room scoping (W3 rows 7/8/25): the company room reads ONLY the
   *  employer demand kinds so a dual-role user's buyer service requests never
   *  leak into the company workspace. Omitted = all own rows (buyer room). */
  kinds?: readonly string[],
  /** The organization's own rows its demand figures are counted from
   *  (`getOrgDemandRollup`), newest first, by the same limit. For a page
   *  opened from one of those figures. */
  opts: { readonly behindRollup?: boolean } = {},
): Promise<CustomerRequestsListResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "ok", rows: [] };
  // Stage A workspace gate: a read scoped to employer demand kinds is an
  // employer surface read — it requires a resolved company workspace
  // (fail-closed via the ONE canonical resolver; never a silent empty).
  let workspaceOrganizationId: string | null = null;
  if (kinds && kinds.some((k) => EMPLOYER_REQUEST_KINDS.has(k))) {
    const employer = await requireEmployerCompany();
    if (!employer.ok) {
      return { kind: "error", message: `no_company_context:${employer.reason}` };
    }
    workspaceOrganizationId = employer.organizationId;
  }
  // `kind` carries the market direction. Selecting it adds no privilege —
  // this read is already `profile_id = auth.uid()` under
  // `customer_requests_select`; it was simply never asked for, which is
  // why an agency's OFFER rendered as one of its own needs.
  // `closed_outcome`: why a closed row is closed (lifecycle contract); while
  // its migration is unapplied the read falls back without it.
  const COLUMNS =
    "id, profile_id, customer_id, title, need_summary, country, location, role_or_work_type, team_size, start_period, duration, language_requirement, notes, payload, status, manual_review_note, created_at, updated_at, kind, organization_id";
  const ownRequestsQuery = (columns: string) => {
    let query = asAny(supabase).from("customer_requests").select(columns);
    // Every kind, as the rollup reads it: the kinds are told apart below,
    // after the limit, or the list would hold rows the figure never counted.
    if (opts.behindRollup && workspaceOrganizationId) {
      return query
        .eq("organization_id", workspaceOrganizationId)
        .order("created_at", { ascending: false })
        .limit(DEMAND_READ_LIMIT);
    }
    // THE ACTIVE WORKSPACE'S needs (audit 2026-10-20): a person running
    // companies A and B saw A's needs while working in B, and posted under the
    // wrong company. The same ONE filter scouting, the usage meter and the
    // employer capabilities use — this organization's needs (a colleague's
    // included: customer_requests_select admits has_org_demand_access), plus
    // the caller's own needs that predate organization attribution. The buyer
    // room keeps the caller's own rows only.
    query = workspaceOrganizationId
      ? query.or(demandsOfWorkspaceFilter(user.id, workspaceOrganizationId))
      : query.eq("profile_id", user.id);
    if (kinds && kinds.length > 0) query = query.in("kind", kinds);
    return query.order("created_at", { ascending: false }).limit(50);
  };
  let res = await ownRequestsQuery(`${COLUMNS}, closed_outcome`);
  if (res.error?.code === "42703") res = await ownRequestsQuery(COLUMNS);
  const { data, error } = res;
  if (error) {
    if (error.code === RELATION_NOT_FOUND_CODE) return { kind: "needs-migration" };
    return { kind: "error", message: error.message };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shown = (data ?? []).filter((r: any) => !isEmptyDraftRow(r) && (!kinds?.length || kinds.includes(r.kind)));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = shown.map((r: any) => ({ ...mapRow(r), ownedByCaller: r.profile_id === user.id }));
  return { kind: "ok", rows };
}

/**
 * Stage A decision — deliberately NOT employer-workspace-gated. This write is
 * the BUYER spine: its only caller is the buyer form (role `customer`), the
 * RPC attributes the row to the caller's own self-owned `customers` identity
 * (0028), and no organization attribution exists on this path at all. Buying
 * is a person-OR-company action (lib/config/roles.ts), so requiring a bound,
 * owned company here would fail-closed every legitimate person-buyer in their
 * personal space. Organization attribution for business buyers is Stage B
 * (row-level org scoping, owner-gated schema work), not a surface gate.
 */
export async function saveCustomerRequest(
  input: SaveCustomerRequestInput,
): Promise<SaveCustomerRequestResult> {
  const title = input.title.trim();
  if (title.length === 0 || title.length > 200) {
    return {
      kind: "invalid",
      message: "Title must be 1-200 characters.",
    };
  }
  // Bounded free text: these land in bare `text` columns (0028) with no
  // DB-side cap. Mirrors the title cap above.
  const FIELD_CAPS: Array<[string, string | null | undefined, number]> = [
    ["need_summary", input.needSummary, 4000],
    ["country", input.country, 100],
    ["location", input.location, 200],
    ["role_or_work_type", input.roleOrWorkType, 200],
    ["start_period", input.startPeriod, 100],
    ["duration", input.duration, 200],
    ["language_requirement", input.languageRequirement, 200],
    ["notes", input.notes, 4000],
  ];
  for (const [field, value, cap] of FIELD_CAPS) {
    if (value && value.trim().length > cap) {
      return {
        kind: "invalid",
        message: `${field} must be at most ${cap} characters.`,
      };
    }
  }
  // The country is an ISO code or a name resolved to one; nothing else is
  // stored. A request with none is invisible to every country filter.
  const country = resolveCountryCode(input.country ?? null);
  if (!country) {
    return { kind: "invalid", message: "Choose the country where the work takes place." };
  }
  const supabase = await createClient();
  const { data, error } = await asAny(supabase).rpc("save_customer_request", {
    p_request_id: input.requestId ?? null,
    p_title: title,
    p_need_summary: input.needSummary?.trim() || null,
    p_country: country,
    p_location: input.location?.trim() || null,
    p_role_or_work_type: input.roleOrWorkType?.trim() || null,
    p_team_size: input.teamSize ?? null,
    p_start_period: input.startPeriod?.trim() || null,
    p_duration: input.duration?.trim() || null,
    p_language_requirement: input.languageRequirement?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_status: input.status ?? "draft",
  });
  if (error) {
    if (error.code === RPC_NOT_FOUND_CODE) return { kind: "needs-migration" };
    return { kind: "error", message: error.message };
  }
  return { kind: "ok", requestId: data as string };
}
