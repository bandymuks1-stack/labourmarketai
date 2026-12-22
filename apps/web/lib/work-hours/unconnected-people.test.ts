import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import lt from "@/messages/lt.json";

/**
 * The hours screen says who is missing from its worker list: nobody connected,
 * how many imported people are waiting, one invitation door; a failed count is
 * said, never shown as none.
 */
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("org=org-1") }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...p }: { children: ReactNode }) => createElement("a", p, children),
}));

import { UnconnectedPeopleNotice, UnconnectedPeopleProvider } from "@/components/app/unconnected-people";

const html = (count: number | null, noWorkers: boolean) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "lt", messages: { workHours: lt.workHours }, timeZone: "Europe/Vilnius" } as never,
      createElement(
        UnconnectedPeopleProvider,
        { count } as never,
        createElement(UnconnectedPeopleNotice, { noWorkers }),
      ),
    ),
  );

describe("unconnected people on the hours screen", () => {
  it("no worker: said plainly, with the count and one invitation door", () => {
    const out = html(21, true);
    expect(out).toContain(lt.workHours.noWorkers);
    expect(out).toContain("21");
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain("/dashboard/network?invite=1&amp;type=join_as_employee&amp;org=org-1");
  });

  it("no worker and nobody imported: no count of zero", () => {
    expect(html(0, true)).not.toContain("hours-unconnected-count");
  });

  it("a failed count is an error, not none", () => {
    expect(html(null, true)).toContain(lt.workHours.unconnectedError);
    expect(html(null, false)).toContain("hours-unconnected-error");
  });

  it("with workers it appears only while someone is waiting", () => {
    expect(html(0, false)).toBe("");
    expect(html(3, false)).not.toContain(lt.workHours.noWorkers);
    expect(html(3, false)).toContain("hours-invite-workers");
  });
});

describe("the hours file is reachable", () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  it("from the hours screen, through the reports section that holds the form", () => {
    expect(src("components/app/work-hours-quick-entry.tsx")).toContain("/dashboard/reports?view=hours");
    const reports = src("app/[locale]/dashboard/reports/page.tsx");
    expect(reports).toContain('{ key: "hours", title: "org.hours.title"');
    // An invited manager whose account role is still `worker` is not dropped
    // on the worker's own report list: the active organization decides.
    expect(reports).toContain('const withHours = company.kind === "ok" || sp.view === hoursReport.key;');
    expect(reports).toContain("withHours ? [...workerReports, hoursReport] : workerReports");
    expect(reports).not.toContain('view.kind === "org" && section.key === "hours"');
    expect(reports).toContain("<CrewHoursForm");
    expect(src("components/app/reports/crew-hours-form.tsx")).toContain("/dashboard/hours/export");
  });
  it("a worker list that could not be read is an error, never an empty one", () => {
    const page = src("lib/work-hours/hours-page-data.ts");
    expect(page).toContain('if (workersRes.kind !== "ok") return { kind: "error" };');
  });
});
