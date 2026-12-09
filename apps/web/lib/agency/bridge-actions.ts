"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { gateAgencyTools } from "@/lib/billing/agency-tools-gate";
import type { PlanCapTier } from "@/lib/billing/plan-caps-core";
import { agencyBoardBurstLimited } from "@/lib/agency/board-abuse-guard";
import { decideAgencyOffer } from "@/lib/agency/board-abuse-limits";
import { proposalLimitOf, type ProposalLimit } from "@/lib/booking/proposal-limit";
import { resolveCountryCode } from "@/lib/location/country-model";
import { notifyBooking } from "@/lib/booking/booking-notify";
import {
  emitOfferAnsweredNotification,
  emitOfferReceivedNotification,
} from "@/lib/notifications/event-emitters";
import {
  isBridgeUuid,
  isMissingRpcCode,
  toBridgeInviteDelivery,
  validateInviteEmail,
  validateOfferNote,
  type BridgeInviteDelivery,
} from "@/lib/agency/bridge-model";
import { toActiveLocale } from "@/lib/i18n/config";
import {
  createShareableInvitationAction,
  resendInvitationAction,
} from "@/lib/invitations/actions";
import { AGENCY_CLIENT_PROPOSED_ROLE } from "@/lib/invitations/model";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { displayedWorkspaceOf, refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { checkWorkerReservation } from "@/lib/planning/worker-reservation";
import { demandToFutureWork } from "@/lib/workforce/future-work-model";
import {
  counterpartySafeVerdict,
  type ReservationVerdict,
} from "@/lib/workforce/commitment-reservation";

/**
 * TIME TO FIRST REAL VALUE (real recruiter pilot, 2026-09-04). Every bridge
 * write below is a REAL state-changing action by one of the two subjects, so
 * each success emits `first_real_action` server-side (profile derived from
 * the session; the TTFV model takes the earliest per person, so a later
 * action is harmless). `role_context` names the side that acted - the
 * agency (invite / offer) or the client company (accept / share / decide) -
 * and `step` the action; bounded scalars only, never ids or e-mails. The
 * matching `first_real_result` is emitted where the OTHER side's response
 * becomes visible (agency bridge section / client scouting offers), because
 * a result is received when it is seen, and by the person who receives it.
 */
function emitFirstRealAction(
  roleContext: "agency" | "company",
  step: string,
  entityType: string,
): void {
  emitServerFunnelEvent(FUNNEL_EVENTS.firstRealAction, {
    source: "agency-bridge",
    route: "/dashboard/company",
    metadata: {
      surface: "agency_bridge",
      step,
      role_context: roleContext,
      entity_type: entityType,
    },
  });
}

/**
 * Real two-subject bridge — server actions (issue #859). Thin wrappers around
 * the RPCs from migration 20260723180000, which IS APPLIED on production
 * (verified 2026-09-14: the three tables, the share SELECT policy and
 * `unshare_request_v1(uuid)` are all present). The old wording here —
 * "owner-gated RPCs … until the migration is applied" — described a state
 * that has passed. EVERY authorization rule lives server-side in the SECURITY
 * DEFINER RPCs (agency/client identity, connection-active, share-active,
 * roster ownership, own-request-only, own-JWT-email accept). The
 * `needs-migration` outcome remains for an environment where the objects are
 * absent.
 *
 * DELIVERY (2026-09-24). "No outbound action of any kind" used to be true of
 * this file — and that was the defect: `create_agency_client_connection_v1`
 * inserts a row keyed on the client's e-mail and nothing ever reached that
 * e-mail, so step 1 of the owner's own acceptance walk ended in a row nobody
 * could see. The invite action now ALSO creates an invitation through the
 * ONE invitation primitive (lib/invitations — `invite_company`, marked
 * `proposed_role = agency_client`, same address), which hands the agency the
 * token link to copy or share. The primitive's e-mail is the only outbound
 * step and it stays inert until INVITE_EMAIL_* exists: the result says
 * `created` (link ready, not e-mailed) unless a provider acknowledged a
 * send — never a fake "sent". Never a second invitation system, never a
 * second consent path: the connection is still accepted only through
 * `accept_agency_client_connection_v1`.
 */
export type BridgeActionState =
  | { status: "idle" }
  | {
      status: "ok";
      /** The invitation delivery beside a connection invite (invite / new
       *  link); absent on every other action. */
      invite?: BridgeInviteDelivery;
      /** Offer only (CAL-7): is the offered worker already held on the
       *  need's days? Computed AFTER the offer is recorded; it warns and can
       *  never refuse (SEP-2). Absent when the check itself could not run. */
      reservation?: { readonly shareId: string; readonly verdict: ReservationVerdict };
    }
  | { status: "needs-migration" }
  | { status: "invalid" }
  | { status: "forbidden" }
  | { status: "not-found" }
  /** Accepting proposes a booking, and the database caps an owner's proposals
   *  (10 waiting for an answer, 30 per 24 h). Which cap it was, so the
   *  employer is told the way out instead of a generic failure. */
  | { status: "proposal-limit"; limit: ProposalLimit }
  /** Too many offers: in a short burst, on one need, or in 24 h (owner
   *  decision 2026-11-22: protection against floods and fake offers). */
  | { status: "rate-limited" }
  /** OI-191: agency tools are on BUSINESS and above, and this agency's plan
   *  is lower. Nothing was sent or added; nothing existing was removed.
   *  `organizationId` is the caller's own agency organization (the plan
   *  link names it); `next` is the plan that includes agency tools. */
  | { status: "plan-required"; organizationId: string | null; next: PlanCapTier | "enterprise" }
  | { status: "error"; reason?: string };

function mapErr(code: string | undefined, message: string | undefined): BridgeActionState {
  if (isMissingRpcCode(code) || code === "42P01" || code === "PGRST205") {
    return { status: "needs-migration" };
  }
  const m = (message ?? "").toLowerCase();
  if (m.includes("not_owner") || m.includes("not_agency") || m.includes("connection_not_active") || m.includes("share_not_active"))
    return { status: "forbidden" };
  if (m.includes("request_not_found") || m.includes("worker_not_on_roster")) return { status: "not-found" };
  if (m.includes("invalid") || m.includes("same_company")) return { status: "invalid" };
  return { status: "error", reason: code };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rpc(supabase: unknown): any {
  return supabase;
}

/** The invite link's language: an active locale from the form, else the
 *  default. Never trusted beyond the closed active set (the clamp itself
 *  lives with the locale set, so the conversation opener and the invite
 *  page share it instead of each re-deriving it). */
function inviteLocale(formData: FormData): string {
  return toActiveLocale(String(formData.get("locale") ?? ""));
}

/**
 * The delivery half of a client invite: ONE `invite_company` invitation
 * through the primitive, addressed to the same e-mail, expiring with the
 * connection (14 days). Idempotent per address: the primitive answers
 * `duplicate_pending` while an earlier one is open, and a fresh link then
 * comes from the rotate path (`refreshClientInviteLinkAction`), never from a
 * second row. A throwing primitive is `unavailable` — the connection
 * exists, delivery is UNKNOWN, and the section says so.
 */
async function deliverClientInvitation(
  email: string,
  locale: string,
): Promise<BridgeInviteDelivery> {
  try {
    const result = await createShareableInvitationAction({
      invitationType: "invite_company",
      locale,
      recipientLocale: locale,
      email,
      proposedRole: AGENCY_CLIENT_PROPOSED_ROLE,
      maxUses: 1,
      expiresInDays: 14,
    });
    return toBridgeInviteDelivery(email, result);
  } catch {
    return toBridgeInviteDelivery(email, null);
  }
}

/**
 * OI-191 — agency tools by plan (client limits: FREE 1, START 3, BUSINESS+ no
 * limit; organizations created before the cutover keep what they have —
 * lib/billing/agency-tools-core.ts). Checked on the server BEFORE a NEW agency
 * write; `null` = go on. Only a NEW client over the plan's figure is refused:
 * withdrawing an offer, revoking a connection and refreshing an existing
 * invitation's link stay open on every plan, and nothing already recorded is
 * touched.
 */
async function agencyPlanRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  agencyCompanyId: string | null,
  userId?: string,
  newClient?: "client_connection",
): Promise<BridgeActionState | null> {
  const gate = await gateAgencyTools({ supabase, userId, agencyCompanyId, newClient });
  if (gate.allowed) return null;
  // The open clients could not be counted (review of #4056 S-new-1): not a plan
  // refusal. Nothing was written; the generic "try again" error is the truth.
  if (gate.reason === "agency_client_count_unavailable") return { status: "error", reason: gate.reason };
  return { status: "plan-required", organizationId: gate.organizationId, next: gate.next };
}

/** The agency company of a connection, read under the caller's own RLS. */
async function agencyCompanyOfConnection(
  supabase: Awaited<ReturnType<typeof createClient>>,
  connectionId: string,
): Promise<string | null> {
  try {
    const { data } = await rpc(supabase)
      .from("agency_client_connections")
      .select("agency_company_id")
      .eq("id", connectionId)
      .maybeSingle();
    return typeof data?.agency_company_id === "string" ? (data.agency_company_id as string) : null;
  } catch {
    return null;
  }
}

/** AGENCY: invite a client company by email — the connection row PLUS the
 *  invitation that delivers it. */
export async function inviteClientAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const agencyCompanyId = String(formData.get("agencyCompanyId") ?? "");
  const email = validateInviteEmail(String(formData.get("email") ?? ""));
  if (!isBridgeUuid(agencyCompanyId) || !email.ok) return { status: "invalid" };
  const supabase = await createClient();
  // OI-191: a NEW client connection counts against the plan's client limit.
  const refused = await agencyPlanRefusal(supabase, agencyCompanyId, undefined, "client_connection");
  if (refused) return refused;
  const { error } = await rpc(supabase).rpc("create_agency_client_connection_v1", {
    p_agency_company_id: agencyCompanyId,
    p_invited_email: email.value,
  });
  if (error) return mapErr(error.code, error.message);
  emitFirstRealAction("agency", "invite_client", "agency_client_connection");
  // The connection is recorded; now it must REACH the person. Awaited: a
  // serverless runtime may freeze the instant the action returns.
  const invite = await deliverClientInvitation(email.value, inviteLocale(formData));
  revalidatePath("/[locale]/dashboard/company", "page");
  revalidatePath("/[locale]/dashboard/company/partners", "page");
  return { status: "ok", invite };
}

