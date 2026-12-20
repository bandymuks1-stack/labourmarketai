import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ONE WRITE CORE FOR AN HOURS ENTRY. The hours page's action and the
 * assistant capability both record through `recordAllocation`. This pins
 * that the page action is that core and nothing else: for every input the
 * action and the core return the same state and send the same row, and what
 * the action adds is only the stale-screen refusal first and the refresh
 * after a save.
 */
vi.mock("server-only", () => ({}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

const order: string[] = [];
const refuseStaleWorkspace = vi.fn(async (..._a: unknown[]) => {
  order.push("stale-check");
});
vi.mock("@/lib/company/stale-workspace", () => ({
  refuseStaleWorkspace: (...a: unknown[]) => refuseStaleWorkspace(...a),
  displayedWorkspaceOf: (fd: FormData) => fd.get("expectedWorkspaceId"),
}));

const ORG = "00000000-0000-4000-8000-00000000000a";
const COMPANY = "00000000-0000-4000-8000-00000000000c";
const USER = "00000000-0000-4000-8000-0000000000aa";
const WORKER = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKER = "11111111-1111-4111-8111-222222222222";
const SITE = "22222222-2222-4222-8222-222222222222";
const ARCHIVED_SITE = "22222222-2222-4222-8222-333333333333";
const FOREIGN_SITE = "22222222-2222-4222-8222-444444444444";

type World = {
  ctx: unknown;
  crew: unknown;
  objects: unknown;
  user: { id: string } | null;
  insert: { data: { id: string } | null; error: { code?: string } | null };
};
const fresh = (): World => ({
  ctx: { kind: "ok", companyId: COMPANY, organizationId: ORG, organizationName: "Synthetic Build", role: "owner" },
  crew: {
    kind: "ok",
    rows: [
      { workerId: WORKER, profileId: "p-1", displayName: " Synthetic Worker ", email: "private@example.test" },
      { workerId: OTHER_WORKER, profileId: "p-2", displayName: null, email: "second@example.test" },
    ],
  },
  objects: {
    kind: "ok",
    organizationId: ORG,
    rows: [
      { id: SITE, name: "Site A", status: "active" },
      { id: ARCHIVED_SITE, name: "Old site", status: "archived" },
    ],
  },
  user: { id: USER },
  insert: { data: { id: "alloc-1" }, error: null },
});
let world = fresh();
let inserts: { table: string; row: Record<string, unknown>; returning: string }[] = [];

const resolveCtx = vi.fn(async () => {
  order.push("context");
  return world.ctx;
});
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: () => resolveCtx() }));
const listCrew = vi.fn(async (..._a: unknown[]) => world.crew);
vi.mock("@/lib/company/company-workers", () => ({ listActiveCompanyWorkers: (...a: unknown[]) => listCrew(...a) }));
const listObjects = vi.fn(async () => world.objects);
vi.mock("@/lib/objects/objects", () => ({ getOrgWorkObjects: () => listObjects() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => ({
        select: (returning: string) => ({
          single: async () => {
            inserts.push({ table, row, returning });
            return world.insert;
          },
        }),
      }),
    }),
  }),
}));

import { recordAllocationAction } from "./allocations-actions";
import {
  checkAllocationRecord,
  listAllocationChoices,
  recordAllocation,
  type AllocationRecordInput,
} from "./allocations-core";

const VALID: AllocationRecordInput = { workerId: WORKER, workObjectId: SITE, workDate: "2026-12-18", rawHours: "7.5", note: "" };

function form(input: AllocationRecordInput, extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("worker_id", input.workerId);
  fd.set("work_object_id", input.workObjectId);
  fd.set("work_date", input.workDate);
  fd.set("hours", input.rawHours);
  fd.set("note", input.note);
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
}

function reset(change?: (w: World) => void) {
  world = fresh();
  change?.(world);
  inserts = [];
  order.length = 0;
  revalidatePath.mockClear();
  refuseStaleWorkspace.mockClear();
  resolveCtx.mockClear();
  listCrew.mockClear();
  listObjects.mockClear();
}

beforeEach(() => reset());

