import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

/** `customer_requests` that filters and limits in the order it is asked; every
 *  other table is empty. */
function table(name: string) {
  let rows: Row[] = name === "customer_requests" ? db.rows : [];
  const q = {
    select: () => q,
    order: () => q,
    eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
    in: (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
    limit: (n: number) => ((rows = rows.slice(0, n)), q),
    then: (done: (v: unknown) => unknown) => done({ data: rows, error: null }),
  };
  return q;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from: table }),
}));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: true, organizationId: "o1" }) }));

import { DEMAND_READ_LIMIT, EMPLOYER_DEMAND_KINDS, listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import { getOrgDemandRollup, needsBehindFigure } from "@/lib/company/org-demand-rollup";
import { riskSignalHref } from "@/lib/company/company-home-field-model";
import { journalWindowOfWorkers, type JournalWindowReport } from "@/lib/journal/journal-window-report";

/** PR #4187 review: a figure opens the records it counts, not a wider list. */
const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");
const reports = read("app/[locale]/dashboard/reports/page.tsx");

describe("a project's actual cost", () => {
  it("opens the same types and statuses the sum adds up", () => {
    const sum = read("lib/economics/economics.ts");
    expect(sum).toContain('(r.recordType === "expense" || r.recordType === "invoice_received")');
    expect(sum).toContain('r.status !== "cancelled"');
    const page = read("app/[locale]/dashboard/finance/page.tsx");
    expect(page).toContain('const COST_TYPES: ReadonlySet<FinanceRecordType> = new Set(["expense", "invoice_received"]);');
    expect(page).toContain("if (typeFilter && !typeOn(r.recordType)) return false;");
    expect(page).toContain("if (statusFilter && !statusOn(r.status)) return false;");
    expect(read("components/app/project-economics-panel.tsx")).toContain(
      "`/dashboard/finance?type=cost&status=counted&project=${projectId}#finance-records`",
    );
  });
});

describe("a project's entries today", () => {
  const line = (workerId: string, entries: number) =>
    ({ workerId, name: workerId, entries, awaitingReview: entries, reviewNotEnabled: 0, confirmed: 0, returned: 0, lastEntryAtIso: "2026-12-22T08:00:00Z", work: null }) as const;
  const report = {
    applied: true,
    window: { key: "today", startIso: "2026-12-22", endIso: "2026-12-22" },
    workers: [line("a", 2), line("b", 5)],
    totals: { entries: 7, awaitingReview: 7, reviewNotEnabled: 0, confirmed: 0, returned: 0, workers: 2, work: null },
    organizationLedger: null,
  } as unknown as JournalWindowReport;

  it("are the report's lines of that project's workers, and only theirs", () => {
    const own = journalWindowOfWorkers(report, ["a", "nobody"]);
    if (!own.applied) throw new Error("expected a report");
    expect(own.workers.map((w) => w.workerId)).toEqual(["a"]);
    expect(own.totals).toMatchObject({ entries: 2, awaitingReview: 2, workers: 1 });
    const failed = { applied: false, reason: "error" } as const;
    expect(journalWindowOfWorkers(failed, ["a"])).toBe(failed);
  });

  it("the figure and the list use the one rule, and the list is offered only then", () => {
    const stadium = read("lib/projects/stadium.ts");
    expect(stadium).toContain('journalWindowOfWorkers(await getJournalWindowReport("today"), workerIds)');
    expect(stadium).toContain("entriesListed = inActiveOrganization && today !== null;");
    expect(read("app/[locale]/dashboard/projects/[id]/page.tsx")).toMatch(/\{entriesListed \? \(\s*<Link\s+href=\{`\/\$\{locale\}\$\{projectEntriesTodayHref\(id\)\}`\}/);
    expect(read("components/app/workspace/project-result.tsx")).toContain("pulse.entriesToday && pulse.entriesListed ?");
    expect(reports).toContain("journalWindowOfWorkers(windowReport, project.workers.map((w) => w.workerId))");
  });

  it("the journal section opens for a manager whose account role is still worker", () => {
    expect(reports).toMatch(/const withJournal =\s*company\.kind === "ok"/);
    expect(reports).toContain("...(withJournal ? [journalReport] : [])");
    // Its own links name the section: a worker's account has no hash redirect.
    expect(reports).not.toContain("/dashboard/reports?journalWindow=");
    expect(reports).toContain('getReportsView(section.key === "journal" && role === "worker" ? "company" : role)');
  });
});

describe("demand figures", () => {
  const row = (over: object) => ({ organizationId: "o1", direction: "demand" as const, status: "submitted", payload: null, ...over });

  it("list this organization's needs by the rollup's own rules", () => {
    const rows = [
      row({ id: 1 }),
      row({ id: 2, status: "closed" }),
      row({ id: 3, status: "draft" }),
      row({ id: 4, direction: "supply" }),
      row({ id: 5, organizationId: null }),
      row({ id: 6, organizationId: "o2" }),
    ] as (ReturnType<typeof row> & { id: number })[];
    const ids = (f: "open" | "total" | "structured", org: string | null = "o1") => needsBehindFigure(rows, f, org).map((r) => r.id);
    expect(ids("total")).toEqual([1, 2, 3]);
    expect(ids("open")).toEqual([1, 3]);
    expect(ids("structured")).toEqual([]);
    expect(ids("total", null)).toEqual([]);
  });

  it("the list and the figure are read alike: same rows, order and limit", () => {
    const list = read("lib/buyer/customer-requests.ts");
    const rollup = read("lib/company/org-demand-rollup.ts");
    const tail = /\.order\("created_at", \{ ascending: false \}\)\s*\.limit\(DEMAND_READ_LIMIT\)/;
    expect(list.slice(list.indexOf("if (opts.behindRollup"))).toMatch(
      new RegExp(`^if \\(opts\\.behindRollup && workspaceOrganizationId\\) \\{\\s*return query\\s*\\.eq\\("organization_id", workspaceOrganizationId\\)\\s*${tail.source}`),
    );
    expect(rollup).toMatch(new RegExp(`\\.select\\("id, status, payload, kind"\\)\\s*\\.eq\\("organization_id", orgId\\)\\s*${tail.source}`));
    expect(rollup).toContain("(EMPLOYER_DEMAND_KINDS as readonly (string | null)[]).includes(r.kind)");
    // Interest is people, as scouting shows them: every demand row of the organization.
    expect(rollup).toContain("const requestIds = demandRows.map((r) => r.id);");
    expect(read("app/[locale]/dashboard/company/needs/page.tsx")).toContain("listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS, { behindRollup: figure !== null })");
  });

  it("above the limit the list holds exactly the needs the figure counts", async () => {
    // Newest first: 200 buyer requests stamped with the organization, then 600 needs.
    db.rows = Array.from({ length: 800 }, (_, i) => ({ id: `r${i}`, organization_id: "o1", profile_id: "u1", kind: i < 200 ? "buyer_request" : "company_request", status: "submitted", title: "Need", payload: {}, created_at: "2026-12-01" }));
    const rollup = await getOrgDemandRollup();
    const list = await listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS, { behindRollup: true });
    if (rollup.kind !== "ok" || list.kind !== "ok") throw new Error("not read");
    expect(rollup.total).toBe(DEMAND_READ_LIMIT - 200);
    expect(needsBehindFigure(list.rows, "total", "o1")).toHaveLength(rollup.total);
    expect(list.rows).toHaveLength(rollup.total);
  });

  it("people shortlisted or interested across needs open nothing: no list holds them", () => {
    const org = reports.slice(reports.indexOf('data-testid="reports-org-demand-rollup"'), reports.indexOf('demand.state === "own" ? ('));
    expect(org).not.toContain("/dashboard/company/scouting");
  });

  it("a reader without an organization is never sent to the needs page", () => {
    const own = reports.slice(reports.indexOf('demand.state === "own" ? ('), reports.indexOf("{/* Org 2"));
    expect(own).not.toContain("/dashboard/company/needs");
    expect(own.match(/href=\{requestsHref \?\? undefined\}/g)).toHaveLength(1);
    expect(own).toContain("href={requestsHref ? `${requestsHref}?status=open` : undefined}");
    const buyer = read("app/[locale]/dashboard/buyer/page.tsx");
    expect(buyer).toContain("(OPEN_DEMAND_STATUSES as readonly string[]).includes(r.status)");
    expect(buyer).toContain("listResult={shownRequests}");
    expect(reports).toMatch(/demand\.state === "ok"\s*\? keepWorkspaceParam\("\/dashboard\/company\/needs#demand-intake", currentOrg\)\s*: mayOpenOwnRequests\s*\? "\/dashboard\/buyer"\s*: null/);
  });
});

describe("status figures", () => {
  it("projects and tasks open their own status", () => {
    expect(reports).toContain('projectsHref(s === "completed" ? "?archived=1" : `?status=${s}`)');
    expect(reports).toContain("href={`/dashboard/tasks?status=${s}`}");
    expect(reports).toContain('href="/dashboard/tasks?status=open"');
    expect(reports).toContain('value={projects.total} href={projectsHref("?status=all")}');
    expect(read("components/app/projects/project-forecast-panel.tsx")).toContain("/dashboard/tasks?project=${projectId}&status=open`");
    expect(riskSignalHref("p1", "overdue_tasks")).toBe("/dashboard/tasks?project=p1&status=overdue");
    const tasks = read("app/[locale]/dashboard/tasks/page.tsx");
    expect(tasks).toContain("const read = projectFilter ? projectResult : myResult;");
    expect(tasks).toContain("? isOpen(task.status) && isOverdue(task.dueAt, now)");
  });

  it("a project's cost opens only in the project's own organization", () => {
    expect(read("components/app/project-economics-panel.tsx")).toContain("data.actualCents > 0 && recordsListed ? (");
    expect(read("app/[locale]/dashboard/projects/[id]/operations/page.tsx")).toContain(
      "recordsListed={employer?.ok === true && projectOrgId === employer.organizationId}",
    );
  });

  it("every overdue count that opens the finance page has its scope", () => {
    expect(read("lib/assist/assist.ts")).toContain("getFinanceSummary({ companyId: await callerCompanyId() })");
    expect(read("lib/search/dashboard-search.ts")).toContain("listMyFinanceRecords({ companyId: await callerCompanyId() })");
    expect(read("lib/capabilities/domain-action-capabilities.ts")).toContain("f.listMyFinanceRecords(workspace), f.getFinanceSummary(workspace)");
  });

  it("the finance tiles count the scope the finance page lists", () => {
    expect(read("lib/reports/reports-hub.ts")).toContain("getFinanceSummary({ companyId: await callerCompanyId() })");
  });

  it("the people of the history open those people", () => {
    expect(read("components/app/organization/business-history-overview.tsx")).toContain("href={historyPeopleHref(organizationId)");
    expect(read("app/[locale]/dashboard/company/history/page.tsx").match(/<section id="company-people-detail"/g)).toHaveLength(3);
  });

  it("a chosen team state can always be released, even when its count fell to zero", () => {
    expect(read("components/app/company-workers-section.tsx")).toContain("disabled={n === 0 && stateFilter !== key}");
  });
});

describe("organization links name the organization they were made in", () => {
  for (const [file, link] of [
    ["components/app/organization-today-panel.tsx", "keepWorkspaceParam(ORGANIZATION_TODAY_HREF.roster, workspaceId)"],
    ["components/app/organization/organization-today-view.tsx", "keepWorkspaceParam(ORGANIZATION_TODAY_HREF[fact.key], organizationId)"],
    ["components/app/project-team-assignments.tsx", "keepWorkspaceParam(`/dashboard/company/people#team-brigade-${a.teamOrgId}`, workspaceId)"],
    ["components/app/assets-panel.tsx", "keepWorkspaceParam(`/dashboard/projects/${assignment.projectId}`, organizationId)"],
    ["components/app/projects/project-square.tsx", "keepWorkspaceParam(`/${locale}/dashboard/projects/${column.projectId}`, workspaceId)"],
    ["components/app/company-workers-section.tsx", 'keepWorkspaceParam("/dashboard/projects#project-teams", workspaceId)'],
    ["components/app/company-workers-section.tsx", 'keepWorkspaceParam("/dashboard/company/planning#roster-timeline", workspaceId)'],
    ["components/app/company-home-field-section.tsx", "keepWorkspaceParam(href, capabilityOrgId)"],
  ] as const)
    it(`${path.basename(file)}: ${link.slice(0, 60)}`, () => expect(read(file)).toContain(link));

  it("no door of the company home stays bare", () => {
    const home = read("components/app/company-home-field-section.tsx");
    const main = home.slice(home.indexOf("const own = (href: string)"));
    expect(main).not.toMatch(/href(?:=\{|: )`\/dashboard\/(?:projects\/|company\/(?:people|planning|partners))/);
    expect(main).not.toMatch(/href(?:=\{|: )(?:riskSignalHref|teamCardHref)\(/);
  });
});

describe("the browser journeys' own selectors", () => {
  it("one element per team answers the team-brigade- prefix", () => {
    const ids = read("components/app/team-brigades-panel.tsx").match(/data-testid=\{`team-brigade-\$\{[^`]*`\}/g);
    expect(ids).toHaveLength(1);
    expect(read("components/app/team-brigades-panel.tsx")).not.toContain("`team-brigade-work-");
  });

  it("a need's title is a 44 px target that adds no height to the row", () => {
    const ui = read("components/app/demand-requests-readback.tsx");
    expect(ui).toMatch(/className="-my-3 flex min-h-11 [^"]*"\s+data-testid="demand-readback-open"/);
  });
});
