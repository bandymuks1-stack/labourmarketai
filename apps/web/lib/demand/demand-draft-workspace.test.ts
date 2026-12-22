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
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], active: "" }));

function table() {
  let rows = db.rows.filter((r) => !r.hidden);
  let patch: Row | null = null;
  // The unique index sees every row, hidden ones too.
  const taken = (r: Row) =>
    db.rows.some((o) => o !== r && o.status === "draft" && r.status === "draft" && o.profile_id === r.profile_id && o.kind === patch?.kind);
  const run = () => {
    if (patch?.kind && rows.some(taken)) return { data: null, error: { code: "23505", message: "duplicate key" } };
    if (patch) for (const r of rows) Object.assign(r, patch);
    return { data: rows, error: null };
  };
  const q = {
    select: () => q,
    order: () => q,
    limit: () => q,
    update: (values: Row) => ((patch = values), q),
    eq: (column: string, value: unknown) => ((rows = rows.filter((r) => r[column] === value)), q),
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
/** One draft per person and kind, as `save_demand_draft` keeps it. */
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

import { deleteDemandDraft, getDemandDraft } from "./demand-drafts";
import { saveDemandDraftAction } from "./demand-drafts-actions";
import { getOwnDemandPrefillById, getOwnLastDemandPrefill, toDemandPrefill } from "./demand-request";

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
  rpc.mockReset();
  rpc.mockImplementation(async (name: string, args: Row) => {
    if (name === "save_customer_request") {
      const id = `new-${db.rows.length}`;
      db.rows.push({ id, profile_id: ME, kind: null, status: "draft", organization_id: null, country: null, title: args.p_title, payload: {} });
      return { data: id, error: null };
    }
    const row = db.rows.find((r) => r.profile_id === ME && r.kind === args.p_kind && r.status === "draft")!;
    Object.assign(row, { title: args.p_title ?? row.title, payload: args.p_payload, organization_id: row.organization_id ?? args.p_organization_id });
    return { data: row.id, error: null };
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

  it.each([false, true])("hidden %s: refuses to save, and nothing of the need is sent", async (hidden) => {
    db.rows[0]!.hidden = hidden;
    const before = structuredClone(db.rows[0]);
    expect(await saveDemandDraftAction("company_request", { title: "Masons", capabilities: "Need of B", estimate: { rate: 31 } })).toEqual({ refused: "other_organization" });
    expect(sent()).not.toMatch(/Masons|Need of B|31/);
    expect(db.rows[0]).toEqual(before);
    // The empty row that asked is out of the way, and says nothing.
    expect(db.rows.slice(1)).toMatchObject([{ status: "closed", kind: null, title: "—", payload: {} }]);
    expect(await getDemandDraft("company_request")).toBeNull();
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

  it("a refused save leaves no empty draft behind", async () => {
    db.rows = [];
    const write = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args: Row) =>
      name === "save_customer_request" ? write(name, args) : { data: null, error: { code: "42501", message: "not_authorized" } },
    );
    await expect(saveDemandDraftAction("company_request", { capabilities: "x" })).rejects.toThrow("save failed");
    expect(db.rows).toMatchObject([{ status: "closed", closed_outcome: "discarded" }]);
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

  it("a draft without a role opens with an empty one, not a dash", async () => {
    db.rows = [];
    await saveDemandDraftAction("company_request", { capabilities: "x" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, fields: { role: "" } });
    Object.assign(db.rows[0]!, { status: "submitted" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, source: "request", fields: { role: "" } });
  });
});
