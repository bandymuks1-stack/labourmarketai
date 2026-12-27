import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE RESERVATION COMPOSITION OVER ITS TWO REAL READS, against a database
 * stand-in that HONOURS the filters it is sent (so a filter is asserted by
 * what comes back, not only by having been called), keeps the row bound, and
 * refuses a day that is not a calendar day the way Postgres does.
 *
 *   · a bounded commitments read that reached its ceiling says nothing about
 *     a person it holds no row for: unknown, never clear; a found collision
 *     stands; nobody is offered as free;
 *   · the leave read is asked only for the people and the days of the
 *     question, so the ceiling is spent on rows the rule would keep;
 *   · a day that is not a real calendar day never reaches the database.
 *
 * Synthetic people only.
 */
type Row = Record<string, unknown>;
type Op = readonly [string, ...unknown[]];
let tables: Record<string, Row[]> = {};
let log: { table: string; ops: Op[] }[] = [];

/** A day the database would take: written as a day AND on the calendar. */
function realDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

type Answer = { data: Row[] | null; error: { code: string } | null };
interface Query extends PromiseLike<Answer> {
  select(columns: string): Query;
  eq(col: string, v: unknown): Query;
  is(col: string, v: unknown): Query;
  in(col: string, vs: readonly unknown[]): Query;
  gte(col: string, v: string): Query;
  lte(col: string, v: string): Query;
  order(col: string, options?: unknown): Query;
  limit(n: number): Query;
}

function query(table: string): Query {
  const ops: Op[] = [];
  log.push({ table, ops });
  let rows = [...(tables[table] ?? [])];
  let error: { code: string } | null = null;
  let limit = Number.POSITIVE_INFINITY;
  const keep = (op: Op, test: (r: Row) => boolean): Query => {
    ops.push(op);
    rows = rows.filter(test);
    return chain;
  };
  // `date >= '2026-02-31'` is an error in Postgres, for the whole request.
  const day = (v: string): void => {
    if (!realDay(v)) error = { code: "22008" };
  };
  const chain: Query = {
    select: () => chain,
    eq: (col, v) => keep(["eq", col, v], (r) => !(col in r) || r[col] === v),
    is: (col, v) => keep(["is", col, v], (r) => !(col in r) || (r[col] ?? null) === v),
    in: (col, vs) => keep(["in", col, [...vs]], (r) => !(col in r) || vs.includes(r[col])),
    gte: (col, v) => {
      day(v);
      return keep(["gte", col, v], (r) => String(r[col]) >= v);
    },
    lte: (col, v) => {
      day(v);
      return keep(["lte", col, v], (r) => String(r[col]) <= v);
    },
    order: (col) => {
      ops.push(["order", col]);
      rows = [...rows].sort((x, y) => String(x[col]).localeCompare(String(y[col])));
      return chain;
    },
    limit: (n) => {
      ops.push(["limit", n]);
      limit = n;
      return chain;
    },
    then: (resolve, reject) =>
      Promise.resolve<Answer>(error ? { data: null, error } : { data: rows.slice(0, limit), error: null }).then(
        resolve,
        reject,
      ),
  };
  return chain;
}

const client = {
  from: (table: string) => query(table),
  rpc: async () => ({ data: [], error: null }),
  auth: { getUser: async () => ({ data: { user: { id: "u-manager" } } }) },
};

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));

import { getEmployerWorkerAvailability } from "./employer-availability";
import { getEmployerWorkerCommitments } from "./employer-committed-work";
import { checkWorkersReservation, findWorkersFreeInWindow } from "./worker-reservation";

const caller = { supabase: client as never, userId: "u-manager" };
const WINDOW = { startDate: "2026-04-06", endDate: "2026-04-17" } as const;

