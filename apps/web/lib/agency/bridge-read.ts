import "server-only";

import { cache } from "react";
import { readBookingRegister } from "@/lib/booking/read-booking-register";

import { createClient } from "@/lib/supabase/server";
import {
  ZERO_BRIDGE_SPINE_COUNTS,
  countPendingConnectionInvites,
  countSharesAwaitingOffer,
  isMissingRpcCode,
  isMissingTableCode,
  mergeClientConnectionStates,
  type AgencyConnection,
  type AgencyConnectionsState,
  type BridgeSpineCounts,
  type ClientConnectionInvite,
  type ClientInviteDeliveriesState,
  type ClientInvitesState,
  type OfferProgressRow,
  type OfferProgressState,
  type OfferedCandidateRow,
  type SharedRequestRow,
  type SharedRequestsState,
} from "@/lib/agency/bridge-model";
import { readCompanyDemandsResult } from "@/lib/scouting/scouting";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getOwnedCompanyById } from "@/lib/company/company-setup";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import { listAgencyPlacements } from "@/lib/agency/delegation-read";
import { AGENCY_CLIENT_PROPOSED_ROLE } from "@/lib/invitations/model";
import { listMySentInvitations } from "@/lib/invitations/network";

/**
 * Real two-subject bridge — read services (issue #859), backed by migration
 * 20260723180000.
 *
 * THAT MIGRATION IS APPLIED. Read on production 2026-09-14:
 * `agency_client_connections`, `agency_client_request_shares` and
 * `agency_candidate_offers` all exist with RLS enabled, the share SELECT
 * policy carries its `owns_company(c.client_company_id)` clause, and
 * `unshare_request_v1(uuid)` is present — with 2 connections, 1 ACTIVE share
 * and 2 offers actually stored. The header this comment replaces still said
 * the migration was an unapplied owner-gated draft and that every read
 * reports `needs-migration`; that stopped being true and made a live store
 * look dormant. The `needs-migration` branches below stay exactly as they
 * are: they are the honest degradation for an environment where the table is
 * absent, not a statement about production.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(v: unknown): any {
  return v;
}

/** AGENCY side: connections owned by the caller's agency company. */
export async function listAgencyConnections(
  agencyCompanyId: string,
): Promise<AgencyConnectionsState> {
  const supabase = await createClient();
  try {
    const { data, error } = await asAny(supabase)
      .from("agency_client_connections")
      .select("id, agency_company_id, client_company_id, invited_email, status, created_at")
      .eq("agency_company_id", agencyCompanyId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      if (isMissingTableCode(error.code)) return { kind: "needs-migration" };
      console.error("[bridge] connections read failed:", error.code);
      return { kind: "error" };
    }
    return {
      kind: "ok",
      rows: (data ?? []).map(
        (r: Record<string, unknown>): AgencyConnection => ({
          id: r.id as string,
          agencyCompanyId: r.agency_company_id as string,
          clientCompanyId: (r.client_company_id as string | null) ?? null,
          invitedEmail: r.invited_email as string,
          status: r.status as AgencyConnection["status"],
          createdAt: r.created_at as string,
        }),
      ),
    };
  } catch {
    return { kind: "error" };
  }
}

/** CLIENT side: connection invites addressed to the caller's own email. RLS on
 *  the connection table already scopes by `invited_email = jwt email`, so a
 *  plain select returns only the caller's invites (no email is leaked). */
export async function listMyConnectionInvites(): Promise<ClientInvitesState> {
  return readMyConnectionInvitesOnce();
}

/**
 * REQUEST-SCOPED bridge reads (perf 2026-10-22). One `/dashboard/company`
 * render asked the same argument-less bridge questions from several places —
 * the page's partners strip, the organization doors, the chat starter
 * context, the opening brief and the bell's bridge count — each a separate
 * round trip with the same answer. React `cache()` deduplicates within ONE
 * render only: every navigation reads again, and a server action (no render)
 * reads itself, so a connection accepted or an offer made is never answered
 * from an earlier read. Callers treat the results as read-only (none mutates
 * them in place).
 */
