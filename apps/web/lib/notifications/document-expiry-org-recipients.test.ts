import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ORGANIZATION EXPIRY BELL — RECIPIENTS AND RENEWALS, end to end over a fake
 * admin client. The bell reaches only someone the entry's read rule lets
 * read it (can_read_org_document_v1): the responsible person (with or without
 * a membership), an active owner/admin, or an active member of a standard
 * entry; access is re-checked right before the insert. A legacy
 * (per-document key) reminder suppresses the new one only when the document
 * has not changed since — a renewal is reminded again.
 */

type Row = Record<string, unknown>;
type Result = { data: Row[] | null; error: { message: string } | null };
type Query = {
  table: string;
  eq: Record<string, unknown>;
  in: Record<string, unknown[]>;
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
      data: [member("current", "member"), member("boss", "owner")],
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

  it("a responsible person who left the organization still reads the entry (RLS) and is reminded", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "left", created_by: "owner", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = { data: [member("owner", "owner")], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["left"]);
  });

  it("an eligible responsible person gets the reminder, not the creator", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "resp", created_by: "owner", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("resp", "member"), member("owner", "owner")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["resp"]);
  });

  it("every membership read failing notifies nobody but the responsible person", async () => {
    tables.org_documents = {
      data: [
        doc({ id: "d1", responsible_profile_id: "resp" }),
        doc({ id: "d2", created_by: "creator" }),
      ],
      error: null,
    };
    tables.company_memberships = { data: null, error: { message: "boom" } };
    await run();
    // d1: responsible reads without membership; recheck unknown keeps the
    // snapshot verdict. d2: creator unknown, owners unreadable → nobody.
    expect(emitted.map((e) => `${e.entityId}>${e.recipientProfileId}`)).toEqual(["d1>resp"]);
  });

  it("a renewal after a legacy reminder (both inside the new window) is reminded again", async () => {
    tables.org_documents = { data: [doc({ id: "d1", updated_at: ago(24) })], error: null };
    tables.company_memberships = { data: [member("p", "member")], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
  });

  it("an unchanged document already reminded under the legacy key is not reminded again", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "member")], error: null };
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
    // The snapshot (a chunked .in read) still sees the member; the insert-time
    // read for that one recipient (.eq profile_id) finds no active membership.
    tables.company_memberships = (q) =>
      q.eq.profile_id === "m"
        ? { data: [], error: null }
        : { data: [member("m", "member")], error: null };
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
    tables.company_memberships = { data: [member("p", "member")], error: null };
    await run();
    expect(emitted).toEqual([]);
  });

  it("a classified entry, creator demoted, re-check unreadable (timeout): no reminder (fails closed)", async () => {
    tables.org_documents = (q) =>
      q.eq.id === "d1"
        ? { data: null, error: { message: "timeout" } }
        : { data: [doc({ id: "d1", created_by: "creator", classification: "classified" })], error: null };
    // The snapshot still saw the creator as an admin; the insert-time read fails.
    tables.company_memberships = (q) =>
      q.eq.profile_id ? { data: null, error: { message: "timeout" } } : { data: [member("creator", "admin")], error: null };
    await run();
    expect(emitted).toEqual([]);
  });

  it("an unreadable re-check keeps the reminder only for the responsible person", () => {
    expect(expiryRecheckAllowsInsert("unknown", true)).toBe(true);
    expect(expiryRecheckAllowsInsert("unknown", false)).toBe(false);
    expect(expiryRecheckAllowsInsert("eligible", false)).toBe(true);
    expect(expiryRecheckAllowsInsert("ineligible", true)).toBe(false);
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
    tables.company_memberships = { data: [member("p", "member")], error: null };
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
    expect(queries.filter((q) => q.table === "org_documents" && q.eq.id === "d1")).toEqual([]);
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
    const members = [...docs.map((d) => member(d.created_by as string, "member")), member("boss", "owner")];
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
    expect(lookups.length).toBe(2);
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
