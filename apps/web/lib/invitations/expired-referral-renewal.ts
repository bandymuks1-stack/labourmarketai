import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { isTransactionalEmailConfigured, type TransactionalSendResult } from "@/lib/email/transactional";
import { guardedSendTransactionalEmail } from "@/lib/email/send-ledger-store";
import { recordDeliveryAttempt } from "@/lib/invitations/delivery-attempts";
import { buildInvitationBody, buildInvitationSubject } from "@/lib/invitations/email-content";
import { buildInviteLink } from "@/lib/invitations/model";
import { readInvitationSignupContext } from "@/lib/invitations/signup-bridge";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * "SEND A NEW LINK" ON AN EXPIRED PARTNER INVITATION (task 2026-11-30, P3).
 *
 * The person on the expired page of a partner referral (Nonstop Group and
 * other approved sources: no inviter, no organization) presses one button.
 * This is the server half of the EXISTING resend: `resend_invitation_v1` with
 * its partner-renewal path (migration 20261201061500), called through the
 * service-role client, then the SAME ledgered provider path every invitation
 * mail uses. No new mailing mechanism.
 *
 *   - The only input is the token of the link the person holds. The address
 *     is the row's stored `invited_email`, read back with the NEW token through
 *     `get_invitation_signup_context_v1` — never an address from the page.
 *   - The database decides everything: expired partner row, consent, not
 *     bounced / permanently failed / dead-lettered, no live link for the
 *     address, at most once per 24 h and three times per row. Whether the
 *     address has an account plays no part (owner B): an account holder is
 *     mailed like anyone else, and the invite page signs them in. The old token stops working whatever happens next.
 *   - A mail that does not go out never leaves the person without a way in
 *     (owner 2026-12-01): the row stays pending with the renewal's expiry and a
 *     token nobody holds, so the EXISTING delivery retry mails a fresh link
 *     (a TEMPORARY failure is recorded with a retry time) and registering with
 *     the invited address accepts the referral without any link.
 *   - The caller shows ONE response whatever happened: the result here is for
 *     tests and logs only, never rendered.
 *   - Nothing here runs without that press: no cron, no batch, no historical
 *     row is ever mailed by itself.
 */
export type RenewalOutcome =
  | "sent"
  | "delivery_failed"
  | "not_sent"
  | "refused"
  | "invalid"
  | "unavailable";

export type RenewalDeps = {
  readonly emailConfigured: () => boolean;
  readonly mintToken: () => { token: string; hash: string };
  /** resend_invitation_v1 partner path: the invitation id on success, else a refusal code. */
  readonly renew: (currentHash: string, newHash: string) => Promise<{ id: string | null; code: string }>;
  /** The stored invited address for a usable token (null when none). */
  readonly addressFor: (token: string) => Promise<string | null>;
  readonly send: (to: string, locale: string, link: string) => Promise<TransactionalSendResult>;
  readonly mark: (invitationId: string, outcome: "sent" | "not_sent") => Promise<void>;
  /** The renewal's mail did not go out: resend_invitation_v1's renewal-failed
   *  path (the original hash is the proof) releases the reservation and marks
   *  the delivery failed. The old link is NOT restored, so for its holder a
   *  failed mail looks the same as a sent one (owner B, 2026-12-01);
   *  the row stays pending, so the delivery retry and registering with the
   *  invited address still reach it (owner 2026-12-01). */
  readonly release: (invitationId: string, newHash: string, originalHash: string) => Promise<void>;
  readonly recordAttempt: (invitationId: string, result: TransactionalSendResult) => Promise<void>;
};

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function renewExpiredReferral(
  input: { readonly token: string; readonly locale: string },
  deps: RenewalDeps,
): Promise<RenewalOutcome> {
  if (!TOKEN_RE.test(input.token)) return "invalid";
  // No provider → no rotation: rotating would kill the old link and mail nothing.
  if (!deps.emailConfigured()) return "unavailable";

  const { token, hash } = deps.mintToken();
  const originalHash = sha256Hex(input.token);
  const renewed = await deps.renew(originalHash, hash);
  if (!renewed.id) return "refused";

  const link = buildInviteLink(CANONICAL_ORIGIN, input.locale, token);
  const to = await deps.addressFor(token);
  if (!to) {
    // Rotated but unreadable: release, mail nothing, and record the failed
    // attempt through the existing path (nothing left: TEMPORARY, so the
    // delivery retry may mail it). Registering with the invited address still
    // accepts the pending row.
    await deps.release(renewed.id, hash, originalHash);
    await deps.recordAttempt(renewed.id, { status: "failed", reason: "address_unreadable" });
    return "delivery_failed";
  }
  let result: TransactionalSendResult;
  try {
    result = await deps.send(to, input.locale, link);
  } catch {
    result = { status: "failed", reason: "send_exception" };
  }
  if (result.status === "suppressed_synthetic_address") {
    await deps.mark(renewed.id, "not_sent");
    return "not_sent";
  }
  if (result.status === "sent") {
    await deps.mark(renewed.id, "sent");
    await deps.recordAttempt(renewed.id, result);
    return "sent";
  }
  await deps.release(renewed.id, hash, originalHash);
  await deps.recordAttempt(renewed.id, result);
  return "delivery_failed";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient<any, any, any>): any {
  return c;
}

