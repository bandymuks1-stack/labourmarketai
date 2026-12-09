import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/event-emitters", () => ({ emitMessageReceivedNotifications: vi.fn() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));
const purgeCalls: string[] = [];
const purgedPaths: string[][] = [];
let purgeThrows = false;
// The path read is the real one (it must run on the caller's client); only the
// service-key purge is replaced.
vi.mock("@/lib/communication/attachment-cdn-purge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./attachment-cdn-purge")>()),
  purgeConversationAttachmentCdn: async (conversationId: string, read: { paths: string[] }) => {
    purgeCalls.push(conversationId);
    purgedPaths.push(read.paths);
    if (purgeThrows) throw new Error("service env missing");
    return { status: "ok", purged: 1, failed: 0 };
  },
}));

type Call = { client: "user" | "admin"; fn: string; args: Record<string, unknown> };
const calls: Call[] = [];
let adminReply: (args: Record<string, unknown>) => { data: unknown; error: { code?: string; message?: string } | null };
let userRpcReply: { data: unknown; error: { code?: string; message?: string } | null };
let conversationRow: { id: string; created_by: string } | null;
let liveRows: { profile_id: string }[];
let threadRows: { profile_id: string }[];
let attachmentRows: { storage_path: string }[];
let attachmentReadError: { code: string } | null;
const userTables: string[] = [];

/** The caller's own RLS-scoped client: reads the thread + live rows, calls the revoke RPC. */
function userClient() {
  const chain = (table: string) => {
    const self: Record<string, unknown> = {
      select: () => self,
      eq: () => self,
      is: () => Promise.resolve({ data: table === "conversation_participants" ? liveRows : [], error: null }),
      maybeSingle: async () => ({ data: table === "conversations" ? conversationRow : null, error: null }),
      single: async () => ({ data: null, error: null }),
      in: () => Promise.resolve({ data: table === "conversation_participants" ? threadRows : [], error: null }),
      neq: () => self,
      order: () => self,
      limit: () => self,
      range: () => ({
        abortSignal: async () =>
          table === "conversation_message_attachments"
            ? { data: attachmentReadError ? null : attachmentRows, error: attachmentReadError }
            : { data: [], error: null },
      }),
      // A plain `await` of the chain: nothing found (default-closed facts).
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    };
    return self;
  };
  return {
    from: (table: string) => {
      userTables.push(table);
      return chain(table);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ client: "user", fn, args });
      return userRpcReply;
    },
  };
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ client: "admin", fn, args });
      return adminReply(args);
    },
  }),
}));

import {
  addConversationParticipantsCore,
  removeConversationParticipantCore,
  type CommunicationCaller,
} from "./communication-core";
import { issueContactAuthority, type ContactAuthority } from "./contact-authority";
import { addConversationParticipantsWithContactGate } from "./direct-conversation-core";

const ME = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const CONV = "c0000000-0000-4000-8000-000000000001";
const caller = (): CommunicationCaller => ({ supabase: userClient() as never, userId: ME });
const granted = (...ids: string[]) =>
  new Map<string, ContactAuthority>(ids.map((id) => [id, issueContactAuthority("allowed_team")!]));

beforeEach(() => {
  calls.length = 0;
  purgeCalls.length = 0;
  purgedPaths.length = 0;
  purgeThrows = false;
  attachmentRows = [{ storage_path: `${CONV}/m/a1/file.pdf` }];
  attachmentReadError = null;
  userTables.length = 0;
  adminReply = () => ({ data: "added", error: null });
  userRpcReply = { data: "ok", error: null };
  conversationRow = { id: CONV, created_by: ME };
  liveRows = [{ profile_id: ME }];
  threadRows = [];
});

