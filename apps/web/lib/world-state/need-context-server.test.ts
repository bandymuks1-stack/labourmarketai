import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The `need` entity's loader — which read answers, and what each branch says.
 *
 * Pinned:
 *   • with an employer workspace the row comes from that workspace's needs
 *     read (`listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS)`); the viewer's own
 *     row that read does not return (a buyer-kind request, or another
 *     workspace's) falls back to the buyer room's own read and opens as the
 *     buyer room shows it — no organization fact — and only a row neither
 *     read returns is "gone";
 *   • without one it comes from the buyer room's own read
 *     (`listOwnCustomerRequests()`), and the interest and progress readers
 *     are never called — no candidates chip either;
 *   • an offer is not a need; a failed read is not "gone"; a row past the
 *     read's bound is unknown, not "gone".
 *
 * The copy is the real `messages/lt.json`.
 */

const WEB = process.cwd();
const lt = JSON.parse(readFileSync(join(WEB, "messages/lt.json"), "utf8")) as Record<string, unknown>;
const lookup = (path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], lt);
const panel = (key: string) => lookup(`workspace.panel.${key}`) as string;

const getUserMock = vi.fn();
const employerMock = vi.fn();
const listMock = vi.fn();
const progressMock = vi.fn();
const pendingMock = vi.fn();

vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => "lt"),
  getTranslations: vi.fn(async (ns?: string) => {
    const full = (key: string) => (ns ? `${ns}.${key}` : key);
    const t = (key: string, values?: Record<string, string | number>) => {
      const raw = lookup(full(key));
      if (typeof raw !== "string") return full(key);
      return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
    };
    (t as unknown as { has: (k: string) => boolean }).has = (key: string) =>
      typeof lookup(full(key)) === "string";
    return t;
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: getUserMock } })),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: (...a: unknown[]) => employerMock(...a),
}));
vi.mock("@/lib/buyer/customer-requests", () => ({
  EMPLOYER_DEMAND_KINDS: ["company_request", "agency_offer"],
  listOwnCustomerRequests: (...a: unknown[]) => listMock(...a),
}));
vi.mock("@/lib/demand/need-progress-read", () => ({
  loadNeedProgress: (...a: unknown[]) => progressMock(...a),
}));
vi.mock("@/lib/opportunities/interest", () => ({
  listPendingInterestCountsForCompany: (...a: unknown[]) => pendingMock(...a),
}));

const { resolveNeedContext } = await import("./need-context-server");

const ID = "c0ffee00-1111-4222-8333-444455556666";
const OTHER = "c0ffee00-1111-4222-8333-777788889999";

function row(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    profileId: "u1",
    customerId: null,
    title: "Plytelių klojėjai mokyklai",
    needSummary: null,
    country: "LT",
    location: "Kaunas",
    roleOrWorkType: null,
    teamSize: 3,
    startPeriod: null,
    duration: null,
    languageRequirement: null,
    notes: null,
    payload: null,
    status: "submitted",
    manualReviewNote: null,
    createdAt: "2026-12-02T10:00:00Z",
    updatedAt: "2026-12-02T10:00:00Z",
    direction: "demand",
    closedOutcome: null,
    ...over,
  };
}

beforeEach(() => {
  for (const m of [getUserMock, employerMock, listMock, progressMock, pendingMock]) m.mockReset();
  getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
  progressMock.mockResolvedValue({ kind: "ok", byNeed: new Map() });
  pendingMock.mockResolvedValue(new Map([[ID, 2]]));
});

