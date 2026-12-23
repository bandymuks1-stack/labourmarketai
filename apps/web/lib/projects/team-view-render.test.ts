import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) => {
    delete rest.prefetch;
    return createElement("a", { href: href as string, ...rest }, children as never);
  },
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/lib/projects/actions", () => ({ setProjectPersonRoleAction: vi.fn() }));
vi.mock("@/components/app/message-button", () => ({ MessageButton: () => createElement("button", null, "msg") }));

import { ProjectTeamView } from "@/components/app/projects/team-view/project-team-view";
import { TeamFigures } from "@/components/app/projects/team-view/team-figures";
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
  planned: { kind: "known", hours: null, hoursToDate: null, days: 2, windows: [], daysWithoutTimes: 2, atLeast: true },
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
  planHref: "/p",
  hoursHref: "/h",
  moveHref: null,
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
    // The person is the ONE shared identity card, with the profession as recorded.
    expect(html).toMatch(/<article[^>]*data-identity="assignment"/);
    expect(html).toMatch(/data-testid="identity-card-professions"[^>]*>.*?Mūrininkas/);
    expect(html).toMatch(/data-testid="stadium-player-teams"[^>]*>.*?Brigada/);
  });
  it("a directly assigned person's role is on the card and editable in the panel; without it neither exists", () => {
    const panel = (p: TeamViewPerson) =>
      wrap(locale, createElement(TeamPersonPanel, { id: "x", person: p, projectId: "p1", tasksHref: "/t", readinessLabels: labels, onClose: () => {} }));
    const card = (p: TeamViewPerson) =>
      wrap(locale, createElement(ProjectTeamView, { view: { ...view, people: [p] }, projectId: "p1", readinessLabels: labels, focusIds: null, needDoor: null }));
    const stated = { ...person, projectRole: { assignmentId: "a1", role: "Virtuvės pamainos vyresnysis" } };
    expect(card(stated)).toContain("Virtuvės pamainos vyresnysis");
    expect(panel(stated)).toMatch(/<input[^>]*maxLength="80"[^>]*value="Virtuvės pamainos vyresnysis"/);
    expect(panel(stated)).toContain(m.role);
    // None stated yet: an empty field, and nothing extra on the card.
    const none = { ...person, projectRole: { assignmentId: "a1", role: null } };
    expect(panel(none)).toContain('data-testid="team-person-role"');
    expect(card(none)).toBe(card(person));
    // Not in the database yet, or only here through a team: no control at all.
    expect(panel(person)).not.toContain("team-person-role");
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
  it("a window without a shift pattern reads as its days and daily window, a cut read never as 'no entries'", () => {
    const html = wrap(
      locale,
      createElement(TeamPersonPanel, {
        id: "x",
        person: {
          ...person,
          // 1–31 March, 08:00–17:00, no pattern: never 279 hours.
          planned: { kind: "known", hours: null, hoursToDate: null, days: 31, windows: [{ from: "08:00", to: "17:00", days: 31 }], daysWithoutTimes: 0, atLeast: false },
          recorded: { kind: "known", hours: 0, confirmedHours: 0, dayUnits: 0, entries: 0, entriesWithoutDuration: 0, atLeast: true },
          lastEntryDay: "2026-12-18",
        },
        projectId: "p1",
        tasksHref: "/t",
        readinessLabels: labels,
        onClose: () => {},
      }),
    );
    expect(html).toContain("08:00–17:00");
    expect(html).toMatch(/\b31\b/);
    expect(html).not.toContain("279");
    expect(html).not.toContain(m.noEntries.replace(/'/g, "&#x27;"));
  });

  // Recorded work that states no duration (owner walk 2026-12-19): the panel
  // and the team line said "0 h" for five entries nobody had timed.
  const tr = createTranslator({ locale, messages: messages(locale), namespace: "projectTeamView" as never, onError: (e) => { throw e; } }) as unknown as (
    key: string,
    values?: Record<string, string | number>,
  ) => string;
  const zeroHours = tr("hours", { n: "0" });
  const known = (over: { hours?: number; confirmedHours?: number; dayUnits?: number; entries: number; entriesWithoutDuration: number }) =>
    ({ kind: "known", hours: 0, confirmedHours: 0, dayUnits: 0, atLeast: false, ...over }) as const;
  /** The words inside one tagged element, tags dropped. */
  const words = (html: string, testid: string, tag: string) =>
    (new RegExp(`data-testid="${testid}"[^>]*>(.*?)</${tag}>`, "s").exec(html)?.[1] ?? "")
      .replace(/<[^>]+>/g, "|")
      .replace(/&#x27;/g, "'");
  const panel = (recorded: TeamViewPerson["recorded"]) =>
    words(
      wrap(
        locale,
        createElement(TeamPersonPanel, {
          id: "x",
          person: { ...person, recorded },
          projectId: "p1",
          tasksHref: "/t",
          readinessLabels: labels,
          onClose: () => {},
        }),
      ),
      "team-person-recorded",
      "div",
    );
  const tile = (recorded: View["figures"]["recorded"]) =>
    words(wrap(locale, createElement(TeamFigures, { view: { ...view, figures: { ...view.figures, recorded } } })), "team-figure-recorded", "button");

  it("entries without a duration are said as entries: never '0 h', and no confirmed zero beside them", () => {
    for (const said of [
      panel(known({ entries: 5, entriesWithoutDuration: 5 })),
      tile(known({ entries: 5, entriesWithoutDuration: 5 })),
    ]) {
      expect(said).toContain(tr("untimed", { n: 5 }));
      expect(said).not.toContain(zeroHours);
      expect(said).not.toContain(tr("confirmed", { value: zeroHours }));
    }
    // The count is said once: no bare "5 entries" line under it.
    expect(panel(known({ entries: 5, entriesWithoutDuration: 5 }))).not.toContain(`${tr("entries", { n: 5 })}|`);
  });

  it("mixed: hours stay hours, days stay days, the entries without a duration are named beside them", () => {
    const mixed = known({ hours: 12, confirmedHours: 4, dayUnits: 2, entries: 7, entriesWithoutDuration: 1 });
    const said = panel(mixed);
    expect(said).toContain(tr("hours", { n: "12" }));
    expect(said).toContain(tr("daysNoTimes", { n: 2 }));
    expect(said).toContain(tr("untimed", { n: 1 }));
    expect(said).toContain(tr("entries", { n: 7 }));
    // Recorded and confirmed stay apart.
    expect(said).toContain(tr("confirmed", { value: tr("hours", { n: "4" }) }));
    const line = tile(mixed);
    expect(line).toContain(tr("hours", { n: "12" }));
    expect(line).toContain(tr("untimed", { n: 1 }));
    expect(line).toContain(tr("confirmed", { value: tr("hours", { n: "4" }) }));
    // Work recorded only in days: the days, with no hour figure made of them.
    const days = panel(known({ dayUnits: 3, entries: 2, entriesWithoutDuration: 0 }));
    expect(days).toContain(tr("daysNoTimes", { n: 3 }));
    expect(days).not.toContain(zeroHours);
    expect(days).toContain(tr("entries", { n: 2 }));
  });

  it("no entries at all keeps its own wording; timed entries keep their hours", () => {
    for (const said of [panel(known({ entries: 0, entriesWithoutDuration: 0 })), tile(known({ entries: 0, entriesWithoutDuration: 0 }))]) {
      expect(said).toContain(m.noEntries);
      expect(said).not.toContain(zeroHours);
    }
    const timed = panel(known({ hours: 18, confirmedHours: 0, entries: 3, entriesWithoutDuration: 0 }));
    expect(timed).toContain(tr("hours", { n: "18" }));
    // A measured zero of confirmed hours stays said where hours exist.
    expect(timed).toContain(tr("confirmed", { value: zeroHours }));
  });
});

describe("the door to the move simulation (FN-11.3)", () => {
  const render = (moveHref: string | null) =>
    wrap("lt", createElement(ProjectTeamView, { view: { ...view, moveHref }, projectId: "p1", readinessLabels: labels, focusIds: null, needDoor: null }));
  it("is one link, named as the simulation names itself, only when the view carries its address", () => {
    const html = render("/dashboard/company/planning?move=p1#move-simulation");
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/company\/planning\?move=p1#move-simulation"[^>]*data-testid="team-move-simulation"/);
    expect(html).toContain(messages("lt").workforcePlanning.moveSim.title);
    expect(html.match(/team-move-simulation/g)?.length).toBe(1);
    expect(render(null)).not.toContain("team-move-simulation");
  });
  it("is a 44 px target named in every locale the team view speaks", () => {
    const src = readFileSync("components/app/projects/team-view/project-team-view.tsx", "utf8");
    const door = src.slice(src.indexOf("{view.moveHref ? ("), src.indexOf('data-testid="team-move-simulation"'));
    expect(door).toContain("min-h-11");
    for (const f of ["lt", "en", "pl", "de", "nl", "ru", "sv", "da", "uk", "et", "lv", "no"]) {
      const m = messages(f);
      if (m.projectTeamView) expect(typeof m.workforcePlanning?.moveSim?.title, f).toBe("string");
    }
  });
});

describe("the work-area filter", () => {
  const two: View = {
    ...view,
    people: [person, { ...person, workerId: "w2", profileId: "u2", name: "Darbuotojas Nr. 2" }],
    lanes: [{ ...view.lanes[0], peopleIds: ["w1", "w2"], needsPerson: false, outside: 0 }],
    unplacedIds: [],
  };
  const render = (focusIds: readonly string[] | null) =>
    wrap("en", createElement(ProjectTeamView, { view: two, projectId: "p1", readinessLabels: labels, focusIds, needDoor: null }));
  it("the stage's people count is the people shown", () => {
    expect(render(null)).toContain("2 people");
    const filtered = render(["w2"]);
    expect(filtered).toContain("1 person");
    expect(filtered).not.toContain("2 people");
    expect(filtered).not.toContain("Darbuotojas Nr. 1");
  });
});
