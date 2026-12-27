import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE NARROWER QUESTION (the project's team view): "leave that is not over
 * yet". The leave read is oldest first and bounded, so in an organization
 * with a long history today's leave could lie past the ceiling. Two things
 * are pinned here:
 *
 *   1. asked WITH a day, the read filters `end_date >= day` in the database;
 *      asked WITHOUT one (every other caller) the request is exactly the old
 *      one, with no date filter at all;
 *   2. a read that answered its ceiling says so (`mayBeCut`), and a read that
 *      did not carries no such mark.
 */
type Call = { readonly relation: string; readonly ops: string[] };
const calls: Call[] = [];
let absenceRows: { id: string; worker_id: string; start_date: string; end_date: string; status: string }[] = [];
/** The caller's own worker rows (the manager who is also a worker). */
let ownWorkers: { id: string }[] = [];

function builder(relation: string) {
  const call: Call = { relation, ops: [] };
  calls.push(call);
  const data =
    relation === "worker_absence_scheduling"
      ? absenceRows
      : relation === "company_workers"
        ? [{ worker_id: "w1", workers: { id: "w1", display_name: "Darbuotojas Nr. 1" } }]
        : relation === "workers"
          ? ownWorkers
          : [];
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    gte: (col: string, value: string) => {
      call.ops.push(`gte:${col}:${value}`);
      return chain;
    },
    order: (col: string) => {
      call.ops.push(`order:${col}`);
      return chain;
    },
    limit: (n: number) => {
      call.ops.push(`limit:${n}`);
      return chain;
    },
    then: (resolve: (v: { data: unknown; error: null }) => unknown) => resolve({ data, error: null }),
  };
  return chain;
}

const caller = () =>
  ({ supabase: { from: (relation: string) => builder(relation) }, userId: "u-manager" }) as never;
const absenceCall = () => calls.find((c) => c.relation === "worker_absence_scheduling");
const row = (n: number) => ({
  id: `a${n}`,
  worker_id: "w1",
  start_date: "2026-12-09",
  end_date: "2026-12-11",
  status: "approved",
});

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getEmployerWorkerAvailability } from "./employer-availability";

beforeEach(() => {
  calls.length = 0;
  absenceRows = [row(1)];
  ownWorkers = [];
});

describe("employer availability: the caller's own leave is kept apart, never dropped", () => {
  it("is no row of the workforce list, and is handed over for the reservation rule", async () => {
    ownWorkers = [{ id: "w-own" }];
    absenceRows = [row(1), { ...row(2), worker_id: "w-own" }];
    const out = await getEmployerWorkerAvailability(caller());
    if (out.status !== "ok") throw new Error("expected a readable answer");
    expect(out.unavailability.map((u) => u.workerId)).toEqual(["w1"]);
    expect(out.ownUnavailability?.map((u) => [u.workerId, u.workerName, u.item.startDate, u.item.endDate])).toEqual([
      ["w-own", null, "2026-12-09", "2026-12-11"],
    ]);
  });

  it("without own leave the answer carries no such field", async () => {
    ownWorkers = [{ id: "w-own" }];
    const out = await getEmployerWorkerAvailability(caller());
    expect(out).not.toHaveProperty("ownUnavailability");
  });
});

describe("employer availability: leave that is not over yet", () => {
  it("asked with a day, the database filters on the end date", async () => {
    const out = await getEmployerWorkerAvailability(caller(), { endingOnOrAfter: "2026-12-10" });
    expect(out.status).toBe("ok");
    expect(absenceCall()?.ops).toEqual(["gte:end_date:2026-12-10", "order:start_date", "limit:500"]);
  });

  it("asked without one, the request is the unchanged whole read", async () => {
    await getEmployerWorkerAvailability(caller());
    expect(absenceCall()?.ops).toEqual(["order:start_date", "limit:500"]);
  });

  it("a day that is not a calendar day never narrows the read", async () => {
    await getEmployerWorkerAvailability(caller(), { endingOnOrAfter: "today" });
    expect(absenceCall()?.ops).toEqual(["order:start_date", "limit:500"]);
  });
});

describe("employer availability: a read that answered its ceiling says so", () => {
  it("500 rows carry the mark, fewer do not", async () => {
    absenceRows = Array.from({ length: 500 }, (_, i) => row(i));
    const cut = await getEmployerWorkerAvailability(caller(), { endingOnOrAfter: "2026-12-10" });
    expect(cut).toMatchObject({ status: "ok", mayBeCut: true });

    absenceRows = Array.from({ length: 499 }, (_, i) => row(i));
    const whole = await getEmployerWorkerAvailability(caller());
    expect(whole.status).toBe("ok");
    expect(whole).not.toHaveProperty("mayBeCut");
  });
});
