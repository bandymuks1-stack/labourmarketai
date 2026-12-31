import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A DRAFT STAYS IN ITS ORGANIZATION. It holds rates and margins, and the
 * managers of its organization can read it: acting for B, the person neither
 * sees A's draft nor writes B's need into it nor closes it. That holds too
 * after they left A, when row security hides the draft from them (`hidden`).
 */
const ME = "00000000-0000-4000-8000-000000000001";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], active: "", perOrganization: false, noOutcome: "" }));

function table() {
  let rows = db.rows.filter((r) => !r.hidden);
  let patch: Row | null = null;
  let exact = false;
  // The unique index sees every row, hidden ones too.
  const taken = (r: Row) =>
    db.rows.some((o) => o !== r && o.status === "draft" && r.status === "draft" && o.profile_id === r.profile_id && o.kind === patch?.kind && (!db.perOrganization || o.organization_id === r.organization_id));
  const run = () => {
    if (patch?.closed_outcome && db.noOutcome) {
      return { data: null, error: { code: db.noOutcome, message: "no closed_outcome column" } };
    }
    if (patch?.kind && rows.some(taken)) return { data: null, error: { code: "23505", message: "duplicate key" } };
    if (patch) for (const r of rows) Object.assign(r, patch);
    return { data: rows, error: null, count: exact ? rows.length : null };
  };
  const q = {
    select: () => q,
    // Ascending, empty last, as the database sorts.
    order: (column: string) => (
      column === "organization_id" && (rows = [...rows].sort((a, b) => Number(a.organization_id === null) - Number(b.organization_id === null))), q
    ),
    limit: () => q,
    update: (values: Row, options?: { count: string }) => {
      exact = options?.count === "exact";
      patch = values;
      return q;
    },
    eq: (column: string, value: unknown) => (
      (rows = rows.filter((r) => (column === "payload" ? JSON.stringify(r.payload) === value : r[column] === value))), q
    ),
    is: (column: string) => ((rows = rows.filter((r) => r[column] === null)), q),
    contains: (column: string, part: Row) => (
      (rows = rows.filter((r) => Object.entries(part).every(([k, v]) => (r[column] as Row)[k] === v))), q
    ),
    or: (filter: string) => {
      const [, org, me] = /^organization_id\.eq\.([^,]+),and\(organization_id\.is\.null,profile_id\.eq\.([^)]+)\)$/.exec(filter)!;
      rows = rows.filter((r) => r.organization_id === org || (r.organization_id === null && r.profile_id === me));
      return q;
    },
    maybeSingle: async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    },
    then: (done: (v: unknown) => unknown) => done(run()),
  };
  return q;
}
/** One draft per person and kind, as before 20261222170000; with `db.perOrganization`, one per
 *  organization too, as production keeps it since. */
const rpc = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: ME } } }) }, from: () => table(), rpc }),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: true, organizationId: db.active }),
}));
vi.mock("@/lib/billing/open-needs-gate", () => ({ gateOpenNeeds: async () => ({ allowed: true }) }));
vi.mock("@/lib/telemetry/actions", () => ({ recordTelemetryEvent: async () => undefined }));
vi.mock("@/lib/telemetry/server-locale", () => ({ serverEventLocale: async () => "en" }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => undefined }));
vi.mock("@/lib/demand/demand-written-language", () => ({ demandWrittenLanguage: async () => "en" }));
vi.mock("@/lib/scouting/auto-match", () => ({ runAutoMatchForDemand: async () => undefined }));

import { listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import { deleteDemandDraft, getDemandDraft, openEmptyDraft } from "./demand-drafts";
import { EMPTY_DRAFT_PAYLOAD, isLabourDemandRow } from "./market-direction";
import { deleteDemandDraftAction, saveDemandDraftAction } from "./demand-drafts-actions";
import { getOwnDemandPrefillById, getOwnLastDemandPrefill, toDemandPrefill } from "./demand-request";

/** The same client the module makes, for the calls that take one. */
const client = () => ({ from: () => table(), rpc }) as unknown as SupabaseClient;
const ID = "00000000-0000-4000-8000-0000000000d1";
const draftOf = (organization_id: string | null): Row => ({
  id: ID,
  profile_id: ME,
  kind: "company_request",
  status: "draft",
  organization_id,
  title: "Tilers",
  country: "LT",
  payload: { title: "Tilers", capabilities: "Two tilers", country: "LT", estimate: { rate: 20.4 } },
});

/** What the database was sent through its functions, as one text. */
const sent = () => JSON.stringify(rpc.mock.calls);

beforeEach(() => {
  db.rows = [draftOf(A)];
  db.perOrganization = false;
  db.noOutcome = "";
  rpc.mockReset();
  rpc.mockImplementation(async (name: string, args: Row) => {
    if (name === "save_customer_request") {
      const id = `new-${db.rows.length}`;
      db.rows.push({ id, profile_id: ME, kind: null, status: "draft", organization_id: null, country: null, title: args.p_title, payload: {} });
      return { data: id, error: null };
    }
    const row = db.rows.find((r) => r.profile_id === ME && r.kind === args.p_kind && r.status === "draft" && (!db.perOrganization || [null, args.p_organization_id].includes(r.organization_id as null)))!;
    if (args.p_kind === "buyer_request") {
      const expected = args.p_buyer_view as { id: string | null; updatedAt: string | null };
      if (expected.id !== row.id || expected.updatedAt !== row.updated_at) {
        return { error: { code: "P0001", message: "buyer_draft_changed" } };
      }
    }
    Object.assign(row, { title: args.p_title ?? row.title, payload: args.p_payload, organization_id: row.organization_id ?? args.p_organization_id });
    return { data: row.id, error: null };
  });
});

describe("private buyer notes", () => {
  const view = { viewerId: ME, draftId: ID, updatedAt: "2026-01-01T10:00:00Z" };
  beforeEach(() => {
    db.rows = [{ ...draftOf(null), kind: "buyer_request", updated_at: view.updatedAt, payload: { notes: "kept" } }];
  });

  it("keeps an organization buyer draft out of private notes even for the same person", async () => {
    const personal = db.rows[0]!;
    const organization = { ...personal, id: B, organization_id: B, payload: { notes: "organization" } };
    db.rows = [organization];
    expect(await getDemandDraft("buyer_request")).toBeNull();
    db.rows.push(personal);
    expect(await getDemandDraft("buyer_request")).toMatchObject({ id: ID, payload: { notes: "kept" } });
    await deleteDemandDraftAction("buyer_request", ID, view);
    expect(await getDemandDraft("buyer_request")).toBeNull();
    expect(db.rows[0]).toMatchObject({ id: B, status: "draft", payload: { notes: "organization" } });
  });

  it.each([undefined, { ...view, viewerId: A }])("refuses a stale or unbound buyer form before writing (%s)", async (displayed) => {
    const before = structuredClone(db.rows);
    await expect(saveDemandDraftAction("buyer_request", { notes: "other" }, displayed)).rejects.toThrow("Buyer changed");
    await expect(deleteDemandDraftAction("buyer_request", ID, displayed)).rejects.toThrow("Buyer changed");
    expect(rpc).not.toHaveBeenCalled();
    expect(db.rows).toEqual(before);
  });

  it.each([{ id: B }, { updated_at: "2026-01-01T10:01:00Z" }])("leaves a replacement or newer revision untouched (%o)", async (replacement) => {
    Object.assign(db.rows[0]!, replacement);
    const before = structuredClone(db.rows);
    await expect(deleteDemandDraftAction("buyer_request", ID, view)).rejects.toThrow("Draft changed");
    await expect(saveDemandDraftAction("buyer_request", { notes: "stale" }, view)).rejects.toThrow("buyer_draft_changed");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(db.rows).toEqual(before);
  });

  it.each(["PGRST202", "42883"])("never retries a conditional first save on the old API (%s)", async (code) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code, message: "missing function" } });
    const first = { viewerId: ME, draftId: null, updatedAt: null };
    await expect(saveDemandDraftAction("buyer_request", { notes: "new" }, first)).rejects.toThrow("missing function");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_demand_draft_v2", expect.objectContaining({
      p_organization_id: null, p_buyer_view: { id: null, updatedAt: null },
    }));
  });

  it.each(["42703", "PGRST204"])("requires an exact buyer close even without closed_outcome (%s)", async (code) => {
    db.noOutcome = code;
    const stale = { ...view, updatedAt: "2025-12-31T23:59:59Z" };
    await expect(deleteDemandDraftAction("buyer_request", ID, stale)).rejects.toThrow("Draft changed");
    expect(db.rows[0]!.status).toBe("draft");
    await deleteDemandDraftAction("buyer_request", ID, view);
    expect(db.rows[0]!.status).toBe("closed");
    expect(db.rows[0]).not.toHaveProperty("closed_outcome");
  });

  it("keeps the reviewed note at the existing limit, then closes only that draft", async () => {
    const notes = "a".repeat(4000);
    const saved = await saveDemandDraftAction("buyer_request", { notes, audio: "never stored" }, view);
    expect(saved).toMatchObject({ id: ID, profile_id: ME, payload: { notes } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(sent()).not.toContain("never stored");
    db.rows.push({ ...db.rows[0], id: "another" });
    await deleteDemandDraftAction("buyer_request", ID, view);
    expect(db.rows.map((row) => row.status)).toEqual(["closed", "draft"]);
  });
});