describe("addConversationParticipantsCore — the contact gate, per person", () => {
  it("NEGATIVE: a person without an authority is refused before any read or write", async () => {
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B, C], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "no_permission" });
    expect(calls).toEqual([]);
  });

  it("ADVERSARIAL: a forged look-alike authority is not proof", async () => {
    const forged = new Map([[B, { permission: "allowed_engagement" } as never]]);
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      forged,
    );
    expect(r).toMatchObject({ ok: false, code: "no_permission" });
    expect(calls).toEqual([]);
  });

  it("a no_permission gate result mints nothing", () => {
    expect(issueContactAuthority("no_permission")).toBeNull();
  });
});

describe("addConversationParticipantsCore — who may manage", () => {
  it("the creator adds; the server writes through the service-only RPC with the caller as actor", async () => {
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toEqual({ ok: true, data: { added: [B], readded: [], already: [] } });
    expect(calls).toEqual([
      { client: "admin", fn: "add_conversation_participant_v1", args: { p_actor: ME, p_conversation_id: CONV, p_profile_id: B } },
    ]);
  });

  it("NEGATIVE: someone who neither created the thread nor is an admin is refused, nothing written", async () => {
    conversationRow = { id: CONV, created_by: C };
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
    expect(calls).toEqual([]);
  });

  it("a platform admin who did not create the thread may add", async () => {
    conversationRow = { id: CONV, created_by: C };
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: true },
      granted(B),
    );
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.fn)).toEqual(["add_conversation_participant_v1"]);
  });

  it("the database's own refusal is reported, not swallowed", async () => {
    adminReply = () => ({ data: null, error: { code: "P0001", message: "not_authorized" } });
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: true },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
  });

  it("an unreadable thread is not found (RLS hides it)", async () => {
    conversationRow = null;
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "conversation_not_found" });
    expect(calls).toEqual([]);
  });
});

describe("addConversationParticipantsCore — cap, re-add, input", () => {
  it("the creation cap holds for later adds too (creator + 20 live people)", async () => {
    liveRows = [{ profile_id: ME }, ...Array.from({ length: 20 }, (_, i) => ({ profile_id: `p${i}` }))];
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "participant_cap" });
    expect(calls).toEqual([]);
  });

  it("the database cap is reported as the cap", async () => {
    adminReply = () => ({ data: null, error: { message: "participant_cap" } });
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "participant_cap" });
  });

  it("re-adding a removed person and adding a live one are told apart", async () => {
    adminReply = (a) => ({ data: a.p_profile_id === B ? "readded" : "already_participant", error: null });
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B, C], callerIsAdmin: false },
      granted(B, C),
    );
    expect(r).toEqual({ ok: true, data: { added: [], readded: [B], already: [C] } });
  });

  it("the caller is never added through it, and junk ids are dropped", async () => {
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [ME, "not-a-uuid"], callerIsAdmin: false },
      granted(ME),
    );
    expect(r).toMatchObject({ ok: false, code: "invalid_input" });
    expect(calls).toEqual([]);
  });

  it("the migration not applied yet is an honest state", async () => {
    adminReply = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const r = await addConversationParticipantsCore(
      caller(),
      { conversationId: CONV, participantProfileIds: [B], callerIsAdmin: false },
      granted(B),
    );
    expect(r).toMatchObject({ ok: false, code: "rpc_unavailable" });
  });
});