/** `workers.id` is a uuid; the stand-in's people carry real-shaped ids. */
const wid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [w1, w2, w3, w9] = [wid(1), wid(2), wid(3), wid(9)] as [string, string, string, string];
const worker = (n: number) => ({ id: wid(n), profile_id: `p${n}`, display_name: `Darbuotojas Nr. ${n}` });
const leave = (id: string, workerId: string, start: string, end: string) => ({
  id,
  worker_id: workerId,
  start_date: start,
  end_date: end,
  status: "approved",
});
const plan = (id: string, workerId: string, start: string, end: string) => ({
  id,
  worker_id: workerId,
  start_date: start,
  end_date: end,
  status: "planned",
  recurrence: null,
});
const booking = (id: string, workerId: string, start: string, end: string) => ({
  id,
  worker_id: workerId,
  start_date: start,
  expected_end_date: end,
  status: "accepted",
});
/** `count` planned windows of one worker, all AFTER the asked window. */
const laterPlans = (workerId: string, count: number) =>
  Array.from({ length: count }, (_, i) => plan(`pl-${i}`, workerId, "2026-09-01", "2026-09-01"));

const opsOf = (table: string) => log.filter((c) => c.table === table).map((c) => c.ops);
const absenceOps = () => opsOf("worker_absence_scheduling")[0] ?? [];
const gapsOf = (verdict: { gaps: readonly { reason: string; source?: string }[] } | undefined) =>
  (verdict?.gaps ?? []).map((g) => `${g.reason}:${g.source ?? ""}`);

beforeEach(() => {
  log = [];
  tables = {
    workers: [worker(1), worker(2), worker(3)],
    company_workers: [1, 2, 3].map((n) => ({ worker_id: wid(n), status: "active", workers: worker(n) })),
  };
});

describe("a commitments read that reached its row ceiling", () => {
  it("asks one row past the bound and says which kind was cut; the rows it read stand", async () => {
    tables.work_plan_entries = laterPlans(w1, 501);
    const read = await getEmployerWorkerCommitments([w1, w2], caller);
    expect(read).toMatchObject({ status: "ok", mayBeCut: true, cutSources: ["plan"] });
    if (read.status === "ok") expect(read.commitments).toHaveLength(500);
    for (const table of ["work_plan_entries", "booking_requests", "project_worker_assignments", "team_assignments"]) {
      expect(opsOf(table)[0], table).toContainEqual(["limit", 501]);
    }

    tables.work_plan_entries = laterPlans(w1, 500);
    const whole = await getEmployerWorkerCommitments([w1, w2], caller);
    expect(whole.status).toBe("ok");
    expect(whole).not.toHaveProperty("mayBeCut");
    expect(whole).not.toHaveProperty("cutSources");
  });

  it("nobody is clear on the strength of rows that were never read, and a found collision stands", async () => {
    tables.work_plan_entries = laterPlans(w1, 501);
    tables.booking_requests = [booking("bk-1", w1, "2026-04-10", "2026-04-12")];
    const verdicts = await checkWorkersReservation({ workerIds: [w1, w2], window: WINDOW, caller });

    // w2 holds no row at all: with a cut plan read that is unknown, not clear.
    expect(verdicts.get(w2)?.state).toBe("unknown");
    expect(gapsOf(verdicts.get(w2))).toEqual(["source_unreadable:plan"]);
    // What WAS read still collides.
    expect(verdicts.get(w1)?.state).toBe("collides");
    expect(verdicts.get(w1)?.collisions.map((c) => [c.source, c.sourceId])).toEqual([["booking", "bk-1"]]);
  });

  it("the same people with a whole read ARE clear: only the cut makes them unknown", async () => {
    tables.work_plan_entries = laterPlans(w1, 500);
    const verdicts = await checkWorkersReservation({ workerIds: [w1, w2], window: WINDOW, caller });
    expect(verdicts.get(w1)?.state).toBe("clear");
    expect(verdicts.get(w2)?.state).toBe("clear");
  });

  it("nobody is offered as free past a cut read", async () => {
    tables.booking_requests = [booking("bk-1", w1, "2026-04-10", "2026-04-12")];
    tables.work_plan_entries = laterPlans(w1, 500);
    expect(await findWorkersFreeInWindow({ workerIds: [w1, w2, w3], window: WINDOW })).toEqual([w2, w3]);

    tables.work_plan_entries = laterPlans(w1, 501);
    expect(await findWorkersFreeInWindow({ workerIds: [w1, w2, w3], window: WINDOW })).toEqual([]);
  });

  it("more people asked about than one read covers: the rest were never asked, so every kind is unknown", async () => {
    const many = Array.from({ length: 501 }, (_, i) => wid(i + 1));
    const read = await getEmployerWorkerCommitments(many, caller);
    expect(read).toMatchObject({ status: "ok", mayBeCut: true, cutSources: ["project", "booking", "trip", "plan"] });
    const verdicts = await checkWorkersReservation({ workerIds: many, window: WINDOW, caller });
    expect(verdicts.get(wid(501))?.state).toBe("unknown");
    expect(gapsOf(verdicts.get(wid(501)))).toEqual([
      "source_unreadable:project",
      "source_unreadable:booking",
      "source_unreadable:trip",
      "source_unreadable:plan",
    ]);
  });
});