const readMyConnectionInvitesOnce = cache(async (): Promise<ClientInvitesState> =>
  readMyConnectionInvites(),
);
const readSharedRequestsForAgencyOnce = cache(async (): Promise<SharedRequestsState> =>
  readSharedRequestsForAgency(),
);
const readAgencyOfferProgressOnce = cache(async (): Promise<OfferProgressState> =>
  readAgencyOfferProgress(),
);

async function readMyConnectionInvites(): Promise<ClientInvitesState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { kind: "ok", rows: [] };
  try {
    const { data, error } = await asAny(supabase)
      .from("agency_client_connections")
      .select("id, invited_email, status, created_at, agency_company_id, companies!agency_client_connections_agency_company_id_fkey(display_name, legal_name)")
      .eq("invited_email", user.email.toLowerCase())
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingTableCode(error.code)) return { kind: "needs-migration" };
      // The embedded FK alias may not resolve in every schema cache; fall back.
      const fb = await asAny(supabase)
        .from("agency_client_connections")
        .select("id, invited_email, status, created_at")
        .eq("invited_email", user.email.toLowerCase())
        .order("created_at", { ascending: false })
        .limit(100);
      if (fb.error) {
        if (isMissingTableCode(fb.error.code)) return { kind: "needs-migration" };
        return { kind: "error" };
      }
      return {
        kind: "ok",
        rows: (fb.data ?? []).map(
          (r: Record<string, unknown>): ClientConnectionInvite => ({
            id: r.id as string,
            agencyName: "—",
            invitedEmail: r.invited_email as string,
            status: r.status as ClientConnectionInvite["status"],
            createdAt: r.created_at as string,
          }),
        ),
      };
    }
    return {
      kind: "ok",
      rows: (data ?? []).map((r: Record<string, unknown>): ClientConnectionInvite => {
        const co = (r.companies ?? {}) as { display_name?: string; legal_name?: string };
        return {
          id: r.id as string,
          agencyName: co.display_name || co.legal_name || "—",
          invitedEmail: r.invited_email as string,
          status: r.status as ClientConnectionInvite["status"],
          createdAt: r.created_at as string,
        };
      }),
    };
  } catch {
    return { kind: "error" };
  }
}

/**
 * CLIENT side, keyed by the COMPANY: active connections whose
 * `client_company_id` is the caller's own company. The invite read above is
 * keyed by the invited EMAIL, so a connection accepted by another owner of
 * the same company, or under an address the caller no longer signs in with,
 * never reached the partners door although the connection SELECT policy
 * (migration 20260723180000 §1, `owns_company(client_company_id)`) already
 * admits it. Same table, same policy, one bounded read — `agency_clients`
 * is NOT used (it carries no client-side predicate).
 */
export async function listMyClientConnections(
  clientCompanyId: string,
): Promise<ClientInvitesState> {
  const supabase = await createClient();
  const toRow = (r: Record<string, unknown>): ClientConnectionInvite => {
    const co = (r.companies ?? {}) as { display_name?: string; legal_name?: string };
    return {
      id: r.id as string,
      agencyName: co.display_name || co.legal_name || "\u2014",
      invitedEmail: r.invited_email as string,
      status: r.status as ClientConnectionInvite["status"],
      createdAt: r.created_at as string,
    };
  };
  try {
    const { data, error } = await asAny(supabase)
      .from("agency_client_connections")
      .select("id, invited_email, status, created_at, agency_company_id, companies!agency_client_connections_agency_company_id_fkey(display_name, legal_name)")
      .eq("client_company_id", clientCompanyId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingTableCode(error.code)) return { kind: "needs-migration" };
      // The embedded FK alias may not resolve in every schema cache; fall back.
      const fb = await asAny(supabase)
        .from("agency_client_connections")
        .select("id, invited_email, status, created_at")
        .eq("client_company_id", clientCompanyId)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(100);
      if (fb.error) {
        if (isMissingTableCode(fb.error.code)) return { kind: "needs-migration" };
        console.error("[bridge] client connections read failed:", fb.error.code);
        return { kind: "error" };
      }
      return { kind: "ok", rows: (fb.data ?? []).map(toRow) };
    }
    return { kind: "ok", rows: (data ?? []).map(toRow) };
  } catch {
    return { kind: "error" };
  }
}

