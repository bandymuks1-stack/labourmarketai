"use server";

import { createHash, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getTranslations } from "next-intl/server";

import { outboundLinkOrigin } from "@/lib/domain/canonical";
import { createClient } from "@/lib/supabase/server";
import {
  stampReferralItemApplied,
  readMyReferralByInvitation,
  readProfileSnapshot,
} from "@/lib/invitations/my-referral-context";
import { addOwnProfession, addWorkerDirection, setPrimaryProfessionBySlug } from "@/lib/worker/actions";
import {
  applyReferralDecision,
  findDeclaredItem,
  isProfessionItemKey,
  pickedRegistryTrade,
  type ReferralApplyOutcome,
  type ReferralProfileDeps,
} from "@/lib/invitations/referral-profile-apply";
import { saveProfileSkillClaims } from "@/lib/profile/profile-skill-claims";
import { promoteConfirmedClaimsAction } from "@/lib/profile/claim-catalog-promotion-actions";
import { parseWorkerLanguageLevel } from "@/lib/worker/worker-languages-model";
import { saveWorkerCardCore } from "@/lib/worker/work-card-core";
import type { DomainCaller } from "@/lib/domain/caller";
import {
  isTransactionalEmailConfigured,
} from "@/lib/email/transactional";
import { guardedSendTransactionalEmail } from "@/lib/email/send-ledger-store";
import { recordDeliveryAttempt } from "@/lib/invitations/delivery-attempts";
import {
  buildInvitationBody,
  buildInvitationSubject,
  resolveRecipientLocale,
} from "@/lib/invitations/email-content";
import {
  acceptOutcomeOf,
  buildInviteLink,
  clampCampaignUses,
  DEFAULT_INVITATION_EXPIRY_DAYS,
  isInvitationType,
  isRelationshipInviteSlug,
  isReviewDecision,
  MAX_INVITATION_EXPIRY_DAYS,
  parseEmailList,
  REVIEW_ITEM_KEY_RX,
  type InvitationType,
  type ReviewDecision,
} from "@/lib/invitations/model";
import {
  emitDemandInterestNotification,
  emitInvitationAcceptedNotification,
} from "@/lib/notifications/event-emitters";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { recordStaffReviewNotice } from "@/lib/operations/auto-review";
import { acceptedReviewNotice, type ReviewNoticeSurface } from "@/lib/operations/auto-review-model";

/**
 * Canonical invitation server actions (core-network area B).
 *
 * Token custody: the raw token exists ONLY here (minted per address) and in
 * the email / copy-link handed back to the INVITER who minted it. The
 * database stores sha256(token) — a leaked table never leaks a usable link.
 *
 * Delivery truth: an invitation is marked `sent` ONLY after the provider
 * acknowledged the message. Provider not configured → the action returns
 * the link for manual sharing and the delivery state stays `not_sent` —
 * never a fake "Išsiųsta".
 *
 * Degradation: while the owner-gated migration 20260712200000 is not
 * applied, every action returns `needs-migration` (the UI shows the honest
 * not-enabled state; nothing pretends to work).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42883" ||
    /invitations|create_invitation_v1/.test(error.message ?? "")
  );
}

/**
 * The v2 RPCs (20260917120000, RED, owner-gated) may not exist on the
 * database this build runs against. PostgREST reports a missing function as
 * `PGRST202` (schema cache), Postgres as `42883`. Either means: fall back to
 * the v1 function that IS applied, so the flow that works today keeps
 * working until the owner applies the migration — never a fake "not
 * enabled" for an invitation v1 can serve.
 *
 * THE FALLBACK FIRES ON FUNCTION-ABSENT ERRORS ONLY. A permission error
 * (42501: the v1 accept / decline doors are revoked from the API roles by
 * 20261003151500, because v1 has no multi-use ledger and one caller could
 * exhaust a shareable link for everyone) or any other failure must never be
 * retried through the weaker v1 door. Pinned by
 * lib/guards/staff-invitation-email-binding-v1.test.ts.
 */
function isMissingV2(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883";
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function mintToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256Hex(token) };
}

async function requestOrigin(): Promise<string> {
  const h = await headers();
  // The link carries the raw token, so its host is never taken from the
  // request on trust — see `outboundLinkOrigin`.
  return outboundLinkOrigin(
    h.get("x-forwarded-host") ?? h.get("host"),
    h.get("x-forwarded-proto"),
  );
}

