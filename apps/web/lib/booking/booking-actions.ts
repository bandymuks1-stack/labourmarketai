"use server";

import { humanBookingNote, previousAgreedTerms } from "@/lib/booking/booking-note";
import { readBookingRegister } from "@/lib/booking/read-booking-register";
import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  countOwnerResponsesSince,
  isOverlapExclusionViolation,
  normalizeBookingReason,
  DECLINE_REASON_KINDS,
  WITHDRAW_REASON_KINDS,
  type BookingStatus,
} from "@/lib/booking/booking-state";
import { hasFeature } from "@/lib/billing/effective-entitlements";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { employerGateRefusal } from "@/lib/booking/propose-outcome";
import {
  COMPANY_REQUEST_LIMITS,
  evaluateRequestBudget,
  rollingDayFloorIso,
} from "@/lib/limits/request-rate-limits";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { notifyBooking } from "@/lib/booking/booking-notify";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { sanitizeDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { interestGateForEmployerAction } from "@/lib/opportunities/need-interest";
import { firstClash, type FirstClash } from "@/lib/booking/clash-calendar-href";

/**
 * Booking server actions (Stage 6) — the live wiring of the booking-state
 * machine against the PR2 RPCs (propose/respond/withdraw_booking_request).
 *
 * HONEST DEGRADATION: the migration is owner-applied (RED). Until applied, the
 * RPCs/table are absent — every action returns `kind:"needs-migration"` and the
 * UI shows a calm "not available yet" state, never an error or a fake success.
 * The worker alone accepts/declines; the company proposes/withdraws; an
 * overlapping accepted booking is blocked server-side (no double-booking).
 */

// PostgREST: function/table absent → 42883 (undefined_function), 42P01
// (undefined_table), or PGRST202 (no function in schema cache).
const ABSENT = new Set(["42883", "42P01", "PGRST202", "PGRST204"]);
const CONFLICT = "23P01";
// Column absent (the owner-gated lifecycle-v2 column is not applied yet).
const ABSENT_COLUMN = "42703";

/** True exactly when the lifecycle-v2 FUNCTION is not installed yet — the
 *  compat wrapper falls back to the v1 RPC on these two codes only. */
function isAbsentFunction(error: { code?: string }): boolean {
  return error.code === "42883" || error.code === "PGRST202";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type BookingActionResult =
  | {
      kind: "ok";
      status?: string;
      /** A change of dates on an ACCEPTED booking reopened it: the worker
       *  decides again on the new terms (owner decision 2026-09-28). */
      reopened?: boolean;
      /** The dates asked for were already the accepted ones — nothing changed. */
      unchanged?: boolean;
      /** Reason-capture outcome tag (P2-PR6). Present ONLY when the caller
       *  chose a reason: true = the v2 RPC stored it; false = the v2 RPC is
       *  not installed yet, the v1 RPC completed the action WITHOUT the
       *  reason (honest partial — the UI says the reason was not saved).
       *  Undefined = no reason was chosen (plain v1 path, unchanged). */
      reasonStored?: boolean;
      /** Accepted-booking engagement outcome (booking-engagement bridge v1).
       *  Present ONLY on an accept: what the v3 RPC did in the SAME
       *  transaction ("created" | "already_active" | "already_recorded" |
       *  "no_company"), or "needs_migration" when the owner-gated v3 RPC is
       *  not installed yet and the accept completed via the v1 RPC WITHOUT
       *  an engagement (honest partial). Undefined on declines. */
      engagement?: string;
      /**
       * How many ALREADY-ACCEPTED bookings this accept knowingly overlapped
       * (RED #5). Present only when the caller passed `acknowledgeClash`.
       * A receipt row was written per counterpart; the clash itself is not
       * resolved and both bookings keep their dates.
       */
      acknowledgedClashes?: number;
    }
  | { kind: "needs-migration" }
  | {
      kind: "conflict";
      /** 3.35 — the first day the offer collides with an already-accepted
       *  booking, when the worker's own accepted bookings could be read.
       *  "View in calendar" opens that day, not the offer's start day. */
      clashFrom?: string;
      /** The already-accepted booking the offer collides with on `clashFrom`
       *  — one of the worker's own rows. The calendar marks it. */
      clashBookingId?: string;
    }
  /** The need this proposal belongs to was closed: the database refuses the
   *  accept ('demand_closed', 20261114100000). Declining stays possible. */
  | { kind: "need-closed" }
  /** The worker withdrew their own interest in this need: the database
   *  refuses the ACCEPT of an earlier proposal ('worker_unavailable',
   *  20261210091000; owner decision 2026-12-07). The proposal stays in
   *  history; declining stays possible, and showing interest again re-opens
   *  the accept. Only the worker ever gets this answer. */
  | { kind: "interest-withdrawn" }
  /**
   * The worker ACKNOWLEDGED the clash and the database still refused to
   * record the accept (production 2026-10-25, walk orders-bookings O-5).
   *
   * v4 skips its own clash check when acknowledged, but the table's exclusion
   * constraint `booking_requests_no_overlapping_accepted` still forbids two
   * overlapping `accepted` rows for one worker, so the UPDATE fails with
   * 23P01 and the booking stays `proposed`. Reporting that as `conflict`
   * re-showed the very question the person had just answered and made the
   * "accept anyway" button loop. This is its own answer: the overlap cannot
   * be recorded YET — the person may decline, or leave the offer open for
   * the company to change its dates. Never a success, never a plain conflict.
   */
  | { kind: "overlap-not-recordable" }
  /** The worker already ACCEPTED this proposal: its terms are an agreement
   *  and are not rewritten by proposing again. */
  | { kind: "already-accepted" }
  /** The propose RPC refused (20261021095200): the worker is not one this
   *  company may contact, the need is closed, or the worker DECLINED this
   *  proposal (not re-opened without the worker's new consent). */
  | { kind: "refused"; reason: ProposeRefusal }
  | { kind: "not-authed" }
  /** Refused before the propose RPC. `reason` tells the two causes apart so
   *  the form offers the plan only for a plan limit: "plan" = the plan does
   *  not include the feature; "no-employer-access" = no employer workspace
   *  to act for (the role or the workspace is gone). Labelling only — the
   *  gates themselves are unchanged. */
  | { kind: "not-entitled"; reason?: "plan" | "no-employer-access" }
  | { kind: "counts-unavailable" }
  | { kind: "rate-limited" }
  | { kind: "error"; message: string };

export type ProposeRefusal =
  | "worker-not-reachable"
  | "need-closed"
  | "already-answered"
  /** The worker withdrew from THIS need (candidateActionability rule 3). */
  | "worker-unavailable"
  /** Their raised hand could not be read: nothing was proposed. */
  | "interest-unreadable";

/** The propose RPC's stable refusal words → the action's closed vocabulary.
 *  null = not one of them (the generic classifier decides). */
function proposeRefusal(error: { message?: string }): ProposeRefusal | null {
  const m = error.message ?? "";
  if (/\bworker_not_reachable\b/.test(m)) return "worker-not-reachable";
  if (/\bdemand_closed\b/.test(m)) return "need-closed";
  if (/\bbooking_not_reopenable\b/.test(m)) return "already-answered";
  // 20261210091000 (RED, once applied): the database twin of the app
  // re-check in proposeBookingAction — a race between that read and the RPC
  // gets the same answer.
  if (/\bworker_unavailable\b/.test(m)) return "worker-unavailable";
  return null;
}

function classify(error: { code?: string; message?: string }): BookingActionResult {
  if (error.code && ABSENT.has(error.code)) return { kind: "needs-migration" };
  if (error.code === CONFLICT || /conflicting accepted booking/i.test(error.message ?? "")) {
    return { kind: "conflict" };
  }
  if (/\bdemand_closed\b/.test(error.message ?? "")) return { kind: "need-closed" };
  // 20261210121000: a person agrees to one proposal per need, whoever brought it.
  if (/booking already accepted/i.test(error.message ?? "")) return { kind: "already-accepted" };
  // 20261210091000 (RED, once applied). Reached only from the worker's own
  // respond paths: the company-side doors map this code to the neutral
  // refusal before they get here.
  if (/\bworker_unavailable\b/.test(error.message ?? "")) return { kind: "interest-withdrawn" };
  return { kind: "error", message: error.message ?? "unknown" };
}

export interface ProposeBookingInput {
  locale: string;
  requestId: string;
  /** Null only with `agencyBookingId`. */
  workerId: string | null;
  /** Propose again on the caller's own withdrawn agency booking, whose worker
   *  is withheld until they accept (20261210121000): by the booking alone. */
  agencyBookingId?: string | null;
  startDate?: string | null;
  expectedEndDate?: string | null;
  locationCountry?: string | null;
  role?: string | null;
  note?: string | null;
  /** The workspace the screen displayed (`refuseStaleWorkspace`). */
  expectedWorkspaceId?: string;
}

/** The linked need's role for a booking: structured `payload.role`, else its
 *  display-sanitised title; "" when unreadable (the RPC treats "" as none). */
async function readNeedRole(supabase: SupabaseClient, requestId: string): Promise<string> {
  try {
    const { data } = await asAny(supabase)
      .from("customer_requests")
      .select("title, payload")
      .eq("id", requestId)
      .maybeSingle();
    const payloadRole = (data?.payload as { role?: unknown } | null)?.role;
    if (typeof payloadRole === "string" && payloadRole.trim()) return payloadRole.trim();
    return sanitizeDemandTitle(data?.title as string | null);
  } catch {
    return "";
  }
}

export async function proposeBookingAction(
  input: ProposeBookingInput,
): Promise<BookingActionResult> {
  await refuseStaleWorkspace(input?.expectedWorkspaceId);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  // W8 slice 1 — WORKSPACE GATE. Proposing a booking is an employer act; it
  // requires an active company context, not merely a signed-in profile.
  // Mapped onto the existing `not-entitled` kind (no second vocabulary), with
  // its own reason so the form does not send the person to the plan for it;
  // a failed READ of the context is the existing retryable error instead,
  // never "you have no access" (employerGateRefusal).
  const employerRefusal = employerGateRefusal(await resolveEmployerCompanyContext());
  if (employerRefusal) return employerRefusal;

  // Entitlement enforcement (PR5). Permissive while billing is disabled (pilot
  // preserved); enforced once test mode is active + no active Company Pilot.
  if (!(await hasFeature("booking_requests"))) return { kind: "not-entitled", reason: "plan" };

  // Bounded request budget (Wagon 1): 10 open proposals + 30/24h per company,
  // counted over the caller's own RLS-visible booking rows. FAILS CLOSED on
  // unreadable counts — except while the booking model itself is unapplied,
  // where the RPC below reports the honest needs-migration state instead.
  const countOwn = async (
    filter: (q: unknown) => unknown,
  ): Promise<{ n: number | null; absent: boolean }> => {
    try {
      const { count, error } = await readBookingRegister((source) => {
        // Not a HEAD read: its error has no body, so a missing register could not be told apart.
        const q = asAny(supabase).from(source).select("id", { count: "exact" }).eq("owner_id", user.id);
        return (filter(q) as { limit: (n: number) => unknown }).limit(1) as PromiseLike<{ data: null; count: number | null; error: { code?: string } | null }>;
      });
      if (error) {
        return { n: null, absent: !!(error.code && ABSENT.has(error.code)) };
      }
      return { n: typeof count === "number" ? count : null, absent: false };
    } catch {
      return { n: null, absent: false };
    }
  };
  const [open, day] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    countOwn((q) => (q as any).eq("status", "proposed")),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    countOwn((q) => (q as any).gt("created_at", rollingDayFloorIso())),
  ]);
  if (open.absent || day.absent) return { kind: "needs-migration" };
  const budget = evaluateRequestBudget(
    { openCount: open.n, last24hCount: day.n },
    COMPANY_REQUEST_LIMITS,
  );
  // Both refusals stop before a proposal is sent. Only a known count
  // can tell the person that the request limit has been reached.
  if (!budget.allowed && budget.reason === "counts_unavailable") return { kind: "counts-unavailable" };
  if (!budget.allowed) return { kind: "rate-limited" };

  const agencyBookingId = input.workerId ? null : (input.agencyBookingId ?? null);
  if (!input.workerId && !agencyBookingId) return { kind: "refused", reason: "worker-not-reachable" };

  // For a withheld worker the same three checks run in the database alone.
  if (input.workerId) {
    // An ACCEPTED proposal is an agreement. Proposing again for the same need
    // and worker reaches the same row, and the RPC's upsert rewrote its dates,
    // role and note while leaving it `accepted` — production walk 2026-09-28:
    // a worker who accepted 5 October was recorded as having accepted 12
    // October, which they never saw. Refused here; the terms change through the
    // conversation. (The RPC-side rule is a separate, owner-gated migration.)
    const { data: existing, error: existingError } = await asAny(supabase)
      .from("booking_requests")
      .select("status")
      .eq("owner_id", user.id)
      .eq("request_id", input.requestId)
      .eq("worker_id", input.workerId);
    if (existingError && !(existingError.code && ABSENT.has(existingError.code))) {
      return { kind: "error", message: "existing booking unreadable" };
    }
    // The caller's own proposal, and any agency booking this worker already accepted.
    const existingStatuses = ((existing ?? []) as { status?: string }[]).map((r) => r.status);
    if (existingStatuses.includes("accepted")) {
      return { kind: "already-accepted" };
    }
    // The worker's "no" stands (20261021095200, owner decision 2026-10-21): a
    // DECLINED proposal is not re-opened without the worker's new consent. The
    // RPC refuses the same; this is the clean signal before any write. A
    // proposal the company withdrew itself may be made again.
    if (existingStatuses.includes("declined")) {
      return { kind: "refused", reason: "already-answered" };
    }

    // The worker's withdrawal from THIS need outranks the proposal, and the
    // propose RPC does not read interest. A page may be stale or skipped, so the
    // hand is re-read here; an unread hand fails closed (decision 0022). No row
    // is not a refusal: a scouted worker who never raised a hand stays bookable.
    const interest = await interestGateForEmployerAction(supabase, input.requestId, input.workerId);
    if (interest === "withdrawn") return { kind: "refused", reason: "worker-unavailable" };
    if (interest === "unreadable") return { kind: "refused", reason: "interest-unreadable" };
  }

  // WHAT the worker is offered is the need's own role. The scouting proposal
  // sends only dates + a note, so the booking used to reach the worker as a
  // role-less "Darbo susitarimas" for a need titled "Plytelių klojėjas"
  // (production walk 2026-09-28). One fact, one source: an explicit role
  // wins; otherwise the linked need's structured role, then its title — read
  // under the caller's own session (the RPC below still authorises).
  const role = input.role?.trim() || (await readNeedRole(supabase, input.requestId));
  const terms = {
    p_start_date: input.startDate ?? "",
    p_expected_end_date: input.expectedEndDate ?? "",
    p_location_country: input.locationCountry ?? "",
    p_role_text: role,
    p_note: input.note ?? "",
  };
  const args = { p_request_id: input.requestId, p_worker_id: input.workerId, ...terms };
  // Defense-in-depth: the v3 wrapper (draft migration 20260716121000) also
  // enforces the caps in the DB. Until the owner applies it, fall back to the
  // UNCHANGED applied v1 RPC — the app-layer budget above stays active.
  let { data: newBookingId, error } = agencyBookingId
    ? await asAny(supabase).rpc("repropose_agency_booking_v1", { p_booking_id: agencyBookingId, ...terms })
    : await asAny(supabase).rpc("propose_booking_request_v3", args);
  if (!agencyBookingId && error && isAbsentFunction(error)) {
    ({ data: newBookingId, error } = await asAny(supabase).rpc("propose_booking_request", args));
  }
  if (error) {
    if (error.code === "P0004" || /limit reached|too many open/i.test(error.message ?? "")) {
      return { kind: "rate-limited" };
    }
    if (/booking already accepted/i.test(error.message ?? "")) return { kind: "already-accepted" };
    const refusal = proposeRefusal(error);
    if (refusal) return { kind: "refused", reason: refusal };
    return classify(error);
  }
  revalidatePath(`/${input.locale}/dashboard/bookings`);
  // W14 mid-funnel: a booking proposal really reached the worker (RPC ok).
  // No ids in metadata. Fire-and-forget.
  emitServerFunnelEvent(FUNNEL_EVENTS.bookingProposed, {
    source: "booking",
    metadata: { surface: "bookings", role_context: "company" },
  });
  // Durable notification for the WORKER — see `notifyBooking` for why it is
  // awaited and why the facts are read here under the proposer's session.
  if (typeof newBookingId === "string" && newBookingId) {
    await notifyBooking(supabase, newBookingId, "booking_proposed");
  }
  return { kind: "ok", status: "proposed" };
}

