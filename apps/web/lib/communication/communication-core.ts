import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { communicationLocales } from "@/lib/i18n/config";
import {
  CONVERSATION_RATE_CAP,
  MESSAGE_RATE_CAP,
  evaluateRateCap,
  rateCapWindowStartIso,
  type RateCap,
} from "@/lib/communication/rate-caps";
import {
  normalizeConversationSourceHint,
  type ConversationSourceHint,
} from "@/lib/communication/conversation-source-model";
import {
  validateConversationAttachments,
  type ConversationAttachmentInput,
} from "@/lib/communication/attachment-model";
import { isContactAuthority, type ContactAuthority } from "@/lib/communication/contact-authority";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  purgeConversationAttachmentCdn,
  readConversationAttachmentPaths,
} from "@/lib/communication/attachment-cdn-purge";
import { emitMessageReceivedNotifications } from "@/lib/notifications/event-emitters";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";

/**
 * THE conversation / message write core (G4 bridge, 2026-09-30) — the ONE
 * implementation the web server actions (`./actions.ts`) and the MCP door
 * (`message.send_*` on /api/mcp) both run: the same participant cap, the
 * same §8.2 abuse caps enforced BEFORE the insert, the same language stamp,
 * the same attachment registration, the same RLS (the caller's OWN client).
 * Extracted verbatim from actions.ts; the web wrappers only resolve the
 * cookie session and revalidate paths.
 *
 * ONE deliberate exception to "the caller's own client", and the only one:
 * adding ANOTHER person to a new conversation. The database lets an end-user
 * session add only itself (20261006100100), so the other participants are
 * written by the server — and only after a `ContactAuthority` proves the §8.1
 * contact gate held (see ./contact-authority.ts). No authority, no other
 * participant, no source stamp, no row.
 */

const TEAM_OFFER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The caller: its own RLS-scoped client and its authenticated id. */
export type CommunicationCaller = {
  readonly supabase: SupabaseClient;
  readonly userId: string;
};

export type CommunicationResult<T = void> =
  | (T extends void ? { ok: true } : { ok: true; data: T })
  | { ok: false; code: CommunicationErrorCode; message: string };

export type CommunicationErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "not_a_participant"
  | "conversation_not_found"
  | "rpc_unavailable"
  | "insert_failed"
  | "update_failed"
  /** §8.1 contact-permission gate: no established relationship → no contact. */
  | "no_permission"
  /** §8.2 abuse cap: the windowed rate limit is reached — wait and retry. */
  | "rate_limited"
  /** §8.2 abuse cap: the safety count could not be read — write refused
   *  (default-closed; a failed check is never a bypass path). */
  | "rate_check_unavailable"
  /** Participant management: only the thread's creator or a platform admin. */
  | "not_authorized"
  /** Participant management: the thread already holds the creator + 20 people. */
  | "participant_cap";

const SUBJECT_MAX = 240;
const BODY_MIN = 1;
const BODY_MAX = 10000;
const MAX_PARTICIPANTS = 20;

// The generated Supabase Database type doesn't include the v1 tables
// until `pnpm db:types` is regenerated after 0021. Cast through `any`
// for these calls — RLS still enforces row-level access at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase as unknown;
}

/**
 * §8.2 abuse/spam minimum — windowed count of the CALLER'S OWN recent writes
 * in one of the 0021 tables, via their RLS-scoped client (head-only count, no
 * rows read, no other user's data). Returns null when the count cannot be
 * read so the pure cap model resolves `unavailable` (default-closed).
 */
async function countRecentOwnRows(
  supabase: SupabaseClient,
  table: "conversations" | "conversation_messages",
  authorColumn: "created_by" | "author_id",
  userId: string,
  cap: RateCap,
): Promise<number | null> {
  const { count, error } = await asAny(supabase)
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(authorColumn, userId)
    .gte("created_at", rateCapWindowStartIso(cap));
  if (error) {
    // No message body / no ids in the log — table name + code only.
    console.error(`[communication] rate-cap count failed (${table}):`, error.code ?? "unknown");
    return null;
  }
  return typeof count === "number" ? count : null;
}