/**
 * AGENCY: a fresh link for an invitation that already exists — the
 * primitive's own rotate path (`resend_invitation_v1`: the previous link
 * stops working, the inviter gets the new one, an addressee is e-mailed
 * only when a provider is configured). The invitation id comes from the
 * agency's own sent list; the RPC re-checks that the caller is its inviter.
 */
export async function refreshClientInviteLinkAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const invitationId = String(formData.get("invitationId") ?? "");
  const email = validateInviteEmail(String(formData.get("email") ?? ""));
  if (!isBridgeUuid(invitationId) || !email.ok) return { status: "invalid" };
  const locale = inviteLocale(formData);
  let invite: BridgeInviteDelivery;
  try {
    const result = await resendInvitationAction({
      invitationId,
      email: email.value,
      locale,
      recipientLocale: locale,
      invitationType: "invite_company",
    });
    if (result.status === "not-authed") return { status: "forbidden" };
    invite = toBridgeInviteDelivery(email.value, result);
  } catch {
    invite = toBridgeInviteDelivery(email.value, null);
  }
  revalidatePath("/[locale]/dashboard/company/partners", "page");
  return { status: "ok", invite };
}

/** CLIENT: accept a connection invite as one of the caller's own companies. */
export async function acceptConnectionAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const connectionId = String(formData.get("connectionId") ?? "");
  const clientCompanyId = String(formData.get("clientCompanyId") ?? "");
  if (!isBridgeUuid(connectionId) || !isBridgeUuid(clientCompanyId)) return { status: "invalid" };
  const supabase = await createClient();
  const { data, error } = await rpc(supabase).rpc("accept_agency_client_connection_v1", {
    p_connection_id: connectionId,
    p_client_company_id: clientCompanyId,
  });
  if (error) return mapErr(error.code, error.message);
  if (data === "not_found") return { status: "not-found" };
  if (data === "accepted" || data === "already_active") {
    if (data === "accepted") {
      emitFirstRealAction("company", "accept_connection", "agency_client_connection");
    }
    revalidatePath("/[locale]/dashboard/company", "page");
    return { status: "ok" };
  }
  return { status: "error", reason: String(data) };
}

