import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const SIGNED_IN_PROFILE = "e56b5f2b-7e98-4f27-93d0-1f092fa6e0f5";
const WORKER = "f29efc9b-fcea-41a7-86f2-4ab3e593bd21";
const OTHER_WORKER = "dd7e16a1-ea95-4d2c-bd36-0a420e30d739";
const ORGANIZATION = "0734d46d-47e8-4327-ace1-543f5b1eb73b";
const OTHER_ORGANIZATION = "3838016f-4405-443d-a958-f74b477a0ba9";
const DEMAND = "70a4414b-ef60-4a4e-a814-0f1e6cf7bb77";
const OTHER_DEMAND = "038b1aed-be26-43b7-99cb-56310e51478f";
const SIGNAL = "43da9d74-d7d7-41e6-81b5-78ed4b749f16";
const OTHER_SIGNAL = "6eaeef31-ee19-45df-8e50-d160ae4073de";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  employer: vi.fn(),
  worker: vi.fn(),
  platform: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: mocks.employer }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: mocks.worker }));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitDemandInterestNotification: vi.fn(),
  emitDemandInterestResponseNotification: vi.fn(),
}));
vi.mock("@/lib/opportunities/load-worker-opportunities", () => ({
  loadWorkerPlatformDemand: mocks.platform,
  loadWorkerOpportunities: vi.fn(),
}));

import { loadWorkerInterestNotice } from "@/lib/marketplace/worker-opportunities";
import { readEmployerInterestNotice } from "./interest";

function fixtureClient(organizationId = ORGANIZATION): SupabaseClient {
  const tables: Record<string, Record<string, unknown>[]> = {
    demand_interest_signals: [
      { id: SIGNAL, worker_id: WORKER, request_id: DEMAND, status: "reviewed" },
      { id: OTHER_SIGNAL, worker_id: OTHER_WORKER, request_id: OTHER_DEMAND, status: "reviewed" },
    ],
    customer_requests: [
      { id: DEMAND, profile_id: SIGNED_IN_PROFILE, organization_id: organizationId, title: "Requested role", status: "open" },
    ],
  };
  return {
    from(table: string) {
      const predicates: Array<[string, unknown]> = [];
      const matching = () => tables[table].filter((row) => predicates.every(([key, value]) => row[key] === value));
      return {
        select() { return this; },
        eq(key: string, value: unknown) { predicates.push([key, value]); return this; },
        async maybeSingle() { return { data: matching()[0] ?? null, error: null }; },
        async order() { return { data: matching(), error: null }; },
      };
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.employer.mockResolvedValue({ ok: true, organizationId: ORGANIZATION, role: "owner" });
  mocks.worker.mockResolvedValue({ ok: true, value: { id: WORKER } });
  mocks.platform.mockResolvedValue({ kind: "ready", needsDataAccess: false, opportunities: [] });
});

describe("interest notification record selection", () => {
  it("resolves a historical signal ID separately from its request ID", async () => {
    await expect(readEmployerInterestNotice(fixtureClient(), SIGNED_IN_PROFILE, SIGNAL)).resolves.toMatchObject({
      kind: "ok", requestId: DEMAND, workerId: WORKER, status: "reviewed", demandOpen: true,
    });
    await expect(readEmployerInterestNotice(fixtureClient(), SIGNED_IN_PROFILE, DEMAND)).resolves.toEqual({ kind: "not-owner" });
    await expect(readEmployerInterestNotice(fixtureClient(), SIGNED_IN_PROFILE, SIGNAL, OTHER_DEMAND)).resolves.toEqual({ kind: "not-owner" });
  });

  it("does not reveal a signal on a need in another workspace even to its creator", async () => {
    await expect(readEmployerInterestNotice(fixtureClient(OTHER_ORGANIZATION), SIGNED_IN_PROFILE, SIGNAL))
      .resolves.toEqual({ kind: "not-owner" });
  });

  it("keeps the real contact control for the worker's live reviewed interest", async () => {
    mocks.client.mockResolvedValue(fixtureClient());
    mocks.platform.mockResolvedValue({
      kind: "ready", needsDataAccess: false,
      opportunities: [{ need: { id: DEMAND, roleText: "tiler", country: "LT" } }],
    });
    await expect(loadWorkerInterestNotice(SIGNED_IN_PROFILE, SIGNAL, DEMAND)).resolves.toMatchObject({
      kind: "ok",
      row: { requestId: DEMAND, status: "reviewed", stillOpen: true, nextAction: "contact_employer", companyName: null },
    });
  });

  it("opens only the worker's own response even after its demand leaves the board", async () => {
    mocks.client.mockResolvedValue(fixtureClient());
    await expect(loadWorkerInterestNotice(SIGNED_IN_PROFILE, SIGNAL)).resolves.toMatchObject({
      kind: "ok", row: { requestId: DEMAND, status: "reviewed", stillOpen: false },
    });
    await expect(loadWorkerInterestNotice(SIGNED_IN_PROFILE, OTHER_SIGNAL)).resolves.toEqual({ kind: "missing" });
    await expect(loadWorkerInterestNotice(SIGNED_IN_PROFILE, SIGNAL, OTHER_DEMAND)).resolves.toEqual({ kind: "missing" });
    expect(mocks.platform).toHaveBeenCalledTimes(1);
  });
});
