import { beforeEach, expect, it, vi } from "vitest";
import { listPlannableWorkers, listRentalWorkerOptions } from "@/lib/planning/work-plan";
import { setListingRentalPersonAction } from "./listing-purchases";

const boundary = vi.hoisted(() => ({ focused: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("./listing-purchases-read", () => ({ readProjectRentalPurchase: boundary.focused }));
const records: Record<string, Record<string, unknown>[]> = {
  organizations: [{ id: "A", legacy_company_id: "a" }, { id: "B", legacy_company_id: "b" }],
  company_workers: ["a", "b"].map(company => ({ company_id: company, worker_id: company, status: "active",
    workers: { id: company, display_name: company } })),
  company_worker_engagements: [{ company_id: "a", worker_id: "ab", status: "active", workers: { id: "ab", display_name: "ab" } }],
  engagement_contexts: [], company_memberships: [{ profile_id: "pm", organization_id: "A", status: "active", role: "manager" }],
  workers: [{ id: "manager", profile_id: "pm", display_name: "manager" }],
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) }, rpc: boundary.rpc,
  from(table: string) {
    let rows = records[table] ?? [];
    const query = {
      select: () => query,
      eq: (field: string, value: unknown) => { rows = rows.filter(r => r[field] === value); return query; },
      in: (field: string, values: unknown[]) => { rows = rows.filter(r => values.includes(r[field])); return query; },
      limit: (cap: number) => Promise.resolve({ data: rows.slice(0, cap) }),
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null }),
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows }).then(done),
    };
    return query;
  },
}) }));

beforeEach(() => {
  vi.clearAllMocks();
  boundary.rpc.mockResolvedValue({ data: "ok", error: null });
});

it("limits the legacy roster to the rental organization even when both companies are visible", async () => {
  records.company_workers.push({ company_id: "b", worker_id: "ab", status: "active", workers: { id: "ab", display_name: "ab" } });
  for (const surface of ["project", "purchases"] as const) {
    expect((await listRentalWorkerOptions("A", surface)).people.map(p => p.workerId)).toEqual(["a", "ab", "manager"]);
    expect((await listRentalWorkerOptions("B", surface)).people.map(p => p.workerId)).toEqual(["ab", "b"]);
  }
  expect(await listRentalWorkerOptions("missing", "project")).toEqual({ people: [], incomplete: true, legacyAgency: false });
  records.organizations.push({ id: "agency", legacy_agency_id: "legacy" });
  expect(await listRentalWorkerOptions("agency", "project")).toEqual({ people: [], incomplete: true, legacyAgency: true });
  const retained = await listRentalWorkerOptions("agency", "purchases");
  expect(retained.incomplete).toBe(true);
  expect(retained.people.map(p => p.workerId)).toEqual(["a", "ab", "b"]);
  expect(boundary.rpc).not.toHaveBeenCalled();
  expect((await listPlannableWorkers()).map(p => p.workerId)).toEqual(["a", "ab", "b"]);
});
it("rechecks the project and renter on both save and removal, before calling the existing RPC", async () => {
  const scope = { projectId: "12afc6ff-fecc-4295-b167-1294e34ec5ad", organizationId: "e4c63511-0e91-42e5-b64e-cb34cea8d327" };
  const days = { startsOn: "2090-02-01", endsOn: "2090-02-04" };
  for (const change of [days, null]) {
    expect(await setListingRentalPersonAction("r", "worker", change, { ...scope, projectId: "" })).toBe("not_found");
  }
  expect(boundary.focused).not.toHaveBeenCalled();
  boundary.focused.mockResolvedValue(null);
  for (const change of [days, null]) expect(await setListingRentalPersonAction("r", "worker", change, scope)).toBe("not_found");
  expect(boundary.rpc).not.toHaveBeenCalled();
  boundary.focused.mockResolvedValue({ id: "r" });
  expect(await setListingRentalPersonAction("r", "worker", days, scope)).toBe("ok");
  expect(boundary.focused).toHaveBeenLastCalledWith(scope, "r");
  expect(boundary.rpc).toHaveBeenCalledWith("set_listing_rental_person_v1", {
    p_rental_id: "r", p_worker_id: "worker", p_starts_on: days.startsOn, p_ends_on: days.endsOn,
  });
});
