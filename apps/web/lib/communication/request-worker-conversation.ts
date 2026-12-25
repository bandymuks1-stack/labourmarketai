"use server";

import "server-only";
import { createClient } from "@/lib/supabase/server";
import {
  candidateProfileForContact,
  readDiscoverableWorkers,
} from "@/lib/visibility/discoverable-workers";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getOrCreateDirectConversation } from "@/lib/communication/direct-conversation";
import { canStartCommunicationOrBooking } from "@/lib/visibility/worker-profile-visibility";
import {
  evaluateCommunicationRequest,
  isShortlistedForContact,
  type CommunicationRequestDecision,
} from "@/lib/communication/communication-eligibility";
import {
  CONVERSATION_REQUEST_LIMITS,
  evaluateRequestBudget,
  rollingDayFloorIso,
} from "@/lib/limits/request-rate-limits";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { interestGateForEmployerAction } from "@/lib/opportunities/need-interest";

/**
 * Step 4A — company → worker "request to communicate" from the scouting surface.
 *
 * The scouting card is anonymized (Step 3B dropped the worker profileId from
 * the client), so the worker's identity key is resolved ONLY here, server-side,
 * and never returned to the browser. Gated by:
 *   1. the caller OWNS the demand (customer_requests.profile_id = auth.uid());
 *   2. the worker is on the caller's SHORTLIST for that demand (demand_shortlist,
 *      owner-scoped) and not marked not_fit;
 *   3. the worker is CONTACTABLE (canStartCommunicationOrBooking — Step 3A rule 6);
 *   4. the worker has not WITHDRAWN from this demand, re-read now — an
 *      unreadable answer refuses (lib/opportunities/need-interest).
 *
 * On success it reuses the existing 0021 communication backend
 * (getOrCreateDirectConversation: dedupes, no new table/policy) to open an
 * IN-APP conversation. No contact channel (phone/email) is ever exposed. No
 * external message is sent. No fake acceptance — the worker simply receives the
 * thread in their inbox and may reply or not.
 */

const RELATION_NOT_FOUND = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny<T>(c: T): any {
  return c;
}

export type RequestWorkerConversationResult =
  | { ok: true; conversationId: string }
  | {
      ok: false;
      reason:
        | CommunicationRequestDecision
        | "not_authenticated"
        // W8 slice 1: not acting for a company right now.
        | "no_company_context"
        | "worker_unavailable"
        | "needs_migration"
        | "rate_limited"
        // The worker withdrew from THIS need (candidateActionability rule 3).
        | "worker_unavailable"
        // Their raised hand could not be read: nothing was opened.
        | "interest_unreadable"
        | "error";
    };