describe("removeConversationParticipantCore — the existing revoke RPC, the caller's own session", () => {
  it("calls revoke_conversation_participant with the caller's client, never the service client", async () => {
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(r).toEqual({ ok: true, data: { status: "ok" } });
    expect(calls).toEqual([
      { client: "user", fn: "revoke_conversation_participant", args: { p_conversation_id: CONV, p_profile_id: B } },
    ]);
  });

  it("after the database accepted the removal, the thread's storage CDN copies are purged", async () => {
    await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(purgeCalls).toEqual([CONV]);
    expect(purgedPaths).toEqual([[`${CONV}/m/a1/file.pdf`]]);
  });

  it("REGRESSION 2026-12-01: the paths are read with the caller's session, never the service client", async () => {
    // The service role has no grant on conversation_message_attachments; in
    // production the service-client read got 42501 and nothing was purged. The
    // admin mock here has no `.from`, so a service-client read would throw.
    await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(userTables).toContain("conversation_message_attachments");
    expect(purgedPaths).toEqual([[`${CONV}/m/a1/file.pdf`]]);
  });

  it("a failed path read never fails the removal; nothing is purged and the failure is logged", async () => {
    attachmentReadError = { code: "42501" };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(r).toEqual({ ok: true, data: { status: "ok" } });
    expect(purgeCalls).toEqual([]);
    expect(err.mock.calls.flat().join(" ")).toContain("paths not read");
  });

  it("repeating a removal (already_revoked) purges again, so the purge can be retried", async () => {
    userRpcReply = { data: "already_revoked", error: null };
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(r).toEqual({ ok: true, data: { status: "already_revoked" } });
    expect(purgeCalls).toEqual([CONV]);
  });

  it("a purge that cannot start never fails the removal (the grant is already gone)", async () => {
    purgeThrows = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(r).toEqual({ ok: true, data: { status: "ok" } });
  });

  it("a non-creator is refused by the database and the refusal is reported", async () => {
    userRpcReply = { data: null, error: { message: "not_authorized" } };
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: B });
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
    expect(purgeCalls, "a refused removal purges nothing").toEqual([]);
  });

  it("the creator cannot be removed", async () => {
    userRpcReply = { data: null, error: { message: "cannot_revoke_creator" } };
    const r = await removeConversationParticipantCore(caller(), { conversationId: CONV, profileId: ME });
    expect(r).toMatchObject({ ok: false, code: "invalid_input" });
  });
});