type RespondBookingInput = {
  locale: string;
  bookingId: string;
  decision: Extract<BookingStatus, "accepted" | "declined">;
  /** OPTIONAL decline reason (P2-PR6) — closed DECLINE_REASON_KINDS member.
   *  Ignored unless the decision is "declined"; invalid input degrades to
   *  "no reason chosen" (the v1 path), never an error. */
  reasonKind?: string | null;
  reasonNote?: string | null;
  /**
   * THE PERSON HAS SEEN THE CLASH AND STILL WANTS THIS (RED #5).
   *
   * Never a default and never inferred: it is set only by an explicit second
   * action the worker takes AFTER the first attempt came back `conflict`.
   * Without it this function's behaviour is byte-identical to before — the
   * same v3 call, the same refusal.
   */
  acknowledgeClash?: boolean;
};

/** At most this many overlapping accepted bookings are read for a clash. */
const CLASH_READ_CAP = 200;

/**
 * 3.35 — the first day (and the booking) this offer collides with among the worker's
 * already-accepted bookings, read under the worker's own permissions (the
 * same rows the bookings list shows them). Null when the offer or the
 * accepted bookings cannot be read: the conflict then carries no clash day
 * and no blocker, and the calendar link opens the plain calendar at the
 * offer's start — never a day view that would claim the clash is there.
 * Read-only, and never turns the conflict into anything else.
 */