export async function requestWorkerConversationAction(input: {
  locale: string;
  requestId: string;
  workerId: string;
  /** The workspace the screen displayed (`refuseStaleWorkspace`). */
  expectedWorkspaceId?: string;
}): Promise<RequestWorkerConversationResult> {
  await refuseStaleWorkspace(input?.expectedWorkspaceId);
  const { locale, requestId, workerId } = input;
  if (!requestId || !workerId) return { ok: false, reason: "error" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, reason: "not_authenticated" };

  // W8 slice 1 — WORKSPACE GATE, ahead of the rate budget so a context that
  // may not act at all never consumes another context's allowance.
  if ((await resolveEmployerCompanyContext()).kind !== "ok") {
    return { ok: false, reason: "no_company_context" };
  }

  // 0) Bounded request budget (Wagon 1): max 30 conversations opened by this
  //    account in the rolling last 24h, counted over the caller's own
  //    RLS-visible conversations. FAILS CLOSED on an unreadable count. The
  //    conversation path has no RPC seam, so this cap is app-layer only
  //    (stated honestly in the 20260716121000 draft migration).
  let recentConversations: number | null = null;
  try {
    const { count, error: countError } = await asAny(supabase)
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("created_by", user.id)
      .gt("created_at", rollingDayFloorIso());
    recentConversations = countError
      ? null
      : typeof count === "number"
        ? count
        : null;
  } catch {
    recentConversations = null;
  }
  const budget = evaluateRequestBudget(
    { openCount: null, last24hCount: recentConversations },
    CONVERSATION_REQUEST_LIMITS,
  );
  if (!budget.allowed) return { ok: false, reason: "rate_limited" };

  // 1) Own demand (RLS also enforces profile_id = auth.uid()).
  const { data: demand } = await asAny(supabase)
    .from("customer_requests")
    .select("id, title")
    .eq("id", requestId)
    .eq("profile_id", user.id)
    .maybeSingle();
  const ownsDemand = !!demand;

  // 2) Worker on the caller's shortlist for this demand (owner-scoped).
  let shortlisted = false;
  try {
    const { data: sl } = await asAny(supabase)
      .from("demand_shortlist")
      .select("status")
      .eq("owner_id", user.id)
      .eq("request_id", requestId)
      .eq("worker_id", workerId)
      .maybeSingle();
    shortlisted = isShortlistedForContact(sl?.status ?? null);
  } catch (e) {
    if ((e as { code?: string })?.code === RELATION_NOT_FOUND) {
      return { ok: false, reason: "needs_migration" };
    }
  }

  // 3) Worker contactable — resolve availability + the messaging identity
  //    (profile_id) server-side ONLY. profile_id never leaves this function.
  // The row for a related worker; the anonymous projection for one found through discovery.
  const { data: related } = await asAny(supabase)
    .from("workers")
    .select("profile_id, availability_status, available_from")
    .eq("id", workerId)
    .maybeSingle();
  const discovered = related
    ? null
    : ((await readDiscoverableWorkers(supabase, [workerId])).get(workerId) ?? null);
  // A discovered worker's start date may be withheld by the plan; the rule needs only whether one is set.
  const worker: { availability_status: string | null; available_from: string | null } | null =
    related ??
    (discovered
      ? {
          availability_status: discovered.availability_status,
          available_from:
            discovered.available_from ?? (discovered.has_available_from ? "set" : null),
        }
      : null);
  const canContact = canStartCommunicationOrBooking({
    availabilityStatus: worker?.availability_status ?? null,
    availableFrom: worker?.available_from ?? null,
  });

  const decision = evaluateCommunicationRequest({ ownsDemand, shortlisted, canContact });
  if (decision !== "allowed") return { ok: false, reason: decision };

  // 4) The worker's own withdrawal from THIS need outranks every employer
  //    gate above, and a page may be stale or skipped. Re-read here; an
  //    unread hand fails closed (decision 0022). No row is not a refusal.
  const interest = await interestGateForEmployerAction(supabase, requestId, workerId);
  if (interest === "withdrawn") return { ok: false, reason: "worker_unavailable" };
  if (interest === "unreadable") return { ok: false, reason: "interest_unreadable" };

  // A found worker's profile id only through the shortlist/interest door of THIS demand.
  const workerProfileId =
    (related?.profile_id as string | null | undefined) ??
    (worker ? await candidateProfileForContact(supabase, workerId, requestId) : null);
  if (!workerProfileId) return { ok: false, reason: "worker_unavailable" };

  // Neutral subject from the demand title — no PII, no fabricated content.
  // The §8.1 permission grant is the just-verified Step 4A gate (owner +
  // shortlisted + contactable) — passed explicitly as the permission state.
  const subject = (demand?.title as string | null)?.slice(0, 120) ?? null;
  // Source relation v1: stamp the just-verified demand row as this thread's
  // typed source (type 'scouting' — this caller's own exact type, no other).
  // Passed only AFTER the Step 4A gate held above.
  const result = await getOrCreateDirectConversation(
    workerProfileId,
    locale,
    subject,
    "allowed_scouting_shortlist",
    { type: "scouting", id: requestId },
  );
  if (!result.ok) return { ok: false, reason: "error" };
  // W14 mid-funnel: a company really requested contact with a worker (the
  // in-app thread now exists). No ids in metadata. Fire-and-forget.
  emitServerFunnelEvent(FUNNEL_EVENTS.contactRequested, {
    source: "communication",
    metadata: { surface: "scouting", role_context: "company" },
  });
  return { ok: true, conversationId: result.data.id };
}
