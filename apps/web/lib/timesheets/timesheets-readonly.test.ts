import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/projects/worker-project-access", () => ({
  getOwnWorkerId: async () => "worker-1",
}));

import { createClient } from "@/lib/supabase/server";
import { GET as exportTimesheet } from "@/app/[locale]/dashboard/planning/timesheets/[id]/export/route";
import { getTimesheetSchedules } from "./timesheet-schedules";
import { getTimesheetsOverview } from "./timesheets";

const SHEET = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-000000000002";
let sheetStatus: string;
let interruptedMembership: boolean;
let templateFailure: "definitions" | "versions" | undefined;
const rpc = vi.fn(async () => {
  sheetStatus = "approved";
  return { data: "approved", error: null };
});

function rows(table: string): Record<string, unknown>[] {
  if (table === "timesheets")
    return [
      {
        id: SHEET,
        organization_id: ORG,
        worker_id: "worker-1",
        status: sheetStatus,
        period_start: "2026-01-01",
        period_end: "2026-01-07",
        created_at: "2026-01-08T10:00:00Z",
        lines_snapshot: {},
      },
    ];
  if (table === "workflow_instances")
    return [{ id: "request-1", context_entity_id: SHEET, status: "approved" }];
  return [];
}

beforeEach(() => {
  vi.clearAllMocks();
  sheetStatus = "submitted";
  interruptedMembership = false;
  templateFailure = undefined;
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "profile-1" } },
        error: null,
      }),
    },
    rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        limit: () => {
          if (table === "workflow_definitions" && templateFailure === "definitions") return Promise.reject(new Error("interrupted"));
          if (table === "workflow_definitions" && templateFailure === "versions") {
            return Promise.resolve({ data: [{ id: "def", organization_id: ORG }], error: null });
          }
          if (table === "workflow_definition_versions" && templateFailure === "versions") {
            return Promise.resolve({ data: null, error: { code: "read-failed" } });
          }
          if (interruptedMembership && table === "company_memberships") return Promise.reject(new Error("interrupted"));
          if (interruptedMembership && table === "engagement_contexts") {
            return Promise.resolve({ data: [{ organization_id: ORG, organizations: null }], error: null });
          }
          return query;
        },
        then: (
          resolve: (result: {
            data: Record<string, unknown>[];
            error: null;
          }) => unknown,
        ) => Promise.resolve({ data: rows(table), error: null }).then(resolve),
      };
      return query;
    },
  };
  vi.mocked(createClient).mockResolvedValue(
    client as unknown as Awaited<ReturnType<typeof createClient>>,
  );
});