async function clashFromFor(supabase: SupabaseClient, bookingId: string): Promise<FirstClash | "same-need" | null> {
  try {
    const { data: offer, error: offerError } = await asAny(supabase)
      .from("booking_requests")
      .select("worker_id, request_id, start_date, expected_end_date")
      .eq("id", bookingId)
      .maybeSingle();
    if (offerError) return null;
    const o = (offer ?? null) as
      | { worker_id?: string | null; request_id?: string | null; start_date?: string | null; expected_end_date?: string | null }
      | null;
    // Both days go into the filter below: only plain ISO days are used.
    if (!o?.worker_id || !o.start_date || !/^\d{4}-\d{2}-\d{2}$/.test(o.start_date)) return null;
    if (o.expected_end_date && !/^\d{4}-\d{2}-\d{2}$/.test(o.expected_end_date)) return null;
    const offerEnd = o.expected_end_date ?? o.start_date;
    // Only bookings that overlap the offer are read, so the cap applies to
    // relevant rows: started on or before the offer's end AND ended on or
    // after its start (an open-ended booking occupies its start day only,
    // as in the database's overlap constraint).
    const { data: rows, error: rowsError } = await asAny(supabase)
      .from("booking_requests")
      .select("id, request_id, start_date, expected_end_date")
      .eq("worker_id", o.worker_id)
      .eq("status", "accepted")
      .neq("id", bookingId)
      .lte("start_date", offerEnd)
      .or(`expected_end_date.gte.${o.start_date},and(expected_end_date.is.null,start_date.gte.${o.start_date})`)
      // Earliest start first: an overlap begins on the later of the two
      // starts, so even at the cap the earliest returned overlap is the first
      // clashing day — and every returned row is a real clash day regardless.
      .order("start_date", { ascending: true })
      .limit(CLASH_READ_CAP);
    if (rowsError) return null;
    // An agreement on the SAME need cannot be overridden by "accept anyway" (20261210121000).
    if (o.request_id && ((rows ?? []) as { request_id?: string | null }[]).some((r) => r.request_id === o.request_id)) {
      return "same-need";
    }
    const accepted = (
      (rows ?? []) as { id?: string | null; start_date?: string | null; expected_end_date?: string | null }[]
    ).map((r) => ({ id: r.id ?? null, startDate: r.start_date ?? null, endDate: r.expected_end_date ?? null }));
    return firstClash({ startDate: o.start_date, endDate: o.expected_end_date ?? null }, accepted);
  } catch {
    return null;
  }
}

