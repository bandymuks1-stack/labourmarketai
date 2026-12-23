"use server";

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { interestGateForEmployerAction } from "@/lib/opportunities/need-interest";
import {
  EMPLOYER_DATA_DISCLOSURE_V1,
  consentTextHash,
} from "@/lib/privacy/consent-definitions";
import { toConsentLocale } from "@/lib/privacy/discoverability-view";
import {
  DEFAULT_CONTACT_REQUEST_FIELDS,
  isContactDisclosureStatus,
  validateRequestedFields,
  type ContactDisclosureField,
  type ContactDisclosureStatus,
} from "@/lib/privacy/contact-disclosure-shared";
import {
  COMPANY_REQUEST_LIMITS,
  evaluateRequestBudget,
  rollingDayFloorIso,
} from "@/lib/limits/request-rate-limits";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { readWorkerProfileIds } from "@/lib/visibility/discoverable-workers";

/**
 * Contact-disclosure request lifecycle — server actions (Wagon 1, SHARED
 * CONTACT/CONSENT CONTRACT).
 *
 * Employer side: ASK a discoverable worker for contact details, scoped to ONE
 * own demand + ONE own organization. Worker side, TWO DISTINCT decisions
 * (shared contract — accepting NEVER discloses anything by itself):
 *   1. respondContactDisclosureAction — accept/decline the ASK (request row
 *      only; writes NO consent);
 *   2. grantContactDisclosureAction — SEPARATELY grant the contact-detail
 *      disclosure through the APPLIED consent-ledger RPC
 *      grant_employer_data_disclosure (append-only privacy_consent_events —
 *      the legal truth).
 *
 * A granted disclosure reaches the employer through ONE read here,
 * readSharedDetails: two database functions that re-check the consent ledger
 * and the worker's raised hand on every call (20261223090000), return only the
 * granted fields and record what they delivered in personal_data_disclosures.
 * Nothing is stored on the employer side and this module never selects a
 * contact column itself, so a withdrawal closes access at the next read.
 *
 * HONEST DEGRADATION: the ask table/RPCs (migration 20260716120000) were
 * APPLIED — read from the production ledger 2026-09-14 as version
 * 20260716194948 `contact_disclosure_requests_v1`, with the table, its select
 * policy and all five RPCs live. This comment said "DRAFT-gated" and "while
 * unapplied" long after that stopped being true, which is a stale-truth claim
 * of the kind the register exists to catch. The degradation paths below STAY:
 * an absent relation still reports applied:false and every write still returns
 * kind:"needs-migration" rather than a fake success. They are now a guard
 * against regression, not a description of today.
 *
 * RATE LIMIT (shared contract, app layer, works today): max 10 open + 30/24h
 * asks per requester (lib/limits/request-rate-limits.ts, fail closed on
 * unreadable counts). The draft RPC enforces the same caps in the DB.
 */

