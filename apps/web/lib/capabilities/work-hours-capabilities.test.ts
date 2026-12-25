import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * RECORDING HOURS BY CONVERSATION (owner order 2026-12-19). The pair runs the
 * hours page's own write core, so these tests run that REAL core (only its
 * readers and the database client are fakes) and pin:
 *  - a draft writes nothing and states exactly what will be written, from the
 *    server's own rows;
 *  - a confirm writes once, the same row the page writes for the same entry;
 *  - a token is single-use and bound to the caller, the input, the
 *    organization and that person's day;
 *  - the organization and the recorder never come from the input;
 *  - a caller without the right is refused exactly where the page refuses.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length", SUPABASE_SERVICE_ROLE_KEY: undefined },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/company/stale-workspace", () => ({
  refuseStaleWorkspace: async () => undefined,
  displayedWorkspaceOf: () => null,
}));

// A genuine token is spendable ONCE, as the real spend table makes it.
const spent = new Set<string>();
vi.mock("@/lib/security/confirmation-spend", () => ({
  spendConfirmation: async () => "spent",
  spendConfirmationForRequest: async (token: string) => {
    if (spent.has(token)) return "already_spent";
    spent.add(token);
    return "spent";
  },
}));

const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER_ORG = "00000000-0000-4000-8000-00000000000b";
const COMPANY = "00000000-0000-4000-8000-00000000000c";
const USER = "00000000-0000-4000-8000-0000000000aa";
const OTHER_USER = "00000000-0000-4000-8000-0000000000bb";
const WORKER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "11111111-1111-4111-8111-999999999999";
const SITE = "22222222-2222-4222-8222-222222222222";
const ARCHIVED_SITE = "22222222-2222-4222-8222-333333333333";

type DayRow = { id: string; workerId: string; workObjectId: string; hours: number; status: string };
type World = {
  ctx: unknown;
  crew: unknown;
  objects: unknown;
  user: { id: string } | null;
  day: { kind: string; organizationId?: string; rows?: DayRow[] };
  /** False = the day read does not show the new row yet (only the spend stops a repeat). */
  dayFollowsWrites: boolean;
};
const fresh = (): World => ({
  ctx: { kind: "ok", companyId: COMPANY, organizationId: ORG, organizationName: "Synthetic Build", role: "manager" },
  crew: { kind: "ok", rows: [{ workerId: WORKER, profileId: "p-1", displayName: "Synthetic Worker", email: "private@example.test" }] },
  objects: {
    kind: "ok",
    organizationId: ORG,
    rows: [
      { id: SITE, name: "Site A", status: "active" },
      { id: ARCHIVED_SITE, name: "Old site", status: "archived" },
    ],
  },
  user: { id: USER },
  day: { kind: "ok", organizationId: ORG, rows: [] },
  dayFollowsWrites: true,
});
let world = fresh();
let inserts: Record<string, unknown>[] = [];

const listCrew = vi.fn(async (..._a: unknown[]) => world.crew);
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: async () => world.ctx }));
vi.mock("@/lib/company/company-workers", () => ({ listActiveCompanyWorkers: (...a: unknown[]) => listCrew(...a) }));
vi.mock("@/lib/objects/objects", () => ({ getOrgWorkObjects: async () => world.objects }));
const dayRead = vi.fn(async (..._a: unknown[]) => world.day);
vi.mock("@/lib/work-hours/allocations", () => ({ getAllocationsForDate: (...a: unknown[]) => dayRead(...a) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            const id = `alloc-${inserts.length + 1}`;
            inserts.push({ table, ...row });
            if (world.dayFollowsWrites && world.day.rows) {
              world.day.rows.push({
                id,
                workerId: String(row.worker_id),
                workObjectId: String(row.work_object_id),
                hours: Number(row.hours_numeric),
                status: "recorded",
              });
            }
            return { data: { id }, error: null };
          },
        }),
      }),
    }),
  }),
}));

import { runAsBearerCaller } from "@/lib/api/bearer-caller-scope";
import { recordAllocationAction } from "@/lib/work-hours/allocations-actions";

import type { CapabilityCaller } from "./contract";
import { WORK_HOURS_CAPABILITIES } from "./work-hours-capabilities";

const supabase = {} as CapabilityCaller["supabase"];
const callerOf = (userId: string): CapabilityCaller => ({ userId, transport: "bearer", supabase, locale: "en", actorKind: "agent" });
const bearer = callerOf(USER);
const inScope = <T>(fn: () => Promise<T>, userId = USER) => runAsBearerCaller({ userId, transport: "bearer", supabase }, fn);