export async function respondBookingAction(input: RespondBookingInput): Promise<BookingActionResult> {
  const res = await respondBookingCore(input);
  if (res.kind !== "conflict" || input.decision !== "accepted") return res;
  const supabase = await createClient();
  const clash = await clashFromFor(supabase, input.bookingId);
  if (!clash) return res;
  if (clash === "same-need") return { kind: "already-accepted" };
  return clash.bookingId
    ? { kind: "conflict", clashFrom: clash.day, clashBookingId: clash.bookingId }
    : { kind: "conflict", clashFrom: clash.day };
}

async function respondBookingCore(input: RespondBookingInput): Promise<BookingActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  // Reason capture rides ONLY on a decline and ONLY with a valid closed kind.
  const reason =
    input.decision === "declined"
      ? normalizeBookingReason(input.reasonKind, input.reasonNote, DECLINE_REASON_KINDS)
      : null;

  if (reason) {
    // v2 first (stores the reason). If the owner-gated function is not
    // installed yet, fall back to the v1 RPC — the RESPONSE is never lost,
    // and the result is tagged so the UI can say the reason was not saved.
    const v2 = await asAny(supabase).rpc("respond_booking_request_v2", {
      p_booking_id: input.bookingId,
      p_decision: input.decision,
      p_reason_kind: reason.kind,
      p_reason_note: reason.note ?? "",
    });
    if (!v2.error) {
      revalidatePath(`/${input.locale}/dashboard/bookings`);
      // AWAITED — a detached emit is killable at serverless return (see
      // proposeBookingAction); the emitter never throws.
      await notifyBooking(supabase, input.bookingId, "booking_declined");
      return { kind: "ok", status: input.decision, reasonStored: true };
    }
    if (!isAbsentFunction(v2.error)) return classify(v2.error);
    const v1 = await asAny(supabase).rpc("respond_booking_request", {
      p_booking_id: input.bookingId,
      p_decision: input.decision,
    });
    if (v1.error) return classify(v1.error);
    revalidatePath(`/${input.locale}/dashboard/bookings`);
    // AWAITED — survives the serverless freeze; never throws.
    await notifyBooking(supabase, input.bookingId, "booking_declined");
    return { kind: "ok", status: input.decision, reasonStored: false };
  }

  if (input.decision === "accepted") {
    // RED #5 — THE ACKNOWLEDGED OVERLAP. Only reached when the worker has
    // already been told the dates clash and has explicitly chosen to accept
    // anyway. v4 is v3 plus that one parameter; it writes a
    // `clash_acknowledged` receipt per overlapping booking in the SAME
    // transaction as the accept, and it does NOT resolve, hide or delete the
    // clash — both bookings keep their dates and the calendar keeps showing
    // the overlap.
    //
    // The default path below is untouched and still calls v3, so an accept
    // that nobody acknowledged behaves exactly as it always has.
    if (input.acknowledgeClash === true) {
      const v4 = await asAny(supabase).rpc("respond_booking_request_v4", {
        p_booking_id: input.bookingId,
        p_decision: "accepted",
        p_reason_kind: "",
        p_reason_note: "",
        p_acknowledge_clash: true,
      });
      if (!v4.error) {
        const data = v4.data as
          | { engagement?: string; acknowledged_clashes?: number }
          | null;
        const engagement = data?.engagement ?? "created";
        revalidatePath(`/${input.locale}/dashboard/bookings`);
        if (engagement === "created") {
          emitServerFunnelEvent(FUNNEL_EVENTS.engagementCreated, {
            source: "booking",
            metadata: { surface: "bookings", role_context: "worker" },
          });
        }
        await notifyBooking(supabase, input.bookingId, "booking_accepted", engagement === "created");
        return {
          kind: "ok",
          status: "accepted",
          engagement,
          acknowledgedClashes: data?.acknowledged_clashes ?? 0,
        };
      }
      // v4 not installed in this environment. Do NOT silently fall through to
      // v3: v3 would raise 23P01 on the very overlap the person just
      // acknowledged, and reporting that as a plain conflict would hide the
      // real reason. Say the capability is missing.
      if (isAbsentFunction(v4.error)) return { kind: "needs-migration" };
      // The acknowledgement was given, and the table constraint still refused
      // the overlapping accept: say exactly that, never the plain conflict the
      // person has already answered (that is what made the button loop).
      if (isOverlapExclusionViolation(v4.error)) return { kind: "overlap-not-recordable" };
      return classify(v4.error);
    }

    // v3 first — accept + engagement in ONE DB transaction (booking-engagement
    // bridge v1). If the owner-gated v3 RPC is not installed yet, fall back to
    // the v1 RPC: the ACCEPT is never lost, and the result carries the honest
    // "needs_migration" engagement state instead of pretending.
    const v3 = await asAny(supabase).rpc("respond_booking_request_v3", {
      p_booking_id: input.bookingId,
      p_decision: "accepted",
      p_reason_kind: "",
      p_reason_note: "",
    });
    if (!v3.error) {
      const engagement =
        (v3.data as { engagement?: string } | null)?.engagement ?? "created";
      revalidatePath(`/${input.locale}/dashboard/bookings`);
      // W14 mid-funnel: the accept+engagement transaction really created an
      // engagement (v3 RPC reported it). Emitted ONLY on the real creation
      // outcome — an accept that fell back to v1 has no engagement and emits
      // nothing. Fire-and-forget.
      if (engagement === "created") {
        emitServerFunnelEvent(FUNNEL_EVENTS.engagementCreated, {
          source: "booking",
          metadata: { surface: "bookings", role_context: "worker" },
        });
      }
      // AWAITED — a detached emit is killable at serverless return; both
      // emitters never throw, so the accept that already succeeded cannot
      // fail on its own notification.
      await notifyBooking(supabase, input.bookingId, "booking_accepted", engagement === "created");
      return { kind: "ok", status: "accepted", engagement };
    }
    if (!isAbsentFunction(v3.error)) return classify(v3.error);
    const v1 = await asAny(supabase).rpc("respond_booking_request", {
      p_booking_id: input.bookingId,
      p_decision: "accepted",
    });
    if (v1.error) return classify(v1.error);
    revalidatePath(`/${input.locale}/dashboard/bookings`);
    // AWAITED — survives the serverless freeze; never throws.
    await notifyBooking(supabase, input.bookingId, "booking_accepted");
    return { kind: "ok", status: "accepted", engagement: "needs_migration" };
  }

  const { error } = await asAny(supabase).rpc("respond_booking_request", {
    p_booking_id: input.bookingId,
    p_decision: input.decision,
  });
  if (error) return classify(error);
  revalidatePath(`/${input.locale}/dashboard/bookings`);
  // AWAITED — survives the serverless freeze; never throws.
  await notifyBooking(supabase, input.bookingId, "booking_declined");
  return { kind: "ok", status: input.decision };
}