/** Every input and world the page can meet: [name, input, world change, expected state]. */
type Case = [string, AllocationRecordInput, ((w: World) => void) | undefined, Record<string, unknown>];
const CASES: Case[] = [
  ["a valid entry", VALID, undefined, { status: "saved", allocationId: "alloc-1", workerId: WORKER, workDate: "2026-12-18" }],
  ["a comma decimal and a note", { ...VALID, rawHours: "7,25", note: "second floor" }, undefined, { status: "saved" }],
  ["a worker id that is not an id", { ...VALID, workerId: "nobody" }, undefined, { status: "invalid", field: "worker" }],
  ["a site id that is not an id", { ...VALID, workObjectId: "" }, undefined, { status: "invalid", field: "object" }],
  ["a date that does not exist", { ...VALID, workDate: "2026-02-31" }, undefined, { status: "invalid", field: "date" }],
  ["a note past the limit", { ...VALID, note: "x".repeat(501) }, undefined, { status: "invalid", field: "note" }],
  ["hours that are not a number", { ...VALID, rawHours: "" }, undefined, { status: "invalid", field: "hours", problem: "not-a-number" }],
  ["hours off the quarter", { ...VALID, rawHours: "7.35" }, undefined, { status: "invalid", field: "hours", problem: "not-a-quarter" }],
  ["hours past a day", { ...VALID, rawHours: "25" }, undefined, { status: "invalid", field: "hours", problem: "too-large" }],
  ["zero hours", { ...VALID, rawHours: "0" }, undefined, { status: "invalid", field: "hours", problem: "too-small" }],
  ["no employer context", VALID, (w) => (w.ctx = { kind: "unavailable", reason: "company-not-owned", activeWorkspaceName: null }), { status: "not-authorized" }],
  ["a personal workspace", VALID, (w) => (w.ctx = { kind: "unavailable", reason: "personal-workspace", activeWorkspaceName: null }), { status: "not-authorized" }],
  ["an unreadable crew", VALID, (w) => (w.crew = { kind: "error", message: "private" }), { status: "error" }],
  ["an unreadable site list", VALID, (w) => (w.objects = { kind: "needs-migration" }), { status: "error" }],
  ["a worker who is not on the crew", { ...VALID, workerId: "11111111-1111-4111-8111-999999999999" }, undefined, { status: "invalid", field: "worker" }],
  ["an archived site", { ...VALID, workObjectId: ARCHIVED_SITE }, undefined, { status: "invalid", field: "object" }],
  ["another organization's site", { ...VALID, workObjectId: FOREIGN_SITE }, undefined, { status: "invalid", field: "object" }],
  ["no session", VALID, (w) => (w.user = null), { status: "not-authorized" }],
  ["a database refusal", VALID, (w) => (w.insert = { data: null, error: { code: "42501" } }), { status: "not-authorized" }],
  ["a database without the table", VALID, (w) => (w.insert = { data: null, error: { code: "42P01" } }), { status: "needs-migration" }],
  ["a failed write", VALID, (w) => (w.insert = { data: null, error: { code: "57014" } }), { status: "error" }],
  ["a write that returned no row", VALID, (w) => (w.insert = { data: null, error: null }), { status: "error" }],
];

/** The cases only the write step itself can meet (session, database). */
const WRITE_STEP = ["no session", "a database refusal", "a database without the table", "a failed write", "a write that returned no row"];

describe("the page action and the core are one write", () => {
  it.each(CASES)("%s: same state, same row", async (_name, input, change, expected) => {
    reset(change);
    const viaCore = await recordAllocation(input);
    const coreInserts = inserts;

    reset(change);
    const viaPage = await recordAllocationAction({ status: "idle" }, form(input));

    expect(viaCore).toMatchObject(expected);
    expect(viaPage).toEqual(viaCore);
    expect(inserts).toEqual(coreInserts);
  });

  it("the row is the page's row: the server's organization, the session's person, the manual source, no status", async () => {
    await recordAllocation({ ...VALID, rawHours: "7,25", note: "second floor" });
    expect(inserts).toEqual([
      {
        table: "work_hour_allocations",
        row: {
          organization_id: ORG,
          worker_id: WORKER,
          entered_by: USER,
          work_date: "2026-12-18",
          work_object_id: SITE,
          hours_numeric: 7.25,
          note: "second floor",
          source: "manual",
        },
        returning: "id",
      },
    ]);
    inserts = [];
    await recordAllocation(VALID);
    expect(inserts[0]?.row.note).toBeNull();
  });

  it("neither the organization nor the recorder can come from the input", async () => {
    const forged = { ...VALID, organizationId: "99999999-9999-4999-8999-999999999999", organization_id: "x", enteredBy: "y", entered_by: "z", status: "approved" };
    await recordAllocation(forged as AllocationRecordInput);
    expect(inserts[0]?.row.organization_id).toBe(ORG);
    expect(inserts[0]?.row.entered_by).toBe(USER);
    expect(Object.keys(inserts[0]?.row ?? {}).sort()).toEqual(
      ["entered_by", "hours_numeric", "note", "organization_id", "source", "work_date", "work_object_id", "worker_id"],
    );

    reset();
    await recordAllocationAction({ status: "idle" }, form(VALID, { organization_id: "x", entered_by: "z", status: "approved" }));
    expect(inserts[0]?.row.organization_id).toBe(ORG);
    expect(inserts[0]?.row.entered_by).toBe(USER);
  });

  it("the crew is read for the server's company, and a refusal before the lists reads neither", async () => {
    await recordAllocation(VALID);
    expect(listCrew).toHaveBeenCalledWith(COMPANY);

    reset((w) => (w.ctx = { kind: "unavailable", reason: "not-a-member", activeWorkspaceName: null }));
    await recordAllocation(VALID);
    expect(listCrew).not.toHaveBeenCalled();
    expect(listObjects).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);

    reset();
    await recordAllocation({ ...VALID, rawHours: "7.35" });
    expect(resolveCtx).not.toHaveBeenCalled();
  });
});