/**
 * CLIENT side, complete: the invites addressed to the caller's email PLUS
 * every active connection the caller's company owns, as ONE list (pure
 * merge in `bridge-model`). Either read failing makes the list UNKNOWN.
 */
export async function listMyClientBridgeConnections(
  clientCompanyId: string,
): Promise<ClientInvitesState> {
  const [byEmail, byCompany] = await Promise.all([
    listMyConnectionInvites(),
    listMyClientConnections(clientCompanyId),
  ]);
  return mergeClientConnectionStates(byEmail, byCompany);
}

/** AGENCY side: requests connected clients shared with the caller-agency. */
export async function listSharedRequestsForAgency(): Promise<SharedRequestsState> {
  return readSharedRequestsForAgencyOnce();
}

async function readSharedRequestsForAgency(): Promise<SharedRequestsState> {
  const supabase = await createClient();
  try {
    const { data, error } = await asAny(supabase).rpc("list_shared_requests_for_agency_v1");
    if (error) {
      if (isMissingTableCode(error.code) || error.code === "42883" || error.code === "PGRST202") {
        return { kind: "needs-migration" };
      }
      console.error("[bridge] shared-requests read failed:", error.code);
      return { kind: "error" };
    }
    return {
      kind: "ok",
      rows: (data ?? []).map(
        (r: Record<string, unknown>): SharedRequestRow => ({
          shareId: r.share_id as string,
          connectionId: r.connection_id as string,
          requestId: r.request_id as string,
          title: (r.title as string | null) ?? "—",
          roleText: (r.role_text as string | null) ?? null,
          country: (r.country as string | null) ?? null,
          status: (r.status as string | null) ?? "draft",
          sharedAt: r.shared_at as string,
        }),
      ),
    };
  } catch {
    return { kind: "error" };
  }
}

/**
 * CLIENT side: what this client is CURRENTLY disclosing, per connection.
 *
 * The agency has always been able to see what was shared with it
 * (`list_shared_requests_for_agency_v1`); the client doing the disclosing
 * could not see or withdraw it, and the only withdrawal available was
 * revoking the whole relationship. This read closes that half with the
 * authority that already exists: `agency_client_request_shares_select`
 * (migration 20260723180000 §2) admits the client owner of the connection,
 * and the client owns the `customer_requests` rows the titles come from, so
 * no RPC and no new grant is needed.
 *
 * `connectionIds` NARROWS, never widens: a caller who happens to own both an
 * agency and a client company sees only the connections this surface listed
 * for them, not everything RLS would allow.
 */
