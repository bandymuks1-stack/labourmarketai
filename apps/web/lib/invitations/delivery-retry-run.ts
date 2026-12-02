import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { readRecentDeliveryReports } from "@/lib/email/bounce-reader";
import { guardedSendTransactionalEmail } from "@/lib/email/send-ledger-store";
import { isTransactionalEmailConfigured } from "@/lib/email/transactional";
import { activeLocales } from "@/lib/i18n/config";
import { recordDeliveryAttempt } from "@/lib/invitations/delivery-attempts";
import {
  deliveryAlerts,
  retryDueDeliveries,
  type DeliveryAlert,
  type DeliveryHealth,
  type RetryCandidate,
  type RetryReport,
} from "@/lib/invitations/delivery-retry";
import { buildInvitationBody, buildInvitationSubject } from "@/lib/invitations/email-content";
import { KNOWN_HISTORICAL_OUTCOMES, withKnownHistorical } from "@/lib/invitations/known-historical-outcomes";
import { buildInviteLink } from "@/lib/invitations/model";
import { tokenForRetry } from "@/lib/invitations/referral-invite-token";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The server wiring of `delivery-retry.ts` (owner P0 2026-11-13): the service-role reads and
 * writes — invitation_delivery_retry_candidates_v2 (v1 fallback), reissue_external_referral_v1,
 * mark_external_referral_delivery_v1, record_invitation_delivery_attempt_v1,
 * dead_letter_invitation_delivery_v1, invitation_delivery_health_v1,
 * invitation_known_historical_unknown_v1 — and the ledgered provider
 * path. Every decision lives in the pure module.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type DeliveryRetryRunResult =
  | { readonly kind: "needs_migration" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "retry";
      readonly report: RetryReport;
      readonly health: DeliveryHealth | null;
      readonly alerts: readonly DeliveryAlert[];
    };

/**
 * How many owner-registered historical unknown outcomes are still exactly as reviewed (read only;
 * see known-historical-outcomes.ts). One service_role-only aggregate RPC,
 * invitation_known_historical_unknown_v1 (migration 20261114150000): service_role holds no SELECT
 * on `invitations`, so a table read could never work. It applies the same conditions as
 * countKnownHistorical and returns one integer. null = could not be read (RPC missing, error, or not
 * a non-negative integer) — the caller then keeps the alert.
 */
export async function readKnownHistoricalCount(admin: SupabaseClient): Promise<number | null> {
  const p_ids = KNOWN_HISTORICAL_OUTCOMES.map((r) => r.invitationId);
  if (p_ids.length === 0) return 0;
  const { data, error } = await asAny(admin).rpc("invitation_known_historical_unknown_v1", { p_ids });
  if (error || typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) return null;
  return Math.min(data, p_ids.length);
}

/**
 * Health snapshot (`invitation_delivery_health_v1`), or null when unreadable. Owner-reviewed
 * historical unknown outcomes are moved to `known_historical_unknown_outcome` (visible, not alerted).
 */
export async function readInvitationDeliveryHealth(admin: SupabaseClient, hours = 24): Promise<DeliveryHealth | null> {
  const { data, error } = await asAny(admin).rpc("invitation_delivery_health_v1", { p_hours: hours });
  if (error || !data || typeof data !== "object") return null;
  const health = data as DeliveryHealth;
  if (health.unknown_outcome_open <= 0) return withKnownHistorical(health, 0);
  let known: number | null;
  try {
    known = await readKnownHistoricalCount(admin);
  } catch {
    known = null;
  }
  return withKnownHistorical(health, known);
}

/**
 * The scheduled retry of TEMPORARY delivery failures (lib/invitations/delivery-retry.ts holds
 * every rule). `healthOnly` reads the counters and alerts and sends nothing.
 */