export async function createConversationCore(
  caller: CommunicationCaller,
  input: {
  subject?: string | null;
  kind?: "direct" | "support" | "team";
  participantProfileIds?: string[];
  locale: string;
  /**
   * Conversation source relation v1 (owner-approved): the OPTIONAL typed
   * source stamp — which sanctioned context caller opened this thread and
   * which row it came from. Passed ONLY by the four gated context callers
   * AFTER their own server-side gate held (stamping cannot mint permission);
   * the generic open action and the support launcher pass nothing.
   * Default-closed: an off-set type or non-uuid id is dropped and the thread
   * is created WITHOUT a stamp. Forward-only; existing rows stay NULL.
   */
  sourceHint?: ConversationSourceHint | null;
},
  /**
   * Proof that the §8.1 contact gate held for the people being added. REQUIRED
   * whenever `participantProfileIds` names anyone other than the caller; minted
   * only by the gate modules (./contact-authority.ts). The exported
   * browser-callable action never has one.
   */
  authority?: ContactAuthority,
): Promise<CommunicationResult<{ id: string }>> {
  const supabase = caller.supabase;
  const user = { id: caller.userId };

  const subject = input.subject
    ? input.subject.trim().slice(0, SUBJECT_MAX)
    : null;
  const kind = input.kind ?? "direct";
  if (!["direct", "support", "team"].includes(kind)) {
    return {
      ok: false,
      code: "invalid_input",
      message: "Pokalbio tipas neteisingas.",
    };
  }

  // Bounded fan-out: creator-adds are RLS-permitted by design, so cap the
  // participant count to keep the surface unusable for bulk spam. Checked
  // BEFORE the conversation insert so a rejected request leaves no row.
  const requestedParticipants = (input.participantProfileIds ?? []).filter(
    (id) => id && id !== user.id,
  );
  if (requestedParticipants.length > MAX_PARTICIPANTS) {
    return {
      ok: false,
      code: "invalid_input",
      message: `Per daug dalyvių (daugiausia ${MAX_PARTICIPANTS}).`,
    };
  }

  // §8.1 AUTHORITY GATE — before ANY read or write. A thread that names another
  // person needs proof the contact gate held; a look-alike object is not proof
  // (identity-checked). Default-closed: nothing is created, nothing is stamped.
  if (requestedParticipants.length > 0 && !isContactAuthority(authority)) {
    return {
      ok: false,
      code: "no_permission",
      message: "Nėra ryšio, leidžiančio pradėti pokalbį su šiuo asmeniu.",
    };
  }

  // §8.2 abuse cap — enforced BEFORE the insert. Windowed count of the
  // caller's OWN recently created conversations (covers direct opens AND
  // support threads — every creation path goes through here). Default-closed:
  // an unreadable count refuses the write instead of bypassing the cap.
  const recentConversations = await countRecentOwnRows(
    supabase,
    "conversations",
    "created_by",
    user.id,
    CONVERSATION_RATE_CAP,
  );
  const conversationCapDecision = evaluateRateCap(
    recentConversations,
    CONVERSATION_RATE_CAP,
  );
  if (conversationCapDecision === "rate_limited") {
    return {
      ok: false,
      code: "rate_limited",
      message: `Saugumo riba: per parą galima pradėti iki ${CONVERSATION_RATE_CAP.max} pokalbių. Bandykite vėliau.`,
    };
  }
  if (conversationCapDecision !== "allowed") {
    return {
      ok: false,
      code: "rate_check_unavailable",
      message: "Saugumo patikros atlikti nepavyko, todėl pokalbis nesukurtas. Bandykite dar kartą.",
    };
  }

  // 1) Insert the conversation. created_by = auth.uid() is enforced by RLS.
  //    The optional source stamp (source_type/source_id, migration
  //    20260706210000 — DRAFT, owner-gated apply) rides the same INSERT
  //    policy; normalizeConversationSourceHint is default-closed (off-set
  //    type / non-uuid id → no stamp, never a bad row).
  //    The stamp is a provenance claim, so it is honoured only with an authority.
  const sourceHint = isContactAuthority(authority)
    ? normalizeConversationSourceHint(input.sourceHint)
    : null;
  let insertConv = await asAny(supabase)
    .from("conversations")
    .insert(
      sourceHint
        ? {
            subject,
            kind,
            created_by: user.id,
            source_type: sourceHint.type,
            source_id: sourceHint.id,
          }
        : { subject, kind, created_by: user.id },
    )
    .select("id")
    .single();
  // Honest degradation: the migration may be merged but NOT applied in
  // production yet — the columns are then absent (42703 = undefined column).
  // Fall back to the current no-source insert instead of breaking
  // conversation creation; the thread simply stays unstamped (NULL), which
  // is exactly the pre-migration behaviour.
  if (
    sourceHint &&
    (insertConv.error?.code === "42703" ||
      /source_type|source_id/.test(insertConv.error?.message ?? ""))
  ) {
    insertConv = await asAny(supabase)
      .from("conversations")
      .insert({ subject, kind, created_by: user.id })
      .select("id")
      .single();
  }
  if (insertConv.error || !insertConv.data?.id) {
    console.error("[communication] create conversation failed:", insertConv.error?.message);
    return {
      ok: false,
      code: "insert_failed",
      message: "Pokalbio sukurti nepavyko. Bandykite dar kartą.",
    };
  }
  const conversationId = insertConv.data.id as string;

  // 2) Auto-add the creator as a participant. RLS allows because they're
  //    the conversation's `created_by`.
  //    The creator adds THEMSELVES under their own RLS (the only row an end-user
  //    session may write); every OTHER participant is added by the server, after
  //    the authority check above (20261006100100).
  const creatorRow = { conversation_id: conversationId, profile_id: user.id, added_by: user.id };
  let insertPart = await asAny(supabase).from("conversation_participants").insert([creatorRow]);
  if (!insertPart.error && requestedParticipants.length > 0) {
    insertPart = await asAny(createAdminClient())
      .from("conversation_participants")
      .insert(
        requestedParticipants.map((id) => ({
          conversation_id: conversationId,
          profile_id: id,
          added_by: user.id,
        })),
      );
  }
  if (insertPart.error) {
    console.error("[communication] add participants failed:", insertPart.error?.message);
    // Best-effort: leave the conversation row in place. The creator can
    // still see it (via created_by RLS) and add participants by message.
    return {
      ok: false,
      code: "insert_failed",
      message: "Pokalbio dalyvių pridėti nepavyko. Bandykite dar kartą.",
    };
  }

  return { ok: true, data: { id: conversationId } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Map a participant RPC's raised reason to the tagged result. */
function participantRpcFailure(error: { code?: string; message?: string } | null): {
  ok: false;
  code: CommunicationErrorCode;
  message: string;
} {
  const msg = error?.message ?? "";
  if (/not_authorized/.test(msg)) {
    return { ok: false, code: "not_authorized", message: "Dalyvius keisti gali tik pokalbio kūrėjas arba administratorius." };
  }
  if (/participant_cap/.test(msg)) {
    return { ok: false, code: "participant_cap", message: `Per daug dalyvių (daugiausia ${MAX_PARTICIPANTS}).` };
  }
  if (/conversation_not_found/.test(msg)) {
    return { ok: false, code: "conversation_not_found", message: "Pokalbis nerastas." };
  }
  if (/participant_not_found|invalid_input|cannot_revoke_creator/.test(msg)) {
    return { ok: false, code: "invalid_input", message: "Netinkamas dalyvis." };
  }
  // The function is absent (migration not applied yet): an honest state.
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return { ok: false, code: "rpc_unavailable", message: "Dalyvių keitimas dar neįjungtas šioje aplinkoje." };
  }
  return { ok: false, code: "update_failed", message: "Dalyvių pakeisti nepavyko. Bandykite dar kartą." };
}

/**
 * Add people to an EXISTING thread (owner approval 2026-11-30). The same rules
 * as `createConversationCore`, for a thread that already has a history:
 *   - each person needs their OWN ContactAuthority — proof the §8.1 contact
 *     gate held for the caller and that person (minted only by the gate
 *     module, see ./direct-conversation-core.ts); default-closed, checked
 *     before any read or write;
 *   - only the thread's creator or a platform admin; the same cap (creator +
 *     20 live people);
 *   - the write is the server's: `add_conversation_participant_v1`
 *     (20261130080000, service_role only), which re-checks creator-or-admin
 *     and the cap in SQL, re-activates a removed person, and writes the
 *     audit row. The new person reads only what is written from the moment
 *     they are added (visible_from); earlier messages and files stay closed.
 */
export async function addConversationParticipantsCore(
  caller: CommunicationCaller,
  input: {
    conversationId: string;
    participantProfileIds: readonly string[];
    /** The caller's real admin signal (deriveIsAdmin), resolved server-side. */
    callerIsAdmin: boolean;
  },
  authorities: ReadonlyMap<string, ContactAuthority>,
): Promise<CommunicationResult<{ added: string[]; readded: string[]; already: string[] }>> {
  const ids = [...new Set((input.participantProfileIds ?? []).filter((id) => UUID.test(id ?? "")))].filter(
    (id) => id !== caller.userId,
  );
  if (!UUID.test(input.conversationId ?? "") || ids.length === 0) {
    return { ok: false, code: "invalid_input", message: "Netinkamas dalyvis." };
  }
  if (ids.length > MAX_PARTICIPANTS) {
    return { ok: false, code: "participant_cap", message: `Per daug dalyvių (daugiausia ${MAX_PARTICIPANTS}).` };
  }
  // §8.1 AUTHORITY GATE — one proof per person, before ANY read or write.
  if (!ids.every((id) => isContactAuthority(authorities.get(id)))) {
    return {
      ok: false,
      code: "no_permission",
      message: "Nėra ryšio, leidžiančio pridėti šį asmenį.",
    };
  }

  const conv = await asAny(caller.supabase)
    .from("conversations")
    .select("id, created_by")
    .eq("id", input.conversationId)
    .maybeSingle();
  if (conv.error || !conv.data) {
    return { ok: false, code: "conversation_not_found", message: "Pokalbis nerastas." };
  }
  if (conv.data.created_by !== caller.userId && !input.callerIsAdmin) {
    return participantRpcFailure({ message: "not_authorized" });
  }

  const live = await asAny(caller.supabase)
    .from("conversation_participants")
    .select("profile_id")
    .eq("conversation_id", input.conversationId)
    .is("revoked_at", null);
  if (live.error) {
    return { ok: false, code: "update_failed", message: "Dalyvių patikrinti nepavyko. Bandykite dar kartą." };
  }
  const liveIds = new Set(((live.data ?? []) as { profile_id: string }[]).map((r) => r.profile_id));
  const newcomers = ids.filter((id) => !liveIds.has(id));
  if (liveIds.size + newcomers.length > MAX_PARTICIPANTS + 1) {
    return participantRpcFailure({ message: "participant_cap" });
  }

  const added: string[] = [];
  const readded: string[] = [];
  const already: string[] = [];
  for (const id of ids) {
    const { data, error } = await asAny(createAdminClient()).rpc("add_conversation_participant_v1", {
      p_actor: caller.userId,
      p_conversation_id: input.conversationId,
      p_profile_id: id,
    });
    if (error) {
      console.error("[communication] add participant failed:", error.code ?? "unknown");
      return participantRpcFailure(error);
    }
    if (data === "readded") readded.push(id);
    else if (data === "already_participant") already.push(id);
    else added.push(id);
  }
  return { ok: true, data: { added, readded, already } };
}

/**
 * Remove a person from a thread: the existing `revoke_conversation_participant`
 * RPC (20260612170000) under the CALLER's own session — creator or admin only,
 * an UPDATE (never a delete), audited. The removed person loses the thread,
 * its messages and files at once; the history stays. After the database
 * accepted the removal, the storage CDN copies of the thread's files are
 * purged (`attachment-cdn-purge.ts`), so a direct Storage call by the removed
 * person stops being served from the edge; repeating the removal retries it.
 */
export async function removeConversationParticipantCore(
  caller: CommunicationCaller,
  input: { conversationId: string; profileId: string },
): Promise<CommunicationResult<{ status: "ok" | "already_revoked" }>> {
  if (!UUID.test(input.conversationId ?? "") || !UUID.test(input.profileId ?? "")) {
    return { ok: false, code: "invalid_input", message: "Netinkamas dalyvis." };
  }
  const { data, error } = await asAny(caller.supabase).rpc("revoke_conversation_participant", {
    p_conversation_id: input.conversationId,
    p_profile_id: input.profileId,
  });
  if (error) {
    console.error("[communication] remove participant failed:", error.code ?? "unknown");
    return participantRpcFailure(error);
  }
  const answer = { ok: true as const, data: { status: data === "already_revoked" ? ("already_revoked" as const) : ("ok" as const) } };
  // The grant is already gone. The thread's file paths are read with the
  // CALLER's session: the service role has no grant on the attachments table,
  // so a service-client read is refused (42501) and nothing would be purged.
  // The caller (the creator or a platform admin; the database allows no one
  // else) still reads every file after the revoke. The read never throws.
  const read = await readConversationAttachmentPaths(caller.supabase, input.conversationId);
  if (!read) {
    console.error("[communication] attachment CDN purge error: paths not read");
    return answer;
  }
  // The purge (service key, Storage only) runs in the background so the
  // removal answers at once; its outcome is logged (counts only), never fatal.
  void Promise.resolve()
    .then(() => purgeConversationAttachmentCdn(input.conversationId, read))
    .then((r) => {
      if (r.status === "partial" || r.status === "error") {
        console.error(`[communication] attachment CDN purge ${r.status}: purged ${r.purged}, failed ${r.failed}`);
      }
    })
    .catch(() => {
      console.error("[communication] attachment CDN purge failed to start");
    });
  return answer;
}

/**
 * The people a new message may alert: participants whose grant is still
 * live. A revoked participant (`revoked_at` set) can no longer open the
 * thread under RLS (`is_conversation_participant`), so a bell row, e-mail or
 * push to them would leak that the thread is still active and link to a page
 * they cannot read. Co-participants CAN see revoked rows
 * (`conversation_participants_select`), which is why the filter lives here.
 * Pure.
 */
export function activeParticipantIds(
  rows: readonly { profile_id?: string | null; revoked_at?: string | null }[],
): string[] {
  return rows
    .filter((r) => r.revoked_at == null)
    .map((r) => r.profile_id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** Is this person still a live participant of the thread, as the sender's
 *  session sees it right now? False when it cannot be read. */
export async function isLiveParticipant(
  supabase: SupabaseClient,
  conversationId: string,
  profileId: string,
): Promise<boolean> {
  try {
    const { data, error } = await asAny(supabase)
      .from("conversation_participants")
      .select("profile_id")
      .eq("conversation_id", conversationId)
      .eq("profile_id", profileId)
      .is("revoked_at", null)
      .maybeSingle();
    return !error && !!data;
  } catch {
    return false;
  }
}

/**
 * Read the thread's participants under the SENDER's own session
 * (`conversation_participants_select` admits co-participants; service_role
 * holds no grant here) and hand the still-live ones to the durable emitter.
 * Best-effort by design: any failure is a console line, never an error to
 * the sender.
 */
async function notifyOtherParticipants(
  supabase: SupabaseClient,
  authorId: string,
  conversationId: string,
): Promise<void> {
  try {
    const { data, error } = await asAny(supabase)
      .from("conversation_participants")
      .select("profile_id, revoked_at")
      .eq("conversation_id", conversationId)
      .is("revoked_at", null);
    if (error) {
      console.warn("[communication] notify: participants unreadable:", error.code ?? "unknown");
      return;
    }
    const participantProfileIds = activeParticipantIds(
      (data ?? []) as { profile_id?: string | null; revoked_at?: string | null }[],
    );
    await emitMessageReceivedNotifications({
      conversationId,
      authorProfileId: authorId,
      participantProfileIds,
      // Asked again right before each channel: a removal that lands between
      // the read above and a delivery stops the remaining channels. Under the
      // sender's session, so a sender who was removed meanwhile sees no live
      // row and alerts nobody. Unreadable = not eligible (fail closed).
      isStillParticipant: (profileId) =>
        isLiveParticipant(supabase, conversationId, profileId),
    });
  } catch {
    console.warn("[communication] notify: emit threw");
  }
}

export async function sendMessageCore(
  caller: CommunicationCaller,
  input: {
  conversationId: string;
  body: string;
  locale: string;
  /** The language the author says they WROTE in, when it differs from the UI
   *  locale (a Georgian worker reading the product in Russian still writes
   *  Georgian). Must be a communication locale; anything else falls back to
   *  the UI-locale rule below. Never a guessed code. */
  originalLanguage?: string | null;
  /** What to store when no language was declared. `ui_locale` (the web
   *  composer, which shows the author the language it will stamp) keeps the
   *  UI-locale rule below; `unknown` (an assistant door, whose locale is only
   *  the request's UI hint) stores NULL. Default `ui_locale`. */
  languageFallback?: "ui_locale" | "unknown";
  /** Already-uploaded attachment descriptors (blobs live in the private
   *  bucket under `<conversationId>/<uid>/…`). Registered via the
   *  SECURITY DEFINER RPC after the message insert. */
  attachments?: ConversationAttachmentInput[];
  /** The brigade / organization offer this message is about (B2B thread opened
   *  from an offer). ADVISORY from the client: the database guard
   *  (20261012180000) accepts it only when the author is a party of the offer
   *  and the other side is in this thread; a refused label sends the message
   *  without it, never drops the message. */
  teamOfferId?: string | null;
}): Promise<CommunicationResult<{ id: string; attachmentsFailed: number }>> {
  const supabase = caller.supabase;
  const user = { id: caller.userId };
  const body = (input.body ?? "").trim();
  const attachments = input.attachments ?? [];
  // Text OR at least one attachment — attachment-only messages are a real
  // product case (work photos). The DB CHECK allows '' after 20260712130000.
  if (body.length < BODY_MIN && attachments.length === 0) {
    return {
      ok: false,
      code: "invalid_input",
      message: "Žinutė tuščia — įveskite tekstą arba pridėkite priedą.",
    };
  }
  if (body.length > BODY_MAX) {
    return {
      ok: false,
      code: "invalid_input",
      message: `Žinutė per ilga (riba — ${BODY_MAX} simbolių).`,
    };
  }
  const attachmentError = validateConversationAttachments(attachments, {
    conversationId: input.conversationId,
    uploaderId: user.id,
  });
  if (attachmentError) {
    return {
      ok: false,
      code: "invalid_input",
      message:
        attachmentError === "too_many"
          ? "Per daug priedų — daugiausia 5 vienoje žinutėje."
          : attachmentError === "too_large"
            ? "Priedas per didelis (iki 10 MB)."
            : "Priedo pridėti nepavyko — nepalaikomas failas.",
    };
  }

  // §8.2 abuse cap — enforced BEFORE the insert. Windowed count of the
  // caller's OWN authored messages across all conversations. Default-closed:
  // an unreadable count refuses the send instead of bypassing the cap.
  const recentMessages = await countRecentOwnRows(
    supabase,
    "conversation_messages",
    "author_id",
    user.id,
    MESSAGE_RATE_CAP,
  );
  const messageCapDecision = evaluateRateCap(recentMessages, MESSAGE_RATE_CAP);
  if (messageCapDecision === "rate_limited") {
    return {
      ok: false,
      code: "rate_limited",
      message: `Saugumo riba: per valandą galima išsiųsti iki ${MESSAGE_RATE_CAP.max} žinučių. Palaukite ir bandykite vėliau.`,
    };
  }
  if (messageCapDecision !== "allowed") {
    return {
      ok: false,
      code: "rate_check_unavailable",
      message: "Saugumo patikros atlikti nepavyko, todėl žinutė neišsiųsta. Bandykite dar kartą.",
    };
  }

  // Table is `conversation_messages`, NOT `messages` — see migration
  // 0021's header for the naming rationale (legacy `public.messages`
  // chain pre-existed in prod and is left untouched).
  //
  // §2.3: stamp the author's language (their UI locale) so viewers can get
  // translation-on-read later. The column ships as a DRAFT migration
  // (20260610190000) — until the owner applies it, the insert degrades to
  // the legacy shape (42703 = undefined column) instead of failing sends.
  // The accepted set is the canonical COMMUNICATION-language set
  // (lib/i18n/config `communicationLocales`) — the UI `locales` PLUS languages a
  // message may be authored in without a full UI route (owner RED-1 2026-09-17:
  // UI_LANGUAGE != COMMUNICATION_LANGUAGE). It is exactly what the
  // original_language CHECK admits (guarded by
  // lib/guards/message-language-set.test.ts). Deriving it here — never a second
  // hardcoded list — means widening the communication set widens what messaging
  // preserves, with no hidden drift. An unknown locale stamps NULL (honest
  // "language unknown"), never a guessed code.
  const declared =
    typeof input.originalLanguage === "string" ? input.originalLanguage.trim().toLowerCase() : "";
  const originalLanguage = (communicationLocales as readonly string[]).includes(declared)
    ? declared
    : input.languageFallback !== "unknown" &&
        (communicationLocales as readonly string[]).includes(input.locale)
      ? input.locale
      : null;
  const teamOfferId = typeof input.teamOfferId === "string" && TEAM_OFFER_UUID.test(input.teamOfferId) ? input.teamOfferId : null;
  let result = await asAny(supabase)
    .from("conversation_messages")
    .insert({
      conversation_id: input.conversationId,
      author_id: user.id,
      body,
      original_language: originalLanguage,
      ...(teamOfferId ? { team_offer_id: teamOfferId } : {}),
    })
    .select("id")
    .single();
  // The offer label is refused by the database guard (not a party / the offer
  // is not between this thread's sides): the MESSAGE still goes out, unlabelled.
  if (teamOfferId && /team_offer_label_refused/.test(result.error?.message ?? "")) {
    result = await asAny(supabase)
      .from("conversation_messages")
      .insert({
        conversation_id: input.conversationId,
        author_id: user.id,
        body,
        original_language: originalLanguage,
      })
      .select("id")
      .single();
  }
  if (result.error?.code === "42703" || /original_language/.test(result.error?.message ?? "")) {
    result = await asAny(supabase)
      .from("conversation_messages")
      .insert({
        conversation_id: input.conversationId,
        author_id: user.id,
        body,
      })
      .select("id")
      .single();
  }
  if (result.error || !result.data?.id) {
    console.error("[communication] send message failed:", result.error?.message);
    // RLS denial surfaces as a 42501 / "row level security" message —
    // map to a precise LT string so the UI doesn't show a generic blob.
    const msg = result.error?.message ?? "";
    if (/row level security|policy/i.test(msg)) {
      return {
        ok: false,
        code: "not_a_participant",
        message: "Negalima rašyti šiame pokalbyje — neturite prieigos.",
      };
    }
    // Attachment-only send against a DB where the body CHECK still requires
    // text (draft migration 20260712130000 not applied yet) — honest state,
    // with a working fallback the user can act on immediately.
    if (body.length === 0 && /body_check|check constraint/i.test(msg)) {
      return {
        ok: false,
        code: "rpc_unavailable",
        message:
          "Priedų siuntimas dar neįjungtas šioje aplinkoje — įrašykite ir tekstą.",
      };
    }
    return {
      ok: false,
      code: "insert_failed",
      message: "Žinutės išsiųsti nepavyko. Bandykite dar kartą.",
    };
  }

  // Register the pre-uploaded attachments against the new message via the
  // SECURITY DEFINER RPC (validates author/participant/path/MIME/size and
  // the 5-per-message cap inside Postgres). A failed registration never
  // un-sends the message — the count is reported honestly so the composer
  // can tell the user which part worked.
  let attachmentsFailed = 0;
  for (const a of attachments) {
    const { error: regError } = await asAny(supabase).rpc(
      "register_conversation_message_attachment",
      {
        p_attachment_id: a.id,
        p_message_id: result.data.id,
        p_file_name: a.fileName,
        p_mime_type: a.mimeType,
        p_file_size: a.sizeBytes,
        p_storage_path: a.storagePath,
      },
    );
    if (regError) {
      attachmentsFailed += 1;
      console.error(
        "[communication] attachment register failed:",
        regError.code ?? "unknown",
      );
    }
  }

  // EMPLOYER FUNNEL CLOSURE (owner §23 canonical chain, 2026-09-22): ONE
  // message row was inserted (the insert above returned its id). Entity ids
  // only — the conversation id is an opaque uuid; the body, the attachments
  // and the author never reach the event. Fire-and-forget through the shared
  // server emitter: telemetry can never un-send or fail a message.
  emitServerFunnelEvent(FUNNEL_EVENTS.conversationMessageSent, {
    source: "communication",
    route: "/dashboard/communication",
    metadata: {
      surface: "communication",
      ref_type: "conversation",
      ref_id: input.conversationId,
      success: true,
    },
  });

  // The thread's last activity (conversations.updated_at) is moved by the
  // database on every message insert (20261020171000). The client-side update
  // that stood here always failed: `authenticated` holds no UPDATE on
  // conversations, so every thread list sorted by creation time.

  // DURABLE NOTIFICATION (message_received): the message is persisted, so tell
  // the OTHER participants - coalesced per thread per window, never the
  // author. AWAITED (a detached write is killable on the serverless runtime)
  // and never throwing, so it can neither fail nor un-send the message.
  await notifyOtherParticipants(supabase, user.id, input.conversationId);

  return { ok: true, data: { id: result.data.id as string, attachmentsFailed } };
}

/**
 * The same "new message" notification for a message written through another
 * canonical door: the work-instruction RPCs and the worker's clarification
 * reply (MSG-3). One emitter for every message insert; never a second one.
 */
export async function notifyNewMessageRecipients(
  supabase: SupabaseClient,
  authorId: string,
  conversationId: string,
): Promise<void> {
  await notifyOtherParticipants(supabase, authorId, conversationId);
}