export async function listSharedRequestsByClient(
  connectionIds: readonly string[],
): Promise<SharedRequestsState> {
  const ids = connectionIds.slice(0, 100);
  if (ids.length === 0) return { kind: "ok", rows: [] };
  const supabase = await createClient();
  const map = (r: Record<string, unknown>, req: Record<string, unknown>): SharedRequestRow => ({
    shareId: r.id as string,
    connectionId: r.connection_id as string,
    requestId: r.request_id as string,
    title: (req.title as string | null) ?? "\u2014",
    roleText: (req.role_or_work_type as string | null) ?? null,
    country: (req.country as string | null) ?? null,
    status: (req.status as string | null) ?? "draft",
    sharedAt: r.created_at as string,
  });
  try {
    const { data, error } = await asAny(supabase)
      .from("agency_client_request_shares")
      .select(
        "id, connection_id, request_id, created_at, customer_requests!agency_client_request_shares_request_id_fkey(title, role_or_work_type, country, status)",
      )
      .in("connection_id", ids)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      if (isMissingTableCode(error.code)) return { kind: "needs-migration" };
      // The embedded FK alias may not resolve in every schema cache; the
      // share rows still answer "what is disclosed", which is the point.
      const fb = await asAny(supabase)
        .from("agency_client_request_shares")
        .select("id, connection_id, request_id, created_at")
        .in("connection_id", ids)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(200);
      if (fb.error) {
        if (isMissingTableCode(fb.error.code)) return { kind: "needs-migration" };
        console.error("[bridge] client shares read failed:", fb.error.code);
        return { kind: "error" };
      }
      return {
        kind: "ok",
        rows: (fb.data ?? []).map((r: Record<string, unknown>) => map(r, {})),
      };
    }
    return {
      kind: "ok",
      rows: (data ?? []).map((r: Record<string, unknown>) =>
        map(r, (r.customer_requests ?? {}) as Record<string, unknown>),
      ),
    };
  } catch {
    return { kind: "error" };
  }
}

/** AGENCY side: the caller-agency's offers + derived client-review stage. */
export async function listAgencyOfferProgress(): Promise<OfferProgressState> {
  return readAgencyOfferProgressOnce();
}

async function readAgencyOfferProgress(): Promise<OfferProgressState> {
  const supabase = await createClient();
  try {
    const { data, error } = await asAny(supabase).rpc("list_agency_offer_progress_v1");
    if (error) {
      if (isMissingTableCode(error.code) || error.code === "42883" || error.code === "PGRST202") {
        return { kind: "needs-migration" };
      }
      console.error("[bridge] offer-progress read failed:", error.code);
      return { kind: "error" };
    }
    return {
      kind: "ok",
      rows: (data ?? []).map(
        (r: Record<string, unknown>): OfferProgressRow => ({
          offerId: r.offer_id as string,
          requestId: r.request_id as string,
          workerId: typeof r.worker_id === "string" ? r.worker_id : null,
          offerStatus: r.offer_status as OfferProgressRow["offerStatus"],
          reviewStage: r.review_stage as OfferProgressRow["reviewStage"],
          createdAt: r.created_at as string,
        }),
      ),
    };
  } catch {
    return { kind: "error" };
  }
}

/**
 * AGENCY side: the connection invitations this agency DELIVERED — the
 * `invite_company` rows marked `agency_client` in the caller's own sent list
 * (the primitive's read, inviter-pinned by `listMySentInvitations`). The
 * partners door pairs each pending connection with its invitation by
 * address, so it can state the real delivery outcome (`not_sent` until a
 * provider acknowledged a send) and offer a fresh link. A failed read is
 * UNKNOWN, never "no invitation was sent".
 */
export async function listMyClientInviteDeliveries(): Promise<ClientInviteDeliveriesState> {
  try {
    const read = await listMySentInvitations();
    if (read.status === "needs-migration") return { kind: "needs-migration" };
    if (read.status !== "ok") return { kind: "error" };
    return {
      kind: "ok",
      rows: read.items
        .filter(
          (i) =>
            i.invitationType === "invite_company" &&
            i.proposedRole === AGENCY_CLIENT_PROPOSED_ROLE &&
            !!i.invitedEmail,
        )
        .map((i) => ({
          invitationId: i.id,
          email: (i.invitedEmail as string).trim().toLowerCase(),
          status: i.status,
          deliveryStatus: i.deliveryStatus,
          createdAt: i.createdAt,
        })),
    };
  } catch {
    return { kind: "error" };
  }
}

/** Bound on the offer rows read for the per-need count. */
const OPEN_CANDIDATE_OFFER_SCAN_LIMIT = 500;
// Both versions of the receiver RPC return at most 100 rows per request.
export const RECEIVER_CANDIDATE_OFFER_LIMIT = 100;

