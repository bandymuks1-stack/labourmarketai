import "server-only";

import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * THE PARTNER REFERRAL'S INVITE TOKEN, ONE PER LEAD (P4, 2026-11-30).
 *
 * The partner shows the person the `inviteUrl` from the intake response
 * ("Continue in LabourMarket.ai" on its thank-you page) and the mail carries
 * the same link. The database stores only sha256(token), so a delivery retry
 * that minted a NEW random token replaced the hash and that link answered
 * "not found".
 *
 * The token is therefore DERIVED, not drawn: HMAC-SHA256 over the source slug
 * and the partner's lead id (unique per source — the referral's idempotency
 * key), keyed with the server's service-role key under a domain label. The
 * intake and the automatic retry compute the SAME token, so a retry re-sends
 * the link the partner already showed and the stored hash never changes.
 *
 *   - Secrecy: the token is unguessable without the service-role key, which
 *     already holds every power this token grants (no new secret, nothing new
 *     to deploy). 32 bytes, base64url (43 chars) — the same shape as before.
 *   - A row minted before this change (random token) does not match the
 *     derived hash: the retry then falls back to a fresh random token, exactly
 *     as before (`tokenForRetry`). The same holds after a key rotation.
 *   - No key in this process → a random token (never a fixed one).
 */
const DOMAIN = "labourmarket.ai/external-referral-invite-token/v1";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function derivationKey(): string | null {
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return key.length >= 16 ? key : null;
}

/** Deterministic token for (source, lead id); null when it cannot be derived. */
export function deriveReferralInviteToken(sourceSlug: string, reference: string): string | null {
  const key = derivationKey();
  if (!key || !sourceSlug || !reference) return null;
  return createHmac("sha256", key)
    .update(`${DOMAIN}\u0000${sourceSlug}\u0000${reference}`)
    .digest("base64url");
}

/** The token minted at intake: derived when possible, random otherwise. */
export function mintReferralInviteToken(
  sourceSlug: string,
  reference: string,
): { token: string; hash: string } {
  const token = deriveReferralInviteToken(sourceSlug, reference) ?? randomBytes(32).toString("base64url");
  return { token, hash: sha256Hex(token) };
}

/**
 * The token a retry sends. When the derived token still matches the stored
 * hash, it is reused — the link the partner showed keeps working. Otherwise
 * (a pre-change row, a rotated key, or no source/lead id) a fresh random token.
 */
export function tokenForRetry(row: {
  readonly sourceSlug?: string | null;
  readonly reference?: string | null;
  readonly tokenHash?: string | null;
}): { token: string; hash: string; reused: boolean } {
  const derived =
    row.sourceSlug && row.reference ? deriveReferralInviteToken(row.sourceSlug, row.reference) : null;
  if (derived && row.tokenHash && sha256Hex(derived) === row.tokenHash) {
    return { token: derived, hash: row.tokenHash, reused: true };
  }
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256Hex(token), reused: false };
}
