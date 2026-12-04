import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ORGANIZATION EXPIRY BELL — RECIPIENTS AND RENEWALS, end to end over a fake
 * admin client. The bell reaches only someone who can OPEN the entry in the
 * app: an ACTIVE membership whose role opens the register (not `member`) AND
 * read access under the entry's read rule (can_read_org_document_v1). A
 * responsible person without a membership reads under RLS but has no
 * workspace to open it in, so gets no bell. Access is re-checked right before
 * the insert and once more after it (a reminder no longer eligible is
 * withdrawn by id). A legacy
 * (per-document key) reminder suppresses the new one only when the document
 * has not changed since — a renewal is reminded again.
 */

type Row = Record<string, unknown>;
type Result = { data: Row[] | null; error: { message: string } | null };
type Query = {
  table: string;
  eq: Record<string, unknown>;
  in: Record<string, unknown[]>;
  delete?: boolean;
};
type TableSpec = Result | ((q: Query) => Result);
let tables: Record<string, TableSpec> = {};
let queries: Query[] = [];

function applyFilters(rows: Row[], q: Query): Row[] {
  return rows.filter(
    (r) =>
      Object.entries(q.eq).every(([k, v]) => !(k in r) || r[k] === v) &&
      Object.entries(q.in).every(([k, vs]) => !(k in r) || vs.includes(r[k])),
  );
}

function fakeAdmin() {
  return {
    from(table: string) {
      const query: Query = { table, eq: {}, in: {} };
      queries.push(query);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "not", "limit", "order"]) q[m] = () => q;
      q.delete = () => ((query.delete = true), q);
      q.eq = (k: string, v: unknown) => ((query.eq[k] = v), q);
      q.in = (k: string, v: unknown[]) => ((query.in[k] = v), q);
      q.then = (resolve: (v: unknown) => unknown) => {
        const spec = tables[table] ?? { data: [], error: null };
        const result = typeof spec === "function" ? spec(query) : spec;
        return resolve(
          result.error ? result : { data: applyFilters(result.data ?? [], query), error: null },
        );
      };
      return q;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const emitted: {
  recipientProfileId: string;
  entityId: string;
  metadata?: Record<string, string>;
  dedupePeriod?: string;
  dedupeSalt?: string;
}[] = [];
vi.mock("./events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./events")>();
  return {
    ...actual,
    emitNotificationEventInBackground: (_admin: unknown, input: never) => {
      emitted.push(input);
    },
    // The org emitter awaits its inserts (it needs the row id to withdraw).
    emitNotificationEvent: async (_admin: unknown, input: never) => {
      emitted.push(input);
      return { kind: "written", id: `ev-${emitted.length}` };
    },
  };
});
vi.mock("./notification-preferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./notification-preferences")>();
  return {
    ...actual,
    readNotificationPreferencesFor: async () => ({ kind: "ok", rows: [] }),
  };
});

import {
  emitOrgDocumentExpiringNotifications,
  expiryRecheckAllowsInsert,
  FALLBACK_RECIPIENT_CAP,
  RECIPIENT_LOOKUP_CHUNK,
} from "./event-emitters";
import { notificationDedupeKey } from "./events";

const ORG = "org-1";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const CREATED = "2026-01-05T10:11:12.345678+00:00";

function doc(over: Row): Row {
  return {
    organization_id: ORG,
    status: "active",
    expires_on: inDays(10),
    responsible_profile_id: null,
    created_by: "p",
    updated_at: ago(500),
    created_at: CREATED,
    classification: "standard",
    ...over,
  };
}
function member(profile_id: string, role: string): Row {
  return { organization_id: ORG, status: "active", profile_id, role };
}

async function run() {
  emitOrgDocumentExpiringNotifications(ORG);
  // The emitter is detached; let its awaited reads settle.
  for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  emitted.length = 0;
  queries = [];
  tables = {};
});