describe("what the page action adds to the core is the screen's part only", () => {
  it("refuses a stale screen first, with the workspace the form displayed", async () => {
    await recordAllocationAction({ status: "idle" }, form(VALID, { expectedWorkspaceId: ORG }));
    expect(refuseStaleWorkspace).toHaveBeenCalledWith(ORG);
    expect(order[0]).toBe("stale-check");
    expect(order).toContain("context");
  });

  it("refreshes after a save, and only after a save", async () => {
    await recordAllocationAction({ status: "idle" }, form(VALID));
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");

    reset();
    await recordAllocationAction({ status: "idle" }, form({ ...VALID, workObjectId: ARCHIVED_SITE }));
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("trims what the form carried, as before", async () => {
    const r = await recordAllocationAction(
      { status: "idle" },
      form({ workerId: ` ${WORKER} `, workObjectId: ` ${SITE}`, workDate: "2026-12-18 ", rawHours: " 8 ", note: "  north wing  " }),
    );
    expect(r).toMatchObject({ status: "saved" });
    expect(inserts[0]?.row).toMatchObject({ worker_id: WORKER, work_object_id: SITE, work_date: "2026-12-18", hours_numeric: 8, note: "north wing" });
  });
});

describe("the check and the choice list write nothing", () => {
  it("the check returns exactly what the write will send, with the names a person reads", async () => {
    const checked = await checkAllocationRecord({ ...VALID, rawHours: "7,5" });
    expect(checked).toEqual({
      status: "ready",
      plan: {
        organizationId: ORG,
        organizationName: "Synthetic Build",
        workerId: WORKER,
        workerName: "Synthetic Worker",
        workObjectId: SITE,
        workObjectName: "Site A",
        workDate: "2026-12-18",
        hours: 7.5,
        note: null,
      },
    });
    expect(inserts).toEqual([]);
  });

  it("the check refuses exactly as the write refuses", async () => {
    // Everything decided before the session and the insert: the shape, the
    // employer context and the two allow-lists.
    const decidedByTheCheck = CASES.filter(([name, , , e]) => e.status !== "saved" && !WRITE_STEP.includes(name));
    expect(decidedByTheCheck).toHaveLength(15);
    for (const [, input, change, expected] of decidedByTheCheck) {
      reset(change);
      expect(await checkAllocationRecord(input)).toMatchObject(expected);
      expect(inserts).toEqual([]);
    }
  });

  it("the choice list is the crew and the ACTIVE sites, by name, with no contact detail", async () => {
    const choices = await listAllocationChoices();
    expect(choices).toEqual({
      status: "ready",
      organizationName: "Synthetic Build",
      workers: [
        { workerId: WORKER, name: "Synthetic Worker" },
        { workerId: OTHER_WORKER, name: null },
      ],
      workObjects: [{ workObjectId: SITE, name: "Site A" }],
    });
    expect(JSON.stringify(choices)).not.toContain("example.test");
    expect(inserts).toEqual([]);
  });

  it("the choice list refuses without the employer context, and keeps a failed read apart from an empty one", async () => {
    reset((w) => (w.ctx = { kind: "unavailable", reason: "company-not-owned", activeWorkspaceName: null }));
    expect(await listAllocationChoices()).toEqual({ status: "not-authorized" });
    expect(listCrew).not.toHaveBeenCalled();

    reset((w) => (w.crew = { kind: "error", message: "private" }));
    expect(await listAllocationChoices()).toEqual({ status: "error" });

    reset((w) => (w.objects = { kind: "needs-migration" }));
    expect(await listAllocationChoices()).toEqual({ status: "needs-migration" });
  });
});
