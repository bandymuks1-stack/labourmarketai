import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ORGANIZATION EXPIRY BELL — RECIPIENTS AND RENEWALS, end to end over a fake
 * admin client. The bell reaches only someone who can OPEN the entry in the
 * app: an ACTIVE membership whose role opens the register (not `member`) AND
 * read access under the entry's read rule (can_read_org_document_v1) —
 * whichever workspace the person is using right now (the reminder's `?org=`
 * link offers the switch). A responsible person without a membership reads
 * under RLS but has no workspace to open it in, so gets no bell. Access is
 * re-checked per reminder right before ITS insert (membership + role and the
 * entry's classification in one pass); nothing is withdrawn after it
 * (notification_events is append-only for service_role). A legacy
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
  range?: [number, number];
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
      q.range = (from: number, to: number) => ((query.range = [from, to]), q);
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
        if (query.range) rows = rows.slice(query.range[0], query.range[1] + 1);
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
/** Profiles that switched the in-app expiry reminder off. */
const inAppOff = new Set<string>();
vi.mock("./notification-preferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./notification-preferences")>();
  return {
    ...actual,
    readNotificationPreferencesFor: async (_client: unknown, profileId: string) => ({
      kind: "ok",
      rows: inAppOff.has(profileId)
        ? [{ notificationType: "document_expiring", channel: "in_app", enabled: false }]
        : [],
    }),
  };
});

