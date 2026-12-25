import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { hasOrganizationCapability } from "@/lib/company/role-capabilities";
import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { matchWorkerToNeed } from "@/lib/market/match-v1";
import {
  INTEREST_UNDELIVERED,
  emitDemandInterestNotification,
  emitDemandInterestResponseNotification,
} from "@/lib/notifications/event-emitters";
import type { DomainCaller } from "@/lib/domain/caller";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { isApprovedRouteRow, safeApprovedCompanyName } from "./opportunity-fit";
import { needFromDemandRow } from "./opportunity-need";
import { buildOwnWorkerContext, buildOwnWorkerContextCore } from "./worker-subject";
import {
  buildInterestCvStash,
  buildMatchSnapshot,
  buildSnapshotContext,
  cleanInterestNote,
  INTEREST_STATUSES,
  type CounterpartyInterestStatus,
  type InterestStatus,
} from "./interest-snapshot";

/**
 * Worker express-interest flows (Worker Express Interest slice, 2026-07-04).
 *
 * INTERNAL SIGNAL ONLY: a row in demand_interest_signals. Nothing here sends
 * anything anywhere — no email, no messaging, no webhook, no external call of
 * any kind (guard-pinned). The demand's owning company sees the signal on its
 * own scouting view through RLS; the worker keeps full control of their row.
 *
 * v5 (2026-08-19): the loop is no longer one-way. A successful express writes
 * a durable in-product notification for the demand owner, and a successful
 * acknowledgement writes one back for the worker (`notification_events`).
 * Still nothing leaves the platform — a durable row is the same bell these
 * views already answer to, and each recipient is exactly whom the signal's RLS
 * policy already admits. Four real signals sat unheard before this existed,
 * and a worker who raised their hand had no way to learn the company had even
 * looked.
 *
 * VISIBILITY RULE: a worker can only express interest in a demand they can
 * currently SEE — validated by re-running the exact board pipeline
 * (list_open_demand_for_workers RPC + the default-closed approved-route
 * filter). No parallel visibility logic.
 *
 * Table absent (migration not applied yet) → every flow returns
 * "needs-migration" and the UI simply does not offer the action. Never a
 * dead button, never a fake state.
 */

const RELATION_NOT_FOUND = "42P01";
/** RLS / guard refusal (20261021095100: off-board insert or re-open). */
const INSUFFICIENT_PRIVILEGE = "42501";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type InterestWriteResult =
  | { kind: "ok"; status: InterestStatus }
  | { kind: "invalid" }
  | { kind: "no-worker" }
  | { kind: "not-visible" }
  | { kind: "needs-migration" }
  | { kind: "error"; message: string };

/**
 * The caller's currently VISIBLE demand rows — the exact board pipeline
 * (list_open_demand_for_workers RPC + the default-closed approved-route
 * filter), shared by the write gate below and the capability draft's
 * labeled-options list (G4 tail wagon 1). ONE visibility implementation.
 * `null` = the board could not be read (never mistaken for "no demands").
 */
export async function listVisibleDemandsForCaller(
  caller: DomainCaller,
): Promise<Record<string, unknown>[] | null> {
  try {
    const { data, error } = await asAny(caller.supabase).rpc(
      "list_open_demand_for_workers",
    );
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).filter(isApprovedRouteRow);
  } catch {
    return null;
  }
}

/** One visible demand by id, through the SAME gate — or null (unknown,
 *  foreign, closed and unreadable board all look identical: no oracle). */
export async function findVisibleDemandForCaller(
  caller: DomainCaller,
  requestId: string,
): Promise<Record<string, unknown> | null> {
  const rows = await listVisibleDemandsForCaller(caller);
  if (!rows) return null;
  return rows.find((r) => String(r.id) === requestId) ?? null;
}

/**
 * THE express-interest state fingerprint (G4 tail wagon 1) — extracted from
 * the conversation dispatcher so the web confirmation flow and the
 * capability draft→confirm flow bind their tokens to the SAME state fact:
 * the caller's own signal status for this demand. A successful express moves
 * `none` → `interested`, so a token minted before the write dies as
 * stale_state on replay. (An already-`interested` re-express is idempotent
 * by DOMAIN design — the fingerprint does not pretend otherwise.)
 */