describe("older documents linked from the person's own schedules", () => {
  const onPage = "on-page";
  const foreign = "other-person";
  const wrongOrg = "other-organization";
  const profile = "profile-1";
  function schedule(report: string, outcome = "submitted", owner = profile) {
    return { profile_id: owner, organization_id: ORG, last_run_at: "2026-01-08", last_outcome: outcome, last_timesheet_id: report };
  }

  function fixture(settings: ReturnType<typeof schedule>[], failRead = false) {
    const data: Record<string, Record<string, unknown>[]> = {
      timesheet_schedules: settings,
      timesheets: [
        { ...rows("timesheets")[0], "workers.profile_id": profile },
        { id: foreign, organization_id: ORG, "workers.profile_id": "someone-else" },
        { id: wrongOrg, organization_id: "another-org", "workers.profile_id": profile },
      ],
    };
    const from = vi.fn((table: string) => {
      let matches = data[table] ?? [];
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((field: string, value: string) => {
          matches = matches.filter(row => row[field] === value);
          return query;
        }),
        in: vi.fn((field: string, values: string[]) => {
          matches = matches.filter(row => values.includes(String(row[field])));
          return query;
        }),
        order: () => query,
        limit: vi.fn(async (n: number) => failRead && table === "timesheets"
          ? { data: null, error: { code: "read-failed" } }
          : { data: matches.slice(0, n), error: null }),
        maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
      };
      return query;
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: profile } } }) }, from,
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    return from;
  }

  it("keeps a readable schedule when its recipient list fails, without offering replacement defaults", async () => {
    const own = schedule(SHEET);
    const from = fixture([own]);
    const read = from.getMockImplementation()!;
    from.mockImplementation(table => {
      const query = read(table);
      if (table === "workflow_definitions") {
        Object.assign(query, { not: () => query });
        query.limit.mockRejectedValueOnce(new Error("recipient list interrupted"));
      }
      return query;
    });
    const result = await getTimesheetSchedules([ORG], new Map([[SHEET, ORG]]));
    expect(result).toMatchObject({ available: false, schedules: [own], templates: [] });
  });

  it("does not mistake a missing settings payload for an empty list of opt-ins", async () => {
    const from = fixture([]);
    const read = from.getMockImplementation()!;
    from.mockImplementation(table => {
      const query = read(table);
      Object.assign(query, { limit: async () => ({ data: null, error: null }) });
      return query;
    });
    await expect(getTimesheetSchedules([])).resolves.toMatchObject({ available: false, schedules: [] });
  });

  it("makes one bounded read for only missing submitted IDs, scoped to worker and organization", async () => {
    const from = fixture([schedule(onPage), schedule(SHEET, "already_submitted"), schedule(foreign),
      schedule(wrongOrg), schedule("unsent", "not_allowed"), schedule("someone-elses-rule", "submitted", "someone-else")]);
    const result = await getTimesheetSchedules([], new Map([[onPage, ORG]]));
    expect(result.olderOwnReports).toEqual(new Map([[SHEET, ORG]]));
    expect(from.mock.calls.map(([table]) => table)).toEqual(["timesheet_schedules", "timesheets"]);
    const query = from.mock.results[1].value;
    expect(query.select).toHaveBeenCalledWith("id,organization_id,workers!inner(profile_id)");
    expect(query.in.mock.calls).toEqual([["id", [SHEET, foreign, wrongOrg]], ["organization_id", [ORG]]]);
    expect(query.limit).toHaveBeenCalledWith(3);

    const response = await exportTimesheet(new Request(`https://example.test/en/dashboard/planning/timesheets/${SHEET}/export`), {
      params: Promise.resolve({ id: SHEET }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toContain(".csv");
    expect(await response.text()).toContain("2026-01-01");
  });

  it("preserves the rules and existing outcomes if the extra evidence cannot be read", async () => {
    const own = schedule(SHEET);
    fixture([own], true);
    const result = await getTimesheetSchedules([], new Map());
    expect(result.available).toBe(true);
    expect(result.schedules).toEqual([own]);
    expect(result.olderOwnReports.size).toBe(0);
  });

  it("skips the report query when documents are on page or the caller only requested settings", async () => {
    const from = fixture([schedule(onPage)]);
    await getTimesheetSchedules([], new Map([[onPage, ORG]]));
    await getTimesheetSchedules([]);
    expect(from.mock.calls).toEqual([["timesheet_schedules"], ["timesheet_schedules"]]);
  });
});

describe("the same timesheet reader can serve a strictly read-only consumer", () => {
  it.each(["definitions", "versions"] as const)("keeps reports and marks unreadable template %s unknown", async failure => {
    templateFailure = failure;
    const result = await getTimesheetsOverview({ syncDecisions: false });
    if (result.status !== "ok") throw new Error("Expected report");
    expect(result.mine[0].id).toBe(SHEET);
    expect(result.templates.get(ORG)).toEqual({ definitionId: null, published: null });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps known organizations and reports if the other membership source rejects", async () => {
    interruptedMembership = true;
    const result = await getTimesheetsOverview({ syncDecisions: false });
    expect(result).toMatchObject({
      status: "ok", orgOptionsComplete: false, orgOptions: [{ organizationId: ORG }], mine: [{ id: SHEET }],
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps document and workflow states, without writing to synchronize them", async () => {
    const result = await getTimesheetsOverview({ syncDecisions: false });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("Expected report");
    expect(result.mine[0].status).toBe("submitted");
    expect(result.workflows.get(SHEET)?.instanceStatus).toBe("approved");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("preserves the existing web page's default synchronization", async () => {
    const result = await getTimesheetsOverview();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("Expected report");
    expect(result.mine[0].status).toBe("approved");
    expect(result.workflows.get(SHEET)?.instanceStatus).toBe("approved");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("sync_timesheet_decision_v1", {
      p_timesheet_id: SHEET,
    });
  });
});