import {
  emitOrgDocumentExpiringNotifications,
  expiryRecheckAllowsInsert,
  FALLBACK_PAGE_SIZE,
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

/** The insert-time re-check reads one entry / one membership by `eq`. */
const isRecheck = (q: Query) =>
  (q.table === "org_documents" && "id" in q.eq) ||
  (q.table === "company_memberships" && "profile_id" in q.eq);

beforeEach(() => {
  emitted.length = 0;
  queries = [];
  inAppOff.clear();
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
      "id" in q.eq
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

  it("a responsible manager using their PERSONAL workspace still gets the reminder (the link offers the switch)", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "mgr", created_by: "boss", classification: "classified" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("mgr", "manager"), member("boss", "owner")],
      error: null,
    };
    // Whatever profiles.active_role says, it is never read.
    tables.profiles = { data: [{ id: "mgr", active_role: "worker" }], error: null };
    await run();
    expect(emitted.map((e) => [e.recipientProfileId, e.metadata])).toEqual([["mgr", { organizationId: ORG }]]);
    expect(queries.filter((q) => q.table === "profiles")).toEqual([]);
  });

  it("an owner in another workspace is in the fallback too", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    tables.company_memberships = {
      data: [member("boss", "owner"), member("admin", "admin")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss", "admin"]);
  });

  it("DEMOTION between reminders: each reminder re-reads membership + entry right before its own insert", async () => {
    // Two classified entries for the same manager. The manager is demoted to
    // `member` right after the first reminder's insert: the second reminder's
    // own pre-insert read sees the demotion and is skipped.
    tables.org_documents = {
      data: [
        doc({ id: "d1", responsible_profile_id: "mgr", classification: "classified" }),
        doc({ id: "d2", responsible_profile_id: "mgr", classification: "classified" }),
      ],
      error: null,
    };
    let rechecks = 0;
    tables.company_memberships = (q) => {
      if ("profile_id" in q.eq) {
        rechecks += 1;
        return { data: [member("mgr", rechecks === 1 ? "manager" : "member")], error: null };
      }
      return { data: [member("mgr", "manager")], error: null };
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
    // One membership read and one entry read per reminder, issued together.
    expect(queries.filter((q) => q.table === "company_memberships" && "profile_id" in q.eq)).toHaveLength(2);
    expect(queries.filter((q) => q.table === "org_documents" && "id" in q.eq)).toHaveLength(2);
  });

  it("RECLASSIFICATION between reminders is caught by the same pre-insert read", async () => {
    tables.org_documents = (q) =>
      "id" in q.eq
        ? { data: [doc({ id: q.eq.id, classification: q.eq.id === "d2" ? "classified" : "standard" })], error: null }
        : { data: [doc({ id: "d1", created_by: "mgr" }), doc({ id: "d2", created_by: "mgr" })], error: null };
    tables.company_memberships = { data: [member("mgr", "manager")], error: null };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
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
    expect(queries.filter(isRecheck)).toEqual([]);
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
    // Snapshot: 2 chunks of creators. The pre-insert re-check reads one
    // recipient at a time (by `eq`), once per reminder written.
    expect(lookups.length).toBe(2);
    expect(queries.filter((q) => q.table === "company_memberships" && "profile_id" in q.eq)).toHaveLength(
      emitted.length,
    );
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

describe("the owner/admin fallback is capped", () => {
  it("20 entries nobody else can open, 15 owners/admins: owners first, capped, one re-check per reminder", async () => {
    const docs = Array.from({ length: 20 }, (_, i) => doc({ id: `d${i}`, created_by: "gone" }));
    tables.org_documents = { data: docs, error: null };
    const admins = Array.from({ length: 14 }, (_, i) => member(`a${String(i).padStart(2, "0")}`, "admin"));
    tables.company_memberships = { data: [...admins, member("boss", "owner")], error: null };
    await run();
    const perDoc = new Map<string, string[]>();
    for (const e of emitted) perDoc.set(e.entityId, [...(perDoc.get(e.entityId) ?? []), e.recipientProfileId]);
    expect(perDoc.size).toBe(20);
    for (const recipients of perDoc.values()) {
      expect(recipients.length).toBe(FALLBACK_RECIPIENT_CAP);
      expect(new Set(recipients).size).toBe(recipients.length);
      expect(recipients[0]).toBe("boss");
    }
    // The fallback audience is read once for the whole register.
    expect(queries.filter((q) => q.table === "company_memberships" && q.eq.role)).toHaveLength(2);
    expect(queries.filter((q) => q.table === "org_documents" && "id" in q.eq)).toHaveLength(emitted.length);
  });

  it("the cap applies AFTER eligibility: owners who switched the reminder off are skipped and paging continues", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    // 60 owners (two pages), the first 55 switched the in-app reminder off;
    // then 20 admins.
    const owners = Array.from({ length: 60 }, (_, i) => ({
      ...member(`o${String(i).padStart(2, "0")}`, "owner"),
      created_at: `2026-01-01T00:00:${String(i).padStart(2, "0")}`,
    }));
    for (let i = 0; i < 55; i++) inAppOff.add(`o${String(i).padStart(2, "0")}`);
    const admins = Array.from({ length: 20 }, (_, i) => ({
      ...member(`a${String(i).padStart(2, "0")}`, "admin"),
      created_at: `2026-02-01T00:00:${String(i).padStart(2, "0")}`,
    }));
    tables.company_memberships = { data: [...owners, ...admins], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual([
      "o55", "o56", "o57", "o58", "o59", "a00", "a01", "a02", "a03", "a04",
    ]);
    const pages = queries.filter((q) => q.table === "company_memberships" && q.eq.role);
    expect(pages.map((q) => [q.eq.role, q.range])).toEqual([
      ["owner", [0, FALLBACK_PAGE_SIZE - 1]],
      ["owner", [FALLBACK_PAGE_SIZE, 2 * FALLBACK_PAGE_SIZE - 1]],
      ["admin", [0, FALLBACK_PAGE_SIZE - 1]],
    ]);
  });

  it("fewer eligible owners/admins than the cap: every one of them, roles exhausted", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    inAppOff.add("a1");
    tables.company_memberships = {
      data: [member("boss", "owner"), member("a1", "admin"), member("a2", "admin")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss", "a2"]);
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
    expect(fallbackReads.map((q) => [q.eq.role, q.order, q.range])).toEqual([
      ["owner", "created_at", [0, FALLBACK_PAGE_SIZE - 1]],
      ["admin", "created_at", [0, FALLBACK_PAGE_SIZE - 1]],
    ]);
  });
});
