import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CvImportSectionReview } from "@/components/app/cv-import-section-review";
import { parseCvSections, type CvWorkHistoryProposal } from "./structured-parse";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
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