describe("acting for B while a draft of A is open", () => {
  beforeEach(() => void (db.active = B));

  it("reads nothing of A", async () => {
    expect(await getOwnLastDemandPrefill("hire_workers")).toEqual({ found: false });
    expect(await getOwnDemandPrefillById("hire_workers", ID)).toEqual({ found: false });
    expect(await getDemandDraft("company_request")).toBeNull();
    db.rows[0]!.status = "submitted";
    expect(await getOwnLastDemandPrefill("hire_workers")).toEqual({ found: false });
  });

  const needOfB = { title: "Masons", capabilities: "Need of B", estimate: { rate: 31 } };

  it("visible: asks the index; with one draft per organization B gets its own", async () => {
    const before = structuredClone(db.rows[0]);
    expect(await saveDemandDraftAction("company_request", needOfB)).toEqual({ refused: "other_organization" });
    expect(sent()).not.toMatch(/Masons|Need of B|31/);
    db.perOrganization = true;
    expect(await saveDemandDraftAction("company_request", needOfB)).toMatchObject({ payload: { capabilities: "Need of B" } });
    expect(db.rows[0]).toEqual(before);
    expect(db.rows.slice(1)).toMatchObject([{ kind: "company_request", organization_id: B, status: "draft" }]);
  });

  it("hidden: refuses to save, nothing of the need is sent, one empty draft at most is kept", async () => {
    db.rows[0]!.hidden = true;
    const before = structuredClone(db.rows[0]);
    for (let i = 0; i < 3; i++) {
      expect(await saveDemandDraftAction("company_request", needOfB)).toEqual({ refused: "other_organization" });
    }
    expect(sent()).not.toMatch(/Masons|Need of B|31/);
    expect(db.rows[0]).toEqual(before);
    expect(db.rows.slice(1)).toMatchObject([{ status: "draft", kind: null, title: "—", payload: EMPTY_DRAFT_PAYLOAD }]);
    expect(isLabourDemandRow(db.rows[1] as { kind: null; payload: unknown })).toBe(false);
    expect(await getDemandDraft("company_request")).toBeNull();
    // A's draft is gone: the kept row becomes B's draft.
    db.rows[0]!.status = "submitted";
    expect(await saveDemandDraftAction("company_request", needOfB)).toMatchObject({ id: db.rows[1]!.id, payload: { capabilities: "Need of B" } });
    expect(db.rows).toHaveLength(2);
    expect(isLabourDemandRow(db.rows[1] as { kind: string; payload: unknown })).toBe(true);
  });

  it("saved into B's draft opened meanwhile: the row opened for this save is empty again", async () => {
    db.rows = [];
    db.perOrganization = true;
    const write = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args: Row) => {
      if (name === "save_customer_request") return write(name, args);
      const mine = { ...draftOf(B), id: "b", payload: args.p_payload };
      db.rows.push(mine);
      return { data: mine.id, error: null };
    });
    expect(await saveDemandDraftAction("company_request", needOfB)).toMatchObject({ id: "b" });
    expect(db.rows).toMatchObject([{ kind: null, payload: EMPTY_DRAFT_PAYLOAD }, { id: "b", kind: "company_request" }]);
  });

  it("two first saves at once: neither is told of another organization", async () => {
    db.rows = [];
    const saves = [1, 2].map((n) => saveDemandDraftAction("company_request", { capabilities: `Need ${n}` }));
    for (const saved of await Promise.all(saves)) expect(saved).toMatchObject({ draft_type: "company_request" });
    expect(db.rows.filter((r) => r.kind !== null)).toHaveLength(1);
  });

  it("a row another save took first is left to that save", async () => {
    db.rows = [];
    const write = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args: Row) => {
      const answer = await write(name, args);
      // Between the two writes the other save gives the row its kind.
      if (name === "save_customer_request") db.rows[0]!.kind = "company_request";
      return answer;
    });
    expect(await openEmptyDraft(client(), ME, "company_request")).toBeNull();
    expect(db.rows).toMatchObject([{ kind: "company_request", payload: {} }]);
  });

  it("the buyer room hides the empty draft and nothing else", async () => {
    const row = { ...draftOf(null), kind: null, title: "—", payload: EMPTY_DRAFT_PAYLOAD };
    db.rows = [row, { ...row, id: "sent", status: "submitted" }, { ...row, id: "need", kind: "buyer_request" }, { ...row, id: "plain", payload: {} }];
    const read = await listOwnCustomerRequests();
    expect(read.kind === "ok" && read.rows.map((r) => r.id)).toEqual(["sent", "need", "plain"]);
  });

  it("a draft that cannot be read back is not saved", async () => {
    db.rows = [];
    const write = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args: Row) => {
      const answer = await write(name, args);
      if (name !== "save_customer_request") db.rows[0]!.hidden = true;
      return answer;
    });
    await expect(saveDemandDraftAction("company_request", { capabilities: "x" })).rejects.toThrow("save failed");
  });

  it("a refused save leaves nothing to continue", async () => {
    db.rows = [];
    const write = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args: Row) =>
      name === "save_customer_request" ? write(name, args) : { data: null, error: { code: "42501", message: "not_authorized" } },
    );
    await expect(saveDemandDraftAction("company_request", { capabilities: "x" })).rejects.toThrow("save failed");
    expect(db.rows).toMatchObject([{ kind: null, payload: EMPTY_DRAFT_PAYLOAD }]);
    expect(await getDemandDraft("company_request")).toBeNull();
  });

  it("does not close it after B's need is sent", async () => {
    await deleteDemandDraft("company_request");
    expect(db.rows[0]!.status).toBe("draft");
  });
});

