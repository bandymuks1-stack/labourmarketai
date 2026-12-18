import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) => {
    delete rest.prefetch;
    return createElement("a", { href: href as string, ...rest }, children as never);
  },
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/components/app/message-button", () => ({ MessageButton: () => createElement("button", null, "msg") }));

import { ProjectTeamView } from "@/components/app/projects/team-view/project-team-view";
import { TeamPersonPanel } from "@/components/app/projects/team-view/team-person-panel";
import { activeLocales } from "@/lib/i18n/config";
import type { ReadinessStatus } from "@/lib/projects/operations-derive";
import type { TeamViewPerson, ProjectTeamView as View } from "@/lib/projects/team-view-model";
import { readFileSync } from "node:fs";

const messages = (l: string) => JSON.parse(readFileSync(`messages/${l}.json`, "utf8"));
const person: TeamViewPerson = {
  workerId: "w1",
  profileId: "u1",
  name: "Darbuotojas Nr. 1",
  initials: "DN",
  photoUrl: null,
  profession: "Mūrininkas",
  teams: ["Brigada"],
  href: null,
  responsibleFor: [],
  openTasks: null,
  recorded: { kind: "unknown" },
  planned: { kind: "known", hours: null, hoursToDate: null, days: 2, daysWithoutTimes: 2, atLeast: true },
  absence: { kind: "noneVisible" },
  checklist: [],
  docsMissing: 1,
  confirmedSkills: 0,
  openReviewItems: 0,
  lastEntryDay: null,
};
const view: View = {
  people: [person],
  lanes: [
    { id: "s1", name: "Pamatai", status: "planned", start: null, end: null, peopleIds: [], outside: 1, openTasks: [], needsPerson: true, href: "/x", assignHref: "/dashboard/tasks?stage=s1" },
  ],
  closedStages: [],
  hasStages: true,
  unplacedIds: ["w1"],
  looseTasks: [],
  placementKnown: true,
  openPlaces: 1,
  figures: {
    recorded: { kind: "unknown" },
    unnamedHours: 0,
    planned: { kind: "none" },
    planRows: [],
    ledgerHours: null,
    tasks: { done: 1, total: 3, atLeast: false },
    taskRows: [],
  },
  tasksHref: "/t",
  assignPeopleHref: "/a",
  planHref: "/p",
  hoursHref: "/h",
};
const wrap = (locale: string, child: React.ReactElement) =>
  renderToStaticMarkup(
    createElement(
      // Children go as the third argument (react/no-children-prop).
      NextIntlClientProvider as unknown as React.ComponentType<Record<string, unknown>>,
      { locale, messages: messages(locale), timeZone: "UTC", onError: (e: Error) => { throw e; } },
      child,
    ),
  );
const labels = {} as Record<ReadinessStatus, string>;

describe.each([...activeLocales])("the team by stage in %s", (locale) => {
  const m = messages(locale).projectTeamView;
  it("says what could not be read, offers the open place, keeps the person a button", () => {
    const html = wrap(
      locale,
      createElement(ProjectTeamView, { view, projectId: "p1", readinessLabels: labels, focusIds: null, needDoor: null }),
    );
    expect(html).toContain("Darbuotojas Nr. 1");
    expect(html).toContain('href="/dashboard/tasks?stage=s1"');
    expect(html).toContain(m.unread);
    expect(html).toContain(m.unplaced);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-testid="stadium-player-open-w1"/);
  });
  it("the panel links no page the viewer may not open and never prints an unread figure as zero", () => {
    const html = wrap(
      locale,
      createElement(TeamPersonPanel, { id: "x", person, projectId: "p1", tasksHref: "/t", readinessLabels: labels, onClose: () => {} }),
    );
    expect(html).not.toContain("team-person-open");
    expect(html).toContain(m.unread);
    expect(html).toContain(m.absenceNone.replace(/'/g, "&#x27;"));
  });
});
