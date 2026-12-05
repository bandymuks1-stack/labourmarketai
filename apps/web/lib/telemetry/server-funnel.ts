/**
 * Server-side funnel emission (W14 Pilot Analytics slice v1).
 *
 * Mid-funnel marketplace events (`match_preview_generated`, `shortlist_added`,
 * `contact_requested`, …) happen inside SERVER actions, where there is no
 * client `trackFunnel` pipe. This helper routes them through the SAME
 * RLS-safe insert path as every other pilot event — `recordTelemetryEvent`
 * (lib/telemetry/actions.ts) — so all of its doctrine holds unchanged:
 *
 *   - profile_id is derived server-side from `supabase.auth.getUser()`;
 *     the call site never says who it is;
 *   - metadata keys stay allowlisted and size-capped by the action itself;
 *   - the insert is INSERT-only (no chained select — the documented prod
 *     defect fix in actions.ts stays intact because this module never
 *     touches the insert);
 *   - FIRE-AND-FORGET: a telemetry failure must NEVER break the product
 *     action that emitted it. The promise is detached and every rejection
 *     swallowed. This mirrors the existing server-side precedent in
 *     lib/demand/demand-request.ts (`sessionId: "server:…"`).
 *
 * Session semantics: server-emitted events carry a `server:<source>` session
 * id (bounded, non-identifying). They are NOT browser-tab sessions and are
 * deliberately distinguishable from them in any per-session analysis.
 */
import "server-only";
import { headers } from "next/headers";

import { recordTelemetryEvent, type RecordPilotEventResult } from "./actions";
import { analyticsAttributionMetadata } from "./analytics-attribution";
import { serverEventLocale } from "./server-locale";
import { isNonProductionHostname } from "./production-host";
import type { FunnelEventName, FunnelMetadata } from "./funnel-events";

/**
 * `{ preview_host: true }` when this request did not arrive on a production
 * host, `{}` otherwise.
 *
 * The request's own `Host` header is the evidence — not `VERCEL_ENV`, which a
 * missing or mistyped value would silently reclassify the whole funnel by, and
 * not `NODE_ENV`, which says nothing about which database is being written to.
 * A header that cannot be read at all yields `{}`: the row stays counted,
 * which is the pre-existing behaviour, so a header failure can never blank the
 * owner's funnel.
 */
async function serverPreviewMarker(): Promise<Record<string, true>> {
  try {
    const host = (await headers()).get("host");
    return isNonProductionHostname(host) ? { preview_host: true } : {};
  } catch {
    return {};
  }
}

type ServerFunnelOptions = {
  /** Short module label for the pseudo-session id, e.g. "scouting". */
  source: string;
  /** Route context for the row; defaults to the dashboard root. */
  route?: string;
  /** Allowlisted, bounded scalars only — enforced again server-side. */
  metadata?: FunnelMetadata;
  /** `error` for a recorded failure (default `info`), as the client's
   *  `trackFunnelFailure` does; the row's own CHECK holds the closed set. */
  result?: "info" | "error";
  /** The failure's bounded reason code (≤ 64 chars), never free text. */
  errorCode?: string;
  /** The person's analytics choice when the caller knows it (the browser
   *  sent it). "refused" (or "none") keeps the account's first-touch campaign
   *  OFF the row and is never read: a refusal is honoured even when the
   *  account record still holds a stale campaign (its clearing is
   *  best-effort, lib/consent/account-campaign.ts). Omitted = unknown, the
   *  pre-existing behaviour (the record holds a campaign only after a yes). */
  analyticsConsent?: "granted" | "refused" | "none";
  /** `signup_completed` only: the device's first-touch campaign, sent by the
   *  browser after an explicit yes; the database recorder uses it only when
   *  the account record carries no campaign (20261204150000). */
  firstTouchFallback?: Record<string, unknown> | null;
  /** `signup_completed` only: written by the later-visit repair (the row is
   *  marked `repaired`, with no locale or build; 20261204150000). */
  signupRepaired?: boolean;
  /** `signup_completed` only: this request completed the onboarding (the
   *  recorder's `completed_now`, 20261204150000). Ignored on a repair. */
  signupCompletedNow?: boolean;
  /** `signup_completed` repair only: the device's capture time of
   *  `firstTouchFallback` (the recorder checks it against the account's
   *  registration window). */
  firstTouchCapturedAt?: string | null;
  /** `signup_completed` only: the caller's start gate, checked right before
   *  the database call; false = the caller stopped waiting, write nothing
   *  (lib/telemetry/signup-completed.ts withTimeout). */
  mayStart?: () => boolean;
};