export async function withdrawBookingAction(input: {
  locale: string;
  bookingId: string;
  /** OPTIONAL withdraw reason (P2-PR6) — closed WITHDRAW_REASON_KINDS member.
   *  Invalid input degrades to "no reason chosen" (the v1 path). */
  reasonKind?: string | null;
  reasonNote?: string | null;
}): Promise<BookingActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const reason = normalizeBookingReason(
    input.reasonKind,
    input.reasonNote,
    WITHDRAW_REASON_KINDS,
  );

  if (reason) {
    const v2 = await asAny(supabase).rpc("withdraw_booking_request_v2", {
      p_booking_id: input.bookingId,
      p_reason_kind: reason.kind,
      p_reason_note: reason.note ?? "",
    });
    if (!v2.error) {
      revalidatePath(`/${input.locale}/dashboard/bookings`);
      // AWAITED — a detached emit is killable at serverless return (see
      // proposeBookingAction); the emitter never throws.
      await notifyBooking(supabase, input.bookingId, "booking_withdrawn");
      return { kind: "ok", status: "withdrawn", reasonStored: true };
    }
    if (!isAbsentFunction(v2.error)) return classify(v2.error);
    const v1 = await asAny(supabase).rpc("withdraw_booking_request", {
      p_booking_id: input.bookingId,
    });
    if (v1.error) return classify(v1.error);
    revalidatePath(`/${input.locale}/dashboard/bookings`);
    // AWAITED — survives the serverless freeze; never throws.
    await notifyBooking(supabase, input.bookingId, "booking_withdrawn");
    return { kind: "ok", status: "withdrawn", reasonStored: false };
  }

  const { error } = await asAny(supabase).rpc("withdraw_booking_request", {
    p_booking_id: input.bookingId,
  });
  if (error) return classify(error);
  revalidatePath(`/${input.locale}/dashboard/bookings`);
  // AWAITED — survives the serverless freeze; never throws.
  await notifyBooking(supabase, input.bookingId, "booking_withdrawn");
  return { kind: "ok", status: "withdrawn" };
}

/**
 * Change the dates of an outgoing proposal (P2-PR6). Owner-only, enforced by
 * reschedule_booking_proposal_v1. An ACCEPTED booking never changes while
 * staying accepted: the RPC reopens it ("reopened"), keeping the previous
 * accepted terms in the event log, and the worker decides again. Until the owner applies the function, the call classifies as
 * `needs-migration` and the UI says honestly that the dates were not changed.
 */
