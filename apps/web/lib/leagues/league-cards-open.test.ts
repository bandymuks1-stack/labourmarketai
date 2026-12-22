import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { FinishedProject } from "@/lib/leagues/organization-league-read";
import { OrganizationLeagueView } from "@/components/app/leagues/organization-league";
import { PersonDivisionsBlock } from "@/components/app/leagues/person-divisions";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { deriveWorkIntelligence, type WorkIntelligenceEntry } from "@/lib/journal/work-intelligence";

import { deriveOrganizationLeague, derivePersonDivisions } from "./divisions";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, href, className }: { children: ReactNode; href: string; className?: string }) =>
    createElement("a", { href, className }, children),
}));

/**
 * Pressing a division, a person, a team or a result opens what it is made of
 * (owner order 2026-12-22): the whole card is the one press target.
 */

const PERSON = "10000000-0000-4000-8000-000000000001";
const TEAM = "20000000-0000-4000-8000-000000000001";
const entryId = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const metric = (slug: string, text: string | null, n: number | null = null, unit: string | null = null) => ({
  metric_slug: slug,
  value_numeric: n,
  value_text: text,
  unit_slug: unit,
  source: "worker_input",
  created_at: "2026-01-01T00:00:00Z",
});
const entry = (n: number, activity: string, project: string | null = null): WorkIntelligenceEntry => {
  const day = `2026-09-${String(n).padStart(2, "0")}`;
  return {
    entryId: entryId(n),
    createdAt: `${day}T18:00:00Z`,
    metrics: [
      metric("work_date", day),
      metric("parsed_fragment", "1|phrase"),
      metric("fragment_time", "1", 8, "hours"),
      metric("fragment_activity", `1|${activity}`),
    ],
    engagementContextId: "ctx",
    reviewResult: "approved",
    linkedSkillIds: [],
    projectId: project,
  };
};
const t = (key: string) => key;
const activityName = (key: string) => key;

/** The one link of the card carrying `testId`. */
function cardLink(html: string, testId: string): { href: string; className: string; links: number } {
  const card = html.split(`data-testid="${testId}"`)[1]!.split("</li>")[0]!;
  const links = [...card.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
  return {
    href: (/href="([^"]*)"/.exec(links[0] ?? "")?.[1] ?? "").replaceAll("&amp;", "&"),
    className: /class="([^"]*)"/.exec(links[0] ?? "")?.[1] ?? "",
    links: links.length,
  };
}

describe("a person's division card", () => {
  const render = (entries: WorkIntelligenceEntry[]) =>
    renderToStaticMarkup(
      createElement(PersonDivisionsBlock, {
        reading: derivePersonDivisions({
          wi: deriveWorkIntelligence({ entries, skills: [], todayIso: "2026-09-30" }),
          organizationHours: null,
        }),
        locale: "en",
        t,
        estimatedLabel: "estimated",
        activityName,
        historyHref: "?tab=experience",
      }),
    );

  it("opens exactly the records of its own kind of work", () => {
    const link = cardLink(render([entry(1, "tiler"), entry(2, "tiler"), entry(3, "welder")]), "division-row");
    expect(link.links).toBe(1);
    const url = new URL(link.href, "https://example.test");
    expect(url.pathname).toBe("/dashboard/journal");
    expect(url.searchParams.getAll("entry")).toEqual([entryId(1), entryId(2)]);
    expect(url.hash).toBe("#journal-focused-records");
  });

  it("answers a press anywhere on the card", () => {
    expect(cardLink(render([entry(1, "tiler")]), "division-row").className).toContain(
      CARD_LINK_CLASS.replaceAll("'", "&#x27;"),
    );
  });
});

describe("an organization's league cards", () => {
  const COMPANY = "60000000-0000-4000-8000-000000000001";
  const day = (n: number, project: string) => entry(n, "tiler", project);
  const OTHER = "60000000-0000-4000-8000-000000000002";
  const finishedProject = (id: string): FinishedProject =>
    id === "project-2" ? { title: null, workspaceId: OTHER } : { title: `Title ${id}`, workspaceId: COMPANY };
  const render = (finishedProjectIds: Set<string>, entries = [day(1, "project-1")]) =>
    renderToStaticMarkup(
      createElement(OrganizationLeagueView, {
        league: deriveOrganizationLeague({
          members: [{ personKey: PERSON, name: "Worker 1", entries }],
          teams: [{ teamId: TEAM, name: "Team 1", memberships: [{ personKey: PERSON, fromIso: null, toIso: null }] }],
          todayIso: "2026-09-30",
          period: "all",
          orderBy: "confirmed_hours",
          finishedProjectIds,
        }),
        organizationName: "Company",
        finishedProjects: new Map([...finishedProjectIds].map((id) => [id, finishedProject(id)])),
        untitledProject: "Untitled project",
        teamsRead: true,
        selectedActivity: null,
        locale: "en",
        t,
        activityName,
      }),
    );
  const stretched = CARD_LINK_CLASS.replaceAll("'", "&#x27;");

  it("a person and a team open whole, each through one link", () => {
    const html = render(new Set());
    const person = cardLink(html, "league-member");
    expect(person).toMatchObject({ href: `/dashboard/people/${PERSON}#work-intelligence`, links: 1 });
    expect(person.className).toContain(stretched);
    const team = cardLink(html, "league-team");
    expect(team).toMatchObject({ href: `/dashboard/company/people?view=work&team=${TEAM}`, links: 1 });
    expect(team.className).toContain(stretched);
  });

  it("finished projects open exactly the projects counted, each in its own organization; none opens nothing", () => {
    const tile = (html: string) => {
      const from = html.slice(html.indexOf('data-measure="finished_projects"'));
      return from.slice(0, from.indexOf('data-testid="league-teams"') === -1 ? undefined : from.indexOf("</section>"));
    };
    const hrefs = (html: string) => [...tile(html).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    const at = (id: string, org = COMPANY) => `/dashboard/projects/${id}?org=${org}`;
    expect(hrefs(render(new Set(["project-1"])))).toEqual([at("project-1")]);
    // project-3 is finished and holds none of this work: never listed.
    const several = render(new Set(["project-1", "project-2", "project-3"]), [day(1, "project-1"), day(2, "project-2"), day(3, "project-4")]);
    expect(hrefs(several)).toEqual([at("project-1"), at("project-2", OTHER)]);
    expect(tile(several)).toContain("<summary");
    expect(tile(several)).toContain("Untitled project");
    expect(tile(several)).toContain("Title project-1");
    expect(hrefs(render(new Set()))).toEqual([]);
  });
});
