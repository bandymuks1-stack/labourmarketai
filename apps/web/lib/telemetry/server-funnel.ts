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

import { recordTelemetryEvent } from "./actions";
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

export function emitServerFunnelEvent(
  event: FunnelEventName,
  opts: {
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
  },
): void {
  // M-P0-8: every server-emitted event carries the validated workspace
  // attribution (workspace_type / organization_id / org_role /
  // billing_subject) — resolved HERE so all emit sites inherit it and no
  // call site can fabricate an organization. Explicit metadata wins on key
  // collision (there is none today; the attribution keys are reserved).
  // Since 2026-09-22 the same resolver also carries the authenticated user's
  // OWN first-touch campaign keys (utm_* / referrer_host / landing_path) read
  // back from their auth user_metadata — the record the signup form stored
  // — so a server-emitted conversion is attributable to the campaign that
  // brought the person, with no client-supplied value on a product action.
  void Promise.all([
    analyticsAttributionMetadata(),
    serverEventLocale(),
    serverPreviewMarker(),
  ])
    .then(([attribution, locale, previewMarker]) =>
      recordTelemetryEvent({
        sessionId: `server:${opts.source}`.slice(0, 64),
        route: opts.route ?? "/dashboard",
        // W14 analytics locale truth: the REAL request locale, or "unknown".
        // This used to be hardcoded "lt", which quietly over-reported
        // Lithuanian by every server-emitted event in the funnel.
        locale,
        eventName: event,
        result: opts.result ?? "info",
        errorCode: opts.errorCode ?? null,
        // W14 item 5: the preview marker, from the SAME host rule the client
        // emitter uses. Server events carried none, so a localhost or preview
        // session had its client half excluded from the funnel and its server
        // half counted as production — and `pnpm dev` writes to the
        // production project, so that was ordinary development polluting the
        // owner's mid-funnel rates. Explicit metadata still wins last.
        metadata: {
          ...attribution,
          ...previewMarker,
          ...(opts.metadata ?? {}),
        },
      }),
    )
    .catch(() => {
      // Best-effort by contract: the emitting action's outcome is
      // authoritative; a lost telemetry row is acceptable, a broken product
      // action is not.
    });
}
