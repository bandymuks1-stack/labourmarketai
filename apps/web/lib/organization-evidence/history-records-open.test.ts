import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({ Link: () => null }));
import { hoursFigure, hoursText } from "@/components/app/organization/company-work-history";

import type { EvidenceRecordView } from "./import-core";
import { buildBusinessHistory } from "./business-history";
import { buildCompanyWorkHistory, historyYearHref, parseHistoryYear, placesOfYear } from "./company-work-history";
import { groupPossibleDuplicates } from "./duplicate-review-model";
import { filterPersonRecords, parsePersonRecordFilter, personRecordsHref } from "./person-history-summary";

/** A figure of the recorded history opens the records it is made of. */
const ORG = "11111111-1111-4111-8111-111111111111";
const PARTNER = "22222222-2222-4222-8222-222222222222";

const rec = (id: string, over: Partial<EvidenceRecordView>): EvidenceRecordView =>
  ({
    id,
    organizationId: ORG,
    personId: "p1",
    personName: "A. Person",
    workObjectId: null,
    contextLabel: "Site A",
    activityDate: "2024-03-05",
    periodStart: null,
    periodEnd: null,
    hours: 8,
    text: "Tiles",
    withdrawn: false,
    superseded: false,
    ...over,
  }) as unknown as EvidenceRecordView;

const records = [
  rec("a", {}),
  rec("b", { activityDate: "2025-01-10", contextLabel: "Site B", personId: "p2" }),
  rec("c", { activityDate: null, periodStart: "2024-11-01", periodEnd: "2025-02-28", hours: 300 }),
  rec("d", { activityDate: null, contextLabel: null, hours: null }),
  rec("e", { organizationId: PARTNER }),
];

const ids = (year: Parameters<typeof placesOfYear>[1]) =>
  placesOfYear(buildCompanyWorkHistory(records, []).places, year, ORG)
    .flatMap((p) => p.records.map((r) => r.id))
    .sort();

describe("records that state no hours", () => {
  it("are never shown as 0 h; nothing recorded is", () => {
    expect([hoursFigure(0), hoursText(0), hoursText(0, 3)]).toEqual(["—", "—", "—"]);
    expect([hoursFigure(0, 0), hoursText(0, 0), hoursText(8, 1)]).toEqual(["0", "0 h", "8 h"]);
  });
});

describe("a year of the work history opens its own records", () => {
  it("holds exactly the records the year line counts", () => {
    const own = records.filter((r) => r.organizationId === ORG);
    const business = buildBusinessHistory(
      own.map((r) => ({ ...r, projectId: null, sourceLabel: null })) as never,
      [],
    );
    expect(business.years.map((y) => [y.year, y.records])).toEqual([[2024, 2], [2025, 1]]);
    for (const y of business.years) expect(ids(y.year)).toHaveLength(y.records);
    expect(ids("undated")).toHaveLength(business.undated);
  });

  it("a partner's record is not opened under this organization's year", () => {
    expect(ids(2024)).toEqual(["a", "c"]);
  });

  it("only a year or 'undated' is read from the address", () => {
    expect(parseHistoryYear("2024")).toBe(2024);
    expect(parseHistoryYear("undated")).toBe("undated");
    for (const bad of [undefined, "", "24", "2024x", ["2024", "2025"]]) expect(parseHistoryYear(bad)).toBeNull();
    expect(historyYearHref(2024, ORG)).toBe(`/dashboard/company/history?year=2024&org=${ORG}#company-year-detail`);
  });
});

describe("a figure of a person's card opens the records behind it", () => {
  const skills = [{ slug: "tiling", recordIds: ["b"] }];
  const open = (sp: Record<string, string>) =>
    filterPersonRecords(records, parsePersonRecordFilter(sp), skills).map((r) => r.id);

  it("by month, place and skill; all of them without one", () => {
    expect(open({ month: "2025-01" })).toEqual(["b"]);
    expect(open({ place: "l:Site B" })).toEqual(["b"]);
    expect(open({ place: "none" })).toEqual(["d"]);
    expect(open({ skill: "tiling" })).toEqual(["b"]);
    expect(open({ skill: "unknown" })).toEqual([]);
    expect(open({})).toHaveLength(records.length);
  });

  it("the address keeps the organization the card was read for", () => {
    expect(personRecordsHref("p1", ORG, { kind: "place", value: "l:Site B" })).toBe(
      `/dashboard/company/people/p1?place=l%3ASite+B&org=${ORG}#person-history`,
    );
  });
});

it("a possible duplicate names whose record it is", () => {
  const base = { organizationId: ORG, superseded: false, withdrawn: false, activityDate: "2024-03-05", workObjectId: "o1", personId: "p1", personName: "A", hours: 8, text: "x", sourceFilename: null, rowOrigin: null };
  const [group] = groupPossibleDuplicates(
    [{ ...base, id: "1", importedAt: "2024-04-01" }, { ...base, id: "2", importedAt: "2024-04-02" }] as never,
    ORG,
  );
  expect(group?.personId).toBe("p1");
});

describe("the screens carry those addresses", () => {
  const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

  it("the history page renders the year at the anchor its links use, in every reading mode", () => {
    const page = read("app/[locale]/dashboard/company/history/page.tsx");
    expect(page.match(/<section id="company-year-detail"[^>]*>\s*<CompanyYearHistory locale=\{locale\} year=\{year\} organizationId=\{org\} \/>/g)).toHaveLength(3);
    for (const file of ["business-history-overview", "organization-living-activity"]) {
      const ui = read(`components/app/organization/${file}.tsx`);
      expect(ui).toMatch(/historyYearHref\((y|year)\.year, /);
      expect(ui).toContain('historyYearHref("undated", ');
    }
  });

  it("the person's card lists the records at the anchor its figures use", () => {
    expect(read("components/app/people/person-imported-history.tsx").match(/<section id="person-history"/g)).toHaveLength(3);
    expect(read("app/[locale]/dashboard/company/people/[personId]/page.tsx")).toContain(
      "filterPersonRecords(load.records, filter, skills)",
    );
  });
});