describe("the employer branch", () => {
  beforeEach(() => {
    employerMock.mockResolvedValue({ ok: true, companyId: "co1", organizationId: "org1" });
  });

  it("reads the active workspace's needs and offers the need's candidates", async () => {
    listMock.mockResolvedValue({ kind: "ok", rows: [row()] });
    const res = await resolveNeedContext(ID);
    expect(listMock).toHaveBeenCalledWith(["company_request", "agency_offer"]);
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    expect(res.view.ref).toEqual({ type: "need", id: ID });
    expect(progressMock).toHaveBeenCalledWith([ID]);
    expect(pendingMock).toHaveBeenCalledTimes(1);
    expect(res.view.actions).toEqual([
      { kind: "chip", chipId: `demand:${ID}`, label: lookup("demandReadback.scoutLink") },
    ]);
    // The status is the lifecycle chip's word for a submitted need.
    expect(res.view.facts[0].value).toBe(lookup("marketLifecycle.states.active"));
  });

  it("the viewer's own row this workspace's read does not carry opens as the buyer room shows it", async () => {
    listMock
      .mockResolvedValueOnce({ kind: "ok", rows: [row({ id: OTHER })] })
      .mockResolvedValueOnce({ kind: "ok", rows: [row()] });
    const res = await resolveNeedContext(ID);
    expect(listMock.mock.calls).toEqual([[["company_request", "agency_offer"]], []]);
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    // No organization fact for a row outside this workspace's read.
    expect(progressMock).not.toHaveBeenCalled();
    expect(pendingMock).not.toHaveBeenCalled();
    expect(res.view.actions).toEqual([]);
  });

  it("a row neither read returns is gone", async () => {
    listMock.mockResolvedValue({ kind: "ok", rows: [row({ id: OTHER })] });
    const res = await resolveNeedContext(ID);
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ kind: "unavailable", reason: panel("unavailableGone") });
  });

  it("a failed fallback read says so — never 'gone'", async () => {
    listMock
      .mockResolvedValueOnce({ kind: "ok", rows: [] })
      .mockResolvedValueOnce({ kind: "error", message: "boom" });
    expect(await resolveNeedContext(ID)).toEqual({
      kind: "unavailable",
      reason: panel("unavailableGeneric"),
    });
  });

  it("a row past the read's bound is unknown, not gone", async () => {
    listMock.mockResolvedValue({
      kind: "ok",
      rows: Array.from({ length: 50 }, (_, i) => row({ id: `c0ffee00-1111-4222-8333-${String(i).padStart(12, "0")}` })),
    });
    const res = await resolveNeedContext(ID);
    expect(res).toEqual({ kind: "unavailable", reason: panel("unavailableGeneric") });
  });

  it("an offer is not a need", async () => {
    listMock.mockResolvedValue({ kind: "ok", rows: [row({ direction: "supply" })] });
    const res = await resolveNeedContext(ID);
    expect(res).toEqual({ kind: "unavailable", reason: panel("unavailableUnknownType") });
  });

  it("a failed read says so — never 'gone'", async () => {
    listMock.mockResolvedValue({ kind: "error", message: "boom" });
    expect(await resolveNeedContext(ID)).toEqual({
      kind: "unavailable",
      reason: panel("unavailableGeneric"),
    });
  });
});

describe("the buyer branch (no employer workspace)", () => {
  beforeEach(() => {
    employerMock.mockResolvedValue({ ok: false, reason: "personal-workspace" });
  });

  it("reads the buyer room's own requests and finds the submitted one", async () => {
    listMock.mockResolvedValue({ kind: "ok", rows: [row()] });
    const res = await resolveNeedContext(ID);
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(listMock.mock.calls[0]).toEqual([]);
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    // No interest, no progress surface in the buyer room: not read, not shown.
    expect(progressMock).not.toHaveBeenCalled();
    expect(pendingMock).not.toHaveBeenCalled();
    expect(res.view.actions).toEqual([]);
    expect(res.view.facts.some((f) => f.label === lookup("demandReadback.progress.label"))).toBe(false);
  });
});

describe("before any read", () => {
  it("an id that cannot name a row reads nothing", async () => {
    const res = await resolveNeedContext("not-a-uuid");
    expect(res).toEqual({ kind: "unavailable", reason: panel("unavailableGone") });
    expect(listMock).not.toHaveBeenCalled();
  });
});