/** Cheap index, gated by the caller's SELECT policy and active client company. */
const readOpenCandidateOfferIndex = cache(async (clientCompanyId: string) => {
  try {
    const supabase = await createClient();
    const { data, error } = await asAny(supabase)
      .from("agency_candidate_offers")
      .select("id,request_id")
      .eq("client_company_id", clientCompanyId)
      .eq("status", "offered")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(OPEN_CANDIDATE_OFFER_SCAN_LIMIT + 1);
    if (error || !Array.isArray(data)) return null;
    const byRequest = new Map<string, Set<string>>();
    const rows = data.slice(0, OPEN_CANDIDATE_OFFER_SCAN_LIMIT) as { id: string; request_id: string }[];
    for (const row of rows) {
      const ids = byRequest.get(row.request_id) ?? new Set<string>();
      ids.add(row.id);
      byRequest.set(row.request_id, ids);
    }
    return { byRequest, truncated: data.length > OPEN_CANDIDATE_OFFER_SCAN_LIMIT };
  } catch {
    return null;
  }
});

/** The ordinary request picker uses the cheap per-request counts. */
export async function countOpenCandidateOffersByRequest(clientCompanyId: string): Promise<Map<string, number>> {
  const index = await readOpenCandidateOfferIndex(clientCompanyId);
  return new Map([...(index?.byRequest ?? [])].map(([id, offers]) => [id, offers.size]));
}

/** The same currently decidable offers feed the signal and its focused destination. */
const readPendingCandidateOffersForClient = cache(async (clientCompanyId: string) => {
  const [index, demands] = await Promise.all([
    readOpenCandidateOfferIndex(clientCompanyId),
    readCompanyDemandsResult(),
  ]);
  if (index === null || demands === null) return { groups: [], unreadable: true };
  const pendingNeeds = demands.rows.filter(
    (demand) => demand.ownedByCaller && demand.status !== "closed" && index.byRequest.has(demand.id),
  );
  const reads = await Promise.all(pendingNeeds.map(async (demand) => ({
    demand,
    offers: await readOfferedCandidatesForRequest(demand.id),
  })));
  let unreadable = index.truncated || demands.truncated;
  const groups = reads.flatMap(({ demand, offers }) => {
    if (offers === null) {
      unreadable = true;
      return [];
    }
    const ids = index.byRequest.get(demand.id);
    const pending = offers.filter((offer) => offer.offerStatus === "offered" && ids?.has(offer.offerId));
    if (offers.length >= RECEIVER_CANDIDATE_OFFER_LIMIT && pending.length < (ids?.size ?? 0)) {
      unreadable = true;
    }
    return pending.length ? [{ demand, offers: pending }] : [];
  });
  return { groups, unreadable };
});

export async function readPendingCandidateOffers() {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { groups: [], unreadable: true };
  const company = await getOwnedCompanyById(ctx.companyId);
  if (company.kind !== "ok" || !company.row) return { groups: [], unreadable: true };
  if (await readActsAsAgency(company.row.companyType, ctx.organizationId)) {
    return { groups: [], unreadable: true };
  }
  return readPendingCandidateOffersForClient(company.row.id);
}

/**
 * THE BRIDGE'S SPINE COUNTS (2026-09-24), from the reads above and nothing
 * new: the caller's ACTIVE workspace company decides the side. A staffing
 * agency counts shared requests it has not answered; any other company
 * counts the connection invites waiting on it and the candidate offers
 * waiting on its decision. Zeros for a person with no company context, and
 * zeros on any failure. Request-cached with the rest of the spine.
 */
