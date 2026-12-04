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
 * per-document-key reminder (empty metadata, so no `?org=` link) never
 * suppresses the new one; a per-document-key row naming this organization
 * suppresses it only when the document has not changed since — a renewal is
 * reminded again.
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
/** The size of each batch insert, in order. */
const batches: number[] = [];
vi.mock("./events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./events")>();
  return {
    ...actual,
    emitNotificationEventInBackground: (_admin: unknown, input: never) => {
      emitted.push(input);
    },
    emitNotificationEvents: async (_admin: unknown, inputs: never[]) => {
      batches.push(inputs.length);
      emitted.push(...inputs);
      return { kind: "written" };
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
  ORG_EXPIRY_REMINDERS_PER_VISIT,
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
/** An active membership, with the person's HELD profile roles embedded the
 *  way the membership read asks for them (default: holds `company`). */
function member(profile_id: string, role: string, held: readonly string[] = ["company"]): Row {
  return {
    organization_id: ORG,
    status: "active",
    profile_id,
    role,
    // Only the columns service_role may read (profile_id, role): no is_active.
    profiles: { profile_roles: held.map((r) => ({ role: r })) },
  };
}

async function run() {
  emitOrgDocumentExpiringNotifications(ORG);
  // The emitter is detached; let its awaited reads settle.
  for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0));
}

/** The insert-time re-check: one membership by `eq` per recipient, and that
 *  recipient's entries by `in("id", …)`. */
const isEntryRecheck = (q: Query) => q.table === "org_documents" && !!q.in.id;
const isMemberRecheck = (q: Query) => q.table === "company_memberships" && "profile_id" in q.eq;
const isRecheck = (q: Query) => isEntryRecheck(q) || isMemberRecheck(q);

