/**
 * Shared executor contract (Phase B / PR-E). The ONE result shape + tiny
 * adapter helpers used by both executor maps (`worker-executors.ts` and
 * `company-executors.ts`). Kept PURE (no server-only, no supabase, no IO) so
 * unit tests can import an executor map with every canonical action module
 * mocked, without dragging the other side's canonical imports along.
 */

export type ExecResult =
  | { ok: true; data?: Record<string, unknown> }
  | {
      ok: false;
      code: string;
      message?: string;
      existing?: string;
      /** Fields the caller must supply before retrying (e.g. ["country"]). */
      missing?: readonly string[];
      /** A booking clash (code "conflict"): the first clashing day, when known. */
      clashFrom?: string;
      /** A booking clash: the accepted booking it collides with, when known. */
      clashBookingId?: string;
      /** The offer terms as they stand now (code "terms_changed"), to be shown
       *  to the person before preparing again. */
      currentTerms?: Record<string, unknown> | null;
      /** Their version (code "terms_not_shown"); null = none are open. */
      termsVersion?: number | null;
      /** The supplier's crew as it stands now (code "crew_changed"). */
      currentCrew?: { readonly name: string | null; readonly memberCount: number; readonly reference?: string | null };
    };

/**
 * Workspace context carried into every executor (rebuild W4). Resolved
 * SERVER-SIDE by the dispatcher from the canonical workspace resolver
 * (`getWorkspaceContext` — the ONE resolution the chip renders; its identity
 * comes from the session, never from a caller-chosen argument) — never
 * trusted from the client. `null` organizationId = the personal workspace.
 * Executors pass it through to canonical actions THAT ACCEPT an explicit
 * organization; actions without an org parameter keep their own server-side
 * resolution (one authority, no parallel resolution paths). No executor reads
 * it today (verified 2026-09-23): employer executors resolve their company
 * through `requireEmployerCompany`, over the same request-cached resolution.
 */
export type ExecWorkspace = { organizationId: string | null };

export type ExecCtx = { locale: string; workspace?: ExecWorkspace };

/** Build a FormData for the canonical formData-shaped server actions. */
export function fd(entries: Record<string, string | null | undefined>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    if (v != null) f.set(k, v);
  }
  return f;
}

/** Map the canonical layers' kebab-tagged result kinds to the common snake
 *  code set. Covers the worker tags (booking/interest) and the employer tags
 *  (lifecycle/shortlist/bridge). Unknown tags collapse to "error" — never to
 *  success. */
export function mapKind(kind: string): string {
  switch (kind) {
    case "needs-migration":
      return "needs_migration";
    case "not-authed":
      return "auth";
    case "not-entitled":
      return "not_authorized";
    case "rate-limited":
      return "rate_limited";
    case "no-worker":
    case "invalid":
      return "invalid";
    case "not-visible":
      return "precondition";
    case "conflict":
      return "conflict";
    // An acknowledged booking overlap the database cannot record yet — its
    // own code, so no surface can mistake it for the plain conflict.
    case "overlap-not-recordable":
      return "overlap_not_recordable";
    // The worker's OWN withdrawn interest refuses their accept of an earlier
    // proposal (20261210091000). Only the worker's respond path returns it.
    case "interest-withdrawn":
      return "interest_withdrawn";
    // The person already agreed to another proposal for the same need (20261210121000).
    case "already-accepted":
      return "already_accepted";
    // Employer-side canonical tags (lifecycle / shortlist / bridge results):
    case "not-owner":
      return "not_authorized";
    case "not-found":
      return "not_found";
    case "reason-required":
      return "reason_required";
    case "nothing-to-confirm":
      return "nothing_to_confirm";
    default:
      return "error";
  }
}
