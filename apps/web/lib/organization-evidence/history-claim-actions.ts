"use server";

import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { outboundLinkOrigin } from "@/lib/domain/canonical";
import { locales } from "@/lib/i18n/config";
import {
  emitHistoryLinkEndedNotification,
  emitHistoryLinkOfferedNotification,
} from "@/lib/notifications/event-emitters";

/**
 * FORMER WORKER ↔ ORGANIZATION HISTORY, the app side of
 * `20261209200000_roster_history_claim_v1` (RED, NOT APPLIED).
 *
 * The database holds every rule; this file only carries words between the
 * screen and the four functions, and it is the ONE place the raw claim token
 * exists: it is minted here, shown once to the manager as a link, and only
 * its SHA-256 digest is sent to the database. A token is never logged, never
 * stored by us and never put in a notification.
 *
 * Nothing here links anything. The link is made by the person's own
 * confirmation through the existing roster-link door
 * (`respondToRosterLink` / `organization_people_subject_decides`), unchanged.
 *
 * While the migration is not applied every call answers `needs_migration`,
 * so the screen says the function is not available instead of failing.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PostgREST / PostgreSQL: the function is not in this database yet. The same
 *  two codes `lib/invitations/actions.ts` reads for its own RPCs. */
function missing(error: { code?: string } | null): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

function outcomeOf(data: unknown): string {
  const o = (data as { outcome?: unknown } | null)?.outcome;
  return typeof o === "string" ? o : "error";
}

export type HistoryClaimCreateResult =
  | { readonly ok: true; readonly link: string; readonly expiresAt: string | null }
  | {
      readonly ok: false;
      readonly code:
        | "auth"
        | "invalid"
        | "invalid_email"
        | "not_found"
        | "already_linked"
        | "awaiting_decision"
        | "rate_limited"
        | "needs_migration"
        | "error";
    };

/**
 * OFFER. Mints a one-time token, stores only its digest, and returns the link
 * ONCE. We cannot show it again: the raw token is nowhere after this call.
 */
export async function createHistoryClaimAction(
  _previous: HistoryClaimCreateResult | null,
  form: FormData,
): Promise<HistoryClaimCreateResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const personId = String(form.get("person_id") ?? "").trim();
  // The one address the link is for: only that person, signed in and
  // verified, may open it (the database keeps only its digest).
  const recipientEmail = String(form.get("recipient_email") ?? "").trim().slice(0, 320);
  const requestedLocale = String(form.get("locale") ?? "").trim();
  // Only a supported locale goes into the link; anything else is the default.
  const locale = (locales as readonly string[]).includes(requestedLocale) ? requestedLocale : "en";
  if (!UUID.test(personId)) return { ok: false, code: "invalid" };

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("create_roster_history_claim_v1", {
    p_person_id: personId,
    p_token_hash: tokenHash,
    p_recipient_email: recipientEmail,
  });
  if (error) return { ok: false, code: missing(error) ? "needs_migration" : "error" };
  const outcome = outcomeOf(data);
  if (outcome !== "created") {
    const known = ["invalid", "invalid_email", "not_found", "already_linked", "awaiting_decision", "rate_limited"] as const;
    return {
      ok: false,
      code: (known as readonly string[]).includes(outcome)
        ? (outcome as (typeof known)[number])
        : "error",
    };
  }

  const h = await headers();
  const origin = outboundLinkOrigin(h.get("host"), h.get("x-forwarded-proto"));
  revalidatePath("/[locale]/dashboard/company/people", "page");
  return {
    ok: true,
    link: `${origin.replace(/\/+$/, "")}/${locale}/dashboard/profile?history_claim=${token}`,
    expiresAt: ((data as { expires_at?: unknown } | null)?.expires_at as string | null) ?? null,
  };
}

export type HistoryClaimDecisionResult =
  | { readonly ok: true; readonly outcome: "approved" | "rejected" | "revoked" }
  | {
      readonly ok: false;
      readonly code:
        | "auth"
        | "invalid"
        | "not_found"
        | "not_awaiting_decision"
        | "cannot_decide_own"
        | "no_longer_possible"
        | "already_on_roster"
        | "not_live"
        | "needs_migration"
        | "error";
    };

