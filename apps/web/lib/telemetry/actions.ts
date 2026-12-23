"use server";

import "server-only";
import { readRequestHost } from "@/lib/config/request-host";
import { ALL_ISO_COUNTRIES, ALL_WORK_TYPE_SLUGS } from "@/lib/taxonomy/work-categories";
import { createClient } from "@/lib/supabase/server";
import {
  DEPLOY_ENV_KEY,
  isLocalHostname,
  isNonProductionHostname,
  telemetryAppVersion,
  telemetryOriginFromEnv,
} from "./production-host";
import {
  boundCampaignRecord,
  firstTouchFromUserMetadata,
  USER_METADATA_FIRST_TOUCH_KEYS,
} from "./first-touch-user-metadata";
import {
  SIGNUP_COMPLETED_DROPPED_KEYS,
  redactRouteTokens,
  signupAttribution,
  signupRouteTemplate,
  templatePathAttribution,
} from "./signup-completed-canonical";

/**
 * Pilot telemetry server action — single entry point for any client-side
 * task event (page_view / task_start / task_step / task_complete /
 * task_abandon / task_error / a small set of feature events). Inserts
 * into `public.pilot_events` (see migration 0020).
 *
 * Privacy contract (enforced here AND pinned by guard tests):
 *   - `metadata` keys are whitelisted; anything outside the allowlist
 *     is dropped server-side before the insert.
 *   - String VALUES inside `metadata` are capped at 200 chars (longer =
 *     trimmed). The OVERALL metadata JSON is rejected past 2 KB serialized.
 *   - Bounded scalar columns: route ≤240, locale ≤16, event_name ≤64,
 *     task_name ≤64, task_step ≤64, error_code ≤64, app_version ≤64,
 *     session_id ≤64. Mirrors the DB check constraints in 0020.
 *   - profile_id is derived from `supabase.auth.getUser()` server-side
 *     — the client never says who it is. NULL for anon callers.
 *   - We DO NOT log the auth code, cookies, tokens, full URL, or any
 *     free-text profile / journal body. The action returns a tagged
 *     result so callers can tell why a record was rejected.
 *
 * Origin contract (2026-09-20, see lib/telemetry/production-host.ts):
 *   - a write whose request `Host` header is a LOCAL host (localhost,
 *     loopback, LAN) is REFUSED with `non_production_origin` — a local
 *     production build walked by a browser must not write into the
 *     production project's `pilot_events` at all;
 *   - every accepted row is stamped server-side with `metadata.deploy_env`
 *     (`production` | `preview` | `local`, from Vercel's own VERCEL_ENV)
 *     and `app_version` (`<origin>@<commit>`). A client-supplied value for
 *     either is overwritten: the client never says which build it is.
 *   - a non-production Host (a *.vercel.app preview) also gets
 *     `preview_host: true` stamped here, so the client's own marker is no
 *     longer the only thing keeping preview traffic out of the funnel.
 */
export type TelemetryEventInput = {
  sessionId: string;
  route: string;
  locale: string;
  eventName: string;
  taskName?: string | null;
  taskStep?: string | null;
  durationMs?: number | null;
  result?: PilotEventResult;
  errorCode?: string | null;
  metadata?: Record<string, unknown> | null;
  appVersion?: string | null;
  /** True when the caller knows the person refused analytics: the account's
   *  first-touch campaign is then not read onto the row. It can only remove
   *  data, so a client may set it. */
  omitAccountCampaign?: boolean;
  /** `signup_completed` only: the person's analytics choice on the device.
   *  The database recorder writes the row only for the exact word "granted"
   *  (20261208190000). */
  analyticsConsent?: "granted" | "refused" | "none";
  /** `signup_completed` only: the device's first-touch campaign, the
   *  FALLBACK when the account record carries none. Bounded below by the
   *  same allowlist as the account copy; the recorder bounds it again. */
  firstTouchFallback?: Record<string, unknown> | null;
  /** `signup_completed` only: the later-visit repair wrote it. The row is
   *  marked `repaired: true` and stores locale "unknown" and no app version:
   *  the return visit's are not the registration's (Codex P3, round 11; the
   *  recorder applies the same rule). It can only remove data. */
  signupRepaired?: boolean;
  /** `signup_completed` only, server-side callers only: the onboarding
   *  request that completed the onboarding. Sent to the recorder as
   *  `completed_now: true`; only then may the row prefer the account's stored
   *  campaign (Codex P2, 2026-12-05). Never with `signupRepaired`. */
  signupCompletedNow?: boolean;
  /** `signup_completed` repair only: the capture time of
   *  `firstTouchFallback`, sent to the recorder as `captured_at`; the
   *  recorder credits a repair's campaign only inside the account's
   *  registration window (Codex P2, round 21). It can only remove data. */
  firstTouchCapturedAt?: string | null;
  /** `signup_completed` only, server-side callers only (a browser cannot
   *  send a function): checked RIGHT BEFORE the recorder call; false means
   *  the caller already stopped waiting, so nothing is started (Codex P2,
   *  round 12; lib/telemetry/signup-completed.ts withTimeout). */
  mayStart?: () => boolean;
};