describe("the leave read is asked only for the people and the days of the question", () => {
  /** 600 old, finished leaves of people nobody asked about: a long history. */
  const history = () =>
    Array.from({ length: 600 }, (_, i) => leave(`old-${i}`, wid(1000 + i), "2024-01-01", "2024-01-05"));

  beforeEach(() => {
    tables.worker_absence_scheduling = [
      ...history(),
      leave("ab-1", w1, "2026-04-08", "2026-04-10"), // inside the window
      leave("ab-2", w2, "2026-03-01", "2026-04-05"), // over the day before it
      leave("ab-3", w3, "2026-04-18", "2026-04-20"), // begins the day after it
      leave("ab-9", w9, "2026-04-08", "2026-04-10"), // somebody not asked about
    ];
  });

  it("the whole read is filled by the history: it is cut and holds no row of the window", async () => {
    const whole = await getEmployerWorkerAvailability(caller);
    expect(whole).toMatchObject({ status: "ok", mayBeCut: true });
    if (whole.status === "ok") expect(whole.unavailability.some((u) => u.workerId === w1)).toBe(false);
  });

  it("the asked question reads the rows the rule would keep, whole, and answers each person", async () => {
    const verdicts = await checkWorkersReservation({ workerIds: [w3, w1, w2], window: WINDOW, caller });

    // The filters, as sent: the people (one order whatever was asked), leave
    // not over by the first day, leave begun by the last day.
    expect(absenceOps()).toContainEqual(["in", "worker_id", [w1, w2, w3]]);
    expect(absenceOps()).toContainEqual(["gte", "end_date", "2026-04-06"]);
    expect(absenceOps()).toContainEqual(["lte", "start_date", "2026-04-17"]);

    // Their effect: the ceiling is not reached, so nobody is unknown.
    expect(verdicts.get(w1)?.state).toBe("collides");
    expect(verdicts.get(w1)?.collisions.map((c) => [c.source, c.startDate, c.endDate])).toEqual([
      ["absence", "2026-04-08", "2026-04-10"],
    ]);
    expect(verdicts.get(w2)?.state).toBe("clear");
    expect(verdicts.get(w3)?.state).toBe("clear");
    for (const v of verdicts.values()) expect(gapsOf(v)).toEqual([]);
  });

  it("the read answers what the scope asks: only the asked people, only leave that meets the days", async () => {
    const scoped = await getEmployerWorkerAvailability(caller, {
      endingOnOrAfter: "2026-04-06",
      startingOnOrBefore: "2026-04-17",
      workerIds: [w1, w2, w3],
    });
    expect(scoped.status).toBe("ok");
    expect(scoped).not.toHaveProperty("mayBeCut");
    if (scoped.status === "ok") {
      expect(scoped.unavailability.map((u) => [u.workerId, u.item.startDate, u.item.endDate])).toEqual([
        [w1, "2026-04-08", "2026-04-10"],
      ]);
    }
    // Each part narrows on its own.
    const byPeople = await getEmployerWorkerAvailability(caller, { workerIds: [w2, w3] });
    if (byPeople.status === "ok") expect(byPeople.unavailability.map((u) => u.workerId).sort()).toEqual([w2, w3]);
    const byLastDay = await getEmployerWorkerAvailability(caller, {
      endingOnOrAfter: "2026-04-06",
      startingOnOrBefore: "2026-04-17",
    });
    if (byLastDay.status === "ok") {
      expect(byLastDay.unavailability.map((u) => u.workerId).sort()).toEqual([w1, w9]);
    }
  });

  it("an id the column cannot hold: the people are not sent as a filter, the days still are", async () => {
    // The database refuses `worker_id in ('not-an-id')` for the whole read.
    await getEmployerWorkerAvailability(caller, { endingOnOrAfter: "2026-04-06", workerIds: [w1, "not-an-id"] });
    expect(absenceOps().some((op) => op[0] === "in" && op[1] === "worker_id")).toBe(false);
    expect(absenceOps()).toContainEqual(["gte", "end_date", "2026-04-06"]);
  });

  it("a window with no last day is its first day, as the rule reads it", async () => {
    await checkWorkersReservation({ workerIds: [w1], window: { startDate: "2026-04-08", endDate: null }, caller });
    expect(absenceOps()).toContainEqual(["gte", "end_date", "2026-04-08"]);
    expect(absenceOps()).toContainEqual(["lte", "start_date", "2026-04-08"]);
  });

  it("a scoped read that STILL reaches the ceiling is unknown for whoever it holds no row for", async () => {
    tables.worker_absence_scheduling = [
      ...Array.from({ length: 500 }, (_, i) => leave(`in-${i}`, w1, "2026-04-08", "2026-04-08")),
    ];
    const verdicts = await checkWorkersReservation({ workerIds: [w1, w2], window: WINDOW, caller });
    expect(verdicts.get(w1)?.state).toBe("collides");
    expect(verdicts.get(w2)?.state).toBe("unknown");
    expect(gapsOf(verdicts.get(w2))).toEqual(["source_unreadable:absence"]);
  });

  it("more people than the filter takes: not narrowed by people, still narrowed by the days", async () => {
    const many = Array.from({ length: 501 }, (_, i) => wid(i + 1));
    await getEmployerWorkerAvailability(caller, { endingOnOrAfter: "2026-04-06", workerIds: many });
    expect(absenceOps().some((op) => op[0] === "in" && op[1] === "worker_id")).toBe(false);
    expect(absenceOps()).toContainEqual(["gte", "end_date", "2026-04-06"]);
  });
});