describe("organization expiry bell", () => {
  it("a creator who has LEFT the organization (no responsible person) is not notified; the owners are", async () => {
    tables.org_documents = {
      data: [
        doc({ id: "d1", created_by: "former" }),
        doc({ id: "d2", created_by: "current" }),
      ],
      error: null,
    };
    tables.company_memberships = {
      data: [member("current", "manager"), member("boss", "owner")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => `${e.entityId}>${e.recipientProfileId}`)).toEqual([
      "d1>boss",
      "d2>current",
    ]);
    expect(emitted[0]?.dedupePeriod).toBe(inDays(10));
    expect(emitted[0]?.dedupeSalt).toBe(CREATED);
  });

  it("a creator demoted to member is not notified about a CLASSIFIED entry; the admin is", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", created_by: "demoted", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("demoted", "member"), member("admin", "admin")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["admin"]);
  });

  it("a responsible person who left the organization gets no bell (no workspace to open it in); the creator does", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "left", created_by: "owner", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = { data: [member("owner", "owner")], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["owner"]);
  });

  it("an active `member` (blocked by the register's role gate) gets no bell, even for a standard entry it may read", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "resp", created_by: "creator" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("resp", "member"), member("creator", "member"), member("boss", "owner")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss"]);
  });

  it("an eligible responsible person gets the reminder, not the creator", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "resp", created_by: "owner", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("resp", "manager"), member("owner", "owner")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["resp"]);
  });

  it("every membership read failing notifies nobody (fails closed)", async () => {
    tables.org_documents = {
      data: [
        doc({ id: "d1", responsible_profile_id: "resp" }),
        doc({ id: "d2", created_by: "creator" }),
      ],
      error: null,
    };
    tables.company_memberships = { data: null, error: { message: "boom" } };
    await run();
    // Every role unknown, owners unreadable: nobody can be shown to open it.
    expect(emitted).toEqual([]);
  });

  it("a renewal after a legacy reminder (both inside the new window) is reminded again", async () => {
    tables.org_documents = { data: [doc({ id: "d1", updated_at: ago(24) })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
  });

  it("an unchanged document already reminded under the legacy key is not reminded again", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted).toEqual([]);
  });
});

describe("access is re-checked at insert time", () => {
  it("a member removed between the register read and the insert is not reminded", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    // The snapshot (the first membership read) still sees the member; the
    // insert-time re-check finds no active membership.
    let reads = 0;
    tables.company_memberships = () =>
      ++reads === 1 ? { data: [member("m", "manager")], error: null } : { data: [], error: null };
    await run();
    expect(emitted).toEqual([]);
  });

  it("an entry renewed between the read and the insert is left to the next run", async () => {
    let docReads = 0;
    tables.org_documents = () => {
      docReads += 1;
      return {
        data: [doc({ id: "d1", expires_on: docReads === 1 ? inDays(10) : inDays(400) })],
        error: null,
      };
    };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    await run();
    expect(emitted).toEqual([]);
  });

  it("a classified entry, creator demoted, re-check unreadable (timeout): no reminder (fails closed)", async () => {
    tables.org_documents = (q) =>
      q.in.id
        ? { data: null, error: { message: "timeout" } }
        : { data: [doc({ id: "d1", created_by: "creator", classification: "classified" })], error: null };
    // The snapshot still saw the creator as an admin; the insert-time read fails.
    let reads = 0;
    tables.company_memberships = () =>
      ++reads === 1 ? { data: [member("creator", "admin")], error: null } : { data: null, error: { message: "timeout" } };
    await run();
    expect(emitted).toEqual([]);
  });

  it("only an eligible re-check lets the reminder through; unknown fails closed for everyone", () => {
    expect(expiryRecheckAllowsInsert("eligible")).toBe(true);
    expect(expiryRecheckAllowsInsert("unknown")).toBe(false);
    expect(expiryRecheckAllowsInsert("ineligible")).toBe(false);
  });

  it("TOCTOU: a reminder whose recipient lost access right after the insert is withdrawn by its id", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    // Snapshot and pre-insert re-check see the manager; the post-insert
    // re-check (third membership read) no longer does.
    let reads = 0;
    tables.company_memberships = () =>
      ++reads <= 2 ? { data: [member("m", "manager")], error: null } : { data: [], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["m"]);
    const deletes = queries.filter((q) => q.table === "notification_events" && q.delete);
    expect(deletes.map((q) => q.in.id)).toEqual([["ev-1"]]);
  });

  it("a reminder still eligible after the insert is kept (no withdrawal)", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    tables.company_memberships = { data: [member("m", "manager")], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["m"]);
    expect(queries.filter((q) => q.delete)).toEqual([]);
  });

  it("the owner/admin fallback reminder carries the organization, so its link names the workspace", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", created_by: "demoted", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("demoted", "member"), member("admin", "admin")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => [e.recipientProfileId, e.metadata])).toEqual([["admin", { organizationId: ORG }]]);
  });

  it("a reminder already stored under its period key is neither re-checked nor written", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [
        {
          recipient_profile_id: "p",
          dedupe_key: notificationDedupeKey("document_expiring", "d1", inDays(10), CREATED),
          created_at: ago(1),
        },
      ],
      error: null,
    };
    await run();
    expect(emitted).toEqual([]);
    // No insert-time read for an already stored reminder.
    expect(queries.filter((q) => q.table === "org_documents" && q.in.id)).toEqual([]);
  });
});