export type PilotEventResult =
  | "started"
  | "success"
  | "error"
  | "abandoned"
  | "info";

export type RecordPilotEventResult =
  | { ok: true }
  | { ok: false; code: PilotEventErrorCode; message: string };

export type PilotEventErrorCode =
  | "missing_session"
  | "missing_route"
  | "missing_event_name"
  | "metadata_too_large"
  | "metadata_invalid"
  | "non_production_origin"
  | "insert_failed"
  | "unknown_error";

/** Server-side allowlist for keys permitted inside `metadata`. Adding a
 *  key here is a deliberate decision — never wildcard. */
const ALLOWED_METADATA_KEYS = new Set<string>([
  "trace", // OAuth trace id (already a non-secret 16-hex from oauth-trace.ts)
  "provider", // 'google' for the OAuth event
  "origin", // window.location.origin (host only, no path / query)
  "draft_type", // 'company_request' | 'agency_offer' | 'buyer_request'
  "fragment_count", // # of journal fragments parsed
  "unresolved_unknown_count", // # of unknown-phrase cards left unlabelled
  "skill_count", // # of skills the user accepted/dismissed in one action
  // ── Real-visitor page speed (`web_vitals`, 2026-11-12). Three numbers and
  //    nothing else; the Largest Contentful Paint rides `duration_ms`.
  "cls", // cumulative layout shift up to the sample, unitless, 3 decimals
  "fcp_ms", // first contentful paint, ms
  "ttfb_ms", // time to the first byte of the document, ms
  "preview_host", // bool — was the tester on a vercel.app preview?
  "had_selection", // bool — language-feedback widget: was text highlighted?
  "comment_length", // language-feedback widget: chars typed (number only)
  "result_kind", // free-text-but-bounded summary, e.g. 'soft_delete' / 'supersede'
  // ── Activation-funnel dims (P0-A) — bounded, non-identifying scalars.
  //    See lib/telemetry/funnel-events.ts (FunnelMetadata). NEVER ids/PII.
  "surface", // source surface, e.g. 'dashboard' | 'profile' | 'google'
  "step", // coarse step label inside a multi-step flow, e.g. 'compose'
  "role_context", // coarse role: 'worker' | 'company' | 'agency' | 'customer'
  "intent", // first-run intent: 'work' | 'hire' | 'agency' | 'student' | 'education' (or a comma-joined set)
  "entity_type", // anonymous entity type, e.g. 'company_request'
  "success", // bool — coarse success/failure of an attempted action
  // ── Public acquisition funnel + first-touch attribution (Pre-Advertising
  //    Launch Readiness v1). All bounded, sanitized scalars. NEVER a raw
  //    query string, a full referrer URL, or any user-entered value.
  //    See lib/telemetry/attribution.ts + funnel-events.ts (FunnelMetadata).
  "audience", // coarse marketing audience: 'workers' | 'companies' | 'agencies' | 'home'
  "cta_id", // stable non-PII CTA identifier, e.g. 'hero_signup'
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  // No "utm_term": it can carry the visitor's own typed search query, so it
  // is dropped from EVERY event (owner verification 2026-12-05).
  "referrer_host", // referrer HOST only, never the full URL
  "landing_path", // first landing path's route template (no query, no token)
  // ── What a sent company need asked for (2026-12-23): two codes from closed
  //    lists, so inquiries can be counted by country and service.
  "need_country", // ISO country code
  "need_profession", // work-type slug
  "mode", // canonical landing presentation: 'live' | 'focus'
  // ── Mid-funnel marketplace events (W14 Pilot Analytics slice v1).
  "candidate_count", // number — how many candidates a match preview produced
  // ── M-P0-8 organization-aware attribution (server-resolved in
  //    lib/telemetry/analytics-attribution.ts — a call site can pass these
  //    but the server-funnel emitter stamps them from the VALIDATED active
  //    workspace, so a fabricated org never enters through the front door;
  //    ids are opaque uuids, not PII).
  "workspace_type", // 'personal' | 'organization'
  "organization_id", // the validated active workspace's organization (uuid)
  "org_role", // governance role behind the workspace (owner|admin|manager|…)
  "billing_subject", // M-P0-7 canonical subject: 'profile' | 'organization'
  "ref_type", // referenced entity type: 'project' | 'booking' | 'engagement'
  "ref_id", // referenced entity id (opaque uuid)
  // ── Employer funnel closure (2026-09-22): the stored requirement's status
  //    at emission time — the closed `customer_requests` status set
  //    (REQUIREMENT_STATUSES in funnel-events.ts), never free text.
  "status",
  // ── Chat resolution (owner program 2026-09-23). WHICH layer understood a
  //    sentence: the deterministic router, the active conversation goal, or
  //    the model proposer. The chat has sent it since 2026-09-05, and it was
  //    stripped right here — so the owner could not measure how much the
  //    goal layer or the model actually carries. BOUNDED: see
  //    BOUNDED_METADATA_VALUES below; any other value is dropped.
  "resolution",
  // ── Write origin (2026-09-20). STAMPED SERVER-SIDE below from VERCEL_ENV;
  //    listed here only so the sanitizer's allowlist and the stamp agree on
  //    the key. A client-supplied value never survives — it is overwritten.
  DEPLOY_ENV_KEY, // 'production' | 'preview' | 'local'
]);

