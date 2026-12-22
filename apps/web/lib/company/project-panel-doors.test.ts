import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/** Facts in the chat panels and lists open their records, inside the viewer's rights. */
describe("chat result panels", () => {
  it("the project panel links figures and people only for a manager of the project", () => {
    const panel = read("components/app/workspace/project-result.tsx");
    expect(panel).toContain("const operations = p.canManage ? operationsRoute(p.projectId) : null");
    expect(panel).toContain("workerId={p.canManage ? a.workerId : null}");
    for (const target of ["#ops-workers", "#ops-manage", "#project-gallery", "/dashboard/tasks?project=", "#stage-"]) {
      expect(panel).toContain(target);
    }
  });

  it("the candidates panel opens the need and the person's skills", () => {
    const panel = read("components/app/workspace/candidates-result.tsx");
    expect(panel).toContain("`${FULL_ROUTE}?request=${requestId}`");
    expect(panel).toContain("/dashboard/people/${candidate.workerId}#person-skills");
  });
});

describe("a team on a project", () => {
  it("opens the team card only for a team of the viewer's own organization", () => {
    const src = read("components/app/project-team-assignments.tsx");
    expect(src).toContain("teams.some((x) => x.id === a.teamOrgId) ? (");
    expect(src).toContain("/dashboard/company/people#team-brigade-${a.teamOrgId}");
  });
});

describe("a stored need", () => {
  it("opens its candidates from the title, the waiting count and the matches link", () => {
    const src = read("components/app/demand-requests-readback.tsx");
    expect(src.match(/href=\{scoutingHref\}/g)).toHaveLength(3);
    expect(src).toContain("{scoutable ? (");
  });
});
