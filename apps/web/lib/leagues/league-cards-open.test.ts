import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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
  const render = (finishedProjectIds: Set<string>) =>
    renderToStaticMarkup(
      createElement(OrganizationLeagueView, {
        league: deriveOrganizationLeague({
          members: [{ personKey: PERSON, name: "Worker 1", entries: [entry(1, "tiler", "project-1")] }],
          teams: [{ teamId: TEAM, name: "Team 1", memberships: [{ personKey: PERSON, fromIso: null, toIso: null }] }],
          todayIso: "2026-09-30",
          period: "all",
          orderBy: "confirmed_hours",
          finishedProjectIds,
        }),
        organizationName: "Company",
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

  it("finished projects open the finished projects; none opens nothing", () => {
    const tile = (html: string) => html.split('data-measure="finished_projects"')[1]!.split("</li>")[0]!;
    expect(tile(render(new Set(["project-1"])))).toContain('href="/dashboard/projects?archived=1"');
    expect(tile(render(new Set()))).not.toContain("href=");
  });
});