/**
 * Keys whose value is a CLOSED set, not a bounded string. An allowlisted key
 * normally keeps any string (capped at SCALAR_VALUE_MAX); a key listed here
 * keeps its value only when it is one of these exact members — anything else
 * (another word, a sentence, a number) is dropped, never truncated into the
 * row. The allowlist decides WHICH keys; this decides which VALUES.
 */
const BOUNDED_METADATA_VALUES: Readonly<Record<string, ReadonlySet<string>>> = {
  resolution: new Set(["deterministic", "goal", "llm"]),
  need_country: new Set(ALL_ISO_COUNTRIES),
  need_profession: new Set(ALL_WORK_TYPE_SLUGS),
};

const SCALAR_VALUE_MAX = 200;

/** The campaign keys a metadata object may carry (first touch). */
const CAMPAIGN_METADATA_KEYS: readonly string[] = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "referrer_host",
  "landing_path",
];

/** The caller's metadata with every string campaign value byte-capped
 *  (lib/telemetry/first-touch-user-metadata.ts capCampaignValue); other keys
 *  untouched. A non-object passes through for the sanitizer to refuse. */
function boundCallerCampaign(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const campaign: Record<string, unknown> = {};
  for (const key of CAMPAIGN_METADATA_KEYS) {
    if (key in raw) campaign[key] = raw[key];
  }
  const bounded = boundCampaignRecord(campaign, CAMPAIGN_METADATA_KEYS);
  return { ...withoutCampaignKeys(raw), ...bounded };
}

function withoutCampaignKeys(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !CAMPAIGN_METADATA_KEYS.includes(k)));
}
const METADATA_BYTE_MAX = 2048;

