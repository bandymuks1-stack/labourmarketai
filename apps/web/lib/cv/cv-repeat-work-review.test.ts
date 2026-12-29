import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CvImportSectionReview } from "@/components/app/cv-import-section-review";
import { educationInput, workHistoryInput } from "./cv-proposal-edit";
import { mergeEducationForReview, mergeWorkHistoryForReview, parseCvSections, type CvWorkHistoryProposal } from "./structured-parse";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "lt", useTranslations: () => (key: string) => key }));
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/lib/profile/cv-section-import-actions", () => ({ confirmCvWorkHistoryAction: confirm }));

const title = "UAB Statyba — montuotojas";
const parse = (...periods: string[]) => parseCvSections(periods.map((p) => `${title} ${p}`).join("\n"));

function ai(startYear: number | null, endYear: number | null, isCurrent = false): CvWorkHistoryProposal {
  return { title: title.toUpperCase(), startYear, endYear, isCurrent, confidence: "low", sourceLine: "" };
}

function render(period: string | null, ...suggestions: CvWorkHistoryProposal[]) {
  return renderToStaticMarkup(createElement(CvImportSectionReview, {
    proposals: period === null ? parseCvSections("") : parse(period),
    aiProposals: { ...parseCvSections(""), workHistory: suggestions },
  }));
}