/** CHECK. The organization answers the person who came: approve or reject. */
export async function decideHistoryClaimAction(
  _previous: HistoryClaimDecisionResult | null,
  form: FormData,
): Promise<HistoryClaimDecisionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const claimId = String(form.get("claim_id") ?? "").trim();
  const decision = String(form.get("decision") ?? "").trim();
  const note = String(form.get("note") ?? "").trim();
  if (!UUID.test(claimId)) return { ok: false, code: "invalid" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const { data, error } =
    decision === "revoke"
      ? await sb.rpc("revoke_roster_history_claim_v1", { p_claim_id: claimId })
      : decision === "approve" || decision === "reject"
        ? await sb.rpc("decide_roster_history_claim_v1", {
            p_claim_id: claimId,
            p_decision: decision,
            p_note: note.length > 0 ? note.slice(0, 500) : null,
          })
        : { data: null, error: null };
  if (!data && !error) return { ok: false, code: "invalid" };
  if (error) return { ok: false, code: missing(error) ? "needs_migration" : "error" };

  const outcome = outcomeOf(data);
  revalidatePath("/[locale]/dashboard/company/people", "page");
  if (outcome === "approved") {
    // The approval put the row into the existing offer state: tell the person,
    // exactly as a manager's ordinary offer does (roster-link-actions). The
    // emitter never throws and never decides.
    const offered = data as { offered_to_profile_id?: unknown; organization_person_id?: unknown } | null;
    const profileId = typeof offered?.offered_to_profile_id === "string" ? offered.offered_to_profile_id : null;
    const personId = typeof offered?.organization_person_id === "string" ? offered.organization_person_id : null;
    if (profileId && personId) {
      await emitHistoryLinkOfferedNotification({ personId, profileId, actorProfileId: user.id });
    }
  }
  if (outcome === "approved" || outcome === "rejected" || outcome === "revoked") {
    return { ok: true, outcome };
  }
  const known = [
    "invalid",
    "not_found",
    "not_awaiting_decision",
    "cannot_decide_own",
    "no_longer_possible",
    "already_on_roster",
    "not_live",
  ] as const;
  return {
    ok: false,
    code: (known as readonly string[]).includes(outcome)
      ? (outcome as (typeof known)[number])
      : "error",
  };
}

export type HistoryClaimRedeemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code:
        | "auth"
        | "unavailable"
        | "wrong_account"
        | "email_not_verified"
        | "creator_cannot_redeem"
        | "no_worker_profile"
        | "already_on_roster"
        | "rate_limited"
        | "needs_migration"
        | "error";
    };

/**
 * REDEEM. "It is me." It links nothing and reveals nothing: the organization
 * is now asked to confirm who came, and after that the person still has to
 * accept the offer themselves.
 */
export async function redeemHistoryClaimAction(
  _previous: HistoryClaimRedeemResult | null,
  form: FormData,
): Promise<HistoryClaimRedeemResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const token = String(form.get("token") ?? "").trim();
  if (token.length < 8 || token.length > 200) return { ok: false, code: "unavailable" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("redeem_roster_history_claim_v1", {
    p_token: token,
  });
  if (error) return { ok: false, code: missing(error) ? "needs_migration" : "error" };
  const outcome = outcomeOf(data);
  if (outcome === "redeemed") {
    revalidatePath("/[locale]/dashboard/profile", "page");
    return { ok: true };
  }
  const known = [
    "unavailable",
    "wrong_account",
    "email_not_verified",
    "creator_cannot_redeem",
    "no_worker_profile",
    "already_on_roster",
    "rate_limited",
  ] as const;
  return {
    ok: false,
    code: (known as readonly string[]).includes(outcome)
      ? (outcome as (typeof known)[number])
      : "error",
  };
}

export type RosterUnlinkResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code:
        | "auth"
        | "invalid"
        | "reason_required"
        | "not_found"
        | "not_linked"
        | "person_confirmed"
        | "needs_migration"
        | "error";
    };

/**
 * The organization withdraws an offer or a link the person never confirmed,
 * with a reason, on the audit trail. History the person accepted is theirs:
 * the database answers `person_confirmed` (owner decision 2026-12-09 #1).
 * The person's own reversal stays `respondToRosterLink`.
 */
export async function unlinkRosterPersonAction(
  _previous: RosterUnlinkResult | null,
  form: FormData,
): Promise<RosterUnlinkResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const personId = String(form.get("person_id") ?? "").trim();
  const reason = String(form.get("reason") ?? "").trim();
  if (!UUID.test(personId)) return { ok: false, code: "invalid" };
  if (reason.length === 0) return { ok: false, code: "reason_required" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("unlink_roster_person_v1", {
    p_person_id: personId,
    p_reason: reason.slice(0, 500),
  });
  if (error) return { ok: false, code: missing(error) ? "needs_migration" : "error" };
  const outcome = outcomeOf(data);
  if (outcome === "unlinked") {
    // The person is told their link was ended (owner decision 2026-12-09 #1).
    const ended = data as { profile_id?: unknown; organization_id?: unknown } | null;
    const profileId = typeof ended?.profile_id === "string" ? ended.profile_id : null;
    if (profileId) {
      await emitHistoryLinkEndedNotification({
        personId,
        profileId,
        actorProfileId: user.id,
        organizationId: typeof ended?.organization_id === "string" ? ended.organization_id : null,
      });
    }
    revalidatePath("/[locale]/dashboard/company/people", "page");
    return { ok: true };
  }
  const known = ["reason_required", "not_found", "not_linked", "person_confirmed"] as const;
  return {
    ok: false,
    code: (known as readonly string[]).includes(outcome)
      ? (outcome as (typeof known)[number])
      : "error",
  };
}