export async function rescheduleBookingAction(input: {
  locale: string;
  bookingId: string;
  startDate: string;
  endDate?: string | null;
  note?: string | null;
}): Promise<BookingActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };
  if (!input.startDate?.trim()) {
    return { kind: "error", message: "start date required" };
  }

  const note = (input.note ?? "").trim().slice(0, 500);
  const { data, error } = await asAny(supabase).rpc("reschedule_booking_proposal_v1", {
    p_booking_id: input.bookingId,
    p_start_date: input.startDate,
    p_end_date: input.endDate?.trim() ? input.endDate : null,
    p_note: note.length > 0 ? note : null,
  });
  if (error) {
    // 20261210091000 (RED, once applied): new dates are a new ask, and the
    // worker withdrew from this need — the same refusal as a new proposal.
    if (proposeRefusal(error) === "worker-unavailable") return { kind: "refused", reason: "worker-unavailable" };
    return classify(error);
  }
  if (data === "unchanged") return { kind: "ok", status: "accepted", unchanged: true };
  revalidatePath(`/${input.locale}/dashboard/bookings`);
  if (data === "reopened") {
    // The accepted terms changed: the worker is asked again, exactly like a
    // new proposal. AWAITED — survives the serverless freeze; never throws.
    await notifyBooking(supabase, input.bookingId, "booking_proposed");
    return { kind: "ok", status: "proposed", reopened: true };
  }
  return { kind: "ok", status: "proposed" };
}

/**
 * Set (or clear) the respond-by date on an OPEN outgoing proposal (P2-PR6).
 * Owner-only + proposed-only, enforced by the owner-gated
 * set_booking_response_deadline_v1 RPC. Absent function → `needs-migration`
 * and the UI says honestly that the deadline was not saved.
 */
export async function setBookingDeadlineAction(input: {
  locale: string;
  bookingId: string;
  deadline: string;
}): Promise<BookingActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };
  if (!input.deadline?.trim()) {
    return { kind: "error", message: "deadline required" };
  }

  const { error } = await asAny(supabase).rpc("set_booking_response_deadline_v1", {
    p_booking_id: input.bookingId,
    p_deadline: input.deadline,
  });
  if (error) {
    // 20261210091000 (RED, once applied): a respond-by date is no way around
    // the worker's withdrawn hand. The company is told only the neutral
    // "not available for this need" (owner decision 2026-12-07).
    if (proposeRefusal(error) === "worker-unavailable") return { kind: "refused", reason: "worker-unavailable" };
    return classify(error);
  }
  revalidatePath(`/${input.locale}/dashboard/bookings`);
  return { kind: "ok", status: "proposed" };
}

export interface BookingRow {
  id: string;
  /** customer_requests.id — with workerId, the upsert key the propose RPC
   *  re-opens on; lets "propose again" reuse the EXISTING propose flow
   *  pre-scoped to the same request + worker (repeat actions, PR 6b).
   *  Opaque ids only — no profile/contact data crosses this boundary. */
  requestId: string;
  /** Null on an agency booking while the worker has not accepted. */
  workerId: string | null;
  status: BookingStatus;
  startDate: string | null;
  expectedEndDate: string | null;
  locationCountry: string | null;
  roleText: string | null;
  note: string | null;
  isOwner: boolean;
  readinessSnapshot: Record<string, unknown> | null;
  createdAt: string;
  /** Set by the respond/withdraw RPCs — backs "responses since last seen". */
  updatedAt: string;
  /** Owner-set respond-by date (lifecycle v2). Null while the owner-gated
   *  column is not applied yet OR simply unset — both render nothing. */
  responseDeadlineDate: string | null;
  /** WHO proposes: the booking's organization's public name (owner decision
   *  2026-09-28), read through booking_proposer_names_v1 for parties only.
   *  Null while the read is not installed or the booking has no organization. */
  proposerName: string | null;
  /** The worker's agency proposed them through ANOTHER organization, which
   *  leads the placement and learns the worker's name once they accept: told
   *  before the answer, so the consent is informed. `agencyName` is the
   *  worker's own agency; the other is not named. "unknown" = the read
   *  failed. Null: no other organization (or the read is not installed). */
  ledByOther: { agencyName: string } | "unknown" | null;
  /** The ACCEPTED terms this open proposal replaced — set only while the
   *  worker is asked again after the company changed an accepted booking. */
  changedFrom: { startDate: string | null; expectedEndDate: string | null } | null;
}

export type BookingsListResult =
  | {
      kind: "ok";
      incoming: BookingRow[];
      outgoing: BookingRow[];
      /** True when the unpaged read answered exactly the server's row cap
       *  (`max_rows`): rows past it may exist and were not read, so the list
       *  is complete only when this is absent. */
      atReadCap?: boolean;
    }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  /** The read itself failed — the bookings are UNKNOWN, never "none". */
  | { kind: "read-failed" };

// Column lists for the tolerant read: the extended list ALSO asks for the
// owner-gated lifecycle-v2 deadline column; while it is not applied the
// select fails with 42703 (undefined column) and we retry with the base list.
const BASE_BOOKING_COLUMNS =
  "id, owner_id, request_id, worker_id, status, start_date, expected_end_date, location_country, role_text, note, readiness_snapshot, created_at, updated_at";
const EXTENDED_BOOKING_COLUMNS = `${BASE_BOOKING_COLUMNS}, response_deadline_date`;
/** The server's per-request row cap (`max_rows` in supabase/config.toml). */
const BOOKING_LIST_SERVER_CAP = 1000;

/** Per-REQUEST downgrade memo (React request cache): once the extended
 *  column list 42703s, every later listMyBookings call in the SAME request
 *  (badge counts, page render) skips the doomed extended attempt. A new
 *  request probes again, so the column lights up as soon as it is applied. */
const deadlineColumnDowngrade = cache((): { absent: boolean } => ({ absent: false }));

// Request-scoped deduplication per view. The focused notice and badge reuse
// the same worker-scoped read. The ordinary register keeps its RLS scope.
const readMyBookingsOnce = cache(readMyBookings);

export async function listMyBookings(bookingId?: string): Promise<BookingsListResult> {
  if (bookingId === undefined) return readMyBookingsOnce("all");
  if (!isUuid(bookingId)) return { kind: "ok", incoming: [], outgoing: [] };
  return readMyBookingsOnce("one", bookingId);
}

export async function listMyPendingIncomingBookings(): Promise<BookingsListResult> {
  return readMyBookingsOnce("own-pending");
}