export async function interestStateFingerprint(
  caller: DomainCaller,
  requestId: string,
): Promise<string> {
  const { data: worker } = await caller.supabase
    .from("workers")
    .select("id")
    .eq("profile_id", caller.userId)
    .maybeSingle();
  if (!worker?.id) return "interest:no-worker";
  const { data } = await asAny(caller.supabase)
    .from("demand_interest_signals")
    .select("status")
    .eq("worker_id", worker.id)
    .eq("request_id", requestId)
    .maybeSingle();
  return `interest:${(data?.status as string) ?? "none"}`;
}

/**
 * The notification recipient for a demand the caller just expressed interest
 * in — from the caller's OWN session through `contact_demand_owner_v1`, never
 * from the admin client and never from caller input. Outcomes:
 *   - `owner`      — the demand owner's profile id (server-side use only);
 *   - `self`       — the caller owns the demand (the RPC returns a row with a
 *                    NULL owner because `cr.profile_id is distinct from uid`
 *                    fails while every other gate holds);
 *   - `unresolved` — no row / RPC missing / error. The emitter names it.
 */
async function resolveDemandOwnerForNotification(
  caller: DomainCaller,
  requestId: string,
): Promise<
  | { kind: "owner"; profileId: string }
  | { kind: "self" }
  | { kind: "unresolved" }
> {
  try {
    const { data, error } = await asAny(caller.supabase).rpc(
      "contact_demand_owner_v1",
      { p_request_id: requestId },
    );
    if (error || !Array.isArray(data) || data.length === 0) {
      return { kind: "unresolved" };
    }
    const row = data[0] as {
      owner_profile_id?: string | null;
      has_own_signal?: boolean;
      demand_open?: boolean;
      company_verified?: boolean;
    };
    if (row.owner_profile_id) {
      return { kind: "owner", profileId: row.owner_profile_id };
    }
    // Every gate held and the owner is still withheld: the only branch of the
    // RPC that does that is `cr.profile_id is distinct from uid` — the caller.
    if (row.has_own_signal && row.demand_open && row.company_verified) {
      return { kind: "self" };
    }
    return { kind: "unresolved" };
  } catch {
    return { kind: "unresolved" };
  }
}

/** Express interest in a worker-visible demand. Idempotent: repeating the
 *  action refreshes the snapshot and keeps status=interested. Cookie-session
 *  wrapper over the transport-neutral core below. */
export async function expressInterest(input: {
  requestId: string;
  note?: string | null;
  /** Optional registered CV template id for the tailored-CV stash (extension
   *  C). Unknown/absent → the default registry template. */
  cvTemplate?: string | null;
}): Promise<InterestWriteResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "no-worker" };
  return expressInterestCore({ supabase, userId: user.id }, input);
}

/**
 * THE express-interest DOMAIN core (G4 tail wagon 1) — the same operation as
 * an explicit caller, so web chat, the MCP capability, and future bearer
 * clients run ONE implementation. Every precondition is unchanged: own
 * worker context, board-gate visibility re-check at write time, RLS-scoped
 * idempotent upsert, post-write notification emission.
 */