export const getBridgeSpineCounts = cache(async (): Promise<BridgeSpineCounts> => {
  try {
    const ctx = await resolveEmployerCompanyContext();
    if (ctx.kind !== "ok") return ZERO_BRIDGE_SPINE_COUNTS;
    const company = await getOwnedCompanyById(ctx.companyId);
    if (company.kind !== "ok" || !company.row) return ZERO_BRIDGE_SPINE_COUNTS;
    if (await readActsAsAgency(company.row.companyType, ctx.organizationId)) {
      // The placement read says whether an accepted candidate actually went
      // (worker declined / placement ended re-opens the need for this agency).
      const [shared, progress, placements] = await Promise.all([
        listSharedRequestsForAgency(),
        listAgencyOfferProgress(),
        listAgencyPlacements(),
      ]);
      return {
        ...ZERO_BRIDGE_SPINE_COUNTS,
        sharedRequestsAwaitingOffer: countSharesAwaitingOffer(shared, progress, placements),
      };
    }
    const [invites, pendingOffers] = await Promise.all([
      listMyConnectionInvites(),
      readPendingCandidateOffersForClient(company.row.id),
    ]);
    return {
      ...ZERO_BRIDGE_SPINE_COUNTS,
      pendingConnectionInvites: countPendingConnectionInvites(invites),
      openCandidateOffers: pendingOffers.groups.reduce((count, group) => count + group.offers.length, 0),
    };
  } catch {
    return ZERO_BRIDGE_SPINE_COUNTS;
  }
});

/** The answer of one offered-candidates read: the rows, or "could not read".
 *  A failed read is never an empty list (decision 0022, SEP-7). */
export type OfferedCandidatesRead =
  | { readonly status: "ok"; readonly rows: readonly OfferedCandidateRow[] }
  | { readonly status: "unavailable" };

/** CLIENT side: agency-offered candidate worker ids for a request the caller
 *  owns — the client's scouting page renders these as candidates. */
export async function listOfferedCandidatesForRequest(requestId: string): Promise<OfferedCandidatesRead> {
  const rows = await readOfferedCandidatesForRequest(requestId);
  return rows === null ? { status: "unavailable" } : { status: "ok", rows };
}

export const readOfferedCandidatesForRequest = cache(async (requestId: string): Promise<readonly OfferedCandidateRow[] | null> => {
  const toRow = (r: Record<string, unknown>): OfferedCandidateRow => ({
    offerId: r.offer_id as string,
    workerId: (r.worker_id as string | null) ?? null,
    agencyName: (r.agency_name as string | null) ?? "—",
    note: (r.note as string | null) ?? null,
    createdAt: r.created_at as string,
    offerStatus: ((r.offer_status as string | null) ?? "offered") as OfferedCandidateRow["offerStatus"],
    bookingId: (r.booking_id as string | null) ?? null,
    decidedAt: (r.decided_at as string | null) ?? null,
  });
  try {
    const supabase = await createClient();
    // v2 (migration 20260903101000) carries the client's decision + booking and
    // includes decided offers; until it is applied, the v1 read (open offers
    // only) answers — same surface, honestly narrower.
    const v2 = await asAny(supabase).rpc(
      "list_agency_offered_candidates_for_request_v2",
      { p_request_id: requestId },
    );
    if (!v2.error) return (v2.data ?? []).map(toRow);
    if (!isMissingRpcCode(v2.error.code)) return null;
    const { data, error } = await asAny(supabase).rpc(
      "list_agency_offered_candidates_for_request_v1",
      { p_request_id: requestId },
    );
    if (error) return null;
    return (data ?? []).map(toRow);
  } catch {
    return null;
  }
});

/**
 * CLIENT side: the WORKER's answer to the bookings its accepted agency
 * offers proposed (production walk 2026-09-28: a declined placement still
 * read "priimtas" — the client's decision — with no trace of the worker's).
 * The client owns those booking rows, so this is its own RLS read; an
 * unreadable row simply shows no worker decision.
 */
export async function readOfferBookingStatuses(
  bookingIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  if (bookingIds.length === 0) return out;
  try {
    const supabase = await createClient();
    const { data, error } = await readBookingRegister<{ id: string; status: string }[]>((source) =>
      asAny(supabase).from(source).select("id, status").in("id", [...bookingIds]),
    );
    if (error) return out;
    for (const r of (data ?? []) as { id: string; status: string }[]) out.set(r.id, r.status);
  } catch {
    /* no worker decision shown */
  }
  return out;
}