/** The caller's OWN proposals only (`owner_id` = the caller), under the same
 *  RLS — exactly the rows the "all" read sorts into `outgoing`. The
 *  responses badge reads nothing else (phone LCP 2026-12-02): it used to
 *  fetch every booking the caller may see (p50 646 ms on production, on
 *  every navigation, through the bell and the opening brief) plus the
 *  proposer names of the incoming ones, then keep only its own. Not a
 *  server action export — `getBookingResponsesNewCount` is its one reader. */
function listMyOwnProposedBookings(): Promise<BookingsListResult> {
  return readMyBookingsOnce("own-outgoing");
}

async function readMyBookings(
  scope: "all" | "own-pending" | "own-outgoing" | "one",
  bookingId?: string,
): Promise<BookingsListResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  let workerId: string | null = null;
  if (scope === "own-pending" || scope === "one") {
    const worker = await readWorkerCoreRow({ supabase, userId: user.id });
    if (!worker.ok) return { kind: "read-failed" };
    workerId = worker.value?.id ?? null;
    if (worker.value && !workerId) return { kind: "read-failed" };
    if (scope === "own-pending" && !workerId) return { kind: "ok", incoming: [], outgoing: [] };
  }

  const readSource = (source: "booking_requests" | "booking_register_v1", columns: string) => {
    let query = asAny(supabase).from(source).select(columns);
    if (scope === "one") {
      query = query.eq("id", bookingId);
      query = workerId
        ? query.or(`owner_id.eq.${user.id},worker_id.eq.${workerId}`)
        : query.eq("owner_id", user.id);
    } else if (scope === "own-pending") {
      query = query.eq("worker_id", workerId).eq("status", "proposed").neq("owner_id", user.id);
    } else if (scope === "own-outgoing") {
      query = query.eq("owner_id", user.id);
    }
    return query.order("created_at", { ascending: false });
  };
  const readColumns = (columns: string) => scope === "own-pending"
    ? readSource("booking_requests", columns)
    : readBookingRegister<unknown[]>((source) => readSource(source, columns));
  const downgrade = deadlineColumnDowngrade();
  let res:
    | { data: unknown[] | null; error: { code?: string; message?: string } | null }
    | null = null;
  if (!downgrade.absent) {
    res = await readColumns(EXTENDED_BOOKING_COLUMNS);
    if (res?.error?.code === ABSENT_COLUMN) {
      downgrade.absent = true; // cache the downgrade for this request
      res = null;
    }
  }
  if (res === null) {
    res = await readColumns(BASE_BOOKING_COLUMNS);
  }
  const { data, error } = res!;
  if (error) {
    if (error.code && ABSENT.has(error.code)) return { kind: "needs-migration" };
    // UNKNOWN is not ZERO: a failed read used to come back as an empty "ok"
    // list, so the worker saw "no proposals yet" while a proposal sat
    // unreadable — a delivery failure disguised as an empty inbox (row 5.13
    // follow-up, 2026-10-25). Every consumer already treats a non-ok kind as
    // unknown; the bookings page says so and offers a retry.
    console.error("[bookings] list read failed", { code: error.code ?? null });
    return { kind: "read-failed" };
  }

  // A colleague's booking of the same employer is the employer's side for this
  // reader too. Only the worker it addresses receives it; without this, it moved
  // to "incoming" (and onto the colleague's own calendar) once the worker accepted.
  if (scope === "all" && (data ?? []).some((r) => {
    const b = r as { owner_id?: unknown; worker_id?: unknown };
    return b.owner_id !== user.id && typeof b.worker_id === "string";
  })) {
    const worker = await readWorkerCoreRow({ supabase, userId: user.id });
    if (!worker.ok) return { kind: "read-failed" };
    workerId = worker.value?.id ?? null;
  }

  const incoming: BookingRow[] = [];
  const outgoing: BookingRow[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    if (scope === "own-outgoing" && r.owner_id !== user.id) continue;
    if (scope === "own-pending" && (r.worker_id !== workerId || r.owner_id === user.id || r.status !== "proposed")) {
      continue;
    }
    if (scope === "one" && (r.id !== bookingId || (r.owner_id !== user.id && (!workerId || r.worker_id !== workerId)))) {
      continue;
    }
    const row: BookingRow = {
      id: r.id,
      requestId: String(r.request_id ?? ""),
      workerId: typeof r.worker_id === "string" ? r.worker_id : null,
      status: r.status,
      startDate: r.start_date ?? null,
      expectedEndDate: r.expected_end_date ?? null,
      locationCountry: r.location_country ?? null,
      roleText: r.role_text ?? null,
      note: humanBookingNote(r.note),
      isOwner: r.owner_id === user.id,
      readinessSnapshot: (r.readiness_snapshot as Record<string, unknown> | null) ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at ?? r.created_at,
      responseDeadlineDate:
        typeof r.response_deadline_date === "string" ? r.response_deadline_date : null,
      proposerName: null,
      ledByOther: null,
      changedFrom: null,
    };
    if (row.isOwner || row.workerId === null || row.workerId !== workerId) outgoing.push(row);
    else incoming.push(row);
  }
  await attachProposerAndChangedTerms(supabase, [...incoming, ...outgoing.filter((r) => !r.isOwner && r.workerId !== null)]);
  // The server answers at most BOOKING_LIST_SERVER_CAP rows per request and
  // says nothing about the rest: a full answer may be cut (SEP-7).
  const atReadCap = (data ?? []).length >= BOOKING_LIST_SERVER_CAP;
  return atReadCap ? { kind: "ok", incoming, outgoing, atReadCap: true } : { kind: "ok", incoming, outgoing };
}

/**
 * The two facts a worker needs to decide on an incoming proposal that the
 * row alone cannot carry: WHO proposes (the organization's public name) and,
 * after the company changed an accepted booking, WHAT they had agreed to
 * before. Both reads are tolerant: absent function / column → the row simply
 * renders without them, never an error.
 */
