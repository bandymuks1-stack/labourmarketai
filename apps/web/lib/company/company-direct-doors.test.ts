import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * An organization's facts are doors: a person opens their page, a team its
 * card, a project risk the records it counts. A person whose page this viewer
 * cannot open stays plain text, never a dead link.
 */
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, className, ...rest }: { href: string; children?: ReactNode; className?: string }) =>
    createElement("a", { href, className, "aria-label": (rest as Record<string, string>)["aria-label"] }, children),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => true }),
  getLocale: async () => "en",
}));

const { PersonName } = await import("@/components/app/identity/person-name");
const { CompanyTeamStructure } = await import("@/components/app/organization/company-team-structure");
const { WorkerReadinessSummary } = await import("@/components/app/worker-readiness-summary");
import { riskSignalHref, teamCardHref } from "@/lib/company/company-home-field-model";
import { projectPageTeams } from "@/lib/projects/project-page-teams";
import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";
import type { TeamBrigade } from "@/lib/company/team-brigades";

describe("a person's name", () => {
  it("opens the person's page when the viewer has it, else is plain text", () => {
    expect(renderToStaticMarkup(createElement(PersonName, { name: "Ana", workerId: "w1" }))).toContain('href="/dashboard/people/w1"');
    const plain = renderToStaticMarkup(createElement(PersonName, { name: "Ana", workerId: null }));
    expect(plain).toContain("Ana");
    expect(plain).not.toContain("<a");
  });

  it("is a door in the team structure for exactly the members with a readable page", async () => {
    const html = renderToStaticMarkup(
      await CompanyTeamStructure({
        organizationName: "Org",
        teams: [
          {
            id: "t1",
            name: "Shift A",
            createdAt: "2026-12-01",
            members: [
              { engagementId: "e1", profileId: "p1", name: "Ana", provenance: "invitation" },
              { engagementId: "e2", profileId: "p2", name: "Ben", provenance: "invitation" },
            ],
          },
        ] as unknown as TeamBrigade[],
        roster: null,
        scope: "company",
        rosterReadLimit: 50,
        workerIdByProfile: { p1: "w1" },
      }),
    );
    expect(html).toContain('href="/dashboard/people/w1"');
    expect(html.match(/\/dashboard\/people\//g)).toHaveLength(1);
    expect(html).toContain("Ben");
  });
});

describe("readiness counts", () => {
  it("open the person's records; zero and unknown have none behind them", async () => {
    const el = (await WorkerReadinessSummary({
      rows: [
        {
          workerId: "w1",
          workerName: "Ana",
          readiness: { journalEntries: 4, declaredSkills: 0, confirmedSkills: null, latestActivityAt: null },
        },
      ],
    } as unknown as Parameters<typeof WorkerReadinessSummary>[0])) as ReactElement;
    const html = renderToStaticMarkup(el);
    expect(html).toContain('href="/dashboard/people/w1#person-work"');
    expect(html).not.toContain("#person-skills");
    expect(html).toContain("—");
  });
});

describe("project risks and teams", () => {
  it("each risk opens the records it counts", () => {
    expect(riskSignalHref("p1", "overdue_tasks")).toBe("/dashboard/tasks?project=p1&status=overdue");
    expect(riskSignalHref("p1", "blocked_stages")).toBe("/dashboard/projects/p1/operations#project-stages");
    expect(riskSignalHref("p1", "missing_documents")).toBe("/dashboard/projects/p1/operations#ops-workers");
    expect(riskSignalHref("p1", "nobody_on_live_project")).toBe("/dashboard/projects/p1/operations#ops-workers");
  });

  it("a team opens its own card", () => {
    expect(teamCardHref("t1")).toBe("/dashboard/company/people#team-brigade-t1");
  });

  it("a team member on a project carries their page id only when the row has one", () => {
    const [team] = projectPageTeams([
      {
        id: "a1",
        teamOrgId: "t1",
        teamName: "Shift A",
        projectId: "p1",
        workObjectId: null,
        taskId: null,
        assignedAt: "2026-12-01",
        members: [
          { profileId: "p1", workerId: "w1", name: "Ana" },
          { profileId: "p2", workerId: null, name: "Ben" },
        ],
      } as unknown as TeamAssignmentRow,
    ]);
    expect(team?.members.map((m) => m.workerId)).toEqual(["w1", undefined]);
  });
});