const cap = (id: string) => {
  const c = WORK_HOURS_CAPABILITIES.find((x) => x.id === id);
  if (!c) throw new Error(`no capability ${id}`);
  return c;
};
const draft = (input: unknown, caller = bearer) => inScope(() => cap("work_hours.allocation.record_draft").run(caller, input), caller.userId);
const confirm = (input: unknown, caller = bearer) => inScope(() => cap("work_hours.allocation.record_confirm").run(caller, input), caller.userId);

const ENTRY = { workerId: WORKER, workObjectId: SITE, workDate: "2026-12-18", hours: 7.5 };
type Ok = { ok: true; data: Record<string, unknown> };
const tokenOf = (r: unknown) => (r as { data: { confirmationToken: string } }).data.confirmationToken;

beforeEach(() => {
  world = fresh();
  inserts = [];
  spent.clear();
  listCrew.mockClear();
  dayRead.mockClear();
});

describe("the pair's shape", () => {
  it("is one draft and one confirm, honestly annotated", () => {
    expect(WORK_HOURS_CAPABILITIES.map((c) => [c.id, c.kind, c.exposed])).toEqual([
      ["work_hours.allocation.record_draft", "draft", true],
      ["work_hours.allocation.record_confirm", "confirm", true],
    ]);
    expect(cap("work_hours.allocation.record_draft").annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    // A single-use token: a repeat is refused, never a no-op. Appends; overwrites nothing.
    expect(cap("work_hours.allocation.record_confirm").annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it("carries no organization, no recorder, no status and no free text", () => {
    for (const id of ["work_hours.allocation.record_draft", "work_hours.allocation.record_confirm"]) {
      const schema = cap(id).inputSchema;
      const base = id.endsWith("_confirm") ? { ...ENTRY, confirmationToken: "x".repeat(20) } : ENTRY;
      expect(schema.safeParse(base).success, id).toBe(true);
      for (const extra of ["organizationId", "organization_id", "enteredBy", "entered_by", "status", "note", "source"]) {
        expect(schema.safeParse({ ...base, [extra]: OTHER_ORG }).success, `${id} ${extra}`).toBe(false);
      }
    }
  });
});

describe("the draft", () => {
  it("writes nothing and states who, which day, which site and how many hours, from the server's own rows", async () => {
    world.day.rows = [
      { id: "old-1", workerId: WORKER, workObjectId: SITE, hours: 4, status: "recorded" },
      { id: "old-2", workerId: WORKER, workObjectId: ARCHIVED_SITE, hours: 2, status: "rejected" },
      { id: "old-3", workerId: STRANGER, workObjectId: SITE, hours: 8, status: "recorded" },
    ];
    const r = (await draft(ENTRY)) as Ok;
    expect(r.ok).toBe(true);
    expect(r.data.preview).toEqual({
      actingFor: "Synthetic Build",
      worker: { workerId: WORKER, name: "Synthetic Worker" },
      workDate: "2026-12-18",
      workObject: { workObjectId: SITE, name: "Site A" },
      hours: 7.5,
      enteredByUserId: USER,
      // This person's day only; a rejected row is listed and counted nowhere.
      alreadyRecordedThatDay: { hours: 4, entries: 2, sameSiteEntries: 1 },
    });
    expect(r.data.confirmWith).toBe("work_hours_allocation_record_confirm");
    expect(typeof r.data.confirmationToken).toBe("string");
    expect(dayRead).toHaveBeenCalledWith("2026-12-18");
    expect(inserts).toEqual([]);
    expect(JSON.stringify(r)).not.toContain("example.test");
  });

  it("without the person or the site it returns the choices the page offers, and no token", async () => {
    const r = (await draft({ workDate: "2026-12-18", hours: 8 })) as Ok;
    expect(r).toMatchObject({
      ok: true,
      data: {
        status: "allocation_choice_required",
        missing: ["workerId", "workObjectId"],
        actingFor: "Synthetic Build",
        workers: [{ workerId: WORKER, name: "Synthetic Worker" }],
        workObjects: [{ workObjectId: SITE, name: "Site A" }],
      },
    });
    expect(r.data.confirmationToken).toBeUndefined();
    expect(((await draft({ workerId: WORKER, workDate: "2026-12-18", hours: 8 })) as Ok).data.missing).toEqual(["workObjectId"]);
    expect(inserts).toEqual([]);
  });

  it("refuses what the page refuses, with no token: a stranger, an archived site, a false date, hours off the quarter", async () => {
    for (const [input, word] of [
      [{ ...ENTRY, workerId: STRANGER }, "workerId"],
      [{ ...ENTRY, workObjectId: ARCHIVED_SITE }, "workObjectId"],
      [{ ...ENTRY, workDate: "2026-02-31" }, "workDate"],
      [{ ...ENTRY, hours: 7.35 }, "not-a-quarter"],
      [{ ...ENTRY, hours: 30 }, "hours"],
      [{ ...ENTRY, hours: 0 }, "too-small"],
    ] as const) {
      const r = await draft(input);
      expect(r, word).toMatchObject({ ok: false, code: "invalid" });
      expect((r as { message: string }).message).toContain(word);
      expect((r as { message: string }).message).toMatch(/Nothing was changed/);
    }
    expect(inserts).toEqual([]);
  });

  it("mints no token when that day's hours cannot be read", async () => {
    world.day = { kind: "error" };
    expect(await draft(ENTRY)).toMatchObject({ ok: false, code: "unavailable" });
    // A ledger that is not there is a read that did not answer (no pre-apply
    // branch of the pair's own: root-cause ratchet 4).
    world.day = { kind: "needs-migration" };
    expect(await draft(ENTRY)).toMatchObject({ ok: false, code: "unavailable" });
    // A day read for another organization is not this organization's state.
    world.day = { kind: "ok", organizationId: OTHER_ORG, rows: [] };
    expect(await draft(ENTRY)).toMatchObject({ ok: false, code: "unavailable" });
  });
});

describe("the confirm", () => {
  it("writes ONE row, and it is the row the page writes for the same entry", async () => {
    const token = tokenOf(await draft(ENTRY));
    expect(inserts).toEqual([]);
    const done = (await confirm({ ...ENTRY, confirmationToken: token })) as Ok;
    expect(done).toMatchObject({
      ok: true,
      data: {
        status: "recorded",
        id: "alloc-1",
        actingFor: "Synthetic Build",
        worker: { workerId: WORKER, name: "Synthetic Worker" },
        workDate: "2026-12-18",
        workObject: { workObjectId: SITE, name: "Site A" },
        hours: 7.5,
        structuredDestination: "/dashboard/hours?d=2026-12-18",
      },
    });
    const byConversation = inserts;
    expect(byConversation).toHaveLength(1);

    // The same entry typed on the hours page, in the same world.
    world = fresh();
    inserts = [];
    const fd = new FormData();
    fd.set("worker_id", WORKER);
    fd.set("work_object_id", SITE);
    fd.set("work_date", "2026-12-18");
    fd.set("hours", "7.5");
    expect(await recordAllocationAction({ status: "idle" }, fd)).toMatchObject({ status: "saved" });
    expect(byConversation).toEqual(inserts);
    expect(inserts[0]).toEqual({
      table: "work_hour_allocations",
      organization_id: ORG,
      worker_id: WORKER,
      entered_by: USER,
      work_date: "2026-12-18",
      work_object_id: SITE,
      hours_numeric: 7.5,
      note: null,
      source: "manual",
    });
  });

  it("a token works once: the repeat is refused and no second row exists", async () => {
    const token = tokenOf(await draft(ENTRY));
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: true });
    const again = await confirm({ ...ENTRY, confirmationToken: token });
    expect(again).toMatchObject({ ok: false, code: "confirmation_rejected" });
    expect((again as { message: string }).message).toMatch(/Nothing was changed/);
    expect(inserts).toHaveLength(1);
  });

  it("a repeat is refused even while the day read does not show the first row yet (the spend)", async () => {
    world.dayFollowsWrites = false;
    const token = tokenOf(await draft(ENTRY));
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: true });
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: false, code: "confirmation_rejected" });
    expect(inserts).toHaveLength(1);
  });

  it("a second shift is a new draft and a second row, as a second save is on the page", async () => {
    expect(await confirm({ ...ENTRY, confirmationToken: tokenOf(await draft(ENTRY)) })).toMatchObject({ ok: true });
    const second = (await draft(ENTRY)) as Ok;
    expect((second.data.preview as { alreadyRecordedThatDay: unknown }).alreadyRecordedThatDay).toEqual({
      hours: 7.5,
      entries: 1,
      sameSiteEntries: 1,
    });
    expect(await confirm({ ...ENTRY, confirmationToken: tokenOf(second) })).toMatchObject({ ok: true });
    expect(inserts).toHaveLength(2);
  });

  it("a token is refused for other hours, another day, another person's day having moved, or another caller", async () => {
    const token = tokenOf(await draft(ENTRY));
    for (const changed of [{ ...ENTRY, hours: 8 }, { ...ENTRY, workDate: "2026-12-17" }]) {
      expect(await confirm({ ...changed, confirmationToken: token })).toMatchObject({ ok: false, code: "confirmation_rejected" });
    }
    // Somebody recorded hours for this person on that day in the meantime.
    world.day.rows = [{ id: "meanwhile", workerId: WORKER, workObjectId: SITE, hours: 8, status: "recorded" }];
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: false, code: "confirmation_rejected" });

    world = fresh();
    const mine = tokenOf(await draft(ENTRY));
    world.user = { id: OTHER_USER };
    expect(await confirm({ ...ENTRY, confirmationToken: mine }, callerOf(OTHER_USER))).toMatchObject({
      ok: false,
      code: "confirmation_rejected",
    });
    expect(inserts).toEqual([]);
  });

  it("hours recorded for someone else that day do not void a pending confirmation", async () => {
    const token = tokenOf(await draft(ENTRY));
    world.day.rows = [{ id: "colleague", workerId: STRANGER, workObjectId: SITE, hours: 8, status: "recorded" }];
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: true });
    expect(inserts).toHaveLength(1);
  });

  it("a token minted in one organization is refused after switching to another", async () => {
    const token = tokenOf(await draft(ENTRY));
    // The other workspace, contrived to hold the same person and site ids:
    // only the organization differs.
    world.ctx = { kind: "ok", companyId: COMPANY, organizationId: OTHER_ORG, organizationName: "Second Build", role: "owner" };
    world.day = { kind: "ok", organizationId: OTHER_ORG, rows: [] };
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: false, code: "confirmation_rejected" });
    expect(inserts).toEqual([]);
  });

  it("checks the crew and the site again: a person who left the crew after the draft gets no hours", async () => {
    const token = tokenOf(await draft(ENTRY));
    world.crew = { kind: "ok", rows: [] };
    expect(await confirm({ ...ENTRY, confirmationToken: token })).toMatchObject({ ok: false, code: "invalid" });
    expect(inserts).toEqual([]);
  });

  it("needs the person and the site, and a real token", async () => {
    expect(await confirm({ workDate: "2026-12-18", hours: 8, confirmationToken: "x".repeat(40) })).toMatchObject({ ok: false, code: "invalid" });
    expect(await confirm({ ...ENTRY, confirmationToken: "x".repeat(40) })).toMatchObject({ ok: false, code: "confirmation_rejected" });
    expect(inserts).toEqual([]);
  });
});

