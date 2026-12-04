import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ORGANIZATION EXPIRY BELL — RECIPIENTS AND RENEWALS, end to end over a fake
 * admin client. The bell reaches only someone who can OPEN the entry in the
 * app: an ACTIVE membership whose role opens the register (not `member`), a
 * session ACTING as an organization (the Documents page's own gate) AND read
 * access under the entry's read rule (can_read_org_document_v1). A
 * responsible person without a membership reads under RLS but has no
 * workspace to open it in, so gets no bell. Access is re-checked right before
 * the insert; nothing is withdrawn after it (notification_events is
 * append-only for service_role — the residual TOCTOU is documented). A legacy
 * (per-document key) reminder suppresses the new one only when the document
 * has not changed since — a renewal is reminded again.
 */

type Row = Record<string, unknown>;
type Result = { data: Row[] | null; error: { message: string } | null };
type Query = {
  table: string;
  eq: Record<string, unknown>;
  in: Record<string, unknown[]>;
  order?: string;
  limit?: number;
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
      for (const m of ["select", "not"]) q[m] = () => q;
      q.order = (k: string) => ((query.order = k), q);
      q.limit = (n: number) => ((query.limit = n), q);
      q.delete = () => ((query.delete = true), q);
      q.eq = (k: string, v: unknown) => ((query.eq[k] = v), q);
      q.in = (k: string, v: unknown[]) => ((query.in[k] = v), q);
      q.then = (resolve: (v: unknown) => unknown) => {
        const spec = tables[table] ?? { data: [], error: null };
        const result = typeof spec === "function" ? spec(query) : spec;
        if (result.error) return resolve(result);
        let rows = applyFilters(result.data ?? [], query);
        if (query.order) {
          const k = query.order;
          rows = [...rows].sort((a, z) => String(a[k] ?? "").localeCompare(String(z[k] ?? "")));
        }
        if (query.limit !== undefined) rows = rows.slice(0, query.limit);
        return resolve({ data: rows, error: null });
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

/** Every profile acts as an organization unless a test says otherwise. */
const actingAs = (overrides: Record<string, string | null> = {}): TableSpec => (q) => ({
  data: ((q.in.id ?? []) as string[]).map((id) => ({
    id,
    active_role: id in overrides ? overrides[id] : "company",
  })),
  error: null,
});

beforeEach(() => {
  emitted.length = 0;
  queries = [];
  tables = { profiles: actingAs() };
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

  it("nothing is withdrawn after the insert: notification_events is append-only (no DELETE)", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    tables.company_memberships = { data: [member("m", "manager")], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["m"]);
    expect(queries.filter((q) => q.delete)).toEqual([]);
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
    const org = src.slice(
      src.indexOf("/** Durable expiry facts for an org register"),
      src.indexOf("export function maybeEmitWeeklyDigestInBackground"),
    );
    expect(org.length).toBeGreaterThan(0);
    expect(org).not.toContain(".delete(");
    expect(org).toContain("RESIDUAL TOCTOU");
  });

  it("a manager now ACTING as a worker is not reminded (the page keeps the worker view); an owner acting as the organization is", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "promoted", created_by: "promoted" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("promoted", "manager"), member("boss", "owner")],
      error: null,
    };
    tables.profiles = actingAs({ promoted: "worker" });
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss"]);
  });

  it("an owner acting as a worker is left out of the fallback; an admin acting as the organization hears it", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    tables.company_memberships = {
      data: [member("boss", "owner"), member("admin", "admin")],
      error: null,
    };
    tables.profiles = actingAs({ boss: "worker" });
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["admin"]);
  });

  it("an unreadable acting role fails closed at the insert-time re-check", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    tables.company_memberships = { data: [member("m", "manager")], error: null };
    let reads = 0;
    tables.profiles = (q) =>
      ++reads === 1 ? (actingAs() as (q: Query) => Result)(q) : { data: null, error: { message: "timeout" } };
    await run();
    expect(emitted).toEqual([]);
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
    // Snapshot: 2 chunks of creators; the pre-insert re-check: one chunk
    // (21 recipients) — never one read per reminder.
    expect(lookups.length).toBe(3);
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
    // Re-check: entry reads per chunk of 40 ids, membership reads per chunk
    // of recipients — once, before the insert, not 2,000 pairs.
    const entryReads = queries.filter((q) => q.table === "org_documents" && q.in.id);
    expect(entryReads.length).toBe(Math.ceil(200 / RECIPIENT_LOOKUP_CHUNK));
    const memberReads = queries.filter((q) => q.table === "company_memberships");
    expect(memberReads.length).toBeLessThanOrEqual(5);
  });
});

describe("the owner/admin fallback reads owners and admins ordered in the query", () => {
  it("1 owner + 50 admins: the owner is included and first (a limited read can never drop the owners)", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    // The admins come FIRST in storage order and fill a 50-row limit.
    const admins = Array.from({ length: 50 }, (_, i) =>
      ({ ...member(`a${String(i).padStart(2, "0")}`, "admin"), created_at: `2026-01-${String((i % 28) + 1).padStart(2, "0")}` }),
    );
    tables.company_memberships = {
      data: [...admins, { ...member("boss", "owner"), created_at: "2026-06-01" }],
      error: null,
    };
    await run();
    const recipients = emitted.map((e) => e.recipientProfileId);
    expect(recipients[0]).toBe("boss");
    expect(recipients.length).toBe(FALLBACK_RECIPIENT_CAP);
    const fallbackReads = queries.filter((q) => q.table === "company_memberships" && q.eq.role);
    expect(fallbackReads.map((q) => [q.eq.role, q.order, q.limit])).toEqual([
      ["owner", "created_at", 50],
      ["admin", "created_at", 50],
    ]);
  });
});
