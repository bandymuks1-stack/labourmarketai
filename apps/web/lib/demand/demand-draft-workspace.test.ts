import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A DRAFT STAYS IN ITS ORGANIZATION. It holds rates and margins, and the
 * managers of its organization can read it: acting for B, the person neither
 * sees A's draft nor writes B's need into it nor closes it.
 */
const ME = "00000000-0000-4000-8000-000000000001";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], active: "" }));

function table() {
  let rows = db.rows;
  let patch: Row | null = null;
  const run = () => {
    if (patch) for (const r of rows) Object.assign(r, patch);
    return rows;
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
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (done: (v: unknown) => unknown) => done({ data: run(), error: null }),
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
import { getOwnDemandPrefillById, getOwnLastDemandPrefill } from "./demand-request";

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

beforeEach(() => {
  db.rows = [draftOf(A)];
  rpc.mockReset();
  rpc.mockImplementation(async (_name: string, args: Row) => {
    let row = db.rows.find((r) => r.profile_id === ME && r.kind === args.p_kind && r.status === "draft");
    if (!row) db.rows.push((row = { id: "new", profile_id: ME, kind: args.p_kind, status: "draft", organization_id: null, country: null, title: "—" }));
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

  it("refuses to save, before any write", async () => {
    const before = structuredClone(db.rows);
    expect(await saveDemandDraftAction("company_request", { capabilities: "Need of B" })).toEqual({ refused: "other_organization" });
    expect(rpc).not.toHaveBeenCalled();
    expect(db.rows).toEqual(before);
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

  it("a draft without a role opens with an empty one, not a dash", async () => {
    db.rows = [];
    await saveDemandDraftAction("company_request", { capabilities: "x" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, fields: { role: "" } });
    Object.assign(db.rows[0]!, { status: "submitted" });
    expect(await getOwnLastDemandPrefill("hire_workers")).toMatchObject({ found: true, source: "request", fields: { role: "" } });
  });
});