export type InvitationSendOutcome = {
  email: string;
  outcome:
    | "created" // stored; email delivery not configured — share the link
    | "sent" // stored + provider acknowledged the email
    | "delivery_failed" // stored, provider refused — retry with resend
    | "duplicate_pending"
    | "invalid_email"
    | "limit_reached"
    | "rate_limited"
    | "not_authorized"
    // The relationship named is not one that may be established by invitation
    // (unknown, inactive, or deliberately not offerable — `manager`, `owner`).
    | "invalid_relationship"
    // The relationship requires a capability the organization has not declared:
    // an organization that never said it provides education cannot name a
    // learner. Surfaced as itself so the screen can say what to do about it
    // rather than reporting a generic failure.
    | "organization_capability_required"
    | "error";
  invitationId?: string;
  /** The shareable link — returned ONLY to the inviter who minted it. */
  inviteLink?: string;
};

export type CreateInvitationsResult =
  | { status: "needs-migration" }
  | { status: "not-authed" }
  | {
      status: "ok";
      results: InvitationSendOutcome[];
      invalid: readonly string[];
      overflow: readonly string[];
      emailConfigured: boolean;
    };

export async function createAndSendInvitations(input: {
  emails: string;
  invitationType: string;
  locale: string;
  /** The RECIPIENT'S language (V8 W4-B item 6) — subject, body and the
   *  invite-link locale. Validated server-side; falls back to the sender's
   *  locale when absent or not an active locale. */
  recipientLocale?: string | null;
  organizationId?: string | null;
  projectId?: string | null;
  invitedName?: string | null;
  proposedRole?: string | null;
  personalMessage?: string | null;
  /**
   * IN WHAT CAPACITY the invited person joins — `student`, `volunteer`,
   * `employee`… Absent (or null) means the historical per-type default, so
   * every existing caller keeps its exact behaviour. Validated server-side by
   * `create_invitation_v1` against `relationship_types.invitable`; this layer
   * only forwards it.
   */
  relationshipSlug?: string | null;
}): Promise<CreateInvitationsResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  if (!isInvitationType(input.invitationType)) {
    return { status: "ok", results: [], invalid: [], overflow: [], emailConfigured: false };
  }
  const type: InvitationType = input.invitationType;
  const parsed = parseEmailList(input.emails ?? "");
  const origin = await requestOrigin();
  const emailConfigured = isTransactionalEmailConfigured();
  // Only a capacity this build actually offers is forwarded. A forged value
  // would be refused by the RPC anyway (`invalid_relationship`); dropping it
  // here means a tampered form falls back to the historical default instead of
  // producing a confusing refusal for a choice the screen never showed.
  const relationshipSlug = isRelationshipInviteSlug(input.relationshipSlug)
    ? (input.relationshipSlug as string)
    : null;
  // Recipient-oriented language: email copy AND the invite-link path locale.
  const recipientLocale = resolveRecipientLocale(
    input.recipientLocale,
    input.locale,
  );
  const tEmail = await getTranslations({
    locale: recipientLocale,
    namespace: "invitations.email",
  });
  const results: InvitationSendOutcome[] = [];

  for (const email of parsed.valid) {
    const { token, hash } = mintToken();
    const { data, error } = await asAny(supabase).rpc("create_invitation_v1", {
      p_token_hash: hash,
      p_invitation_type: type,
      p_invited_email: email,
      p_invited_name: input.invitedName ?? null,
      p_organization_id: input.organizationId ?? null,
      p_project_id: input.projectId ?? null,
      p_proposed_role: input.proposedRole ?? null,
      p_personal_message: input.personalMessage ?? null,
      // The stored locale is the RECIPIENT'S — the accept flow and any
      // resend read it back as the invited person's language.
      p_locale: recipientLocale,
      /**
       * OMITTED ENTIRELY when no capacity was chosen, and that is deliberate.
       *
       * PostgREST resolves an RPC by the exact SET OF ARGUMENT NAMES in the
       * body. Against a database that still carries the pre-20260827200000
       * 9-argument `create_invitation_v1`, sending `p_relationship_slug: null`
       * matches NO function (PGRST202) — which would turn every ordinary
       * invitation into a "not enabled" state until the owner-gated migration
       * is applied. Spreading the key in only when a capacity was actually
       * chosen keeps the default call byte-identical to today's, so the
       * existing flow cannot regress while the migration is pending.
       */
      ...(relationshipSlug ? { p_relationship_slug: relationshipSlug } : {}),
    });
    if (error) {
      if (isMissingSchema(error)) return { status: "needs-migration" };
      results.push({ email, outcome: "error" });
      continue;
    }
    const outcome = (data?.outcome ?? "error") as string;
    if (outcome !== "created") {
      results.push({
        email,
        outcome: (
          [
            "duplicate_pending",
            "invalid_email",
            "limit_reached",
            "rate_limited",
            "not_authorized",
            "invalid_relationship",
            "organization_capability_required",
          ] as const
        ).includes(outcome as never)
          ? (outcome as InvitationSendOutcome["outcome"])
          : "error",
      });
      continue;
    }
    const invitationId = data.invitation_id as string;
    const inviteLink = buildInviteLink(origin, recipientLocale, token);

    if (!emailConfigured) {
      results.push({ email, outcome: "created", invitationId, inviteLink });
      continue;
    }

    const sendResult = await guardedSendTransactionalEmail({
      to: email,
      subject: buildInvitationSubject(tEmail, type),
      text: buildInvitationBody(tEmail, {
        link: inviteLink,
        personalMessage: input.personalMessage ?? null,
        // create_invitation_v1 keeps the table default: now() + 14 days.
        validDays: DEFAULT_INVITATION_EXPIRY_DAYS,
      }),
    }, { kind: "invitation", organizationId: input.organizationId ?? null });
    if (sendResult.status === "suppressed_synthetic_address") {
      // Never mailed by design (synthetic QA plus-address): the link is the result.
      results.push({ email, outcome: "created", invitationId, inviteLink });
      continue;
    }
    const deliveryOutcome =
      sendResult.status === "sent" ? "sent" : "delivery_failed";
    // Record the TRUTHFUL provider result (never 'sent' without an ack).
    // The mail has already left (or failed) at the provider, so a bookkeeping
    // failure here must not turn the send result into a lie in either
    // direction — but it must not vanish either (G-12b): log it, never throw.
    const markRes = (await asAny(supabase).rpc("mark_invitation_delivery_v1", {
      p_invitation_id: invitationId,
      p_outcome: deliveryOutcome,
    })) as { error?: { message?: string } | null } | null;
    if (markRes?.error) {
      console.error(
        "[invitations] mark_invitation_delivery_v1 failed:",
        invitationId,
        deliveryOutcome,
        markRes.error.message,
      );
    }
    // WHY it failed (reason code + class), never the address. No automatic
    // retry here: the inviter sees `delivery_failed` and can resend.
    await recordDeliveryAttempt({ invitationId, path: "create", result: sendResult, attempts: 1, autoRetry: false });
    results.push({
      email,
      outcome: sendResult.status === "sent" ? "sent" : "delivery_failed",
      invitationId,
      inviteLink,
    });
  }

  revalidatePath(`/${input.locale}/dashboard/network`);
  return {
    status: "ok",
    results,
    invalid: parsed.invalid,
    overflow: parsed.overflow,
    emailConfigured,
  };
}

