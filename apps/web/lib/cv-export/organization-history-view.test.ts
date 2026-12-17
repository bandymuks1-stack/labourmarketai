import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import { CvOrganizationHistory } from "@/components/app/cv/cv-organization-history";
import messages from "@/messages/lt.json";
import type { CvOrganizationHistoryEntry } from "./organization-history";

function entry(i: number): CvOrganizationHistoryEntry {
  return {
    key: "private-key-" + i, organizationName: "QA-" + i, project: "Site " + i,
    place: null, clients: [], relationshipKind: "employee", sourceKind: "erp",
    sourceLabel: "private-sheet", reconstructed: false,
    dayHours: null, dayRecords: 0, periodHours: i === 9 ? 800 : null, periodRecords: i === 9 ? 1 : 0,
    from: i === 9 ? "2004-01-02" : null, to: null,
    proof: ["EVIDENCE_SUPPORTED"], attestedByRole: null, contested: i === 9,
  };
}

function render(entries: CvOrganizationHistoryEntry[]) {
  const view: ReactNode = createElement(CvOrganizationHistory, {
    entries, headingClassName: "", bodyClassName: "",
    periodLabelOf: (v: string) => v === "private-sheet" ? "Earlier entity QA" : null,
  });
  return renderToStaticMarkup(createElement(NextIntlClientProvider, {
    locale: "lt", messages, timeZone: "UTC", children: view,
  }));
}

describe("organization history on the Living CV", () => {
  it("keeps every entry printable once and offers the ninth in all relevant filters", () => {
    const html = render(Array.from({ length: 9 }, (_, i) => entry(i + 1)));
    expect(html.match(/data-testid="cv-organization-history-entry"/g)).toHaveLength(9);
    expect(html).toContain("hidden print:flex");
    expect(html).toContain('value="QA-9"');
    expect(html).toContain('value="Site 9"');
    expect(html).toContain('value="2004"');
    expect(html).toContain('data-testid="cv-history-proof"');
    expect(html).toContain("800");
    expect(html).toContain('data-concept="CONTESTED"');
    expect(html.match(/data-concept="EVIDENCE_SUPPORTED"/g)).toHaveLength(9);
    expect(html).toContain("Earlier entity QA");
    expect(html).not.toContain("private-");
  });

  it("does not invent missing years or hours or render useless controls", () => {
    expect(render([])).not.toContain("cv-organization-history");
    const html = render([entry(1)]);
    expect(html).not.toContain("cv-history-controls");
    expect(html).not.toContain(messages.cvOrganizationHistory.hoursTerm);
    expect(html).not.toContain("1970");
  });
});