export async function runInvitationDeliveryRetry(input: {
  readonly origin: string;
  readonly healthOnly?: boolean;
}): Promise<DeliveryRetryRunResult> {
  const admin = createAdminClient();
  let candidates: RetryCandidate[] = [];
  if (!input.healthOnly) {
    // v2 (migration 20261130210000) adds the source, lead id and token hash the
    // retry needs to re-send the SAME link (P4); v1 while v2 is not applied.
    let { data, error } = await asAny(admin).rpc("invitation_delivery_retry_candidates_v2");
    if (error && (error.code === "42883" || error.code === "PGRST202")) {
      ({ data, error } = await asAny(admin).rpc("invitation_delivery_retry_candidates_v1"));
    }
    if (error) {
      return error.code === "42883" || error.code === "PGRST202"
        ? { kind: "needs_migration" }
        : { kind: "unavailable" };
    }
    candidates = ((data ?? []) as Array<Record<string, unknown>>)
      .filter((r) => typeof r.invited_email === "string")
      .map((r) => ({
        id: String(r.id),
        invitedEmail: r.invited_email as string,
        locale: (r.locale as string | null) ?? null,
        attempts: Number(r.delivery_attempts ?? 1) || 1,
        sourceSlug: typeof r.external_source_slug === "string" ? r.external_source_slug : null,
        reference: typeof r.external_reference === "string" ? r.external_reference : null,
        tokenHash: typeof r.token_hash === "string" ? r.token_hash : null,
      }));
  }
  const report: RetryReport = input.healthOnly
    ? {
        outcome: "nothing_due",
        due: 0,
        attempted: 0,
        sent: 0,
        failed: { TEMPORARY: 0, PERMANENT: 0, CONFIGURATION: 0, UNKNOWN_OUTCOME: 0 },
        deadLettered: 0,
        refused: {},
        stoppedBy: null,
      }
    : await retryDueDeliveries(candidates, {
        emailConfigured: isTransactionalEmailConfigured,
        mintToken: (row) => {
          const { token, hash } = tokenForRetry(row);
          return { token, hash };
        },
        reissue: async (id, hash) => {
          const r = await asAny(admin).rpc("reissue_external_referral_v1", {
            p_invitation_id: id,
            p_new_token_hash: hash,
          });
          return r.error ? "error" : String(r.data ?? "error");
        },
        buildLink: (locale, token) => buildInviteLink(input.origin, locale, token),
        send: async (to, locale, link) => {
          const t = await getTranslations({ locale, namespace: "invitations.email" });
          return guardedSendTransactionalEmail(
            {
              to,
              subject: buildInvitationSubject(t, "join_platform"),
              text: buildInvitationBody(t, { link, personalMessage: null }),
            },
            { kind: "invitation", requireLedger: true },
          );
        },
        mark: async (id, outcome) => {
          const r = await asAny(admin).rpc("mark_external_referral_delivery_v1", {
            p_invitation_id: id,
            p_outcome: outcome,
          });
          if (r.error || r.data !== "ok") throw new Error("mark_failed");
        },
        record: async (id, result, attempts) => {
          const rec = await recordDeliveryAttempt({
            invitationId: id,
            path: "auto_retry",
            result,
            attempts,
            autoRetry: true,
            client: admin,
          });
          return rec.outcome === "delivery_failed" ? rec.failureClass : null;
        },
        deadLetter: async (id, reason) => {
          await asAny(admin).rpc("dead_letter_invitation_delivery_v1", {
            p_invitation_id: id,
            p_reason: reason,
          });
        },
        resolveLocale: (l) => ((activeLocales as readonly string[]).includes(l ?? "") ? (l as string) : "en"),
      });
  const health = await readInvitationDeliveryHealth(admin, 24);
  return { kind: "retry", report, health, alerts: health ? deliveryAlerts(health) : [] };
}

export type BounceRunResult =
  | { readonly kind: "not_configured" }
  | { readonly kind: "failed"; readonly reason: string }
  | {
      readonly kind: "bounces";
      readonly scanned: number;
      readonly reports: number;
      readonly outcomes: Readonly<Record<string, number>>;
    };

/**
 * BOUNCE RECONCILIATION (owner correction 2026-11-13 item 6): read recent delivery reports from
 * the sender mailbox (read-only) and mark OUR messages by Message-ID — 'failed' → BOUNCED (and no
 * further automatic retry), 'delivered' → DELIVERED_CONFIRMED. Idempotent; sends nothing.
 */
export async function runBounceReconciliation(): Promise<BounceRunResult> {
  const read = await readRecentDeliveryReports();
  if (read.status === "not_configured") return { kind: "not_configured" };
  if (read.status === "failed") return { kind: "failed", reason: read.reason };
  const admin = createAdminClient();
  const outcomes: Record<string, number> = {};
  for (const f of read.facts) {
    const r = await asAny(admin).rpc("record_invitation_dsn_v1", {
      p_message_id: f.messageId,
      p_action: f.action,
      p_status: f.status,
    });
    const key = r.error ? (r.error.code === "PGRST202" || r.error.code === "42883" ? "needs_migration" : "error") : String(r.data ?? "error");
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  }
  return { kind: "bounces", scanned: read.scanned, reports: read.facts.length, outcomes };
}