describe("a day that is not a real calendar day never reaches the database", () => {
  beforeEach(() => {
    tables.worker_absence_scheduling = [leave("ab-1", w1, "2026-03-02", "2026-03-04")];
  });

  it("the stand-in refuses such a day, as the database does", async () => {
    expect(await query("worker_absence_scheduling").gte("end_date", "2026-02-31")).toEqual({
      data: null,
      error: { code: "22008" },
    });
  });

  it.each([
    { label: "first day", window: { startDate: "2026-02-31", endDate: "2026-03-10" }, dropped: "gte", kept: "lte" },
    { label: "last day", window: { startDate: "2026-03-01", endDate: "2026-04-31" }, dropped: "lte", kept: "gte" },
  ])("an impossible $label is not sent: the read stays the wider one and still answers", async ({ window, dropped, kept }) => {
    const verdicts = await checkWorkersReservation({ workerIds: [w1, w2], window, caller });
    expect(absenceOps().some((op) => op[0] === dropped)).toBe(false);
    expect(absenceOps().some((op) => op[0] === kept)).toBe(true);
    // The leave source answered: nobody is unknown because of the odd day.
    expect(gapsOf(verdicts.get(w2))).toEqual([]);
    expect(verdicts.get(w2)?.state).toBe("clear");
    expect(verdicts.get(w1)?.state).toBe("collides");
  });

  it("asked directly, the read drops the impossible day and keeps the rest of the question", async () => {
    const read = await getEmployerWorkerAvailability(caller, {
      endingOnOrAfter: "2026-02-31",
      startingOnOrBefore: "2026-13-01",
      workerIds: [w1],
    });
    expect(read.status).toBe("ok");
    expect(absenceOps().some((op) => op[0] === "gte" || op[0] === "lte")).toBe(false);
    expect(absenceOps()).toContainEqual(["in", "worker_id", [w1]]);
  });
});