// The old hardcoded LT/EN buildSubject/buildBody ternaries (keyed on the
// SENDER'S UI locale) are gone — subject/body now come from the i18n
// catalogs in the RECIPIENT'S language via lib/invitations/email-content.ts.

export type SimpleInvitationResult =
  | { status: "needs-migration" }
  | { status: "not-authed" }
  | { status: "ok"; outcome: string; inviteLink?: string; profile?: ReferralApplyOutcome };

export async function revokeInvitationAction(input: {
  invitationId: string;
  locale: string;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  const { data, error } = await asAny(supabase).rpc("revoke_invitation_v1", {
    p_invitation_id: input.invitationId,
  });
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  revalidatePath(`/${input.locale}/dashboard/network`);
  return { status: "ok", outcome: data as string };
}

export async function resendInvitationAction(input: {
  invitationId: string;
  email: string;
  locale: string;
  /** The invitation's stored recipient language (invitations.locale). Falls
   *  back to the sender's locale when absent/invalid. */
  recipientLocale?: string | null;
  invitationType: string;
  personalMessage?: string | null;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  // Resend ROTATES the token — the previous link stops working.
  const { token, hash } = mintToken();
  const { data, error } = await asAny(supabase).rpc("resend_invitation_v1", {
    p_invitation_id: input.invitationId,
    p_new_token_hash: hash,
  });
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  if (data !== "ok") return { status: "ok", outcome: data as string };

  const origin = await requestOrigin();
  const recipientLocale = resolveRecipientLocale(
    input.recipientLocale,
    input.locale,
  );
  const inviteLink = buildInviteLink(origin, recipientLocale, token);
  // An open link (no addressee) has nobody to e-mail: the rotation itself is
  // the result and the new link is handed back for sharing.
  const addressee = (input.email ?? "").trim();
  if (addressee && isTransactionalEmailConfigured() && isInvitationType(input.invitationType)) {
    const tEmail = await getTranslations({
      locale: recipientLocale,
      namespace: "invitations.email",
    });
    const sendResult = await guardedSendTransactionalEmail({
      to: addressee,
      subject: buildInvitationSubject(tEmail, input.invitationType),
      text: buildInvitationBody(tEmail, {
        link: inviteLink,
        personalMessage: input.personalMessage ?? null,
        // resend_invitation_v1 sets expires_at = now() + 14 days.
        validDays: DEFAULT_INVITATION_EXPIRY_DAYS,
      }),
    }, { kind: "invitation" });
    if (sendResult.status === "suppressed_synthetic_address") {
      // Never mailed by design (synthetic QA plus-address): the new link is the result.
      revalidatePath(`/${input.locale}/dashboard/network`);
      return { status: "ok", outcome: "created", inviteLink };
    }
    await asAny(supabase).rpc("mark_invitation_delivery_v1", {
      p_invitation_id: input.invitationId,
      p_outcome: sendResult.status === "sent" ? "sent" : "delivery_failed",
    });
    await recordDeliveryAttempt({
      invitationId: input.invitationId,
      path: "resend",
      result: sendResult,
      attempts: 1,
      autoRetry: false,
    });
    revalidatePath(`/${input.locale}/dashboard/network`);
    return {
      status: "ok",
      outcome: sendResult.status === "sent" ? "sent" : "delivery_failed",
      inviteLink,
    };
  }
  revalidatePath(`/${input.locale}/dashboard/network`);
  return { status: "ok", outcome: "created", inviteLink };
}

export type AcceptInvitationResult =
  | { status: "needs-migration" }
  | { status: "not-authed" }
  | {
      status: "ok";
      outcome: string;
      invitationType?: string;
      invitationId?: string | null;
      projectId?: string | null;
      targetRequestId?: string | null;
      /** What acceptance created (`engagement_created`, `interest_recorded`, …). */
      relationship?: string | null;
      externalSourceSlug?: string | null;
      hasDeclaredContext?: boolean;
    };

/**
 * What EVERY real acceptance does afterwards, whichever door it came through
 * (the invite page's token door, the network page / chat by-id door): the
 * inviter learns somebody accepted (AWAITED: a serverless runtime may freeze
 * the instant the action returns), an employer-targeted invitation reaches
 * the demand owner through the SAME emitter a worker's own click uses, the
 * funnel event is recorded, and the network page is revalidated. One helper,
 * so the two doors cannot drift apart again (convergence audit F5).
 *
 * The recipients come from the RPC's own return; nothing is read through the
 * admin client.
 */
async function afterInvitationAccepted(args: {
  userId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  invitationId: string | null;
  surface: "invite_page" | "network";
  locale?: string | null;
  /** Where the person accepted and which review sentence that surface showed
   *  (null = it showed none; review then stays on the manual door). */
  noticeSurface: ReviewNoticeSurface;
  reviewNotice: unknown;
}): Promise<void> {
  const { userId, data, invitationId, surface, locale } = args;
  // FIRST, in the person's own session: the auditable acceptance fact for a
  // staff invitation accepted under the review sentence (owner decision 1).
  // Never blocks the accept; the RPC re-checks every condition in SQL.
  await recordStaffReviewNotice({
    invitationId,
    surface: args.noticeSurface,
    notice: acceptedReviewNotice(args.reviewNotice),
  });
  if (invitationId) {
    await emitInvitationAcceptedNotification({
      inviterProfileId: (data?.inviter_profile_id ?? null) as string | null,
      acceptedByProfileId: userId,
      invitationId,
    });
  }
  // EMPLOYER_INVITED_TO_TARGET: the recipient is the INVITER (for an
  // employer-to-worker targeted invitation the inviter is the demand owner,
  // and the accept RPC returns that id itself; service_role holds no grant on
  // customer_requests, 2026-09-17 root cause in the emitter).
  if (data?.relationship === "interest_recorded" && data?.relationship_id) {
    await emitDemandInterestNotification({
      signalId: String(data.relationship_id),
      requestId: typeof data.target_request_id === "string" ? data.target_request_id : undefined,
      ownerProfileId: (data?.inviter_profile_id ?? null) as string | null,
      actorProfileId: userId,
      country: null,
    });
  }
  emitServerFunnelEvent(FUNNEL_EVENTS.invitationAccepted, {
    source: "invitations",
    route: "/invite",
    metadata: {
      surface,
      entity_type: String(data?.invitation_type ?? "unknown"),
      success: true,
    },
  });
  if (locale) revalidatePath(`/${locale}/dashboard/network`);
}

export async function acceptInvitationAction(input: {
  token: string;
  /** Lets the network page refresh after an accept (same as the by-id door). */
  locale?: string | null;
  /** The surface that accepted (invite page, addressed signup, onboarding). */
  noticeSurface?: ReviewNoticeSurface;
  /** `REVIEW_NOTICE_VERSION` only when that surface showed the review sentence. */
  reviewNotice?: string | null;
}): Promise<AcceptInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };

  // v2 first (multi-use, demand target, ledger row); v1 when v2 is absent.
  let { data, error } = await asAny(supabase).rpc("accept_invitation_v2", {
    p_token: input.token,
  });
  if (error && isMissingV2(error)) {
    ({ data, error } = await asAny(supabase).rpc("accept_invitation_v1", {
      p_token: input.token,
    }));
  }
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  const outcome = acceptOutcomeOf(data);
  const invitationId = (data?.invitation_id ?? null) as string | null;
  const relationship = (data?.relationship ?? null) as string | null;
  if (outcome === "accepted") {
    await afterInvitationAccepted({
      userId: user.id,
      data,
      invitationId,
      surface: "invite_page",
      locale: input.locale,
      noticeSurface: input.noticeSurface ?? "invite_page",
      reviewNotice: input.reviewNotice ?? null,
    });
  }
  return {
    status: "ok",
    outcome,
    invitationType: data?.invitation_type as string | undefined,
    invitationId,
    projectId: (data?.project_id ?? null) as string | null,
    targetRequestId: (data?.target_request_id ?? null) as string | null,
    relationship,
    externalSourceSlug: (data?.external_source_slug ?? null) as string | null,
    hasDeclaredContext: Boolean(data?.has_declared_context),
  };
}