const ABSENT = new Set(["42883", "42P01", "PGRST202", "PGRST204"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

// The consent locale is the ONE `toConsentLocale` in discoverability-view.ts
// (a locale without its own consent texts reads AND records English, never
// Lithuanian) — shared with the screen that shows the text.

// ─── Employer side ───────────────────────────────────────────────────────────

export type RequestContactDisclosureResult =
  | { kind: "ok"; status: "created" }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  | { kind: "no-organization" }
  | { kind: "rate-limited" }
  | { kind: "already-accepted" }
  /** The worker withdrew from this need: re-read here, and refused by the
   *  database too (20261210091000). Nothing was sent. */
  | { kind: "worker-unavailable" }
  /** The raised hand could not be read now: fail closed, nothing was sent. */
  | { kind: "interest-unreadable" }
  | { kind: "error" };

/** Count the caller's open + last-24h asks. Null on any read failure —
 *  evaluateRequestBudget then fails closed. */
async function countOwnContactAsks(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ open: number | null; day: number | null }> {
  const head = async (
    filter: (q: unknown) => unknown,
  ): Promise<number | null> => {
    try {
      let q = asAny(supabase)
        .from("contact_disclosure_requests")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", userId);
      q = filter(q);
      const { count, error } = await q;
      if (error) return null;
      return typeof count === "number" ? count : null;
    } catch {
      return null;
    }
  };
  const [open, day] = await Promise.all([
    // OPEN = created AND not yet past its 14-day expiry — the propose RPC's
    // own rule (`status = 'created' and expires_at > now()`). The sweep that
    // flips rows to `expired` is admin-run, so counting status alone kept an
    // employer whose asks simply lapsed refused as `rate-limited` forever,
    // while the database would have accepted the next ask.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    head((q) => (q as any).eq("status", "created").gt("expires_at", new Date().toISOString())),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    head((q) => (q as any).gt("created_at", rollingDayFloorIso())),
  ]);
  return { open, day };
}

export async function requestContactDisclosureAction(input: {
  locale: string;
  requestId: string;
  workerId: string;
  fields?: readonly string[];
  /** The workspace the screen displayed (`refuseStaleWorkspace`). */
  readonly expectedWorkspaceId?: string;
}): Promise<RequestContactDisclosureResult> {
  await refuseStaleWorkspace(input?.expectedWorkspaceId);
  if (!input.requestId || !input.workerId) return { kind: "error" };
  const fields = validateRequestedFields(
    input.fields ? [...input.fields] : [...DEFAULT_CONTACT_REQUEST_FIELDS],
  );
  if (!fields) return { kind: "error" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  // G6 fix (Stage A): the identity the ask is made AS (and the recipient of a
  // later grant) is the ACTIVE workspace's organization, derived through the
  // ONE canonical resolver — never "the first owned org by created_at", which
  // ignored the workspace switch and could persist the WRONG organization id
  // into the request row. Fail-closed with the module's named reasons when
  // the workspace resolves to no organization.
  const employer = await requireEmployerCompany();
  if (!employer.ok) {
    return employer.reason === "unauthenticated"
      ? { kind: "not-authed" }
      : { kind: "no-organization" };
  }
  const organizationId = employer.organizationId;

  // App-layer budget FIRST (works today; the draft RPC re-checks in the DB).
  // While the ask table is unapplied the counts read null; we must not let
  // that mask the honest needs-migration answer — probe the table first.
  const probe = await asAny(supabase)
    .from("contact_disclosure_requests")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", user.id);
  if (probe.error) {
    if (probe.error.code && ABSENT.has(probe.error.code)) {
      return { kind: "needs-migration" };
    }
    return { kind: "error" };
  }
  const counts = await countOwnContactAsks(supabase, user.id);
  const budget = evaluateRequestBudget(
    { openCount: counts.open, last24hCount: counts.day },
    COMPANY_REQUEST_LIMITS,
  );
  if (!budget.allowed) return { kind: "rate-limited" };

  // The worker's withdrawal from THIS need outranks the ask (decision 0022):
  // re-read now, an unread hand fails closed; no row is not a refusal.
  const interest = await interestGateForEmployerAction(supabase, input.requestId, input.workerId);
  if (interest === "withdrawn") return { kind: "worker-unavailable" };
  if (interest === "unreadable") return { kind: "interest-unreadable" };

  const { data, error } = await asAny(supabase).rpc(
    "propose_contact_disclosure_request_v1",
    {
      p_request_id: input.requestId,
      p_worker_id: input.workerId,
      p_organization_id: organizationId,
      p_requested_fields: fields,
      p_note: null,
    },
  );
  if (error) {
    if (error.code && ABSENT.has(error.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!data?.ok) {
    if (data?.error === "already_accepted") return { kind: "already-accepted" };
    // 20261210091000 (RED, once applied): the database's own refusal.
    if (data?.error === "worker_unavailable") return { kind: "worker-unavailable" };
    if (data?.error === "limit_reached" || data?.error === "rate_limited") {
      return { kind: "rate-limited" };
    }
    return { kind: "error" };
  }
  // Shared contract idempotency: a deduplicated create is still the same
  // honest 'created' state for the UI.
  revalidatePath(`/${input.locale}/dashboard/company/scouting`);
  return { kind: "ok", status: "created" };
}

/** One external profile link the worker chose to share with THIS organization for THIS need. */
export interface SharedExternalLink {
  readonly id: string;
  readonly platform: string;
  readonly url: string;
}

const SHARED_LINK_PLATFORMS = new Set([
  "linkedin",
  "github",
  "behance",
  "portfolio",
  "certification_registry",
  "other",
]);

/** Defence in depth on the read: only https links of the closed platform set leave this module. */
function toSharedLinks(rows: unknown): SharedExternalLink[] {
  if (!Array.isArray(rows)) return [];
  const out: SharedExternalLink[] = [];
  for (const r of rows as { id?: unknown; platform?: unknown; url?: unknown }[]) {
    if (
      typeof r?.id === "string" &&
      typeof r.platform === "string" &&
      SHARED_LINK_PLATFORMS.has(r.platform) &&
      typeof r.url === "string" &&
      r.url.startsWith("https://") &&
      r.url.length <= 500
    ) {
      out.push({ id: r.id, platform: r.platform, url: r.url });
    }
  }
  return out;
}

/** What the worker's live grant gives THIS organization for THIS need. A field that was not
 *  granted, or that the worker never entered, is null. */
export interface SharedDetails {
  readonly fullName: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly links: readonly SharedExternalLink[];
}

const textOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/** The only employer read of granted details. Both functions re-check the ledger (latest event,
 *  current consent version, the granted fields) and refuse after a withdrawn interest; any failure,
 *  including a delivery that could not be recorded, leaves its own part empty. */
async function readSharedDetails(
  supabase: SupabaseClient,
  workerId: string,
  organizationId: string,
  requestId: string,
): Promise<SharedDetails> {
  const args = {
    p_worker_id: workerId,
    p_organization_id: organizationId,
    p_request_id: requestId,
  };
  const [contact, links] = await Promise.all([
    asAny(supabase).rpc("get_disclosed_contact_details_v1", args),
    asAny(supabase).rpc("list_disclosed_external_profiles_v1", args),
  ]);
  // The code only: the message could carry an id.
  if (contact.error) console.error("[privacy] granted contact details read failed:", contact.error.code);
  if (links.error) console.error("[privacy] granted links read failed:", links.error.code);
  const row = !contact.error && Array.isArray(contact.data) ? contact.data[0] : null;
  return {
    fullName: textOrNull(row?.full_name),
    phone: textOrNull(row?.phone),
    email: textOrNull(row?.email),
    links: links.error ? [] : toSharedLinks(links.data),
  };
}

export interface ScoutingContactRequestState {
  /** The ask row's own id — what `withdraw_contact_disclosure_request_v1`
   *  addresses. Carried because the employer sees the ask here and, until
   *  2026-09-14, had no way to take it back. */
  readonly requestRowId: string;
  readonly status: ContactDisclosureStatus;
  /** True only when the SEPARATE consent-ledger grant currently exists
   *  (verified live via has_employer_data_disclosure — a worker withdrawal
   *  flips this immediately; never derived from the request row). */
  readonly disclosureGranted: boolean;
  /** The granted values, read live; null without a live grant, and null once the worker
   *  withdrew from this need (or their raised hand could not be read). */
  readonly shared: SharedDetails | null;
}

export interface ScoutingContactRequestStates {
  /** False only if the ask model becomes unreadable — it IS applied in
   *  production (ledger 20260716194948). Kept so a regression shows the
   *  honest unavailable note rather than a dead button. */
  readonly applied: boolean;
  /** worker_id → newest ask state for THIS demand (owner-scoped read). */
  readonly byWorker: Readonly<Record<string, ScoutingContactRequestState>>;
}

export async function getScoutingContactRequestStates(
  requestId: string,
): Promise<ScoutingContactRequestStates> {
  const none: ScoutingContactRequestStates = { applied: false, byWorker: {} };
  if (!requestId) return none;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return none;

  const { data, error } = await asAny(supabase)
    .from("contact_disclosure_requests")
    .select("id, worker_id, status, expires_at, organization_id, created_at")
    .eq("owner_id", user.id)
    .eq("request_id", requestId)
    .order("created_at", { ascending: false });
  if (error) return none; // unreadable relation or read failure — fail closed

  const byWorker: Record<string, ScoutingContactRequestState> = {};
  const acceptedRows: { workerId: string; organizationId: string }[] = [];
  for (const r of (data ?? []) as {
    id: string;
    worker_id: string;
    status: string;
    expires_at: string | null;
    organization_id: string;
  }[]) {
    if (byWorker[r.worker_id]) continue; // newest row per worker wins
    const expired =
      r.status === "created" &&
      typeof r.expires_at === "string" &&
      Date.parse(r.expires_at) <= Date.now();
    const status = expired ? "expired" : r.status;
    if (!isContactDisclosureStatus(status)) continue;
    byWorker[r.worker_id] = {
      requestRowId: r.id,
      status,
      disclosureGranted: false,
      shared: null,
    };
    if (status === "accepted") {
      acceptedRows.push({ workerId: r.worker_id, organizationId: r.organization_id });
    }
  }

  // For accepted asks, verify the SEPARATE ledger grant live (honest state:
  // acceptance alone never means disclosure; withdrawal flips this off).
  await Promise.all(
    acceptedRows.map(async ({ workerId, organizationId }) => {
      try {
        // By worker id first (20261018160000): a found worker's profile id never leaves the
        // database. Before that migration the door is absent and the related-row path answers.
        let granted: unknown = null;
        const door = await asAny(supabase).rpc("employer_disclosure_granted_v1", {
          p_worker_id: workerId,
          p_organization_id: organizationId,
          p_context_type: "company_need",
          p_context_id: requestId,
        });
        if (!door.error) {
          granted = door.data;
        } else {
          const profileId = (await readWorkerProfileIds(supabase, [workerId])).get(workerId) ?? null;
          if (!profileId) return;
          const legacy = await asAny(supabase).rpc("has_employer_data_disclosure", {
            p_worker_profile: profileId,
            p_recipient_organization_id: organizationId,
            p_context_type: "company_need",
            p_context_id: requestId,
          });
          granted = legacy.data;
        }
        if (granted === true) {
          const shared =
            (await interestGateForEmployerAction(supabase, requestId, workerId)) === "allowed"
              ? await readSharedDetails(supabase, workerId, organizationId, requestId)
              : null;
          const prev = byWorker[workerId];
          if (prev) {
            byWorker[workerId] = {
              ...prev,
              status: "accepted",
              disclosureGranted: true,
              shared,
            };
          }
        }
      } catch {
        // ledger probe unavailable → stays false (fail closed)
      }
    }),
  );

  return { applied: true, byWorker };
}

export type WithdrawContactDisclosureResult =
  | { kind: "ok" }
  /** The ask is no longer open — already answered, withdrawn or expired. The
   *  RPC refuses anything but `created`, which is the product rule: a request
   *  the worker has already answered is part of the record, not a draft. */
  | { kind: "not-open"; status: string | null }
  | { kind: "not-found" }
  | { kind: "not-authed" }
  | { kind: "not-authorized" }
  | { kind: "needs-migration" }
  | { kind: "error" };

/**
 * Employer side — TAKE BACK an ask that is still open.
 *
 * The lifecycle was asymmetric: the employer could ASK for a person's contact
 * details and could watch the answer arrive, and had no way to un-ask. The
 * worker already had both a response and a revocation path. This closes that,
 * and adds no new authority to do it: `withdraw_contact_disclosure_request_v1`
 * has existed since 20260716120000 (org authority widened 20260817122000),
 * EXECUTE already held by `authenticated`, and nothing in the product had ever
 * called it.
 *
 * Everything that makes it safe is already enforced IN THE DATABASE, and this
 * wrapper deliberately adds no rules of its own:
 *   - authority: `owner_id = auth.uid()` OR `has_org_demand_access(org)`,
 *     null-safe (the P0 secdef lesson — no bare `<>` in a definer gate);
 *   - window: `status <> 'created'` is refused, so an accepted, declined,
 *     withdrawn or expired ask can never be rewritten;
 *   - evidence: the RPC writes an append-only `contact_disclosure_log_change`
 *     row ('withdrawn', created -> withdrawn) inside the same transaction.
 *
 * Withdrawing the ASK is not a disclosure revocation. If the worker already
 * granted the separate consent-ledger disclosure, that grant is a different
 * object with its own revocation path and is untouched here.
 */
export async function withdrawContactDisclosureAction(input: {
  locale: string;
  id: string;
}): Promise<WithdrawContactDisclosureResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const { data, error } = await asAny(supabase).rpc(
    "withdraw_contact_disclosure_request_v1",
    { p_id: input.id },
  );
  if (error) {
    if (ABSENT.has(error.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }

  const res = (data ?? {}) as { ok?: boolean; error?: string; status?: string };
  if (res.ok === true) {
    revalidatePath(`/${input.locale}/dashboard/company/scouting`);
    return { kind: "ok" };
  }
  if (res.error === "not_open") {
    return { kind: "not-open", status: res.status ?? null };
  }
  if (res.error === "not_found") return { kind: "not-found" };
  if (res.error === "not_authorized") return { kind: "not-authorized" };
  if (res.error === "not_authenticated") return { kind: "not-authed" };
  return { kind: "error" };
}

// ─── Worker side ─────────────────────────────────────────────────────────────

export interface WorkerContactRequestRow {
  readonly id: string;
  readonly status: ContactDisclosureStatus;
  readonly requestedFields: readonly ContactDisclosureField[];
  readonly note: string | null;
  readonly createdAt: string;
  readonly respondedAt: string | null;
  readonly organizationName: string | null;
  readonly needTitle: string | null;
  /** The SEPARATE consent-ledger grant state (decision 2), read live. */
  readonly disclosureGranted: boolean;
}

export type WorkerContactRequestsResult =
  | { kind: "ok"; requests: WorkerContactRequestRow[] }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  | { kind: "error" };

/** The worker's own contact-detail asks (names via the SECURITY DEFINER list
 *  RPC — never a raw cross-table read). Empty list is an honest empty. */
export async function listMyContactDisclosureRequests(): Promise<WorkerContactRequestsResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const { data, error } = await asAny(supabase).rpc(
    "list_my_contact_disclosure_requests_v1",
  );
  if (error) {
    if (error.code && ABSENT.has(error.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!data?.ok || !Array.isArray(data.items)) return { kind: "error" };

  const requests: WorkerContactRequestRow[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of data.items as any[]) {
    const fields = validateRequestedFields(r.requested_fields);
    if (!fields || !isContactDisclosureStatus(r.status)) continue;
    requests.push({
      id: String(r.id),
      status: r.status,
      requestedFields: fields,
      note: typeof r.note === "string" ? r.note : null,
      createdAt: String(r.created_at ?? ""),
      respondedAt: typeof r.responded_at === "string" ? r.responded_at : null,
      organizationName:
        typeof r.organization_name === "string" ? r.organization_name : null,
      needTitle: typeof r.need_title === "string" ? r.need_title : null,
      disclosureGranted: r.disclosure_granted === true,
    });
  }
  return { kind: "ok", requests };
}

/** How many of the caller's OWN external profile links are marked "Shareable" and still
 *  connected. Owner-scoped (RLS). Any failure answers 0, so the opt-in is simply not offered. */
export async function countMyShareableExternalProfiles(): Promise<number> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return 0;
  const { data: worker } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!worker?.id) return 0;
  const { count, error } = await asAny(supabase)
    .from("worker_external_profiles")
    .select("id", { count: "exact", head: true })
    .eq("worker_id", worker.id)
    .eq("visibility", "employers")
    .is("disconnected_at", null);
  return error || typeof count !== "number" ? 0 : count;
}

export type RespondContactDisclosureResult =
  | { kind: "ok"; status: "accepted" | "declined" }
  /** The worker's own interest in this need is withdrawn: accepting the ask
   *  is refused (20261210091000; owner decision 2026-12-07). Declining is not. */
  | { kind: "interest-withdrawn" }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  | { kind: "not-open" }
  | { kind: "expired" }
  | { kind: "error" };

/** Decision 1 (shared contract): answer the ASK. Writes NO consent —
 *  accepting alone discloses nothing. */
export async function respondContactDisclosureAction(input: {
  locale: string;
  id: string;
  decision: "accepted" | "declined";
}): Promise<RespondContactDisclosureResult> {
  if (!input.id || (input.decision !== "accepted" && input.decision !== "declined")) {
    return { kind: "error" };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const { data: resp, error: respError } = await asAny(supabase).rpc(
    "respond_contact_disclosure_request_v1",
    { p_id: input.id, p_decision: input.decision },
  );
  if (respError) {
    if (respError.code && ABSENT.has(respError.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!resp?.ok) {
    if (resp?.error === "expired") return { kind: "expired" };
    if (resp?.error === "not_open") return { kind: "not-open" };
    if (resp?.error === "worker_unavailable") return { kind: "interest-withdrawn" };
    return { kind: "error" };
  }
  revalidatePath(`/${input.locale}/dashboard/privacy`);
  return { kind: "ok", status: input.decision };
}

export type GrantContactDisclosureResult =
  | { kind: "ok" }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  | { kind: "not-accepted" }
  | { kind: "stale-version" }
  /** The worker's own interest in this need is withdrawn (20261210091000). */
  | { kind: "interest-withdrawn" }
  | { kind: "error" };

/** Decision 2 (shared contract): the SEPARATE contact-detail disclosure
 *  grant, recorded in the APPLIED append-only consent ledger. Only offered
 *  for an ask the worker already ACCEPTED; declining or ignoring the ask
 *  never reaches this. */
export async function grantContactDisclosureAction(input: {
  locale: string;
  id: string;
  /** The worker's own opt-in (unchecked by default): also share the external profile links they
   *  marked "Shareable". Added to the granted fields only when at least one such link exists. */
  includeExternalProfiles?: boolean;
}): Promise<GrantContactDisclosureResult> {
  if (!input.id) return { kind: "error" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  // Load the ask (RLS: requester, subject worker or admin can read it).
  const { data: row, error: rowError } = await asAny(supabase)
    .from("contact_disclosure_requests")
    .select("id, request_id, organization_id, worker_id, requested_fields, status")
    .eq("id", input.id)
    .maybeSingle();
  if (rowError) {
    if (rowError.code && ABSENT.has(rowError.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!row) return { kind: "error" };
  if (row.status !== "accepted") return { kind: "not-accepted" };

  // The caller must BE the subject worker (the ledger RPC also verifies the
  // caller is a worker; this pins the grant to the right ask).
  const { data: worker } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("id", row.worker_id)
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!worker) return { kind: "error" };

  const requested = validateRequestedFields(row.requested_fields);
  if (!requested) return { kind: "error" };
  let fields: ContactDisclosureField[] = requested;
  if (input.includeExternalProfiles === true && !requested.includes("external_profiles")) {
    // Owner-scoped read (RLS: the worker's own rows only). No shareable link → nothing to add.
    const { count } = await asAny(supabase)
      .from("worker_external_profiles")
      .select("id", { count: "exact", head: true })
      .eq("worker_id", row.worker_id)
      .eq("visibility", "employers")
      .is("disconnected_at", null);
    if (typeof count === "number" && count > 0) {
      const withLinks = validateRequestedFields([...requested, "external_profiles"]);
      if (withLinks) fields = withLinks;
    }
  }

  const def = EMPLOYER_DATA_DISCLOSURE_V1;
  const { data: grant, error: grantError } = await asAny(supabase).rpc(
    "grant_employer_data_disclosure",
    {
      p_version: def.version,
      p_hash: consentTextHash(def),
      p_locale: toConsentLocale(input.locale),
      p_source: "privacy_contact_request",
      p_recipient_organization_id: row.organization_id,
      p_context_type: "company_need",
      p_context_id: row.request_id,
      p_selected_fields: fields,
    },
  );
  if (grantError) {
    if (grantError.code && ABSENT.has(grantError.code)) {
      return { kind: "needs-migration" };
    }
    return { kind: "error" };
  }
  if (!grant?.ok) {
    if (grant?.error === "stale_consent_version") return { kind: "stale-version" };
    if (grant?.error === "worker_unavailable") return { kind: "interest-withdrawn" };
    return { kind: "error" };
  }
  revalidatePath(`/${input.locale}/dashboard/privacy`);
  return { kind: "ok" };
}

export type WithdrawContactDisclosureGrantResult =
  | { kind: "ok" }
  | { kind: "not-authed" }
  | { kind: "needs-migration" }
  | { kind: "error" };

/**
 * THE WORKER TAKES THE PERMISSION BACK. `withdraw_employer_data_disclosure`
 * has existed in the consent ledger since 2026-07-11, granted to
 * `authenticated`, latest-wins in `has_employer_data_disclosure` — and until
 * 2026-09-19 nothing in the product called it. The wording the person agreed
 * to promises withdrawal ("you can withdraw this at any time"); a promise with
 * no button is a false statement on a consent screen. This is the button.
 *
 * Same shape as the grant: the ask is loaded under RLS, the caller must BE the
 * subject worker, and the ledger RPC re-checks `auth.uid()` itself. What the
 * organization already read is not un-read; what changes is that the reader
 * function answers "no" from this moment on.
 */
export async function withdrawContactDisclosureGrantAction(input: {
  locale: string;
  id: string;
}): Promise<WithdrawContactDisclosureGrantResult> {
  if (!input.id) return { kind: "error" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const { data: row, error: rowError } = await asAny(supabase)
    .from("contact_disclosure_requests")
    .select("id, request_id, organization_id, worker_id")
    .eq("id", input.id)
    .maybeSingle();
  if (rowError) {
    if (rowError.code && ABSENT.has(rowError.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!row) return { kind: "error" };

  const { data: worker } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("id", row.worker_id)
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!worker) return { kind: "error" };

  const { data: res, error: rpcError } = await asAny(supabase).rpc(
    "withdraw_employer_data_disclosure",
    {
      p_recipient_organization_id: row.organization_id,
      p_context_type: "company_need",
      p_context_id: row.request_id,
      p_source: "privacy_contact_request",
    },
  );
  if (rpcError) {
    if (rpcError.code && ABSENT.has(rpcError.code)) return { kind: "needs-migration" };
    return { kind: "error" };
  }
  if (!res?.ok) return { kind: "error" };
  revalidatePath(`/${input.locale}/dashboard/privacy`);
  return { kind: "ok" };
}