export async function recordTelemetryEvent(
  input: TelemetryEventInput,
): Promise<RecordPilotEventResult> {
  const sessionId = (input.sessionId ?? "").trim().slice(0, 64);
  // Any event's route: an invitation / auth token, a query string or a
  // fragment never reaches the row (owner verification 2026-12-05).
  const route = redactRouteTokens((input.route ?? "").trim()).slice(0, 240);
  const locale = (input.locale ?? "lt").trim().slice(0, 16);
  const eventName = (input.eventName ?? "").trim().slice(0, 64);
  const taskName = input.taskName ? String(input.taskName).slice(0, 64) : null;
  const taskStep = input.taskStep ? String(input.taskStep).slice(0, 64) : null;
  const result: PilotEventResult = input.result ?? "info";
  const errorCode = input.errorCode ? String(input.errorCode).slice(0, 64) : null;
  const durationMs =
    typeof input.durationMs === "number" &&
    Number.isFinite(input.durationMs) &&
    input.durationMs >= 0
      ? Math.floor(input.durationMs)
      : null;
  const appVersion = input.appVersion
    ? String(input.appVersion).slice(0, 64)
    : null;

  if (!sessionId) {
    return {
      ok: false,
      code: "missing_session",
      message: "session_id is required (mint via lib/telemetry/task.ts).",
    };
  }
  if (!route) {
    return { ok: false, code: "missing_route", message: "route is required." };
  }
  if (!eventName) {
    return {
      ok: false,
      code: "missing_event_name",
      message: "event_name is required.",
    };
  }

  // ── Origin (2026-09-20). The request's own Host header is the evidence a
  //    local process is writing; it cannot be produced by production traffic
  //    and the client cannot choose it. Unreadable → null → not refused: a
  //    header failure must never blank the owner's funnel.
  const requestHost = await readRequestHost();
  if (isLocalHostname(requestHost)) {
    return {
      ok: false,
      code: "non_production_origin",
      message:
        "pilot_events write refused: the request came from a local host, and local builds must not write telemetry into the production project.",
    };
  }
  // Server-stamped origin — merged OVER the client's metadata inside the
  // sanitizer, so the stamp wins on key collision and the byte cap is judged
  // on what is actually inserted. `preview_host` is only ADDED (never
  // cleared) and only when the header was actually read, so a client marker
  // stays authoritative when the server cannot see a host.
  const originStamp: Record<string, unknown> = {
    [DEPLOY_ENV_KEY]: telemetryOriginFromEnv(),
    ...(requestHost && isNonProductionHostname(requestHost)
      ? { preview_host: true }
      : {}),
  };
  const stampedAppVersion = telemetryAppVersion();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const profileId = user?.id ?? null;

  // The signed-in person's own first-touch campaign, read back from their
  // account record (lib/telemetry/first-touch-user-metadata.ts), rides UNDER
  // the client's keys so every step after sign-up is attributable without any
  // device storage. The record holds it only when the person allowed
  // analytics at sign-up (lib/consent/analytics-consent.ts), and a client
  // event exists only after that same yes. If the extra keys would push the
  // row over the byte cap, the event is kept without them.
  // The caller's campaign values are capped by BYTES before the byte check
  // (Codex P2, 2026-12-05): 120 multibyte characters per value could take the
  // row over the cap and fail it before the database could drop them.
  const callerMetadata = boundCallerCampaign(input.metadata ?? {});
  const signupRepair = eventName === "signup_completed" && input.signupRepaired === true;
  const accountFirstTouch =
    user && !signupRepair && input.omitAccountCampaign !== true
      ? firstTouchFromUserMetadata(user.user_metadata)
      : {};
  const withAccountFirstTouch =
    Object.keys(accountFirstTouch).length > 0
      ? sanitizeMetadata({ ...accountFirstTouch, ...callerMetadata }, originStamp)
      : "too_large";
  let sanitizedMetadata =
    withAccountFirstTouch === "too_large" || withAccountFirstTouch === "invalid"
      ? sanitizeMetadata(callerMetadata, originStamp)
      : withAccountFirstTouch;
  // signup_completed: a size failure is never final. Still over the cap, the
  // row goes without its campaign keys, as the recorder itself does (it drops
  // them first); the account's own campaign is read again by the recorder.
  if (sanitizedMetadata === "too_large" && eventName === "signup_completed") {
    sanitizedMetadata = sanitizeMetadata(withoutCampaignKeys(callerMetadata), originStamp);
  }
  if (sanitizedMetadata === "too_large") {
    return {
      ok: false,
      code: "metadata_too_large",
      message: `metadata exceeded ${METADATA_BYTE_MAX} bytes serialized.`,
    };
  }
  if (sanitizedMetadata === "invalid") {
    return {
      ok: false,
      code: "metadata_invalid",
      message: "metadata must be a flat object of allowlisted keys.",
    };
  }

  // The generated `Database` type doesn't include `pilot_events` until
  // `pnpm db:types` is re-run after 0020 is applied. Cast supabase.from
  // through `any` so the static name check passes — RLS still enforces
  // row-level ownership + admin-only SELECT at runtime.
  //
  // INSERT ONLY — never chain a select after this insert. A chained select
  // makes PostgREST issue `INSERT … RETURNING`, and Postgres applies the
  // table's SELECT policy to the RETURNING rows. `pilot_events_select` is
  // admin-only (0020), so a RETURNING insert from any non-admin (every
  // worker/company/anon caller) fails 42501 and the event row is LOST —
  // this silently dropped all non-admin telemetry in production.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fromAny = (supabase as any).from.bind(supabase) as (
    name: string,
  ) => {
    insert: (
      row: Record<string, unknown>,
    ) => Promise<{ error: { message?: string } | null }>;
  };

  // ── signup_completed: ONE row per account, written ONLY by the database
  //    recorder `record_signup_completed_v1` (20261208190000). A direct
  //    insert of this event is refused by the database, so it is never tried.
  //    The recorder takes the caller from the session (auth.uid()), sets the
  //    time itself and answers with one closed-set word.
  if (eventName === "signup_completed") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpcAny = (supabase as any).rpc.bind(supabase) as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
    const consent = input.analyticsConsent === "granted" ? "granted" : "none";
    // No caller-supplied organization attribution on a registration (Codex
    // P2): the recorder drops these keys too; the server derives it if ever.
    // A path-like attribution key (landing_path) travels as its template,
    // never a token (Codex P2), and referrer_host only as a bare host
    // (Codex P2, 2026-12-05); the recorder applies the same rules.
    const signupMetadata = signupAttribution(
      Object.fromEntries(
        Object.entries(sanitizedMetadata).filter(([k]) => !SIGNUP_COMPLETED_DROPPED_KEYS.includes(k)),
      ),
    );
    const repaired = signupRepair;
    // A repair never sends the account's campaign keys in its metadata
    // (Codex P2, round 21); the recorder ignores them on a repair as well.
    if (repaired) for (const k of USER_METADATA_FIRST_TOUCH_KEYS) delete signupMetadata[k];
    // The caller's start gate, read with nothing awaited before the call: a
    // timed-out attempt never starts a write later (Codex P2, round 12).
    if (typeof input.mayStart === "function" && !input.mayStart()) {
      return { ok: false, code: "insert_failed", message: "signup_completed not started: caller timed out" };
    }
    const { data: outcome, error: rpcError } = await rpcAny("record_signup_completed_v1", {
      p_consent: consent,
      // The route's template only: no query string, fragment or token
      // (Codex P2); the recorder applies the same rule.
      p_route: signupRouteTemplate(route),
      // A repair's locale and build are the return visit's: unknown.
      p_locale: repaired ? null : locale,
      p_app_version: repaired ? null : stampedAppVersion || appVersion,
      p_metadata: repaired
        ? { ...signupMetadata, repaired: true }
        : input.signupCompletedNow === true
          ? { ...signupMetadata, completed_now: true }
          : signupMetadata,
      p_attribution:
        consent === "granted" && input.omitAccountCampaign !== true
          ? {
              ...signupAttribution(firstTouchFromUserMetadata(input.firstTouchFallback ?? null)),
              ...(repaired && typeof input.firstTouchCapturedAt === "string" && input.firstTouchCapturedAt.length <= 64
                ? { captured_at: input.firstTouchCapturedAt }
                : {}),
            }
          : {},
    });
    if (rpcError) {
      console.error("[pilot-events] signup_completed recorder failed:", rpcError.code, rpcError.message);
      // The error code rides in the message so the caller can classify it
      // precisely (lib/telemetry/signup-completed.ts): a missing recorder
      // (PGRST202 / 42883, the app deployed before the migration) is
      // retryable, never a final refusal.
      return {
        ok: false,
        code: "insert_failed",
        message: `pilot_events insert rejected: [${String(rpcError.code ?? "unknown").slice(0, 16)}] ${rpcError.message ?? "unknown"}`,
      };
    }
    if (outcome === "recorded" || outcome === "exists" || outcome === "attribution_filled") {
      return { ok: true };
    }
    // skipped | refused | not_onboarded: final answers, never retried.
    return {
      ok: false,
      code: "insert_failed",
      message: `signup_completed_${typeof outcome === "string" ? outcome.slice(0, 32) : "unknown"}`,
    };
  }

  const { error } = await fromAny("pilot_events").insert({
    profile_id: profileId,
    session_id: sessionId,
    route,
    locale,
    event_name: eventName,
    task_name: taskName,
    task_step: taskStep,
    duration_ms: durationMs,
    result,
    error_code: errorCode,
    metadata: sanitizedMetadata,
    // The build that wrote the row, decided here. The client's `appVersion`
    // is kept only as a fallback for a process that knows nothing about
    // itself — which, after the stamp above, cannot happen.
    app_version: stampedAppVersion || appVersion,
  });

  if (error) {
    console.error("[pilot-events] insert failed:", error.message);
    return {
      ok: false,
      code: "insert_failed",
      message: `pilot_events insert rejected: ${error.message ?? "unknown"}`,
    };
  }
  return { ok: true };
}