export async function declineInvitationAction(input: {
  token: string;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  let { data, error } = await asAny(supabase).rpc("decline_invitation_v2", {
    p_token: input.token,
  });
  let outcome: string;
  if (error && isMissingV2(error)) {
    ({ data, error } = await asAny(supabase).rpc("decline_invitation_v1", {
      p_token: input.token,
    }));
    outcome = typeof data === "string" ? data : "error";
  } else {
    outcome = (data?.outcome ?? "error") as string;
  }
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  if (outcome === "declined") {
    emitServerFunnelEvent(FUNNEL_EVENTS.invitationDeclined, {
      source: "invitations",
      route: "/invite",
      metadata: {
        surface: "invite_page",
        entity_type: String(data?.invitation_type ?? "unknown"),
        success: true,
      },
    });
  }
  return { status: "ok", outcome };
}

/**
 * DECLINE A REVIVED REFERRAL FROM THE NETWORK LIST, BY ID (review round 19).
 * The list holds no token, so the token decline cannot serve it. The
 * database door (`decline_invitation_by_id_v1`) declines ONLY a row the
 * registered-in-time rule revives, for its verified addressee, through the
 * same decline step as the invite page's token decline; any other row
 * answers its state and nothing is written.
 */
export async function declineInvitationByIdAction(input: {
  invitationId: string;
  locale: string;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  const { data, error } = await asAny(supabase).rpc("decline_invitation_by_id_v1", {
    p_invitation_id: input.invitationId,
  });
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  const outcome = (data?.outcome ?? "error") as string;
  if (outcome === "declined") {
    emitServerFunnelEvent(FUNNEL_EVENTS.invitationDeclined, {
      source: "invitations",
      route: "/dashboard/network",
      metadata: {
        surface: "network",
        entity_type: String(data?.invitation_type ?? "unknown"),
        success: true,
      },
    });
  }
  revalidatePath(`/${input.locale}/dashboard/network`);
  return { status: "ok", outcome };
}

export async function acceptInvitationByIdAction(input: {
  invitationId: string;
  locale: string;
  /** The network list or the chat card. */
  noticeSurface?: ReviewNoticeSurface;
  /** `REVIEW_NOTICE_VERSION` only when that surface showed the review sentence. */
  reviewNotice?: string | null;
  /**
   * MAY THIS CALL REVIVE a lapsed referral the person registered for in time
   * (review round 21)? Only a surface where the person accepts THAT row
   * themselves passes true: the Network list, the chat, onboarding. Absent
   * (the sign-in retry): the database accepts a LIVE row only and refuses a
   * lapsed one under its row lock (`p_allow_revival` defaults to false).
   */
  allowRevival?: boolean;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  // v2 (the shared acceptance core — demand arm, ledger, seats) first; the
  // v1 by-id function while v2 is not applied.
  let { data, error } = await asAny(supabase).rpc(
    "accept_invitation_by_id_v2",
    input.allowRevival === true
      ? { p_invitation_id: input.invitationId, p_allow_revival: true }
      : { p_invitation_id: input.invitationId },
  );
  if (error && input.allowRevival === true && isMissingV2(error)) {
    // Before 20261204130000 the door has no p_allow_revival (and nothing to
    // revive): the id alone is the same acceptance.
    ({ data, error } = await asAny(supabase).rpc("accept_invitation_by_id_v2", {
      p_invitation_id: input.invitationId,
    }));
  }
  if (error && isMissingV2(error)) {
    ({ data, error } = await asAny(supabase).rpc("accept_invitation_by_id_v1", {
      p_invitation_id: input.invitationId,
    }));
  }
  if (error) {
    return isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  const outcome = acceptOutcomeOf(data);
  if (outcome === "accepted") {
    await afterInvitationAccepted({
      userId: user.id,
      data,
      invitationId: input.invitationId,
      surface: "network",
      noticeSurface: input.noticeSurface ?? "network",
      reviewNotice: input.reviewNotice ?? null,
    });
  }
  revalidatePath(`/${input.locale}/dashboard/network`);
  return { status: "ok", outcome };
}

export type ShareableInvitationOutcome =
  | "created"
  | "sent"
  | "delivery_failed"
  | "duplicate_pending"
  | "invalid_email"
  | "invalid_max_uses"
  | "invalid_expiry"
  | "limit_reached"
  | "rate_limited"
  | "not_authorized"
  | "invalid_relationship"
  | "organization_capability_required"
  | "demand_required"
  | "demand_not_found"
  | "demand_closed"
  | "error";

export type ShareableInvitationResult =
  | { status: "needs-migration" }
  | { status: "not-authed" }
  | {
      status: "ok";
      outcome: ShareableInvitationOutcome;
      invitationId?: string;
      /** Returned ONLY to the inviter who minted it. */
      inviteLink?: string;
      maxUses?: number;
    };

/**
 * ONE secure shareable invitation — the distribution primitive. No addressee
 * needed (copy the link, hand it to the person yourself); optionally
 * addressed (then it is also e-mailed when a provider is configured);
 * optionally a CAMPAIGN (`maxUses` > 1: one controlled link many people may
 * accept, each acceptance its own identity and its own ledger row);
 * optionally targeted at a DEMAND the caller is answerable for.
 *
 * Every limit is re-imposed by `create_invitation_v2`; this layer only
 * clamps to what the screen offered so a tampered form cannot produce a
 * confusing refusal.
 */
export async function createShareableInvitationAction(input: {
  invitationType: string;
  locale: string;
  recipientLocale?: string | null;
  email?: string | null;
  organizationId?: string | null;
  projectId?: string | null;
  targetRequestId?: string | null;
  invitedName?: string | null;
  proposedRole?: string | null;
  personalMessage?: string | null;
  relationshipSlug?: string | null;
  maxUses?: number | null;
  campaignLabel?: string | null;
  expiresInDays?: number | null;
}): Promise<ShareableInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  if (!isInvitationType(input.invitationType)) {
    return { status: "ok", outcome: "error" };
  }
  const type: InvitationType = input.invitationType;
  const email = (input.email ?? "").trim().toLowerCase() || null;
  if (email) {
    const parsed = parseEmailList(email);
    if (parsed.valid.length !== 1) return { status: "ok", outcome: "invalid_email" };
  }
  const maxUses = clampCampaignUses(type, input.maxUses ?? 1);
  const expiresInDays = Math.min(
    Math.max(1, Math.floor(input.expiresInDays ?? DEFAULT_INVITATION_EXPIRY_DAYS)),
    MAX_INVITATION_EXPIRY_DAYS,
  );
  const relationshipSlug = isRelationshipInviteSlug(input.relationshipSlug)
    ? (input.relationshipSlug as string)
    : null;
  const recipientLocale = resolveRecipientLocale(input.recipientLocale, input.locale);
  const origin = await requestOrigin();
  const { token, hash } = mintToken();

  const { data, error } = await asAny(supabase).rpc("create_invitation_v2", {
    p_token_hash: hash,
    p_invitation_type: type,
    p_invited_email: email,
    p_invited_name: input.invitedName ?? null,
    p_organization_id: input.organizationId ?? null,
    p_project_id: input.projectId ?? null,
    p_target_request_id: input.targetRequestId ?? null,
    p_proposed_role: input.proposedRole ?? null,
    p_personal_message: input.personalMessage ?? null,
    p_locale: recipientLocale,
    p_relationship_slug: relationshipSlug,
    p_max_uses: maxUses,
    p_campaign_label: input.campaignLabel ?? null,
    p_expires_in_days: expiresInDays,
  });
  if (error) {
    return isMissingV2(error) || isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  const outcome = (data?.outcome ?? "error") as string;
  if (outcome !== "created") {
    const known: readonly ShareableInvitationOutcome[] = [
      "duplicate_pending",
      "invalid_email",
      "invalid_max_uses",
      "invalid_expiry",
      "limit_reached",
      "rate_limited",
      "not_authorized",
      "invalid_relationship",
      "organization_capability_required",
      "demand_required",
      "demand_not_found",
      "demand_closed",
    ];
    return {
      status: "ok",
      outcome: (known as readonly string[]).includes(outcome)
        ? (outcome as ShareableInvitationOutcome)
        : "error",
    };
  }
  const invitationId = data.invitation_id as string;
  const inviteLink = buildInviteLink(origin, recipientLocale, token);
  emitServerFunnelEvent(FUNNEL_EVENTS.invitationCreated, {
    source: "invitations",
    route: "/dashboard/network",
    metadata: {
      surface: maxUses > 1 ? "campaign_link" : email ? "addressed" : "open_link",
      entity_type: type,
      success: true,
    },
  });
  revalidatePath(`/${input.locale}/dashboard/network`);

  if (!email || !isTransactionalEmailConfigured()) {
    return { status: "ok", outcome: "created", invitationId, inviteLink, maxUses };
  }
  const tEmail = await getTranslations({
    locale: recipientLocale,
    namespace: "invitations.email",
  });
  const sendResult = await guardedSendTransactionalEmail({
    to: email,
    subject: buildInvitationSubject(tEmail, type),
    text: buildInvitationBody(tEmail, {
      link: inviteLink,
      personalMessage: input.personalMessage ?? null,
      validDays: expiresInDays,
    }),
  }, { kind: "invitation", organizationId: input.organizationId ?? null });
  if (sendResult.status === "suppressed_synthetic_address") {
    // Never mailed by design (synthetic QA plus-address): the link is the result.
    return { status: "ok", outcome: "created", invitationId, inviteLink, maxUses };
  }
  const deliveryOutcome = sendResult.status === "sent" ? "sent" : "delivery_failed";
  await asAny(supabase).rpc("mark_invitation_delivery_v1", {
    p_invitation_id: invitationId,
    p_outcome: deliveryOutcome,
  });
  await recordDeliveryAttempt({ invitationId, path: "create", result: sendResult, attempts: 1, autoRetry: false });
  return { status: "ok", outcome: deliveryOutcome, invitationId, inviteLink, maxUses };
}

/**
 * ACCEPT / REJECT / CORRECT one declared item (universal network v1, R:
 * the worker confirmation boundary). Records the person's decision on their
 * own acceptance row with provenance (`review_referral_context_v1`).
 *
 * Nonstop referral P2 (2026-12-01): a CONFIRMED or CORRECTED profession,
 * skill or language — and (owner 2026-12-02) residence country or a country
 * to work in — then reaches the profile through the canonical writers
 * (`applyReferralDecision`), in this same session, from the line as
 * stored on the server. A rejected line writes nothing. A language needs the
 * level the person chose; without one nothing is recorded or written.
 */
export async function reviewReferralContextAction(input: {
  invitationId: string;
  itemKey: string;
  decision: string;
  correction?: string | null;
  reason?: string | null;
  languageLevel?: string | null;
  /** A registry trade the person PICKED for a corrected trade line (a chip,
   *  as in onboarding). Without it a correction is kept as their words. */
  professionSlug?: string | null;
}): Promise<SimpleInvitationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };
  if (!REVIEW_ITEM_KEY_RX.test(input.itemKey) || !isReviewDecision(input.decision)) {
    return { status: "ok", outcome: "invalid_item" };
  }
  if (
    input.decision !== "rejected" &&
    input.itemKey.startsWith("languages:") &&
    !parseWorkerLanguageLevel(input.languageLevel ?? "")
  ) {
    return { status: "ok", outcome: "level_required" };
  }
  const { data, error } = await asAny(supabase).rpc("review_referral_context_v1", {
    p_invitation_id: input.invitationId,
    p_item_key: input.itemKey,
    p_decision: input.decision,
    p_correction: input.correction ?? null,
    p_reason: input.reason ?? null,
  });
  if (error) {
    return isMissingV2(error) || isMissingSchema(error)
      ? { status: "needs-migration" }
      : { status: "ok", outcome: "error" };
  }
  const outcome = (data?.outcome ?? "error") as string;
  if (outcome !== "recorded" || input.decision === "rejected") {
    return { status: "ok", outcome, ...(outcome === "recorded" ? { profile: "not_written_rejected" as const } : {}) };
  }
  const profile = await applyRecordedReferralDecision(supabase, user.id, {
    invitationId: input.invitationId,
    itemKey: input.itemKey,
    decision: input.decision,
    correction: input.correction ?? null,
    languageLevel: input.languageLevel ?? null,
    professionSlug:
      input.decision === "corrected" && isProfessionItemKey(input.itemKey)
        ? pickedRegistryTrade(input.professionSlug)
        : null,
  });
  if (profile === "written" || profile === "already_in_profile") {
    // "Applied" is recorded apart from the decision: only an applied
    // confirmation stops being offered, so a trade the person later removes
    // is not asked about again, and a failed write still is. A failed stamp
    // is retried once at once: without it the profile-presence check judges
    // the line by the person's words only, and a correction made by picking
    // a registry trade would be offered again.
    await stampReferralItemApplied(supabase, input.invitationId, input.itemKey);
  }
  if (profile === "written") revalidatePath("/", "layout");
  return { status: "ok", outcome, profile };
}

/** The recorded decision → the profile, from the declaration as STORED (the
 *  person's own acceptance read), never from what the browser sent. Every
 *  profession write goes through THE ONE PROFESSION PATH (lib/worker/actions).
 *  If the read function is not in the database yet (the code deployed before
 *  migration 20261201090000) nothing is written and
 *  "not_written_needs_migration" is returned: the decision is recorded and
 *  shown as recorded, not as a profile error. Any other failure is "failed":
 *  the line stays open to retry. */
async function applyRecordedReferralDecision(
  supabase: SupabaseClient,
  profileId: string,
  input: {
    invitationId: string;
    itemKey: string;
    decision: ReviewDecision;
    correction: string | null;
    languageLevel: string | null;
    professionSlug: string | null;
  },
): Promise<ReferralApplyOutcome> {
  try {
    // The invitation-specific lookup, not the feed: a write never depends on
    // the referral being among the newest ones (Codex P2 on #3888).
    const [listed, snap] = await Promise.all([
      readMyReferralByInvitation(supabase, input.invitationId),
      readProfileSnapshot(supabase, profileId),
    ]);
    if (listed === "missing") return "not_written_needs_migration";
    if (!listed || !snap) return "failed";
    const row = listed.row?.state === "accepted" ? listed.row : null;
    if (!row) return "failed";
    const item = findDeclaredItem(row.declared, input.itemKey);
    if (!item) return "not_written_invalid";
    const deps: ReferralProfileDeps = {
      addProfessionBySlug: async (slug, primary) => {
        if (primary) return setPrimaryProfessionBySlug(slug);
        const { data: prof } = await supabase
          .from("professions")
          .select("id")
          .eq("slug", slug)
          .eq("is_active", true)
          .maybeSingle();
        const id = (prof as { id?: string } | null)?.id;
        if (!id) return false;
        await addWorkerDirection(id);
        return true;
      },
      addOwnWords: async (label) => {
        const fd = new FormData();
        fd.set("label", label);
        // No locale: the partner's words carry no language we could state.
        const r = await addOwnProfession(fd);
        return r.ok ? "ok" : r.reason === "duplicate" ? "duplicate" : "failed";
      },
      saveSkillClaim: async (label) => {
        await saveProfileSkillClaims([label]);
      },
      promoteSkill: async (label) => {
        await promoteConfirmedClaimsAction([label]);
      },
      saveLanguage: async (lang, level) => {
        const { error } = await asAny(supabase).rpc("save_worker_language_v1", { p_lang: lang, p_level: level });
        return !error;
      },
      // The work card's ONE writer (the web form, the chat and MCP run it):
      // residence country and the countries the person wants to work in.
      // A PARTIAL confirmation: no card confirmation stamp, and refused when
      // the card changed since it was read (owner decision on #3903).
      saveWorkCard: async (card) => {
        const r = await saveWorkerCardCore(
          { supabase, userId: profileId } as DomainCaller,
          {
            ...(card.locationCountry ? { locationCountry: card.locationCountry } : {}),
            ...(card.preferredCountriesVerbatim
              ? { preferredCountriesVerbatim: [...card.preferredCountriesVerbatim] }
              : {}),
            stampConfirmed: false,
            expectedUpdatedAt: card.expectedUpdatedAt,
          },
        );
        return r.ok ? "ok" : r.code === "stale" || r.code === "needs_migration" ? r.code : "failed";
      },
    };
    const decision = {
      item,
      decision: input.decision,
      correction: input.correction,
      languageLevel: input.languageLevel,
      professionSlug: input.professionSlug,
    };
    const outcome = await applyReferralDecision(deps, snap, decision);
    if (outcome !== "not_written_profile_changed") return outcome;
    // The card changed since it was read: read it again and decide once more
    // against what it holds now (already there, kept, or written). A second
    // change in between is reported, never forced.
    const fresh = await readProfileSnapshot(supabase, profileId);
    return fresh ? await applyReferralDecision(deps, fresh, decision) : "failed";
  } catch (e) {
    console.error("[referral-review] profile write failed", { code: (e as { code?: string })?.code ?? null });
    return "failed";
  }
}