export async function expressInterestCore(
  caller: DomainCaller,
  input: {
    requestId: string;
    note?: string | null;
    cvTemplate?: string | null;
  },
): Promise<InterestWriteResult> {
  if (!input.requestId) return { kind: "invalid" };
  const supabase = caller.supabase;

  const ctx = await buildOwnWorkerContextCore(caller);
  if (!ctx) return { kind: "no-worker" };

  // The demand must be visible through the SAME gate the board uses.
  const visibleRow = await findVisibleDemandForCaller(caller, input.requestId);
  if (!visibleRow) return { kind: "not-visible" };

  // Canonical match at click time — the ONE shared pipeline.
  //
  // W10 P0-1: derived from the server-re-read ROW, so the snapshot stored
  // against this interest is computed from the same structured demand the
  // board showed. Previously both sides built the need from `role_text` alone,
  // which meant the snapshot recorded a match that had never evaluated the
  // engagement form, licence or pay the worker had just read on the card.
  const { need, source } = needFromDemandRow(visibleRow);
  const match = matchWorkerToNeed(need, ctx.subject);
  const nowIso = new Date().toISOString();
  // Canonical Ideas Integration v1: the snapshot additionally stashes
  //   context — the demand facts the worker SAW (already worker-visible
  //     through the gated board RPC; lets "Mano susidomėjimai" honestly name
  //     a demand after it closes), and
  //   cv — the tailored-CV reference {template, need_id, tailored_at}
  //     (extension C: application package v1 — a reference only; the CV
  //     itself stays the read-time deterministic /cv?need= render).
  // Both live INSIDE the existing worker-writable match_snapshot jsonb — no
  // schema change, no new disclosure.
  const snapshot = {
    ...buildMatchSnapshot(match, source),
    context: buildSnapshotContext({
      roleText: (visibleRow.role_text as string | null) ?? null,
      country: (visibleRow.country as string | null) ?? null,
      locationLabel: (visibleRow.location_label as string | null) ?? null,
      companyName: safeApprovedCompanyName(visibleRow),
    }),
    cv: buildInterestCvStash({
      cvTemplate: input.cvTemplate,
      needId: input.requestId,
      nowIso,
    }),
  };

  // `select("id")` is not decoration: the durable notification is keyed on the
  // SIGNAL row id, which is what makes one worker's interest in one demand a
  // single event. Keying it on the request id instead would notify the owner
  // about the FIRST worker only, and keying it on nothing would re-notify on
  // every idempotent re-express. The row comes back under the worker's own
  // RLS policies (`demand_interest_signals_worker_select` / `_insert` /
  // `_update`, 20261021095100) — no widened read. The database repeats this
  // function's board gate on insert and on a withdrawn → interested re-open,
  // and never lets a worker write the company's reviewed / contacted answer.
  // A STANDING interest is not reset by saying it again (audit 2026-10-20):
  // the chat and MCP paths re-express freely, and the unconditional upsert
  // wrote status 'interested' and a null note over a row the company had
  // already marked reviewed / contacted — the worker's label fell back to
  // "sent", the company's note vanished and the person counted as waiting
  // again. Only a missing or WITHDRAWN row is (re)opened; a standing one
  // keeps the company's status and, unless a new note is given, the note.
  const note = cleanInterestNote(input.note);
  const { data: existing, error: existingError } = await asAny(supabase)
    .from("demand_interest_signals")
    .select("id, status")
    .eq("worker_id", ctx.workerId)
    .eq("request_id", input.requestId)
    .maybeSingle();
  if (existingError) {
    if (existingError.code === RELATION_NOT_FOUND) return { kind: "needs-migration" };
    return { kind: "error", message: existingError.message };
  }
  const standing =
    existing && typeof existing.status === "string" && existing.status !== "withdrawn" ? (existing as { id: string }) : null;
  const { data: signalRow, error } = standing
    ? await asAny(supabase)
        .from("demand_interest_signals")
        .update({
          match_snapshot: snapshot,
          ...(note ? { note } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", standing.id)
        .select("id, status")
        .maybeSingle()
    : await asAny(supabase)
        .from("demand_interest_signals")
        .upsert(
          {
            request_id: input.requestId,
            worker_id: ctx.workerId,
            status: "interested",
            note,
            match_snapshot: snapshot,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "worker_id,request_id" },
        )
        .select("id, status")
        .maybeSingle();
  if (error) {
    if (error.code === RELATION_NOT_FOUND) return { kind: "needs-migration" };
    // 42501 here is the database's own board gate: the need left the board
    // between the visibility read above and this write. Same honest answer.
    if (error.code === INSUFFICIENT_PRIVILEGE) return { kind: "not-visible" };
    return { kind: "error", message: error.message };
  }

  // EMPLOYER FUNNEL CLOSURE (owner §23 canonical chain, 2026-09-22): the
  // interest is STORED at this line — the sibling of
  // `vacancy_interest_expressed` for the employer's OWN requirement. Emitted
  // here, after the upsert and before the notification, so it is counted
  // whether or not the owner could be told. Entity ids only (the request id
  // is an opaque uuid) — never the note, the snapshot or the company name.
  // Fire-and-forget through the shared server emitter.
  emitServerFunnelEvent(FUNNEL_EVENTS.demandInterestExpressed, {
    source: "opportunities",
    route: "/dashboard/opportunities",
    metadata: {
      surface: "employer_requirement",
      role_context: "worker",
      ref_type: "customer_request",
      ref_id: input.requestId,
      success: true,
    },
  });

  // THE SIGNAL NOW REACHES SOMEONE — after the domain write succeeded and
  // never in front of it. Recipient resolution lives entirely in the emitter,
  // off the signal's own rows.
  //
  // AWAITED, not detached. The sibling emitters use `void` because they were
  // written for a server that outlives the response; this runs on a serverless
  // runtime that can freeze the invocation the instant the action returns,
  // which would kill the emitter mid-read and drop the notification — the
  // exact silence this change exists to end. The safety the `void` was
  // protecting is preserved by the emitter itself: it never throws, so a
  // failed emission still cannot fail a worker's interest.
  const signalId = (signalRow as { id?: string } | null)?.id ?? null;
  if (signalId) {
    // WHO IS TOLD is resolved HERE, under the caller's own session, through
    // the gated SECURITY DEFINER RPC the contact action has used since
    // 2026-07-23 (`contact_demand_owner_v1`, migration 20260723053000). It
    // reveals the owner only when the caller holds their own active signal
    // on an open demand of a verified company — which is exactly true at
    // this line, and exactly the board gate — and NULL for the owner's own
    // demand. The emitter used to look the owner up with the admin client,
    // which holds no grant on `customer_requests`; that read was the whole
    // silence (2026-09-17 root cause, see the emitter). No grant was added.
    const owner = await resolveDemandOwnerForNotification(caller, input.requestId);
    if (owner.kind === "self") {
      // APPROVED silence: the demand owner raised a hand at their own demand.
    } else {
      await emitDemandInterestNotification({
        signalId,
        requestId: typeof visibleRow.id === "string" ? visibleRow.id : undefined,
        ownerProfileId: owner.kind === "owner" ? owner.profileId : null,
        actorProfileId: caller.userId,
        country: (visibleRow.country as string | null) ?? null,
        // No `organizationId`: the board RPC (list_open_demand_for_workers)
        // returns no organization and the worker may not read the need's row
        // (customer_requests_select). The bell link stays unbound until
        // contact_demand_owner_v1 returns the owner's organization (SQL
        // follow-up, PR #4014).
      });
    }
  } else {
    // THE SILENT SKIP. The upsert reported no error, so the interest IS
    // stored — but `.select("id")` came back empty, so there is no signal id
    // to key the notification on and the owner is never told. That branch was
    // unmarked, which made it indistinguishable from a delivered notification
    // from anywhere outside the database, and it is a leading candidate for
    // why the live emitter has produced nothing in production. It stays
    // non-fatal (the worker's action succeeded and must not fail on a bell),
    // but it no longer stays quiet.
    console.warn(INTEREST_UNDELIVERED, { reason: "no_signal_id" });
  }

  // The status the row HAS after the write — a standing reviewed / contacted
  // answer is kept and reported as such, never as "interested" again.
  const savedStatus = (signalRow as { status?: unknown } | null)?.status;
  return {
    kind: "ok",
    status: INTEREST_STATUSES.includes(savedStatus as InterestStatus) ? (savedStatus as InterestStatus) : "interested",
  };
}

/** Withdraw own interest (row stays — honest history, §3-friendly). */
export async function withdrawInterest(input: {
  requestId: string;
}): Promise<InterestWriteResult> {
  if (!input.requestId) return { kind: "invalid" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "no-worker" };
  const ctx = await buildOwnWorkerContext(supabase, user.id);
  if (!ctx) return { kind: "no-worker" };

  const { error } = await asAny(supabase)
    .from("demand_interest_signals")
    .update({ status: "withdrawn", updated_at: new Date().toISOString() })
    .eq("worker_id", ctx.workerId)
    .eq("request_id", input.requestId);
  if (error) {
    if (error.code === RELATION_NOT_FOUND) return { kind: "needs-migration" };
    return { kind: "error", message: error.message };
  }
  return { kind: "ok", status: "withdrawn" };
}

/** One of the worker's OWN interest rows (RLS: own worker_id only) with the
 *  stored snapshot — the raw material for the "Mano susidomėjimai" list. */
export interface MyInterestRow {
  /** The platform demand, or null for an interest in a PUBLIC VACANCY
   *  (second source, migration 20260917160000) — exactly one of the two. */
  readonly requestId: string | null;
  readonly publicVacancyId: string | null;
  readonly status: InterestStatus;
  /** The stored match_snapshot jsonb (context/cv parsed by pure readers). */
  readonly matchSnapshot: unknown;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

export interface MyInterestSignals {
  /** request_id → status. Empty when the table is not applied yet. */
  readonly byRequest: ReadonlyMap<string, InterestStatus>;
  /** public_vacancy_id → status — the external cards' own button state.
   *  Empty until the vacancy-interest migration is applied. */
  readonly byVacancy: ReadonlyMap<string, InterestStatus>;
  /** The worker's own rows, newest activity first — INDEPENDENT of current
   *  board visibility (a signal on a closed demand still appears; the view
   *  layer labels it honestly). Empty when the table is not applied yet. */
  readonly rows: readonly MyInterestRow[];
  /** False until the owner-gated migration is applied. */
  readonly available: boolean;
  /** False until migration 20260917160000 (the vacancy source) is applied —
   *  the external cards offer the interest control only then. */
  readonly vacancyInterestAvailable: boolean;
}

/** The worker's own interest signals (board button states + the aggregated
 *  own-signals list). ONE query, own rows only (worker_id filter + RLS). */
export async function listMyInterestSignals(
  supabase: SupabaseClient,
  workerId: string,
  signalId?: string,
): Promise<MyInterestSignals> {
  const empty: MyInterestSignals = {
    byRequest: new Map(),
    byVacancy: new Map(),
    rows: [],
    available: false,
    vacancyInterestAvailable: false,
  };
  try {
    // The vacancy column exists only once migration 20260917160000 is
    // applied. Read WITH it first; on 42703 (undefined column) fall back to
    // the pre-migration projection, so the board keeps rendering exactly as
    // before until the owner applies it — honest degradation, never a dead
    // board and never a fake "no interests".
    const read = (projection: string) => {
      const own = asAny(supabase).from("demand_interest_signals").select(projection).eq("worker_id", workerId);
      return (signalId ? own.eq("id", signalId) : own).order("updated_at", { ascending: false });
    };
    let { data, error } = await read("request_id, public_vacancy_id, status, match_snapshot, created_at, updated_at");
    let vacancyInterestAvailable = true;
    if (error && (error as { code?: string }).code === "42703") {
      vacancyInterestAvailable = false;
      ({ data, error } = await read("request_id, status, match_snapshot, created_at, updated_at"));
    }
    if (error) return empty;
    const byRequest = new Map<string, InterestStatus>();
    const byVacancy = new Map<string, InterestStatus>();
    const rows: MyInterestRow[] = [];
    for (const r of (data ?? []) as {
      request_id: string | null;
      public_vacancy_id?: string | null;
      status: InterestStatus;
      match_snapshot: unknown;
      created_at: string | null;
      updated_at: string | null;
    }[]) {
      const vacancyId = r.public_vacancy_id ?? null;
      if (r.request_id) byRequest.set(r.request_id, r.status);
      if (vacancyId) byVacancy.set(vacancyId, r.status);
      rows.push({
        requestId: r.request_id ?? null,
        publicVacancyId: vacancyId,
        status: r.status,
        matchSnapshot: r.match_snapshot ?? null,
        createdAt: r.created_at ?? null,
        updatedAt: r.updated_at ?? null,
      });
    }
    return { byRequest, byVacancy, rows, available: true, vacancyInterestAvailable };
  } catch {
    return empty;
  }
}

export type AcknowledgeResult =
  | { kind: "ok"; status: InterestStatus }
  | { kind: "invalid" }
  | { kind: "not-owner" }
  | { kind: "no-signal" }
  | { kind: "needs-migration" }
  | { kind: "error"; message: string };

/**
 * May the caller ACT on worker interest in this need — from the ACTIVE
 * workspace? The database door (acknowledge_demand_interest,
 * candidate_profile_for_contact_v1) admits the need's creator and any
 * manager of the need's organization; it cannot know which workspace the
 * person is acting in. This binds the act to the server-resolved workspace
 * (decision 0024), exactly like the reads beside it:
 *   - a need without an organization: its creator only;
 *   - an organization's need: only while acting in THAT organization, as its
 *     creator or with a role carrying `manage-demand`.
 * A failed read is `unavailable`, never "not yours".
 */
async function readActingDemandForInterest(
  supabase: SupabaseClient,
  userId: string,
  requestId: string,
): Promise<
  | { kind: "ok"; title: string | null; status: string | null }
  | { kind: "not-owner" }
  | { kind: "unavailable" }
> {
  const { data: req, error } = await asAny(supabase)
    .from("customer_requests")
    .select("id, profile_id, organization_id, title, status")
    .eq("id", requestId)
    .maybeSingle();
  if (error) return { kind: "unavailable" };
  if (!req) return { kind: "not-owner" };
  const row = req as { profile_id: string | null; organization_id: string | null; title: string | null; status: string | null };
  const owned = { kind: "ok", title: row.title ?? null, status: row.status ?? null } as const;
  if (!row.organization_id) {
    return row.profile_id === userId ? owned : { kind: "not-owner" };
  }
  const employer = await requireEmployerCompany();
  if (!employer.ok || employer.organizationId !== row.organization_id) return { kind: "not-owner" };
  if (row.profile_id !== userId && !hasOrganizationCapability(employer.role, "manage-demand")) {
    return { kind: "not-owner" };
  }
  return owned;
}

export async function actingDemandForInterest(supabase: SupabaseClient, userId: string, requestId: string) {
  const result = await readActingDemandForInterest(supabase, userId, requestId);
  return result.kind === "ok" ? { kind: "ok" as const, title: result.title } : result;
}

/** Resolve a stored notice to the exact signal under the caller's own RLS,
 * then verify the signal's demand against the active employer workspace. */
export async function readEmployerInterestNotice(
  supabase: SupabaseClient,
  userId: string,
  signalId: string,
  expectedRequestId?: string,
) {
  const { data, error } = await asAny(supabase).from("demand_interest_signals")
    .select("request_id, worker_id, status")
    .eq("id", signalId)
    .maybeSingle();
  if (error) return { kind: "unavailable" as const };
  const signal = data as { request_id: string | null; worker_id: string | null; status: InterestStatus } | null;
  if (!signal?.request_id || !signal.worker_id || !INTEREST_STATUSES.includes(signal.status)
    || (expectedRequestId && signal.request_id !== expectedRequestId)) return { kind: "not-owner" as const };
  // A hand the worker lowered is not shown to the need's side at all (owner
  // decision 2026-12-07): the notice answers exactly as for a signal this
  // viewer cannot read — the neutral "not available". Since 20261210091000
  // the database already hides the row; this keeps the answer identical
  // before that migration is applied and for a platform admin, who still
  // reads every row.
  // (The status is already one of INTEREST_STATUSES, exactly as stored.)
  if (signal.status === "withdrawn") return { kind: "not-owner" as const };
  const status: CounterpartyInterestStatus = signal.status;
  const demand = await readActingDemandForInterest(supabase, userId, signal.request_id);
  if (demand.kind !== "ok") return demand;
  return {
    kind: "ok" as const,
    requestId: signal.request_id,
    workerId: signal.worker_id,
    status,
    demandTitle: demand.title,
    demandOpen: demand.status !== null && demand.status !== "closed",
  };
}

/**
 * Company acknowledgement of a worker's interest signal (PR7): sets
 * 'reviewed' or 'contacted' through the gated SECURITY DEFINER RPC
 * `acknowledge_demand_interest` (ownership + status whitelist + withdrawn
 * immutability are enforced INSIDE the function, never trusted to the
 * client). INTERNAL state only — nothing is sent anywhere.
 */
export async function acknowledgeInterest(input: {
  requestId: string;
  workerId: string;
  status: string;
}): Promise<AcknowledgeResult> {
  if (!input.requestId || !input.workerId) return { kind: "invalid" };
  if (input.status !== "reviewed" && input.status !== "contacted") {
    return { kind: "invalid" };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-owner" };

  // Bound to the ACTIVE workspace before the database door is asked (the
  // door alone admits a manager of the need's organization from any workspace).
  const acting = await actingDemandForInterest(supabase, user.id, input.requestId);
  if (acting.kind === "unavailable") return { kind: "error", message: "need unreadable" };
  if (acting.kind !== "ok") return { kind: "not-owner" };

  try {
    const { data, error } = await asAny(supabase).rpc("acknowledge_demand_interest", {
      p_request_id: input.requestId,
      p_worker_id: input.workerId,
      p_status: input.status,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "42501") return { kind: "not-owner" };
      if (code === "42883" || code === RELATION_NOT_FOUND) {
        return { kind: "needs-migration" }; // RPC not applied yet
      }
      return { kind: "error", message: error.message };
    }
    if (data !== true) return { kind: "no-signal" };

    // THE ANSWER REACHES THE WORKER. Only past the `data !== true` branch, so
    // an acknowledgement that changed nothing never manufactures news. Awaited
    // for the same reason the outbound half is (a detached write can be frozen
    // at return) and equally unable to fail the acknowledgement, because the
    // emitter never throws.
    //
    // The signal id is read HERE, under the acknowledging owner's own RLS
    // (`demand_interest_signals_demand_owner_select`) — the emitter used to
    // read it with the admin client, which has no grant on the table, so the
    // worker was never told (2026-09-17 root cause, same as the outbound half).
    let signalId: string | null = null;
    if (input.status === "reviewed") {
      const { data: signal } = await asAny(supabase)
        .from("demand_interest_signals")
        .select("id")
        .eq("request_id", input.requestId)
        .eq("worker_id", input.workerId)
        .maybeSingle();
      signalId = (signal as { id?: string } | null)?.id ?? null;
    }
    await emitDemandInterestResponseNotification({
      requestId: input.requestId,
      workerId: input.workerId,
      signalId,
      status: input.status as "reviewed" | "contacted",
      actorProfileId: user.id,
    });

    return { kind: "ok", status: input.status as InterestStatus };
  } catch {
    return { kind: "needs-migration" };
  }
}

/** Interest signals on a demand of the ACTING workspace: the caller's own
 *  need, or a need of the active organization when the caller's role there
 *  carries `manage-demand` — the database rule of 20261021095000
 *  (creator OR has_org_demand_access). RLS also enforces this; the explicit
 *  check gives a clean signal, mirroring setShortlistCore. */
export async function listDemandInterestForCompany(
  requestId: string,
): Promise<
  | { kind: "ok"; byWorker: ReadonlyMap<string, InterestStatus> }
  | { kind: "not-owner" }
  | { kind: "needs-migration" }
  /** The ownership read itself failed — UNKNOWN, not "not yours". */
  | { kind: "unavailable" }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-owner" };

  // Stage A workspace gate: this is an EMPLOYER read of demand-chain signals
  // — it requires a resolved company workspace via the ONE canonical resolver
  // (fail-closed to the module's established `not-owner` shape). The
  // row-ownership check below stays: gate = surface, ownership = row.
  const employer = await requireEmployerCompany();
  if (!employer.ok) return { kind: "not-owner" };

  // The need: own row OR a row of the acting organization (pinned to the
  // active workspace, so another organization's deep link resolves to nothing).
  const { data: req, error: reqError } = await asAny(supabase)
    .from("customer_requests")
    .select("id, profile_id")
    .eq("id", requestId)
    .or(demandsOfWorkspaceFilter(user.id, employer.organizationId))
    .maybeSingle();
  // A FAILED ownership read is not a negative answer: `not-owner` would
  // tell the owner of the demand that it is not theirs. The caller renders
  // `unavailable` as "could not load" (SEP-7).
  if (reqError) return { kind: "unavailable" };
  if (!req) return { kind: "not-owner" };
  // A colleague's need: role/capability, not membership, decides.
  if (req.profile_id !== user.id && !hasOrganizationCapability(employer.role, "manage-demand")) {
    return { kind: "not-owner" };
  }

  try {
    const { data, error } = await asAny(supabase)
      .from("demand_interest_signals")
      .select("worker_id, status")
      .eq("request_id", requestId);
    if (error) return { kind: "needs-migration" };
    const byWorker = new Map<string, InterestStatus>();
    for (const r of (data ?? []) as { worker_id: string; status: InterestStatus }[]) {
      if (r.status !== "withdrawn") byWorker.set(r.worker_id, r.status);
    }
    return { kind: "ok", byWorker };
  } catch {
    return { kind: "needs-migration" };
  }
}

/**
 * WHICH OF MY DEMANDS HAS SOMEBODY WAITING ON IT — across all of them.
 *
 * The notification "Darbuotojas pareiškė susidomėjimą jūsų poreikiu" already
 * lands the employer on the scouting page, and the scouting page already
 * renders interest per demand. Between those two true statements sat a dead
 * end (owner audit defect C): the notification's href is per ENTITY TYPE, not
 * per row, so it arrives with no `?request=`, and the page then auto-selected
 * `demands.find(structured) ?? demands[0]` — an arbitrary demand, almost never
 * the one somebody had just raised a hand on. Production holds four interest
 * signals, all still `interested`, none ever marked reviewed. The employer was
 * told something happened and then shown somewhere else.
 *
 * `listDemandInterestForCompany` could not answer this: it takes ONE
 * requestId, which is the question the employer cannot yet answer. This reads
 * the same table across the caller's own demands and returns the pending count
 * per demand, so the page can open on the demand that is actually waiting.
 *
 * The ACTING workspace's needs only. Since 20261021095000 the SELECT policy
 * also admits the demand managers of a need's organization, so an unscoped
 * read would count every organization the caller manages, in every
 * workspace, plus the caller's own worker-side hands. The read is therefore
 * pinned to the needs of the active workspace (the one `demandsOfWorkspaceFilter`
 * rule) and, for a colleague's needs, to a role carrying `manage-demand` —
 * the same answer the scouting page gives. Counts `interested` ONLY — a signal the company already
 * reviewed or acted on is not somebody still waiting, and `withdrawn` is not a
 * hand at all. An absent (owner-gated) table degrades to an EMPTY map, never
 * to an error: the page keeps its existing selection rule.
 */
/** The newest needs of a workspace whose waiting hands are counted (bounded
 *  `.in()` list; the needs/scouting lists show fewer than this). */
const PENDING_INTEREST_NEEDS_LIMIT = 200;

export async function listPendingInterestCountsForCompany(): Promise<
  ReadonlyMap<string, number>
> {
  const empty: ReadonlyMap<string, number> = new Map();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return empty;

  const employer = await requireEmployerCompany();
  if (!employer.ok) return empty;

  try {
    const { data: needs, error: needsError } = await asAny(supabase)
      .from("customer_requests")
      .select("id, profile_id")
      .or(demandsOfWorkspaceFilter(user.id, employer.organizationId))
      .order("created_at", { ascending: false })
      .limit(PENDING_INTEREST_NEEDS_LIMIT);
    if (needsError || !Array.isArray(needs)) return empty;
    const manages = hasOrganizationCapability(employer.role, "manage-demand");
    const ids = (needs as { id: string; profile_id: string | null }[])
      .filter((n) => n.profile_id === user.id || manages)
      .map((n) => n.id);
    if (ids.length === 0) return empty;
    const { data, error } = await asAny(supabase)
      .from("demand_interest_signals")
      .select("request_id, status")
      .eq("status", "interested")
      .in("request_id", ids);
    if (error || !Array.isArray(data)) return empty;
    const counts = new Map<string, number>();
    for (const r of data as { request_id: string | null }[]) {
      if (!r.request_id) continue;
      counts.set(r.request_id, (counts.get(r.request_id) ?? 0) + 1);
    }
    return counts;
  } catch {
    return empty;
  }
}
