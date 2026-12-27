import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { careerJourney, homeTrace } from "@/messages/en.json";
import { CareerJourneyMap, type CareerJourneyLabels } from "@/components/app/cv/career-journey-map";

import { deriveCareerJourney, type JourneyStationInput } from "./career-journey";

const labels = (patch: Partial<CareerJourneyLabels> = {}): CareerJourneyLabels => ({
  title: "Your career journey",
  summary: "Projects are stops, skills are lines.",
  now: "Now",
  gap: "No records",
  horizon: "Horizon",
  derived: "derived, not a promise",
  linksUnknown: careerJourney.linksUnknown,
  journalUnknown: homeTrace.journalUnknown,
  level: { confirmed: "confirmed", recorded: "recorded", declared: "declared" },
  showAll: "Show all",
  skill: { "panel-install": "Panel installation", "cable-pulling": "Cable pulling", teaching: "Teaching" },
  horizonItem: [{ name: "Solar installer", detail: "you already have 2 of 3 skills" }],
  stationMeta: { a: "2020–2021", b: "2023–Now" },
  ...patch,
});

const st = (p: Partial<JourneyStationInput> & { key: string }): JourneyStationInput => ({
  title: p.key,
  subtitle: null,
  from: "2020-01-01",
  to: "2021-01-01",
  current: false,
  source: "own",
  level: "recorded",
  contextId: null,
  hours: null,
  confirmedHours: null,
  ...p,
});

const journey = (practice: Parameters<typeof deriveCareerJourney>[0]["practice"]) =>
  deriveCareerJourney({
    todayIso: "2026-10-14",
    stations: [
      st({ key: "a", title: "Factory Kaunas", contextId: "ctx-a" }),
      st({ key: "b", title: "School Malmö", from: "2023-01-01", to: null, current: true, contextId: "ctx-b" }),
    ],
    skills: [
      { slug: "panel-install", tier: "confirmed", attributedHours: 420, confirmedHours: 380 },
      { slug: "cable-pulling", tier: "evidence", attributedHours: 120, confirmedHours: 0 },
      { slug: "teaching", tier: "declared", attributedHours: 0, confirmedHours: 0 },
    ],
    practice,
    horizon: [{ professionId: "solar-installer", sharedSkills: ["a", "b"], missingSkills: ["c"] }],
  });