describe("in its own organization", () => {
  beforeEach(() => void (db.active = A));

  it("opens, saves and closes; a cleared role and country stay cleared", async () => {
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, source: "draft", fields: { role: "Tilers", country: "LT" } });
    expect(await saveDemandDraftAction("company_request", { capabilities: "Two tilers" })).toMatchObject({ id: ID });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, fields: { role: "", country: null, description: "Two tilers" } });
    await deleteDemandDraft("company_request");
    expect(db.rows[0]!.status).toBe("closed");
  });

  it("the organization's draft opens before one without an organization", async () => {
    db.rows.unshift({ ...draftOf(null), id: "none", title: "Personal", payload: { title: "Personal", capabilities: "x" } });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ sourceId: ID });
    expect(await getDemandDraft("company_request")).toMatchObject({ id: ID });
  });

  it("sending closes only the draft that was sent", async () => {
    const other = { ...draftOf(null), id: "00000000-0000-4000-8000-0000000000d2" };
    db.rows.push(other);
    await deleteDemandDraft("company_request", ID);
    expect(db.rows.map((r) => r.status)).toEqual(["closed", "draft"]);
  });

  it("a draft without an organization is taken over by the one that saves it", async () => {
    db.rows = [draftOf(null)];
    expect(await saveDemandDraftAction("company_request", { title: "Masons", capabilities: "x" })).toMatchObject({ id: ID });
    expect(db.rows[0]!.organization_id).toBe(A);
  });

  it("a draft an agency wrote for the client has only the columns: its role is kept", () => {
    const row = { ...draftOf(A), payload: {}, need_summary: "Two tilers" };
    expect(toDemandPrefill(row)).toMatchObject({ source: "draft", fields: { role: "Tilers", description: "Two tilers" } });
    expect(toDemandPrefill({ ...row, title: "—" })).toMatchObject({ fields: { role: "" } });
  });

  it("the form's save has the last answer, also a cleared one; columns only fill what it never asked", () => {
    const columns = { ...draftOf(A), need_summary: "The agency's words", team_size: 5, role_or_work_type: "welder" };
    const fields = (row: Row) => (toDemandPrefill(row) as { fields: Row }).fields;
    const saved = { capabilities: "My words", teamSize: "8", workType: "mason" };
    expect(fields({ ...columns, payload: saved })).toMatchObject({ description: "My words", teamSize: 8, workType: "mason" });
    expect(fields({ ...columns, payload: { capabilities: "My words" } })).toMatchObject({ role: "", description: "My words", teamSize: null, workType: null });
    // Not saved by the form, or sent: the columns.
    const stored = { role: "Tilers", description: "The agency's words", teamSize: 5, workType: "welder" };
    expect(fields({ ...columns, payload: {} })).toMatchObject(stored);
    expect(fields({ ...columns, status: "submitted", payload: saved })).toMatchObject(stored);
  });

  it("a draft without a role opens with an empty one, not a dash", async () => {
    db.rows = [];
    await saveDemandDraftAction("company_request", { capabilities: "x" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, fields: { role: "" } });
    Object.assign(db.rows[0]!, { status: "submitted" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, source: "request", fields: { role: "" } });
  });
});