/**
 * The AWAITABLE form of {@link emitServerFunnelEvent}: the same row, through
 * the same `recordTelemetryEvent` path, with the insert's outcome returned so
 * a caller that must know whether the row landed (signup_completed, recorded
 * once per account) can retry. Never throws: any failure resolves to an
 * `insert_failed` result.
 */
export async function recordServerFunnelEvent(
  event: FunnelEventName,
  opts: ServerFunnelOptions,
): Promise<RecordPilotEventResult> {
  try {
    // Checked BEFORE anything is read: no yes known to be missing, no campaign.
    const withCampaign = opts.analyticsConsent === undefined || opts.analyticsConsent === "granted";
    // A later-visit repair never carries the ACCOUNT's campaign (Codex P2,
    // round 21): the account metadata is user-editable after onboarding, so
    // it is not read onto the repair's metadata; only the device's in-window
    // first touch (firstTouchFallback) may fill the campaign.
    const withAccountCampaign = withCampaign && opts.signupRepaired !== true;
    const [attribution, locale, previewMarker] = await Promise.all([
      analyticsAttributionMetadata({ campaign: withAccountCampaign }),
      serverEventLocale(),
      serverPreviewMarker(),
    ]);
    return await recordTelemetryEvent({
      sessionId: `server:${opts.source}`.slice(0, 64),
      route: opts.route ?? "/dashboard",
      // W14 analytics locale truth: the REAL request locale, or "unknown".
      locale,
      eventName: event,
      result: opts.result ?? "info",
      errorCode: opts.errorCode ?? null,
      // W14 item 5: the preview marker, from the SAME host rule the client
      // emitter uses (see emitServerFunnelEvent). Explicit metadata wins last.
      metadata: {
        ...attribution,
        ...previewMarker,
        ...(opts.metadata ?? {}),
      },
      ...(withCampaign ? {} : { omitAccountCampaign: true }),
      ...(opts.analyticsConsent ? { analyticsConsent: opts.analyticsConsent } : {}),
      ...(withCampaign && opts.firstTouchFallback ? { firstTouchFallback: opts.firstTouchFallback } : {}),
      ...(opts.signupRepaired === true ? { signupRepaired: true } : {}),
      ...(opts.signupCompletedNow === true && opts.signupRepaired !== true ? { signupCompletedNow: true } : {}),
      ...(withCampaign && opts.signupRepaired === true && typeof opts.firstTouchCapturedAt === "string"
        ? { firstTouchCapturedAt: opts.firstTouchCapturedAt }
        : {}),
      ...(opts.mayStart ? { mayStart: opts.mayStart } : {}),
    });
  } catch (e) {
    return {
      ok: false,
      code: "insert_failed",
      message: e instanceof Error ? e.message : "unknown",
    };
  }
}

export function emitServerFunnelEvent(
  event: FunnelEventName,
  opts: ServerFunnelOptions,
): void {
  // M-P0-8: every server-emitted event carries the validated workspace
  // attribution (workspace_type / organization_id / org_role /
  // billing_subject) — resolved in recordServerFunnelEvent so all emit sites
  // inherit it and no call site can fabricate an organization. Since
  // 2026-09-22 the same resolver also carries the authenticated user's OWN
  // first-touch campaign keys read back from their auth user_metadata.
  //
  // W14 analytics locale truth: the REAL request locale, never a hardcoded
  // "lt". W14 item 5: the preview marker from the shared host rule, because
  // `pnpm dev` writes to the production project.
  //
  // Best-effort by contract: the emitting action's outcome is authoritative;
  // a lost telemetry row is acceptable, a broken product action is not.
  // recordServerFunnelEvent never throws; the catch is the belt to that brace.
  void recordServerFunnelEvent(event, opts).catch(() => undefined);
}
