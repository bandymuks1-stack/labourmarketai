import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Organization screens: what names an object opens it, where the reader may. */
const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("money of one project", () => {
  const page = read("app/[locale]/dashboard/finance/page.tsx");
  const actions = read("lib/finance/finance-actions.ts");

  it("the project's spent sum opens that project's costs", () => {
    expect(read("components/app/project-economics-panel.tsx")).toContain(
      "`/dashboard/finance?type=cost&status=counted&project=${projectId}#finance-records`",
    );
    expect(page).toContain("if (projectFilter && r.projectId !== projectFilter) return false;");
  });

  it("the filter narrows records already read: the read itself is unchanged", () => {
    expect(page).toContain("await listMyFinanceRecords({ companyId: workspaceCompanyId })");
  });

  it("a type, a status and a saved change keep the project; the filter can be cleared", () => {
    expect(page.match(/project: projectFilter \}/g)).toHaveLength(4);
    expect(page).toContain('name="projectFilter" value={projectFilter}');
    expect(actions).toContain('if (project && UUID_RX.test(project)) params.set("project", project);');
    expect(page).toContain('data-testid="finance-project-filter"');
  });
});

describe("assets, proposals and contracts", () => {
  it("a project's asset opens its registry row", () => {
    expect(read("app/[locale]/dashboard/projects/[id]/operations/page.tsx")).toContain("`/dashboard/assets#asset-${a.assetId}`");
    expect(read("components/app/assets-panel.tsx")).toContain("id={`asset-${asset.id}`}");
  });

  it("a proposal and its contract open each other", () => {
    const ui = read("components/app/commercial-panel.tsx");
    expect(ui).toContain("href={`#contract-${contractOf.get(p.id)}`}");
    expect(ui).toContain("id={`contract-${c.id}`}");
    expect(ui).toContain("href={`#proposal-${c.proposalId}`}");
  });
});

describe("requests, needs, sites and stages", () => {
  it("a service request opens the service it is about, and its note is never cut", () => {
    const ui = read("components/app/marketplace-loop-section.tsx");
    expect(ui).toContain("`/dashboard/services#service-offering-${r.offeringId}`");
    expect(ui).toContain("`#offering-${r.offeringId}`");
    expect(ui).not.toMatch(/line-clamp/);
    expect(read("components/app/service-offerings-section.tsx")).toContain("id={`service-offering-${row.id}`}");
  });

  it("an agency's shared draft and its placement open the need; an unshared one does not", () => {
    const ui = read("components/app/agency-delegation-panel.tsx");
    expect(ui).toMatch(/\{d\.shared \? \(\s*<a\s+href=\{keepWorkspaceParam\(`\/\$\{locale\}\/dashboard\/company\/scouting\?request=\$\{d\.requestId\}`, workspaceId\)\}/);
    expect(ui).toMatch(/\{requestTitles\[p\.requestId\] \? \(\s*<a\s+href=\{keepWorkspaceParam\(`\/\$\{locale\}\/dashboard\/company\/scouting\?request=\$\{p\.requestId\}`, workspaceId\)\}/);
  });

  it("a site opens its own form from its name, and its project", () => {
    const ui = read("components/app/work-objects-section.tsx");
    const row = ui.slice(ui.indexOf('data-testid="work-object-row"'), ui.indexOf('data-testid="work-object-add-form"'));
    expect(row).toMatch(/<LazyEditDetails\s+summary=\{[\s\S]*?\{row\.name\}[\s\S]*?<ObjectFields/);
    expect(row).toContain("`/dashboard/projects/${row.projectId}`");
  });

  it("a person's stage opens the form that changes it", () => {
    const ui = read("app/[locale]/dashboard/company/lifecycle-section.tsx");
    expect(ui).toMatch(/<summary[^>]*>\s*<span[^>]*>\{stageBadge\(m\.stage\)\}<\/span>/);
    expect(ui).toContain("{stageOpensForm(m) ? null : stageBadge(m.stage)}");
    expect(ui).toContain("workerByProfile.get(m.profileId)?.workerId");
  });
});
