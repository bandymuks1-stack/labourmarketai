import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readWithheldOffers } from "@/lib/agency/withheld-offers";
import { RECEIVER_CANDIDATE_OFFER_LIMIT, readOfferedCandidatesForRequest } from "@/lib/agency/bridge-read";
import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { isLabourDemandRow } from "@/lib/demand/market-direction";
import { createClient } from "@/lib/supabase/server";
import type { EmployerCompanyContext } from "./employer-company-context";
import { RECEIVER_TEAM_OFFER_LIMIT, listReceivedOffers, listSentOffers } from "./team-offer";

export type OfferNoticeKind = "team" | "candidate";

type Employer = Pick<Extract<EmployerCompanyContext, { kind: "ok" }>, "organizationId" | "companyId" | "role" | "isCreator">;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEAM_STATUSES = ["offered", "accepted", "declined", "withdrawn", "assigned"] as const;
const CANDIDATE_STATUSES = ["offered", "accepted", "declined", "withdrawn"] as const;

export function offerNoticeId(value: unknown) {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

export function offerNoticeKind(value: unknown): OfferNoticeKind | null {
  return value === "team" || value === "candidate" ? value : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(client: SupabaseClient): any {
  return client;
}

async function ownsCompany(client: SupabaseClient, employer: Employer): Promise<boolean> {
  if (employer.role !== "owner" && employer.role !== "admin" && employer.isCreator !== true) return false;
  const { data, error } = await db(client).rpc("owns_company", { c: employer.companyId });
  if (error) throw error;
  return data === true;
}

/** The locator IDs never grant authority. The exact demand is checked in the
 * acting workspace before either reader applies the existing receiver policy. */
export async function readReceivedOfferNotice(
  employer: Employer, kind: OfferNoticeKind, requestHint: string | null, offerId: string,
) {
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError) return { kind: "unavailable" } as const;
    if (!user) return { kind: "missing" } as const;

    let requestId = requestHint;
    if (kind === "candidate") {
      if (!(await ownsCompany(client, employer))) return { kind: "missing" } as const;
      const { data: anchor, error } = await db(client).from("agency_candidate_offers").select("request_id")
        .eq("id", offerId).eq("client_company_id", employer.companyId).maybeSingle();
      if (error) return { kind: "unavailable" } as const;
      const actual = offerNoticeId(anchor?.request_id);
      if (!actual || (requestHint && requestHint !== actual)) return { kind: "missing" } as const;
      requestId = actual;
    }
    if (!requestId) return { kind: "missing" } as const;

    const { data: demand, error } = await db(client).from("customer_requests")
      .select("title,status,country,kind,payload,profile_id")
      .eq("id", requestId)
      .or(demandsOfWorkspaceFilter(user.id, employer.organizationId))
      .maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    if (!demand || !isLabourDemandRow(demand)) return { kind: "missing" } as const;
    const title = typeof demand.title === "string" ? demand.title : "";

    if (kind === "team") {
      const result = await listReceivedOffers(requestId);
      if (result.status !== "ok") return { kind: "unavailable" } as const;
      const offer = result.rows.find((row) => row.offerId === offerId);
      return offer
        ? { kind: "team", offer, title, country: (demand.country as string | null) ?? null, needOpen: demand.status === "submitted" } as const
        : { kind: result.rows.length >= RECEIVER_TEAM_OFFER_LIMIT ? "unavailable" : "missing" } as const;
    }

    if (demand.profile_id !== user.id) return { kind: "missing" } as const;

    // The existing canonical client reader also requires a live connection
    // and share and never exposes the supplier's personal profile.
    const offers = await readOfferedCandidatesForRequest(requestId);
    if (!offers) return { kind: "unavailable" } as const;
    const offer = offers.find((row) => row.offerId === offerId);
    return offer
      ? { kind: "candidate", offer, title, needOpen: demand.status !== "closed" } as const
      : { kind: offers.length >= RECEIVER_CANDIDATE_OFFER_LIMIT ? "unavailable" : "missing" } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function readSentTeamOfferNotice(employer: Employer, offerId: string) {
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError) return { kind: "unavailable" } as const;
    if (!user) return { kind: "missing" } as const;
    const { data, error } = await db(client).from("team_demand_offers")
      .select("team_org_id,status").eq("id", offerId).maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    const status = TEAM_STATUSES.find((entry) => entry === data?.status);
    if (!status) return { kind: "missing" } as const;

    const sameWorkspace = data.team_org_id === employer.organizationId;
    if (sameWorkspace) {
      const manager = await db(client).rpc("manages_organization", { org: employer.organizationId });
      if (manager.error) return { kind: "unavailable" } as const;
      if (manager.data !== true && !(await ownsCompany(client, employer))) {
        return { kind: "missing" } as const;
      }
    } else {
      // People already shows the caller's own standalone brigades. An
      // unrelated managed team/organization is never inferred from table RLS.
      const team = await db(client).from("organizations").select("id")
        .eq("id", data.team_org_id).eq("organization_type", "team").eq("owner_profile_id", user.id).maybeSingle();
      if (team.error) return { kind: "unavailable" } as const;
      if (!team.data) return { kind: "missing" } as const;
    }

    const result = await listSentOffers(data.team_org_id);
    const summary = result.status === "ok" ? result.rows.find((row) => row.offerId === offerId) : undefined;
    // The own offer table can still attest its state if a long history or a
    // removed demand keeps it out of the named summary.
    return { kind: "sent-team", status, summary } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function readSentCandidateOfferNotice(employer: Employer, offerId: string) {
  try {
    const client = await createClient();
    if (!(await ownsCompany(client, employer))) return { kind: "missing" } as const;
    const { data, error } = await db(client).from("agency_candidate_offers")
      .select("status,agency_client_request_shares!inner(status),agency_client_connections!inner(status)")
      .eq("id", offerId).eq("agency_company_id", employer.companyId)
      .eq("agency_client_request_shares.status", "active").eq("agency_client_connections.status", "active")
      .maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    // A partner's candidate whose worker is still withheld is not readable as a
    // row; its state is.
    const hidden = data
      ? null
      : ((await readWithheldOffers(client)) ?? []).find((row) => row.offerId === offerId);
    const status = CANDIDATE_STATUSES.find((entry) => entry === (data?.status ?? hidden?.status));
    return status ? { kind: "sent-candidate", status } as const : { kind: "missing" } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}