beforeEach(() => {
  emitted.length = 0;
  batches.length = 0;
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

  it("a legacy reminder WITHOUT organizationId never suppresses the replacement (its link has no ?org=)", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [
        { recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72), metadata: {} },
      ],
      error: null,
    };
    await run();
    expect(emitted.map((e) => [e.entityId, e.metadata])).toEqual([["d1", { organizationId: ORG }]]);
  });

  it("a legacy-key row with NO metadata at all does not suppress either", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
  });

  it("an unchanged document reminded under the per-document key WITH this organizationId is not reminded again", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [
        {
          recipient_profile_id: "p",
          dedupe_key: "document_expiring:d1",
          created_at: ago(72),
          metadata: { organizationId: ORG },
        },
      ],
      error: null,
    };
    await run();
    expect(emitted).toEqual([]);
  });

  it("a per-document-key row naming ANOTHER organization does not suppress", async () => {
    tables.org_documents = { data: [doc({ id: "d1" })], error: null };
    tables.company_memberships = { data: [member("p", "manager")], error: null };
    tables.notification_events = {
      data: [
        {
          recipient_profile_id: "p",
          dedupe_key: "document_expiring:d1",
          created_at: ago(72),
          metadata: { organizationId: "org-other" },
        },
      ],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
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

  it("DEMOTION since the snapshot: the recipient's own pre-insert read (membership + entries together) catches it", async () => {
    // Two classified entries for the same manager. The snapshot saw a
    // manager; by the pre-insert read they are a `member`: neither is sent.
    tables.org_documents = {
      data: [
        doc({ id: "d1", responsible_profile_id: "mgr", classification: "classified" }),
        doc({ id: "d2", responsible_profile_id: "mgr", classification: "classified" }),
      ],
      error: null,
    };
    tables.company_memberships = (q) =>
      "profile_id" in q.eq
        ? { data: [member("mgr", "member")], error: null }
        : { data: [member("mgr", "manager")], error: null };
    await run();
    expect(emitted).toEqual([]);
    // ONE membership read and ONE batched entry read for the recipient.
    expect(queries.filter(isMemberRecheck)).toHaveLength(1);
    expect(queries.filter(isEntryRecheck).map((q) => q.in.id)).toEqual([["d1", "d2"]]);
  });

  it("one recipient's reminders go out in ONE batch insert after ONE re-check", async () => {
    tables.org_documents = {
      data: [
        doc({ id: "d1", responsible_profile_id: "mgr" }),
        doc({ id: "d2", responsible_profile_id: "mgr" }),
        doc({ id: "d3", responsible_profile_id: "mgr" }),
      ],
      error: null,
    };
    tables.company_memberships = { data: [member("mgr", "manager")], error: null };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1", "d2", "d3"]);
    expect(batches).toEqual([3]);
    expect(queries.filter(isMemberRecheck)).toHaveLength(1);
    expect(queries.filter(isEntryRecheck)).toHaveLength(1);
  });

  it("RECLASSIFICATION between reminders is caught by the same pre-insert read", async () => {
    tables.org_documents = (q) =>
      q.in.id
        ? {
            data: (q.in.id as string[]).map((id) =>
              doc({ id, created_by: "mgr", classification: id === "d2" ? "classified" : "standard" }),
            ),
            error: null,
          }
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
  it("one chunk of recipient ids (entries' own + the fallback audience) plus one chunk of period keys stays under 6 KB of URL", () => {
    const uuid = (i: number) => `${String(i).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`;
    const ids = Array.from({ length: RECIPIENT_LOOKUP_CHUNK + FALLBACK_RECIPIENT_CAP }, (_, i) => uuid(i));
    const keys = ids
      .slice(0, RECIPIENT_LOOKUP_CHUNK)
      .map((id) => notificationDedupeKey("document_expiring", id, inDays(10), CREATED));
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
    // recipient at a time (by `eq`), once per distinct recipient.
    expect(lookups.length).toBe(2);
    expect(queries.filter(isMemberRecheck)).toHaveLength(
      new Set(emitted.map((e) => e.recipientProfileId)).size,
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
  it("20 entries nobody else can open, 15 owners/admins: owners first, capped, one re-check per recipient", async () => {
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
    // One batched entry read and one membership read per RECIPIENT (10),
    // not per (entry, recipient) pair (200).
    expect(queries.filter(isEntryRecheck)).toHaveLength(FALLBACK_RECIPIENT_CAP);
    expect(queries.filter(isMemberRecheck)).toHaveLength(FALLBACK_RECIPIENT_CAP);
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

describe("a worker-only person promoted to an organization role gets no bell (P2)", () => {
  it("a manager membership without a company/agency profile role: the reminder falls to the owner", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "promoted", created_by: "boss" })],
      error: null,
    };
    tables.company_memberships = {
      data: [member("promoted", "manager", ["worker"]), member("boss", "owner")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss"]);
  });

  it("an agency profile role opens the register as well", async () => {
    tables.org_documents = { data: [doc({ id: "d1", responsible_profile_id: "agent" })], error: null };
    tables.company_memberships = { data: [member("agent", "manager", ["worker", "agency"])], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["agent"]);
  });

  it("a row that carries is_active: false never counts (defensive; not selected today)", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "c" })], error: null };
    tables.company_memberships = {
      data: [
        {
          ...member("c", "manager"),
          profiles: { profile_roles: [{ role: "company", is_active: false }] },
        },
        member("boss", "owner"),
      ],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["boss"]);
  });

  it("owners and admins without a register-opening profile role are skipped in the fallback", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "gone" })], error: null };
    tables.company_memberships = {
      data: [member("workerOwner", "owner", ["worker"]), member("admin", "admin")],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["admin"]);
  });

  it("a profile role LOST since the snapshot is caught by the pre-insert read", async () => {
    tables.org_documents = { data: [doc({ id: "d1", created_by: "m" })], error: null };
    tables.company_memberships = (q) =>
      "profile_id" in q.eq
        ? { data: [member("m", "manager", ["worker"])], error: null }
        : { data: [member("m", "manager")], error: null };
    await run();
    expect(emitted).toEqual([]);
  });

  it("the membership, its role and the held profile roles are ONE read (embedded)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
    expect(src).toContain(
      '"profile_id, role, profiles!company_memberships_profile_id_fkey(profile_roles(role))"',
    );
    expect(src).not.toContain('.from("profile_roles")');
  });

  it("selects only profile_roles columns service_role is granted (P1: is_active is not, 42501)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { MEMBER_ACCESS_SELECT, SERVICE_ROLE_PROFILE_ROLES_COLUMNS } = await import("./event-emitters");
    // The grant the constant mirrors: 20260702200000, column-scoped.
    const grant = readFileSync(
      resolve(
        __dirname,
        "../../../../supabase/migrations/20260702200000_pilot_events_service_role_report_read.sql",
      ),
      "utf8",
    );
    expect(grant).toMatch(/grant select \(profile_id, role\) on public\.profile_roles to service_role/i);
    expect([...SERVICE_ROLE_PROFILE_ROLES_COLUMNS]).toEqual(["profile_id", "role"]);
    // Every profile_roles column the embed names (selected, filtered or
    // ordered) must be one of the granted columns.
    const embedded = /profile_roles\(([^)]*)\)/.exec(MEMBER_ACCESS_SELECT);
    expect(embedded).not.toBeNull();
    const cols = (embedded?.[1] ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    expect(cols.length).toBeGreaterThan(0);
    for (const col of cols) {
      expect(SERVICE_ROLE_PROFILE_ROLES_COLUMNS as readonly string[]).toContain(col);
    }
    // No PostgREST filter on an ungranted profile_roles column anywhere in
    // the emitters (a filter needs the same privilege as a select).
    const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
    expect(src).not.toMatch(/profile_roles\.(is_active|id|added_at|role_data)/);
    expect(MEMBER_ACCESS_SELECT).not.toMatch(/is_active|role_data|added_at/);
  });
});