describe("bounded membership lookups", () => {
  it("one chunk of recipient ids plus one chunk of period keys stays under 6 KB of URL", () => {
    const uuid = (i: number) => `${String(i).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`;
    const ids = Array.from({ length: RECIPIENT_LOOKUP_CHUNK }, (_, i) => uuid(i));
    const keys = ids.map((id) => notificationDedupeKey("document_expiring", id, inDays(10), CREATED));
    // PostgREST's `in.(a,b,…)` filter, URL-encoded as postgrest-js sends it.
    const query = new URLSearchParams({
      select: "recipient_profile_id,dedupe_key",
      recipient_profile_id: `in.(${ids.join(",")})`,
      dedupe_key: `in.(${keys.join(",")})`,
    }).toString();
    const url = `https://project.supabase.co/rest/v1/notification_events?${query}`;
    expect(url.length).toBeLessThan(6 * 1024);
  });


  it("ids go out in chunks; a failed chunk makes only its creators unknown (owner fallback), never the whole register silent", async () => {
    const n = RECIPIENT_LOOKUP_CHUNK + 20;
    const docs = Array.from({ length: n }, (_, i) =>
      doc({ id: `d${i}`, created_by: `c${String(i).padStart(3, "0")}` }),
    );
    tables.org_documents = { data: docs, error: null };
    const members = [...docs.map((d) => member(d.created_by as string, "manager")), member("boss", "owner")];
    let chunkCall = 0;
    tables.company_memberships = (q) => {
      if (q.in.profile_id) {
        chunkCall += 1;
        if (chunkCall === 1) return { data: null, error: { message: "uri too long" } };
      }
      return { data: members, error: null };
    };
    await run();
    const lookups = queries.filter((q) => q.table === "company_memberships" && q.in.profile_id);
    // Snapshot: 2 chunks of creators; pre- and post-insert re-checks: one
    // chunk each (21 recipients) — never one read per reminder.
    expect(lookups.length).toBe(4);
    expect(lookups.every((q) => q.in.profile_id.length <= RECIPIENT_LOOKUP_CHUNK)).toBe(true);
    const byDoc = new Map<string, string[]>();
    for (const e of emitted) byDoc.set(e.entityId, [...(byDoc.get(e.entityId) ?? []), e.recipientProfileId]);
    // First chunk's creators: unknown → owners/admins. Second chunk: creators.
    expect(byDoc.get("d0")).toEqual(["boss"]);
    expect(byDoc.get(`d${n - 1}`)).toEqual([`c${String(n - 1).padStart(3, "0")}`]);
    expect(byDoc.size).toBe(n);
    // Event lookups are chunked too.
    const eventLookups = queries.filter((q) => q.table === "notification_events");
    expect(eventLookups.every((q) => (q.in.dedupe_key ?? []).length <= RECIPIENT_LOOKUP_CHUNK)).toBe(true);
  });
});

describe("the owner/admin fallback is capped and its re-checks are batched", () => {
  it("200 entries nobody else can open, 15 owners/admins: owners first, capped, a handful of reads", async () => {
    const docs = Array.from({ length: 200 }, (_, i) => doc({ id: `d${i}`, created_by: "gone" }));
    tables.org_documents = { data: docs, error: null };
    const admins = Array.from({ length: 14 }, (_, i) => member(`a${String(i).padStart(2, "0")}`, "admin"));
    tables.company_memberships = { data: [...admins, member("boss", "owner")], error: null };
    await run();
    const perDoc = new Map<string, string[]>();
    for (const e of emitted) perDoc.set(e.entityId, [...(perDoc.get(e.entityId) ?? []), e.recipientProfileId]);
    expect(perDoc.size).toBe(200);
    for (const recipients of perDoc.values()) {
      expect(recipients.length).toBe(FALLBACK_RECIPIENT_CAP);
      expect(new Set(recipients).size).toBe(recipients.length);
      expect(recipients[0]).toBe("boss");
    }
    // Re-checks: entry reads per chunk of 40 ids, membership reads per chunk
    // of recipients — twice (before and after the insert), not 2,000 pairs.
    const entryReads = queries.filter((q) => q.table === "org_documents" && q.in.id);
    expect(entryReads.length).toBe(2 * Math.ceil(200 / RECIPIENT_LOOKUP_CHUNK));
    const memberReads = queries.filter((q) => q.table === "company_memberships");
    expect(memberReads.length).toBeLessThanOrEqual(5);
  });
});