/** CLIENT: decline a connection invite. */
export async function declineConnectionAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const connectionId = String(formData.get("connectionId") ?? "");
  if (!isBridgeUuid(connectionId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("decline_agency_client_connection_v1", {
    p_connection_id: connectionId,
  });
  if (error) return mapErr(error.code, error.message);
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/** EITHER SIDE: revoke a connection (soft; blocks new shares/offers). */
export async function revokeConnectionAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const connectionId = String(formData.get("connectionId") ?? "");
  if (!isBridgeUuid(connectionId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("revoke_agency_client_connection_v1", {
    p_connection_id: connectionId,
  });
  if (error) return mapErr(error.code, error.message);
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/** CLIENT: share one of the caller's own requests with a connected agency. */
export async function shareRequestAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const connectionId = String(formData.get("connectionId") ?? "");
  const requestId = String(formData.get("requestId") ?? "");
  if (!isBridgeUuid(connectionId) || !isBridgeUuid(requestId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("share_request_with_agency_v1", {
    p_connection_id: connectionId,
    p_request_id: requestId,
  });
  if (error) return mapErr(error.code, error.message);
  emitFirstRealAction("company", "share_request", "agency_client_request_share");
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/** CLIENT: stop sharing a request (blocks new offers; keeps audit). */
export async function unshareRequestAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const shareId = String(formData.get("shareId") ?? "");
  if (!isBridgeUuid(shareId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("unshare_request_v1", { p_share_id: shareId });
  if (error) return mapErr(error.code, error.message);
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/** AGENCY: offer an active roster worker for a shared request. */
export async function submitOfferAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const shareId = String(formData.get("shareId") ?? "");
  const workerId = String(formData.get("workerId") ?? "");
  const note = validateOfferNote(String(formData.get("note") ?? ""));
  if (!isBridgeUuid(shareId) || !isBridgeUuid(workerId)) return { status: "invalid" };
  const supabase = await createClient();
  // Abuse limits (owner decision 2026-11-22): burst per account and IP, then
  // caps counted from the agency's own offer rows. Unread counts refuse.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "forbidden" };
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // The daily cap is per AGENCY (the share's connection names it) and reads
  // only columns signed-in callers keep after #3353's column grants
  // (agency_company_id, created_at — never created_by). R2 P2-1 on #3629.
  const agencyCompanyId = await (async () => {
    try {
      const { data: share } = await rpc(supabase)
        .from("agency_client_request_shares")
        .select("connection_id")
        .eq("id", shareId)
        .maybeSingle();
      if (!share?.connection_id) return null;
      const { data: conn } = await rpc(supabase)
        .from("agency_client_connections")
        .select("agency_company_id")
        .eq("id", share.connection_id)
        .maybeSingle();
      return typeof conn?.agency_company_id === "string" ? (conn.agency_company_id as string) : null;
    } catch {
      return null;
    }
  })();
  // OI-191: offering a worker to a client is an agency tool (BUSINESS+).
  const refused = await agencyPlanRefusal(supabase, agencyCompanyId, user.id);
  if (refused) return refused;
  const [onNeed, today] = agencyCompanyId
    ? await Promise.all([
        rpc(supabase)
          .from("agency_candidate_offers")
          .select("id", { count: "exact", head: true })
          .eq("request_share_id", shareId)
          .eq("status", "offered")
          .neq("worker_id", workerId),
        rpc(supabase)
          .from("agency_candidate_offers")
          .select("id", { count: "exact", head: true })
          .eq("agency_company_id", agencyCompanyId)
          .gte("created_at", since),
      ]).catch(() => [null, null] as const)
    : ([null, null] as const);
  const cap = decideAgencyOffer({
    burstLimited: await agencyBoardBurstLimited("offer", user.id),
    openOnNeed: onNeed && !onNeed.error && typeof onNeed.count === "number" ? onNeed.count : null,
    last24h: today && !today.error && typeof today.count === "number" ? today.count : null,
  });
  if (!cap.allowed) return { status: "rate-limited" };
  const { data: offerId, error } = await rpc(supabase).rpc("submit_agency_candidate_offer_v1", {
    p_request_share_id: shareId,
    p_worker_id: workerId,
    p_note: note,
  });
  if (error) return mapErr(error.code, error.message);
  emitFirstRealAction("agency", "offer_candidate", "agency_candidate_offer");
  // The client company's demand owner hears of the candidate, after the
  // write. Resolved from the OFFER ROW, under the agency's own session: its
  // offer names the request, and the share it holds lets it read that
  // request's owner (customer_requests_select_agency_share). Never from input.
  let reservation: { shareId: string; verdict: ReservationVerdict } | undefined;
  if (typeof offerId === "string" && isBridgeUuid(offerId)) {
    const { data: offerRow } = await rpc(supabase).from("agency_candidate_offers").select("request_id").eq("id", offerId).maybeSingle();
    const requestId = (offerRow as { request_id?: string } | null)?.request_id ?? null;
    const { data: need } = requestId
      ? await rpc(supabase).from("customer_requests").select("profile_id, organization_id, payload").eq("id", requestId).maybeSingle()
      : { data: null };
    const needRow = need as { profile_id?: string | null; organization_id?: string | null; payload?: unknown } | null;
    // CAL-7 at the agency's commitment moment: the need's dates come from
    // the same payload reading the capacity planner uses, and the worker's
    // held time from the one reservation composition, under the agency's
    // own session. An undated need answers `unknown` with its reason. It
    // runs beside the client's notification, never ahead of it, and what
    // reaches the agency's browser is the counterparty-safe verdict: kind
    // and days only, no other party's titles and no row ids (decision 0033).
    const reservationCheck: Promise<ReservationVerdict | undefined> = requestId
      ? (async () => {
          try {
            const entry = demandToFutureWork({
              id: requestId,
              title: null,
              status: "open",
              payload: needRow?.payload ?? null,
            });
            const verdict = await checkWorkerReservation({
              workerId,
              window: { startDate: entry.startDate, endDate: entry.endDate },
            });
            return counterpartySafeVerdict(verdict);
          } catch {
            return undefined; // the offer stands; the check never fails it
          }
        })()
      : Promise.resolve(undefined);
    await emitOfferReceivedNotification({
      kind: "candidate",
      offerId,
      requestId,
      recipientProfileId: needRow?.profile_id ?? null,
      actorProfileId: user.id,
      // The client's workspace the need belongs to: the bell names it.
      organizationId: needRow?.organization_id ?? null,
    });
    const verdict = await reservationCheck;
    if (verdict) reservation = { shareId, verdict };
  }
  revalidatePath("/[locale]/dashboard/company", "page");
  return reservation ? { status: "ok", reservation } : { status: "ok" };
}

/** CLIENT: accept (→ canonical booking proposed to the worker) or decline an
 *  agency's candidate offer. Migration 20260903101000; until applied the
 *  action reports `needs-migration` and the surface says so. */
export async function respondCandidateOfferAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const offerId = String(formData.get("offerId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  const note = validateOfferNote(String(formData.get("note") ?? ""));
  if (!isBridgeUuid(offerId)) return { status: "invalid" };
  if (decision !== "accepted" && decision !== "declined") return { status: "invalid" };
  const supabase = await createClient();
  // Who proposed the candidate — read BEFORE the answer, under the client's
  // own RLS (owns_company(client_company_id)), so the agency can hear it.
  const [{ data: auth }, { data: offerRow }] = await Promise.all([
    supabase.auth.getUser(),
    rpc(supabase).from("agency_candidate_offers").select("created_by").eq("id", offerId).maybeSingle(),
  ]);
  const { data: decided, error } = await rpc(supabase).rpc("respond_agency_candidate_offer_v1", {
    p_offer_id: offerId,
    p_decision: decision,
    p_note: note,
  });
  if (error) {
    const m = (error.message ?? "").toLowerCase();
    if (m.includes("offer_not_open") || m.includes("offer_not_found")) return { status: "not-found" };
    const limit = proposalLimitOf(error.code, error.message);
    if (limit) return { status: "proposal-limit", limit };
    return mapErr(error.code, error.message);
  }
  // ACCEPT proposes dates to the worker (the function calls the canonical
  // booking proposal and returns the new booking's id). The direct proposal
  // path tells the worker; this one told them nothing, so a worker offered
  // through an agency learned of it only by opening their bookings. Same
  // bell, same facts read under the caller's own session (the caller owns
  // the booking). The function answers the OFFER's id when it proposed
  // nothing, so that id is never treated as a booking. Never throws: the
  // decision is already recorded.
  if (decision === "accepted" && typeof decided === "string" && isBridgeUuid(decided) && decided !== offerId) {
    await notifyBooking(supabase, decided, "booking_proposed");
  }
  emitFirstRealAction("company", "offer_" + decision, "agency_candidate_offer");
  if (auth.user) {
    await emitOfferAnsweredNotification({
      kind: "candidate",
      offerId,
      recipientProfileId: (offerRow as { created_by?: string | null } | null)?.created_by ?? null,
      actorProfileId: auth.user.id,
      decision,
    });
  }
  revalidatePath("/[locale]/dashboard/company/scouting", "page");
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/** AGENCY: withdraw an offer. */
export async function withdrawOfferAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  const offerId = String(formData.get("offerId") ?? "");
  if (!isBridgeUuid(offerId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("withdraw_agency_candidate_offer_v1", {
    p_offer_id: offerId,
  });
  if (error) return mapErr(error.code, error.message);
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/**
 * AGENCY: draft a staffing need FOR a connected client (owner decision
 * 2026-09-28 A). The row is the client's own `customer_requests` draft with
 * the agency as provenance — not shared, not scoutable, not confirmed until
 * the client says so (`confirmDraftedNeedAction`).
 */
export async function draftClientNeedAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const connectionId = String(formData.get("connectionId") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  // The client's need is found by country, so it must carry one: an ISO code
  // (or a name resolved to one). The free two-letter field stored "se" or
  // nothing (Swedish employer audit CL-4).
  const country = resolveCountryCode(String(formData.get("country") ?? ""));
  if (!isBridgeUuid(connectionId) || title.length === 0 || title.length > 200 || !country) {
    return { status: "invalid" };
  }
  const size = Number.parseInt(String(formData.get("teamSize") ?? ""), 10);
  const supabase = await createClient();
  // OI-191: drafting a need for a client is an agency tool (BUSINESS+).
  const refused = await agencyPlanRefusal(supabase, await agencyCompanyOfConnection(supabase, connectionId));
  if (refused) return refused;
  const { error } = await rpc(supabase).rpc("draft_client_need_v1", {
    p_connection_id: connectionId,
    p_title: title,
    p_role: String(formData.get("role") ?? "").trim() || null,
    p_country: country,
    p_location: String(formData.get("location") ?? "").trim() || null,
    p_summary: String(formData.get("summary") ?? "").trim() || null,
    p_team_size: Number.isFinite(size) && size > 0 ? size : null,
  });
  if (error) return mapErr(error.code, error.message);
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}

/**
 * CLIENT: confirm a need an agency drafted — it becomes the client's own
 * submitted requirement and is shared on the same connection (the existing
 * share row), which is what lets the agency work on it.
 */
export async function confirmDraftedNeedAction(
  _prev: BridgeActionState,
  formData: FormData,
): Promise<BridgeActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const requestId = String(formData.get("requestId") ?? "");
  if (!isBridgeUuid(requestId)) return { status: "invalid" };
  const supabase = await createClient();
  const { error } = await rpc(supabase).rpc("confirm_agency_drafted_need_v1", {
    p_request_id: requestId,
  });
  if (error) return mapErr(error.code, error.message);
  emitFirstRealAction("company", "share_request", "agency_client_request_share");
  revalidatePath("/[locale]/dashboard/company", "page");
  return { status: "ok" };
}
