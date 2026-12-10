import "server-only";

import { createClient } from "@/lib/supabase/server";

/**
 * The SIGNED-IN caller's own reading of an invitation link: their answer
 * ("accepted", "declined" or null) and the invitation's id, read from the
 * same signed-in preview the invitation page uses (get_invitation_preview_v2,
 * v1 fallback). The id is returned only when the database answers `ok`,
 * which it does only for the link's own addressee (an e-mail mismatch carries
 * no id). Null on any failure or when nobody is signed in: an unread answer
 * never grants a join.
 */
export async function readMyInvitationRecord(
  token: string | null,
): Promise<{
  readonly decision: string | null;
  readonly invitationId: string | null;
  /** The partner declared context about the person (preview v2 only). */
  readonly hasDeclaredContext?: boolean;
  /** The invitation's own fields, only when the database answers `ok` (the
   *  link's addressee). This read never counts an open: the sign-in retry
   *  uses it instead of the public preview (review round 13). */
  readonly invitationType?: string | null;
  readonly externalSourceSlug?: string | null;
  readonly status?: string | null;
  readonly expiresAt?: string | null;
} | null> {
  if (!token) return null;
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    let { data, error } = await db.rpc("get_invitation_preview_v2", { p_token: token });
    if (error && (error.code === "42883" || error.code === "PGRST202")) {
      ({ data, error } = await db.rpc("get_invitation_preview_v1", { p_token: token }));
    }
    if (error || !data || typeof data !== "object") return null;
    const d = data as {
      outcome?: unknown;
      my_decision?: unknown;
      invitation_id?: unknown;
      has_declared_context?: unknown;
      invitation_type?: unknown;
      external_source_slug?: unknown;
      status?: unknown;
      expires_at?: unknown;
    };
    const ok = d.outcome === "ok";
    const str = (v: unknown): string | null => (ok && typeof v === "string" && v.length > 0 ? v : null);
    return {
      decision: typeof d.my_decision === "string" ? d.my_decision : null,
      invitationId: ok && typeof d.invitation_id === "string" ? d.invitation_id : null,
      hasDeclaredContext: d.has_declared_context === true,
      invitationType: str(d.invitation_type),
      externalSourceSlug: str(d.external_source_slug),
      status: str(d.status),
      expiresAt: str(d.expires_at),
    };
  } catch {
    return null;
  }
}

/** The caller's own answer to an invitation link (see readMyInvitationRecord). */
export async function readMyInvitationDecision(token: string | null): Promise<string | null> {
  return (await readMyInvitationRecord(token))?.decision ?? null;
}
