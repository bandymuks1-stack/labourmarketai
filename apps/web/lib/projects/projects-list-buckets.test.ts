import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = { id: string; title: string; status: string | null; created_at: string; record_state?: "duplicate" };
let rows: Row[] = [];
/** When true, the WORKING (non-completed) bucket read fails. */
let failWorking = false;
/** When true, the FINISHED bucket read fails. */
let failFinished = false;
/** When set, getUser fails with this error name (and no user). */
let authErrorName: string | null = null;

/** Minimal PostgREST-like builder over `rows` for the filters the list uses. */
function builder() {
  let completed: boolean | null = null;
  let limit = Infinity;
  let offset = 0;
  let head = false;
  let none = false;
  let noDuplicates = false;
  const q: Record<string, unknown> = {};
  const result = () => {
    if (failWorking && completed === false && !head) return { data: null, error: { code: "XX000" } };
    if (failFinished && completed === true && !head) return { data: null, error: { code: "XX000" } };
    let r = none ? [] : rows.filter((x) =>
      completed === null ? true : completed ? x.status === "completed" : x.status !== "completed",
    );
    if (noDuplicates) r = r.filter((x) => x.record_state !== "duplicate");
    r = [...r].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    if (head) return { count: r.length, data: null, error: null };
    return {
      data: r.slice(offset, offset + limit).map((x) => ({
        id: x.id,
        title: x.title,
        city: null,
        country: null,
        status: x.status,
        responsible_profile_id: null,
        organization_id: "o1",
        organizations: null,
      })),
      error: null,
    };
  };
  q.select = (_c: string, opts?: { head?: boolean }) => {
    head = !!opts?.head;
    return q;
  };
  q.eq = (col: string, v: string) => {
    if (col === "status" && v === "completed") completed = true;
    if (col === "record_state") none = true; // duplicate marker lookup: nothing marked
    return q;
  };
  q.in = () => q;
  q.neq = (col: string, v: string) => {
    if (col === "record_state" && v === "duplicate") noDuplicates = true;
    return q;
  };
  q.or = (expr: string) => {
    if (expr.startsWith("status.is.null")) completed = false;
    return q;
  };
  q.order = () => q;
  q.limit = (n: number) => {
    limit = n;
    return q;
  };
  q.range = (from: number, to: number) => {
    offset = from;
    limit = to - from + 1;
    return q;
  };
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () =>
        authErrorName
          ? { data: { user: null }, error: { name: authErrorName } }
          : { data: { user: { id: "u1" } }, error: null },
    },
    from: () => builder(),
  }),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  isEmployerContextFailure: () => false,
  resolveEmployerCompanyContext: async () => ({ kind: "ok" }),
}));

import {
  MANAGED_PROJECTS_BUCKET_LIMIT,
  countManagedProjects,
  listManagedProjects,
  listManagedProjectsResult,
} from "./projects";

function seed(completedN: number, activeN: number) {
  rows = [];
  // completed rows are NEWER than the active ones: the old single
  // ORDER BY created_at DESC LIMIT 100 would evict every active project.
  for (let i = 0; i < activeN; i++)
    rows.push({ id: `a${i}`, title: `A${i}`, status: i % 2 ? "live" : "draft", created_at: `2026-01-${String(i + 1).padStart(2, "0")}` });
  for (let i = 0; i < completedN; i++)
    rows.push({ id: `c${i}`, title: `C${i}`, status: "completed", created_at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}-${i}` });
}

describe("listManagedProjects active/finished buckets", () => {
  beforeEach(() => seed(0, 0));

  it("150 completed + 10 active: all 10 active are present and listed first", async () => {
    seed(150, 10);
    const list = await listManagedProjects();
    const active = list.filter((p) => p.status !== "completed");
    expect(active).toHaveLength(10);
    expect(list.slice(0, 10).every((p) => p.status !== "completed")).toBe(true);
    expect(list.filter((p) => p.status === "completed")).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
  });

  it("a project with a null status counts as working, not finished", async () => {
    seed(0, 0);
    rows.push({ id: "n1", title: "N", status: null, created_at: "2026-01-01" });
    const list = await listManagedProjects();
    expect(list.map((p) => p.id)).toEqual(["n1"]);
  });

  it("the finished bucket pages: 180 historical projects are all reachable, none twice (#history)", async () => {
    seed(180, 10);
    const first = (await listManagedProjects()).filter((p) => p.status === "completed");
    const second = (await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status === "completed");
    expect(first).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(second).toHaveLength(180 - MANAGED_PROJECTS_BUCKET_LIMIT);
    const ids = new Set([...first, ...second].map((p) => p.id));
    expect(ids.size).toBe(180);
    // the working bucket is never paged away
    expect((await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status !== "completed")).toHaveLength(10);
  });

  it("DUPLICATE rows are filtered in the query: full pages of real projects, boundaries match the count", async () => {
    seed(150, 10);
    // 40 of the finished rows are fragments marked into a canonical project
    for (const r of rows.filter((x) => x.status === "completed").slice(0, 40)) r.record_state = "duplicate";
    const first = (await listManagedProjects()).filter((p) => p.status === "completed");
    const second = (await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status === "completed");
    expect(first).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(second).toHaveLength(110 - MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(new Set([...first, ...second].map((p) => p.id)).size).toBe(110);
  });

  it("reports real, uncapped counts per bucket", async () => {
    seed(180, 10);
    expect(await countManagedProjects()).toEqual({ active: 10, archived: 180 });
  });
});

describe("listManagedProjectsResult keeps a failed read apart from an empty list (Codex P2 on #3254)", () => {
  beforeEach(() => {
    seed(0, 3);
    failWorking = false;
    failFinished = false;
    authErrorName = null;
  });

  it("a readable list is ok with its rows", async () => {
    const r = await listManagedProjectsResult();
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.rows.map((p) => p.id).sort()).toEqual(["a0", "a1", "a2"]);
  });

  it("no projects at all is ok with no rows — a real empty list", async () => {
    seed(0, 0);
    expect(await listManagedProjectsResult()).toEqual({ status: "ok", rows: [], finishedRead: true });
  });

  it("a failed working-list read is unavailable, never an empty ok", async () => {
    failWorking = true;
    expect(await listManagedProjectsResult()).toEqual({ status: "unavailable" });
  });

  it("listManagedProjects keeps its page contract: unreadable shows nothing", async () => {
    failWorking = true;
    expect(await listManagedProjects()).toEqual([]);
  });

  it("a failed FINISHED read keeps the working rows and says the finished list was not read", async () => {
    seed(2, 1);
    failFinished = true;
    const r = await listManagedProjectsResult();
    expect(r.status === "ok" && r.rows.map((p) => p.id)).toEqual(["a0"]);
    expect(r.status === "ok" && r.finishedRead).toBe(false);
  });

  it("an auth failure is unavailable; a signed-out caller is ok with no rows", async () => {
    authErrorName = "AuthApiError";
    expect(await listManagedProjectsResult()).toEqual({ status: "unavailable" });
    expect(await listManagedProjects()).toEqual([]);
    authErrorName = "AuthSessionMissingError";
    expect(await listManagedProjectsResult()).toEqual({ status: "ok", rows: [], finishedRead: true });
  });
});