describe("CareerJourneyMap — render", () => {
  const html = renderToStaticMarkup(
    createElement(CareerJourneyMap, {
      journey: journey({ "panel-install": { contextIds: ["ctx-a", "ctx-b"] }, "cable-pulling": { contextIds: ["ctx-a"] } }),
      labels: labels(),
    }),
  );

  it("draws both maps (desktop + phone), the stops and the legend", () => {
    expect(html).toContain('data-testid="cv-journey-map"');
    expect(html).toContain('data-testid="cv-journey-map-phone"');
    expect(html).toContain('data-testid="cv-journey-stop-a"');
    expect(html).toContain("School Malmö");
    expect(html).toContain('data-testid="cv-journey-line-panel-install"');
  });

  it("keeps historical stops and the year axis on both maps when there is no skill or direction", () => {
    const history = deriveCareerJourney({
      todayIso: "2026-12-17",
      stations: [
        st({ key: "first", title: "First employer", from: "2016-01-01", to: "2019-01-01" }),
        st({ key: "second", title: "Second employer", from: "2019-01-01", to: null, current: true }),
      ],
      skills: [], practice: {}, horizon: [],
    });
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: history, labels: labels() }));
    const maps = h.match(/<svg\b[\s\S]*?<\/svg>/g) ?? [];
    expect(maps).toHaveLength(2);
    for (const map of maps) {
      expect(map).toContain('role="img"');
      expect(map).toContain("First employer");
      expect(map).toContain("Second employer");
      expect(map).toContain(">2019</text>");
      expect(map).toContain(">Now</text>");
    }
    expect(h).not.toContain("Tap a line");
    expect(h).not.toContain('data-testid="cv-journey-legend"');
    expect(h).not.toContain("Horizon");
    expect(h).not.toContain("derived, not a promise");
    expect(h).not.toContain('data-testid="cv-journey-horizon"');
  });

  it("keeps selectable skill lines when there is no horizon", () => {
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: { ...journey({}), horizon: [] }, labels: labels() }));
    expect(h).toContain('data-testid="cv-journey-legend"');
    expect(h).toContain('data-testid="cv-journey-line-panel-install"');
    expect(h).not.toContain("Horizon");
  });

  it("every legend line names its evidence level in words", () => {
    expect(html).toContain('data-level="confirmed"');
    expect(html).toContain('data-level="recorded"');
    expect(html).toContain('data-level="declared"');
    expect(html).toContain("Panel installation");
  });

  it("the horizon is labelled derived", () => {
    expect(html).toContain("derived, not a promise");
    expect(html).toContain("Solar installer");
    expect(html).toContain('data-testid="cv-journey-horizon"');
  });

  it("never paints green (green means a second party's confirmation)", () => {
    expect(html).not.toMatch(/trust-accent|state-success|state-live/);
  });

  it("every tap target meets the 44px floor", () => {
    expect(html).toMatch(/min-h-11/);
  });

  it("an unread journal says so instead of drawing invented stops", () => {
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: journey(null), labels: labels() }));
    expect(h).toContain('data-testid="cv-journey-links-unknown"');
    expect(h).toContain(renderToStaticMarkup(careerJourney.linksUnknown));
  });

  it("uses the journal read notice when dated work has no skill lines", () => {
    const history = deriveCareerJourney({
      todayIso: "2026-12-17", stations: [st({ key: "a" })], skills: [], practice: null, horizon: [],
    });
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: history, labels: labels() }));
    expect(h).toContain('data-testid="cv-journey-stop-a"');
    expect(h).toContain('role="status"');
    expect(h).toContain(renderToStaticMarkup(homeTrace.journalUnknown));
    expect(h).not.toContain(renderToStaticMarkup(careerJourney.linksUnknown));
    expect(h).not.toContain('data-testid="cv-journey-legend"');
  });

  it("a stop is drawn from its start to its end, or to now while it lasts, on both maps", () => {
    const history = deriveCareerJourney({
      todayIso: "2026-01-01",
      stations: [
        st({ key: "a", title: "First employer", from: "2016-01-01", to: "2021-01-01" }),
        st({ key: "b", title: "Second employer", from: "2021-01-01", to: null, current: true }),
      ],
      skills: [], practice: {}, horizon: [],
    });
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: history, labels: labels() }));
    const [desktop = "", phone = ""] = h.match(/<svg\b[\s\S]*?<\/svg>/g) ?? [];
    const rects = (map: string) =>
      [...map.matchAll(/<rect ([^>]*)>/g)]
        .map((m) => (n: string) => Number(new RegExp(`(?:^| )${n}="([^"]+)"`).exec(m[1])?.[1]))
        .map((at) => ({ x: at("x"), y: at("y"), width: at("width"), height: at("height") }));
    // Desktop: two halves of ten years share the axis between them.
    const [a, b] = rects(desktop);
    const now = Number(/<line x1="([\d.]+)"/.exec(desktop)?.[1]);
    expect(a.width).toBeGreaterThan(400);
    expect(Math.abs(a.width - b.width)).toBeLessThan(2);
    expect(b.x).toBeCloseTo(a.x + a.width, 1);
    expect(b.x + b.width).toBeCloseTo(now, 1);
    // Phone: newest at the top, the same two halves one under the other.
    const [pa, pb] = rects(phone);
    expect(pa.height).toBeGreaterThan(100);
    expect(pb.y + pb.height).toBeCloseTo(pa.y, 1);
  });

  it("a long title is written in full where there is room", () => {
    const title = "Renovation and restoration of the old town hall";
    const history = deriveCareerJourney({
      todayIso: "2026-01-01", stations: [st({ key: "a", title, to: null, current: true })], skills: [], practice: {}, horizon: [],
    });
    const h = renderToStaticMarkup(createElement(CareerJourneyMap, { journey: history, labels: labels() }));
    const [desktop = "", phone = ""] = h.match(/<svg\b[\s\S]*?<\/svg>/g) ?? [];
    expect(desktop).toContain(`>${title}</text>`);
    const lines = [...phone.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
    expect(lines.join(" ")).toBe(title);
  });

  it("nothing to draw → nothing rendered", () => {
    const empty = deriveCareerJourney({ todayIso: "2026-10-14", stations: [], skills: [], practice: {}, horizon: [] });
    expect(renderToStaticMarkup(createElement(CareerJourneyMap, { journey: empty, labels: labels() }))).toBe("");
  });
});