/** Build a safe metadata object: allowlist keys, cap string values,
 *  reject jsonification failures, reject oversized payloads. Returns the
 *  sanitized object on success, `"too_large"` or `"invalid"` otherwise.
 *  `stamp` holds the SERVER-decided keys (origin, 2026-09-20): merged after
 *  the allowlist pass so a client value under the same key is overwritten,
 *  and before the byte cap so the cap judges the row as inserted. */
function sanitizeMetadata(
  raw: Record<string, unknown>,
  stamp: Record<string, unknown> = {},
): Record<string, unknown> | "too_large" | "invalid" {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return "invalid";
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_METADATA_KEYS.has(k)) continue;
    if (v === null || v === undefined) continue;
    const closedSet = BOUNDED_METADATA_VALUES[k];
    if (closedSet) {
      if (typeof v === "string" && closedSet.has(v)) out[k] = v;
      continue;
    }
    if (typeof v === "string") {
      out[k] = v.slice(0, SCALAR_VALUE_MAX);
    } else if (typeof v === "number") {
      // Reject NaN / Infinity (they don't survive JSON).
      if (Number.isFinite(v)) out[k] = v;
    } else if (typeof v === "boolean") {
      out[k] = v;
    } else {
      // Reject nested objects / arrays — telemetry stays flat by design.
      // (If a future event needs structure, allowlist the key + the
      // nested shape together.)
      continue;
    }
  }
  // A path-like attribution key (landing_path) is stored as its route
  // template on EVERY event, never a token (owner verification 2026-12-05).
  Object.assign(out, templatePathAttribution(out));
  for (const [k, v] of Object.entries(stamp)) out[k] = v;
  let serialized: string;
  try {
    serialized = JSON.stringify(out);
  } catch {
    return "invalid";
  }
  if (Buffer.byteLength(serialized, "utf8") > METADATA_BYTE_MAX) {
    return "too_large";
  }
  return out;
}