async function attachProposerAndChangedTerms(
  supabase: SupabaseClient,
  incoming: BookingRow[],
): Promise<void> {
  if (incoming.length === 0) return;
  const ids = incoming.slice(0, 50).map((r) => r.id);
  const reopenedIds = incoming.filter((r) => r.status === "proposed").map((r) => r.id);
  const [names, events, led] = await Promise.all([
    asAny(supabase).rpc("booking_proposer_names_v1", { p_booking_ids: ids }),
    reopenedIds.length > 0
      ? asAny(supabase)
          .from("booking_request_events")
          .select("booking_request_id, previous_terms, created_at")
          .in("booking_request_id", reopenedIds)
          .eq("to_status", "proposed")
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    reopenedIds.length > 0
      ? asAny(supabase).rpc("list_my_partner_proposals_v1")
      : Promise.resolve({ data: [], error: null }),
  ]);
  const byId = new Map(incoming.map((r) => [r.id, r]));
  // PGRST202 / 42883: the cooperation migration (20261210121000) is not
  // applied, so no such placement can exist. Any other failure is UNKNOWN.
  const ledMissing = led.error?.code === "PGRST202" || led.error?.code === "42883";
  for (const id of reopenedIds) {
    const row = byId.get(id);
    if (!row) continue;
    if (led.error) {
      if (!ledMissing) row.ledByOther = "unknown";
      continue;
    }
    const through = ((led.data ?? []) as { booking_id?: string | null; agency_name?: string | null }[]).find(
      (p) => p.booking_id === id,
    );
    if (through) row.ledByOther = { agencyName: through.agency_name ?? "-" };
  }
  if (!names.error) {
    for (const n of (names.data ?? []) as { booking_id: string; organization_name: string | null }[]) {
      const row = byId.get(n.booking_id);
      if (row && n.organization_name) row.proposerName = n.organization_name;
    }
  }
  if (!events.error) {
    const seen = new Set<string>();
    for (const e of (events.data ?? []) as {
      booking_request_id: string;
      previous_terms: { start_date?: string | null; expected_end_date?: string | null } | null;
    }[]) {
      const row = byId.get(e.booking_request_id);
      if (!row || seen.has(e.booking_request_id)) continue;
      // Newest first: only the LATEST move into 'proposed' counts. If that was
      // the reopening of an accepted booking, show what was agreed before; a
      // fresh proposal after a decline is not "changed terms" (walk 2026-09-28).
      seen.add(e.booking_request_id);
      if (!e.previous_terms) continue;
      row.changedFrom = previousAgreedTerms({
        startDate: e.previous_terms.start_date ?? null,
        expectedEndDate: e.previous_terms.expected_end_date ?? null,
      });
    }
  }
}

/**
 * Real count of INCOMING booking proposals awaiting the worker's response
 * (status = 'proposed'). Used to surface bookings honestly under Žinutės and as
 * a dashboard next-action — ONLY when the count is real and > 0. Returns 0 on
 * any non-ok state (needs-migration / not-authed / no rows) so a missing data
 * model never produces a fake badge. Read-only; no schema/RLS change.
 */
export async function getPendingIncomingBookingCount(): Promise<number> {
  const result = await listMyPendingIncomingBookings();
  if (result.kind !== "ok") return 0;
  return result.incoming.length;
}

export type BookingRequestsSeenRead =
  | { kind: "seen"; seenAt: string }
  | { kind: "first-open" }
  | { kind: "unavailable" };

export async function getBookingRequestsSeenAt(): Promise<BookingRequestsSeenRead> {
  return readBookingRequestsSeenAtOnce();
}

/** Read ONCE per server render (perf 2026-10-22): the bell's booking-response
 *  badge and the opening brief's "workers answered" line both asked for the
 *  same seen timestamp in one company render. Request-scoped like
 *  `readMyBookingsOnce` above: every navigation re-reads, and a server action
 *  (no render — e.g. `markBookingRequestsSeen`) never sees a cached value. */
const readBookingRequestsSeenAtOnce = cache(readBookingRequestsSeenAt);

async function readBookingRequestsSeenAt(): Promise<BookingRequestsSeenRead> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "unavailable" };
  return readBookingWatermark(supabase, user.id);
}

async function readBookingWatermark(
  supabase: SupabaseClient,
  userId: string,
): Promise<BookingRequestsSeenRead> {
  try {
    const { data, error } = await asAny(supabase)
      .from("booking_requests_seen")
      .select("seen_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { kind: "unavailable" };
    if (!data) return { kind: "first-open" };
    const seenAt = data.seen_at;
    if (typeof seenAt !== "string" || !Number.isFinite(Date.parse(seenAt))) {
      return { kind: "unavailable" };
    }
    return { kind: "seen", seenAt };
  } catch {
    return { kind: "unavailable" };
  }
}

/**
 * Real count of the OTHER party's booking responses since the caller last
 * opened the bookings surface: OWN (proposed-by-me) rows a worker moved to
 * accepted/declined after seen_at (the respond RPC stamps updated_at). The
 * caller's own propose/withdraw never counts. 0 when never seen / migration
 * absent — never a fabricated badge (audit PR5: booking responses were
 * silent for the proposing company).
 */
export async function getBookingResponsesNewCount(opts?: {
  /** When the bookings surface was NEVER opened, count responses inside this
   *  many days instead of answering 0 — the opening brief's "what changed"
   *  must not stay silent for a company that only ever worked in the chat.
   *  Absent → the badge semantics stay exactly as before (0 until seen). */
  fallbackDays?: number;
}): Promise<number> {
  const [seen, result] = await Promise.all([getBookingRequestsSeenAt(), listMyOwnProposedBookings()]);
  if (seen.kind === "unavailable" || result.kind !== "ok") return 0;
  const fallback =
    opts?.fallbackDays && opts.fallbackDays > 0
      ? new Date(Date.now() - opts.fallbackDays * 86400000).toISOString()
      : null;
  const seenAt = seen.kind === "seen" ? seen.seenAt : fallback;
  if (!seenAt) return 0;
  return countOwnerResponsesSince(result.outgoing, seenAt);
}

/**
 * Mark the caller's bookings surface as seen (single-row upsert via the
 * SECURITY DEFINER RPC). Rollout-safe: no-op when unauthenticated or the RPC
 * is absent — never throws.
 */
export async function markBookingRequestsSeen(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  try {
    if ((await readBookingWatermark(supabase, user.id)).kind === "unavailable") return;
    await asAny(supabase).rpc("mark_booking_requests_seen");
  } catch {
    // rollout-safe: absent RPC / transient error → no-op
  }
}
