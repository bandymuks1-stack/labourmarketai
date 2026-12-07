import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import {
  parseCounterpartProfessionalView,
  type CounterpartProfessionalRead,
} from "./counterpart-professional-view-model";

/**
 * Server reader for the counterpart professional view (owner request
 * 2026-12-03). ONE participant-scoped database read
 * (`conversation_counterpart_professional_view_v1`): the database checks that
 * the caller is a participant, that a request makes the counterpart its
 * initiator and the caller its recipient, and returns only allowlisted
 * professional fields. This reader adds nothing and widens nothing; it never
 * reads a profile, worker or organization table itself.
 *
 * Honest states (SEP-7/8): `none` = the database answered with nothing to
 * show; `not_available` = the read function is not applied yet;
 * `unavailable` = the read failed. None of them is rendered as an empty CV.
 */

const NOT_APPLIED = new Set(["42883", "PGRST202"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** The thread page: the signed-in user's request-scoped client. */
export async function readCounterpartProfessionalView(
  conversationId: string,
): Promise<CounterpartProfessionalRead> {
  if (!UUID_RE.test(conversationId)) return { status: "none" };
  try {
    return await readCounterpartProfessionalViewWith(await createClient(), conversationId);
  } catch (error) {
    console.error("[counterpart-professional-view] read failed:", error);
    return { status: "unavailable" };
  }
}

/**
 * The same read for a caller that already holds the user's client — the
 * assistant's `conversation.get` (lib/capabilities/messaging-capabilities.ts),
 * so the assistant reaches exactly the facts the thread shows, under the same
 * database gate, and nothing more.
 */
export async function readCounterpartProfessionalViewWith(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<CounterpartProfessionalRead> {
  if (!UUID_RE.test(conversationId)) return { status: "none" };
  try {
    const { data, error } = await asAny(supabase).rpc("conversation_counterpart_professional_view_v1", {
      p_conversation_id: conversationId,
    });
    if (error) {
      return error.code && NOT_APPLIED.has(error.code) ? { status: "not_available" } : { status: "unavailable" };
    }
    if (data == null) return { status: "none" };
    const view = parseCounterpartProfessionalView(data);
    return view ? { status: "ok", view } : { status: "none" };
  } catch (error) {
    console.error("[counterpart-professional-view] read failed:", error);
    return { status: "unavailable" };
  }
}