describe("20261130080000 — what a newly added person may read (static)", () => {
  const sql = readFileSync(
    join(__dirname, "..", "..", "..", "..", "supabase", "migrations", "20261130080000_conversation_participant_add_and_visible_from_v1.sql"),
    "utf8",
  ).replace(/--[^\n]*/g, "");

  it("existing participants keep the whole history; new rows start now()", () => {
    expect(sql).toMatch(/add column if not exists visible_from timestamptz not null default '-infinity'/);
    expect(sql).toMatch(/alter column visible_from set default clock_timestamp\(\)/);
    // the grant's wall-clock moment, never the transaction start (Codex P2 on #3878)
    expect(sql).toMatch(/new\.visible_from := clock_timestamp\(\);/);
    expect(sql).not.toMatch(/new\.visible_from := now\(\)/);
    // a thread created in this very transaction has no earlier history
    expect(sql).toMatch(/c\.created_at = now\(\)[\s\S]*new\.visible_from := '-infinity'/);
    expect(sql).toMatch(/before insert on public\.conversation_participants[\s\S]*conversation_participant_visible_from_v1/);
    expect(sql).not.toMatch(/update public\.conversation_participants\s+set visible_from\s*=\s*'-infinity'/);
  });

  it("messages, attachment rows and stored files are read only from visible_from on", () => {
    expect(sql).toMatch(/cp\.visible_from <= p_created_at/);
    expect(sql).toMatch(
      /alter policy conversation_messages_select[\s\S]*can_read_conversation_message\(conversation_id, created_at\)/,
    );
    expect(sql).toMatch(/alter policy conversation_message_attachments_select[\s\S]*can_read_conversation_message_id\(message_id\)/);
    expect(sql).toMatch(/alter policy "conversation-attachments participant select"[\s\S]*can_read_conversation_attachment_path\(name\)/);
  });

  it("the add RPC is the server's only: service_role, never an end-user session", () => {
    expect(sql).toMatch(
      /revoke all on function public\.add_conversation_participant_v1\(uuid, uuid, uuid\) from public, anon, authenticated;/,
    );
    expect(sql).toMatch(/grant execute on function public\.add_conversation_participant_v1\(uuid, uuid, uuid\) to service_role;/);
    expect(sql).not.toMatch(/add_conversation_participant_v1\([^)]*\) to authenticated/);
  });

  it("creator-or-admin, the cap and the audit row are enforced in SQL too", () => {
    expect(sql).toMatch(/if v_creator <> p_actor and not v_is_admin then\s+raise exception 'not_authorized'/);
    expect(sql).toMatch(/if v_live >= 21 then\s+raise exception 'participant_cap'/);
    expect(sql).toMatch(/insert into public\.audit_logs \(actor_id, action, entity, entity_id, payload\)/);
    expect(sql).toMatch(/'conversation_participant_readded'/);
    // only a real group changes the kind: re-adding a 1:1 counterpart keeps it direct (Codex P2 on #3878)
    // any third person ever (live or removed) makes it a team thread (Codex P1 on #3878)
    expect(sql).toMatch(/if v_kind = 'direct'\s+and \(select count\(\*\) from public\.conversation_participants\s+where conversation_id = p_conversation_id\) > 2 then/);
    expect(sql).toMatch(/visible_from = clock_timestamp\(\)/);
    expect(sql).not.toMatch(/visible_from = now\(\)/);
  });

  it("a message's time is the insert's wall clock, the same clock as visible_from (Codex P2 on #3878)", () => {
    expect(sql).toMatch(/create or replace function public\.conversation_message_server_time_v1\(\)[\s\S]*new\.created_at := clock_timestamp\(\);/);
    expect(sql).not.toMatch(/new\.created_at := now\(\)/);
    expect(sql).toMatch(/alter table public\.conversation_messages\s+alter column created_at set default clock_timestamp\(\);/);
  });

  it("ships its rollback", () => {
    const down = readFileSync(
      join(__dirname, "..", "..", "..", "..", "supabase", "rollbacks", "20261130080000_conversation_participant_add_and_visible_from_v1.down.sql"),
      "utf8",
    );
    expect(down).toMatch(/drop function if exists public\.add_conversation_participant_v1/);
    expect(down).toMatch(/alter policy conversation_messages_select/);
    expect(down).toMatch(/new\.created_at := now\(\);/);
    expect(down).toMatch(/alter column created_at set default now\(\);/);
  });
});

describe("addConversationParticipantsWithContactGate — re-adding a removed person (Codex P2 on #3878)", () => {
  it("a former participant of THIS thread (row kept) can be added again: they share the conversation", async () => {
    threadRows = [{ profile_id: B }];
    adminReply = () => ({ data: "readded", error: null });
    const r = await addConversationParticipantsWithContactGate(caller(), { conversationId: CONV, participantProfileIds: [B] });
    expect(r).toEqual({ ok: true, data: { added: [], readded: [B], already: [] } });
    expect(calls.map((c) => c.fn)).toEqual(["add_conversation_participant_v1"]);
  });

  it("NEGATIVE: someone with no row in the thread and no relationship is refused, nothing written", async () => {
    threadRows = [];
    const r = await addConversationParticipantsWithContactGate(caller(), { conversationId: CONV, participantProfileIds: [C] });
    expect(r).toMatchObject({ ok: false, code: "no_permission" });
    expect(calls).toEqual([]);
  });

  it("NEGATIVE: a former participant does not open the door for a stranger in the same request", async () => {
    threadRows = [{ profile_id: B }];
    const r = await addConversationParticipantsWithContactGate(caller(), { conversationId: CONV, participantProfileIds: [B, C] });
    expect(r).toMatchObject({ ok: false, code: "no_permission" });
    expect(calls).toEqual([]);
  });

  it("the creator check still applies to a re-add", async () => {
    threadRows = [{ profile_id: B }];
    conversationRow = { id: CONV, created_by: C };
    const r = await addConversationParticipantsWithContactGate(caller(), { conversationId: CONV, participantProfileIds: [B] });
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
    expect(calls).toEqual([]);
  });
});