/** A bookkeeping step that did not land is logged (codes only, never an
 *  address or a token); there is no separate recovery: a reservation left in
 *  place is resolved by the existing stale-reservation path. */
function logRenewalStep(
  step: "mark" | "release",
  invitationId: string,
  error: { code?: string } | null,
  data: unknown,
  expected: string,
): void {
  if (error) {
    console.error(`[invitations] renewal ${step} failed`, `id=${invitationId}`, `code=${error.code ?? "unknown"}`);
  } else if (data !== expected) {
    console.error(`[invitations] renewal ${step} refused`, `id=${invitationId}`, `code=${String(data).slice(0, 40)}`);
  }
}

/** The production wiring: service-role client, ledgered provider, existing marks. */
export function renewalDeps(): RenewalDeps {
  const admin = createAdminClient();
  return {
    emailConfigured: isTransactionalEmailConfigured,
    mintToken: () => {
      const token = randomBytes(32).toString("base64url");
      return { token, hash: sha256Hex(token) };
    },
    renew: async (currentHash, newHash) => {
      const { data, error } = await asAny(admin).rpc("resend_invitation_v1", {
        p_invitation_id: null,
        p_new_token_hash: newHash,
        p_current_token_hash: currentHash,
      });
      if (error) return { id: null, code: error.code ?? "error" };
      const value = typeof data === "string" ? data : "";
      return UUID_RE.test(value) ? { id: value, code: "ok" } : { id: null, code: value || "error" };
    },
    addressFor: async (token) => {
      const ctx = await readInvitationSignupContext(token);
      return ctx.kind === "addressed" ? ctx.email : null;
    },
    send: async (to, locale, link) => {
      const tEmail = await getTranslations({ locale, namespace: "invitations.email" });
      return guardedSendTransactionalEmail(
        {
          to,
          subject: buildInvitationSubject(tEmail, "join_platform"),
          text: buildInvitationBody(tEmail, { link, personalMessage: null }),
        },
        { kind: "invitation", requireLedger: true },
      );
    },
    mark: async (invitationId, outcome) => {
      const { data, error } = await asAny(admin).rpc("mark_external_referral_delivery_v1", {
        p_invitation_id: invitationId,
        p_outcome: outcome,
      });
      logRenewalStep("mark", invitationId, error, data, "ok");
    },
    release: async (invitationId, newHash, originalHash) => {
      const { data, error } = await asAny(admin).rpc("resend_invitation_v1", {
        p_invitation_id: invitationId,
        p_new_token_hash: originalHash,
        p_current_token_hash: newHash,
      });
      logRenewalStep("release", invitationId, error, data, "released");
    },
    recordAttempt: async (invitationId, result) => {
      await recordDeliveryAttempt({
        invitationId,
        path: "resend",
        result,
        attempts: 1,
        // The existing partner-referral retry (invitation_delivery_retry_candidates)
        // takes a TEMPORARY failure from here: it mails a fresh link to the
        // invited address. Never the old link (its hash is gone from the row).
        autoRetry: true,
        client: admin,
      });
    },
  };
}