describe("repeated roles in CV review", () => {
  it.each([
    ["2018–2020", "2022–dabar"],
    ["2022–dabar", "2018–2020"],
    ["2021-01–2021-05", "2021-06–2021-12"],
    ["2021-03-01–2021-03-14", "2021-03-15–2021-03-31"],
  ])("keeps explicitly separate periods %s and %s in source order", (first, second) => {
    const rows = parse("", first, second, first).workHistory;
    expect(rows.map((r) => r.sourceLine)).toEqual([`${title} ${first}`, `${title} ${second}`]);
  });

  it.each([
    ["2018–2021", "2021–2023"],
    ["2021-01–2021-05", "2021–2021"],
    ["2021–dabar", "2022–dabar"],
    ["", ""],
  ])("keeps one same-title proposal when %s and %s may cover the same period", (first, second) => {
    expect(parse(first, second).workHistory).toHaveLength(1);
  });

  const broad = "2021–2021";
  const spring = "2021-01–2021-05";
  const autumn = "2021-08–2021-12";
  it.each([
    [broad, spring, autumn], [broad, autumn, spring], [spring, broad, autumn],
    [autumn, broad, spring], [spring, autumn, broad], [autumn, spring, broad],
  ])("keeps the two explicit stints in source order among %s / %s / %s", (...order) => {
    expect(parse(...order).workHistory.map((row) => row.sourceLine))
      .toEqual(order.filter((p) => p !== broad).map((p) => `${title} ${p}`));
  });

  it("keeps the original broad dates while its two disjoint AI alternatives are reviewed separately", () => {
    const original = parse(broad).workHistory[0];
    const springSuggestion = parse(spring).workHistory[0];
    const autumnSuggestion = parse(autumn).workHistory[0];
    for (const order of [[springSuggestion, autumnSuggestion], [autumnSuggestion, springSuggestion]]) {
      const merged = mergeWorkHistoryForReview([original], order);
      expect(merged).toEqual([original, ...order]);
      expect(merged[0]).toBe(original);
      expect(original.sourceLine).toBe(`${title} ${broad}`);
      const html = render(broad, ...order);
      expect(html.match(/>aiHint</g)).toHaveLength(2);
      expect(html.match(/data-testid="cv-import-confirm-wh-\d+"/g)).toHaveLength(3);
      expect(confirm).not.toHaveBeenCalled();
    }
  });

  it("offers a separate AI return period once, alongside the more precise parsed period", () => {
    const html = render("2018-02–2020-07",
      ai(2018, 2020), ai(2022, null, true), ai(2022, null, true), ai(null, null));
    expect(html.match(/data-testid="cv-import-confirm-wh-\d+"/g)).toEqual([
      'data-testid="cv-import-confirm-wh-0"', 'data-testid="cv-import-confirm-wh-1"',
    ]);
    expect(html).toContain("2018-02–2020-07");
    expect(html).toContain("2022–");
    expect(html.match(/>aiHint</g)).toHaveLength(1);
    expect(html.match(/>discard</g)).toHaveLength(2);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("keeps an ambiguous deterministic mention without adding an AI period to it", () => {
    const html = render("", ai(2020, 2021));
    expect(html).toContain('data-testid="cv-import-confirm-wh-0"');
    expect(html).not.toContain('data-testid="cv-import-confirm-wh-1"');
    expect(html).not.toContain(">aiHint<");
  });

  it("keeps the undated source and offers each distinct AI stint for its own decision", () => {
    const earlier = ai(2013, 2015);
    const later = ai(2020, 2022);
    for (const order of [[earlier, later], [later, earlier]]) {
      const original = parse("").workHistory[0];
      const merged = mergeWorkHistoryForReview([original], [...order, earlier]);
      expect(merged[0]).toBe(original);
      expect(merged[0]).toMatchObject({ sourceLine: title, start: null, end: null, isCurrent: false });
      const html = render("", ...order, earlier);
      const rows = [...html.matchAll(/data-testid="cv-import-item-wh-\d+"[\s\S]*?<\/li>/g)].map(([row]) => row);
      expect(rows).toHaveLength(3);
      expect(rows[0]).toContain(title);
      expect(rows[0]).not.toMatch(/2013|2015|2020|2022|>aiHint</);
      order.forEach((suggestion, index) => {
        expect(rows[index + 1]).toContain(`${suggestion.startYear}–${suggestion.endYear}`);
        expect(rows[index + 1]).toContain(">aiHint<");
      });
      rows.forEach((row, index) => {
        expect(row).toContain(`data-testid="cv-import-confirm-wh-${index}"`);
        expect(row).toContain(">discard<");
      });
      expect(confirm).not.toHaveBeenCalled();
    }
  });

  it("keeps one undated source when same-title AI periods overlap", () => {
    const html = render("", ai(2013, 2017), ai(2016, 2022));
    expect(html.match(/data-testid="cv-import-confirm-wh-\d+"/g)).toHaveLength(1);
    expect(html).not.toContain(">aiHint<");
  });

  it.each([
    [ai(2010, 2012), ai(2022, null)],
    [ai(null, 2012), ai(2022, 2023)],
    [ai(null, 2012), ai(2022, null)],
  ])("keeps both when one stated end precedes the other stated start", (first, second) => {
    for (const order of [[first, second], [second, first]]) {
      const html = render(null, ...order);
      expect(html.match(/data-testid="cv-import-confirm-wh-\d+"/g)).toHaveLength(2);
      expect(html.match(/>aiHint</g)).toHaveLength(2);
    }
  });

  it("two start years alone do not prove a separate stint", () => {
    const html = render(null, ai(2012, null), ai(2022, null));
    expect(html.match(/data-testid="cv-import-confirm-wh-\d+"/g)).toHaveLength(1);
  });
});

describe("conflicting dates and repeated learning in import review", () => {
  const first = "2019-01–2020-05";
  const second = "2019-01–2021-08";

  it.each([[first, second], [second, first]])("requires one date choice for a role in either source order", (a, b) => {
    const proposals = parse(a, b, b, "2024–2025");
    expect(proposals.workHistory).toHaveLength(2);
    const row = proposals.workHistory[0];
    const readings = [row, ...(row.periodAlternatives ?? [])];
    const periods = readings.map((r) => r.sourceLine.slice(title.length + 1));
    expect([...periods].sort()).toEqual([first, second]);
    expect(proposals.unplaced).not.toContain(`${title} ${b}`);
    const html = renderToStaticMarkup(createElement(CvImportSectionReview, { proposals }));
    expect(html).toContain("chooseWorkPeriod");
    expect(html).toContain(a);
    expect(html).toContain(b);
    expect(html.match(/<button[^>]*data-testid="cv-import-confirm-wh-0"[^>]*>/)?.[0]).toContain("disabled");
    expect(workHistoryInput(row, {})).toBeNull();
    expect(workHistoryInput(row, { period: "9", end: "2025" })).toBeNull();
    for (const [i, period] of periods.entries()) {
      expect(workHistoryInput(row, { period: String(i) })).toMatchObject({
        end: { year: Number(period.slice(-7, -3)), month: Number(period.slice(-2)), day: null },
      });
    }
    expect(workHistoryInput(proposals.workHistory[1], {})?.startYear).toBe(2024);
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["2021–dabar", "2022–dabar"],
    ["2019-03–2020-05", "2019–2021"],
    ["2018–2021-08", "2019–2021"],
    ["2019-03–2020-05", "2019-04–2020-06"],
  ])("keeps incompatible readings %s and %s at the precision the CV states", (a, b) => {
    for (const [first, second] of [[a, b], [b, a]]) {
      const row = parse(first, second).workHistory[0];
      expect(workHistoryInput(row, {})).toBeNull();
      const offered = [row, ...(row.periodAlternatives ?? [])];
      expect(offered.map((r) => r.sourceLine)).toEqual([`${title} ${first}`, `${title} ${second}`]);
      for (const [i, expected] of [first, second].entries()) {
        expect(workHistoryInput(row, { period: String(i) })).toEqual(workHistoryInput(parse(expected).workHistory[0], {}));
      }
    }
  });

  it("compares finer readings with each other even when a coarse reading agrees with both", () => {
    const periods = ["2019–2021", "2019–2021-04", "2019–2021-08"];
    for (const first of periods) {
      const row = parse(first, ...periods.filter((p) => p !== first)).workHistory[0];
      expect(workHistoryInput(row, {})).toBeNull();
      const offered = [row, ...(row.periodAlternatives ?? [])];
      expect(offered.map((r) => r.sourceLine).sort()).toEqual(periods.map((p) => `${title} ${p}`).sort());
      for (const [i, option] of offered.entries()) {
        const original = parse(option.sourceLine.slice(title.length + 1)).workHistory[0];
        expect(workHistoryInput(row, { period: String(i) })).toEqual(workHistoryInput(original, {}));
      }
    }
  });

  it("does not attach a broad reading to two separate known stints", () => {
    const first = "2019-03–2019-05", second = "2019-08–2019-12";
    const rows = parse(first, "2019-04–2019-10", second).workHistory;
    expect(rows.map((r) => r.sourceLine)).toEqual([first, second].map((p) => `${title} ${p}`));
    expect(rows.every((r) => workHistoryInput(r, {}) !== null && !r.periodAlternatives)).toBe(true);
  });

  it("keeps a conflicting AI end labelled as a choice, including ongoing vs ended", () => {
    const [original] = parse(first).workHistory;
    const ongoing = { ...original, endYear: null, end: null, isCurrent: true, sourceLine: "" };
    const merged = mergeWorkHistoryForReview([original], [ongoing, ongoing]);
    expect(merged).toHaveLength(1);
    expect(merged[0].periodAlternatives).toHaveLength(1);
    expect(merged[0].periodAlternatives?.[0].aiOrigin).toBe(true);
    expect(workHistoryInput(merged[0], {})).toBeNull();
    expect(workHistoryInput(merged[0], { period: "1" })).toMatchObject({ isCurrent: true, end: null });
    expect(render(first, ongoing)).toContain("aiHint");
  });

  const learning = (lines: string[]) => parseCvSections(["Education", ...lines].join("\n"));
  it("retains two programs and a repeated program for another period as independently confirmable records", () => {
    const records = ["Example University, Welding 2016–2018", "Example University, Design 2016–2018", "Example University, Design 2020–2022"];
    const proposals = learning([...records, records[1]]);
    expect(proposals.education.map((r) => r.sourceLine)).toEqual(records);
    expect(proposals.unplaced).toEqual([]);
    const inputs = proposals.education.map((r) => educationInput(r, {}));
    expect(inputs.map((r) => [r?.program, r?.startYear, r?.endYear])).toEqual([
      ["Welding", 2016, 2018], ["Design", 2016, 2018], ["Design", 2020, 2022],
    ]);
    const html = renderToStaticMarkup(createElement(CvImportSectionReview, { proposals }));
    expect(html.match(/data-testid="cv-import-confirm-edu-\d+"/g)).toHaveLength(3);
  });

  it("preserves distinguishable AI learning entries once and drops an ambiguous repetition", () => {
    const det = learning(["Example University, Welding 2016–2018"]);
    const aiRows = learning(["Example University, Design 2016–2018", "Example University, Welding 2020–2022"]).education;
    const vague = { ...det.education[0], program: null, startYear: null, endYear: null };
    expect(mergeEducationForReview(det.education, [vague, ...aiRows, aiRows[0]])).toEqual([...det.education, ...aiRows]);
    expect(mergeEducationForReview([], [vague, ...aiRows, aiRows[0]])).toEqual(aiRows);
    expect(mergeEducationForReview([vague], aiRows)).toEqual([vague, ...aiRows]);
    const html = renderToStaticMarkup(createElement(CvImportSectionReview, {
      proposals: det, aiProposals: { ...parseCvSections(""), education: [...aiRows, vague] },
    }));
    expect(html.match(/>aiHint</g)).toHaveLength(2);
  });
});