describe("rights: the page's own refusal", () => {
  it("a caller with no employer context is refused at the draft and at the confirm, as on the page, and is shown no list", async () => {
    const token = tokenOf(await draft(ENTRY));
    for (const reason of ["company-not-owned", "personal-workspace", "not-a-member", "unauthenticated"]) {
      world.ctx = { kind: "unavailable", reason, activeWorkspaceName: null };
      listCrew.mockClear();
      expect(await draft(ENTRY), reason).toMatchObject({ ok: false, code: "not_authorized" });
      expect(await draft({ workDate: "2026-12-18", hours: 8 }), reason).toMatchObject({ ok: false, code: "not_authorized" });
      expect(await confirm({ ...ENTRY, confirmationToken: token }), reason).toMatchObject({ ok: false, code: "not_authorized" });
      expect(listCrew).not.toHaveBeenCalled();

      const fd = new FormData();
      fd.set("worker_id", WORKER);
      fd.set("work_object_id", SITE);
      fd.set("work_date", "2026-12-18");
      fd.set("hours", "7.5");
      expect(await recordAllocationAction({ status: "idle" }, fd), reason).toEqual({ status: "not-authorized" });
    }
    expect(inserts).toEqual([]);
  });

  it("a bearer caller outside the verified scope, or inside another person's, is refused before anything runs", async () => {
    const outside = await cap("work_hours.allocation.record_draft").run(bearer, ENTRY);
    expect(outside).toMatchObject({ ok: false, code: "not_supported" });
    const foreign = await inScope(() => cap("work_hours.allocation.record_confirm").run(bearer, { ...ENTRY, confirmationToken: "x".repeat(40) }), OTHER_USER);
    expect(foreign).toMatchObject({ ok: false, code: "not_supported" });
    expect(listCrew).not.toHaveBeenCalled();
    expect(dayRead).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });
});