describe("one register visit does bounded work (P2)", () => {
  it("200 entries x 10 fallback owners: reads grow with recipients, inserts are capped and batched", async () => {
    const docs = Array.from({ length: 200 }, (_, i) => doc({ id: `d${String(i).padStart(3, "0")}`, created_by: "gone" }));
    tables.org_documents = (q) =>
      q.in.id
        ? { data: docs.filter((d) => (q.in.id as string[]).includes(d.id as string)), error: null }
        : { data: docs, error: null };
    const owners = Array.from({ length: 10 }, (_, i) => member(`o${i}`, "owner"));
    tables.company_memberships = { data: owners, error: null };
    await run();
    // 2000 (entry, owner) pairs; at most ORG_EXPIRY_REMINDERS_PER_VISIT written.
    expect(emitted).toHaveLength(ORG_EXPIRY_REMINDERS_PER_VISIT);
    const recipients = new Set(emitted.map((e) => e.recipientProfileId));
    expect(recipients.size).toBe(10);
    // ONE batch per recipient.
    expect(batches).toHaveLength(recipients.size);
    // Re-check reads ≈ recipients x 2 (each recipient's 20 entries fit one
    // chunk), never pairs x 2.
    expect(queries.filter(isRecheck).length).toBe(recipients.size * 2);
    // Every read of the visit stays small: the dedupe reads chunk by DISTINCT
    // document (200 / 40 = 5 each), not by pair (2000 / 40 = 50).
    expect(queries.filter((q) => q.table === "notification_events")).toHaveLength(10);
    expect(queries.length).toBeLessThan(40);
  });

  it("the next visit writes the next slice (already stored reminders drop out, nothing repeats)", async () => {
    const docs = Array.from({ length: 30 }, (_, i) => doc({ id: `d${String(i).padStart(3, "0")}`, created_by: "gone" }));
    tables.org_documents = (q) =>
      q.in.id
        ? { data: docs.filter((d) => (q.in.id as string[]).includes(d.id as string)), error: null }
        : { data: docs, error: null };
    const owners = Array.from({ length: 10 }, (_, i) => member(`o${i}`, "owner"));
    tables.company_memberships = { data: owners, error: null };
    const stored: Row[] = [];
    tables.notification_events = () => ({ data: stored, error: null });
    await run();
    const first = emitted.map((e) => `${e.recipientProfileId}:${e.entityId}`);
    expect(first).toHaveLength(ORG_EXPIRY_REMINDERS_PER_VISIT);
    for (const e of emitted) {
      stored.push({
        recipient_profile_id: e.recipientProfileId,
        dedupe_key: notificationDedupeKey("document_expiring", e.entityId, e.dedupePeriod, e.dedupeSalt),
        created_at: ago(0),
      });
    }
    emitted.length = 0;
    await run();
    const second = emitted.map((e) => `${e.recipientProfileId}:${e.entityId}`);
    expect(second).toHaveLength(300 - ORG_EXPIRY_REMINDERS_PER_VISIT);
    expect(second.filter((k) => first.includes(k))).toEqual([]);
  });

  it("a recipient whose re-check read fails gets nothing; the others still do", async () => {
    tables.org_documents = {
      data: [doc({ id: "d1", responsible_profile_id: "a" }), doc({ id: "d2", responsible_profile_id: "b" })],
      error: null,
    };
    tables.company_memberships = (q) =>
      q.eq.profile_id === "a"
        ? { data: null, error: { message: "timeout" } }
        : { data: [member("a", "manager"), member("b", "manager")], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["b"]);
  });
});
