import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ORGANIZATION EXPIRY BELL — RECIPIENTS AND RENEWALS, end to end over a fake
 * admin client. The bell's key carries the validity end, so it must reach
 * only CURRENT members of the organization; and a legacy (per-document key)
 * reminder suppresses the new one only when the document has not changed
 * since — a renewal is reminded again.
 */

type Tables = Record<string, { data: unknown[] | null; error: { message: string } | null }>;
let tables: Tables = {};

function fakeAdmin() {
  return {
    from(table: string) {
      const result = tables[table] ?? { data: [], error: null };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "not", "limit", "order", "maybeSingle"]) {
        q[m] = () => q;
      }
      q.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return q;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const emitted: { recipientProfileId: string; entityId: string; dedupePeriod?: string }[] = [];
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

import { emitOrgDocumentExpiringNotifications } from "./event-emitters";

const ORG = "org-1";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

async function run() {
  emitOrgDocumentExpiringNotifications(ORG);
  // The emitter is detached; let its awaited reads settle.
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  emitted.length = 0;
  tables = {};
});

describe("organization expiry bell", () => {
  it("a creator who has LEFT the organization (no responsible person) is not notified", async () => {
    tables.org_documents = {
      data: [
        { id: "d1", expires_on: inDays(10), responsible_profile_id: null, created_by: "former", updated_at: ago(500), classification: "standard" },
        { id: "d2", expires_on: inDays(10), responsible_profile_id: null, created_by: "current", updated_at: ago(500), classification: "standard" },
      ],
      error: null,
    };
    tables.company_memberships = { data: [{ profile_id: "current", role: "member" }], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["current"]);
    expect(emitted[0]?.dedupePeriod).toBe(inDays(10));
  });

  it("a creator demoted to member is not notified about a CLASSIFIED entry with no responsible person", async () => {
    tables.org_documents = {
      data: [
        { id: "d1", expires_on: inDays(10), responsible_profile_id: null, created_by: "demoted", updated_at: ago(500), classification: "classified" },
        { id: "d2", expires_on: inDays(10), responsible_profile_id: null, created_by: "admin", updated_at: ago(500), classification: "classified" },
      ],
      error: null,
    };
    tables.company_memberships = {
      data: [
        { profile_id: "demoted", role: "member" },
        { profile_id: "admin", role: "admin" },
      ],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["admin"]);
  });

  it("a responsible person who LEFT falls back to the active owner who created the entry", async () => {
    tables.org_documents = {
      data: [{ id: "d1", expires_on: inDays(10), responsible_profile_id: "left", created_by: "owner", updated_at: ago(500), classification: "classified" }],
      error: null,
    };
    tables.company_memberships = { data: [{ profile_id: "owner", role: "owner" }], error: null };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["owner"]);
  });

  it("an eligible responsible person still gets the reminder, not the creator", async () => {
    tables.org_documents = {
      data: [{ id: "d1", expires_on: inDays(10), responsible_profile_id: "resp", created_by: "owner", updated_at: ago(500), classification: "classified" }],
      error: null,
    };
    tables.company_memberships = {
      data: [
        { profile_id: "resp", role: "member" },
        { profile_id: "owner", role: "owner" },
      ],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.recipientProfileId)).toEqual(["resp"]);
  });

  it("an unreadable membership read notifies nobody (fail-closed)", async () => {
    tables.org_documents = {
      data: [{ id: "d1", expires_on: inDays(10), responsible_profile_id: "p", created_by: "p", updated_at: ago(500), classification: "standard" }],
      error: null,
    };
    tables.company_memberships = { data: null, error: { message: "boom" } };
    await run();
    expect(emitted).toEqual([]);
  });

  it("a renewal after a legacy reminder (both inside the new window) is reminded again", async () => {
    tables.org_documents = {
      data: [{ id: "d1", expires_on: inDays(10), responsible_profile_id: "p", created_by: "p", updated_at: ago(24), classification: "standard" }],
      error: null,
    };
    tables.company_memberships = { data: [{ profile_id: "p", role: "member" }], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted.map((e) => e.entityId)).toEqual(["d1"]);
  });

  it("an unchanged document already reminded under the legacy key is not reminded again", async () => {
    tables.org_documents = {
      data: [{ id: "d1", expires_on: inDays(10), responsible_profile_id: "p", created_by: "p", updated_at: ago(500), classification: "standard" }],
      error: null,
    };
    tables.company_memberships = { data: [{ profile_id: "p", role: "member" }], error: null };
    tables.notification_events = {
      data: [{ recipient_profile_id: "p", dedupe_key: "document_expiring:d1", created_at: ago(72) }],
      error: null,
    };
    await run();
    expect(emitted).toEqual([]);
  });
});
