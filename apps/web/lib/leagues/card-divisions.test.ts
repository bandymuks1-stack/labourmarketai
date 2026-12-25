import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));

import { CardDivisions } from "@/components/app/leagues/card-divisions";
import type { ActivityDivision, PersonDivisions } from "@/lib/leagues/divisions";
import en from "@/messages/en.json";

const t = createTranslator({ locale: "en", messages: en as never, namespace: "leagues.person" as never }) as never;
const row = (activityKey: string, confirmedHours: number, recordedHours: number, step: number | null): ActivityDivision =>
  ({
    activityKey, confirmedHours, recordedHours, step, nextStep: null, hoursToNextStep: null,
    entries: 1, lastWorkedDay: null, projectIds: [], entryIds: [],
  }) as unknown as ActivityDivision;
const reading = (divisions: ActivityDivision[], withoutDivision: ActivityDivision[] = []): PersonDivisions => ({
  status: "read",
  divisions,
  withoutDivision,
  unattributed: {
    journalRecordedHours: 0, journalConfirmedHours: 0,
    organizationRecordedHours: null, organizationEstimatedHours: null, organizationConfirmedHours: null,
  },
});
const render = (r: PersonDivisions) =>
  renderToStaticMarkup(createElement(CardDivisions, { reading: r, locale: "en", t, activityName: (k: string) => k }));

describe("divisions on the player card", () => {
  it("each kind of work has its own row with both figures and opens the Divisions block", () => {
    const html = render(reading([row("carpenter", 520, 700, 500)], [row("welder", 0, 40, null)]));
    expect(html.match(/data-testid="player-card-division"/g)).toHaveLength(2);
    expect(html.match(/href="\/cv\?tab=divisions"/g)).toHaveLength(2);
    expect(html).toContain('data-step="500"');
    expect(html).toContain("520 h");
    expect(html).toContain("700 h");
    expect(html).toContain('data-step=""');
    expect(html.match(/<span>All time<\/span>/g)).toHaveLength(2);
  });

  it("shows three at most, those with a division first", () => {
    const html = render(reading([row("a", 900, 900, 500), row("b", 200, 200, 100)], [row("c", 9, 9, null), row("d", 5, 5, null)]));
    expect([...html.matchAll(/data-activity="(\w)"/g)].map((m) => m[1])).toEqual(["a", "b", "c"]);
  });

  it("a cut-short reading is said to be so; a history naming no kind of work draws nothing", () => {
    const html = render({ status: "unknown", reason: "partial" });
    expect(html).toContain("Work history partly read");
    expect(html).not.toContain("player-card-division\"");
    expect(render(reading([]))).toBe("");
  });
});
