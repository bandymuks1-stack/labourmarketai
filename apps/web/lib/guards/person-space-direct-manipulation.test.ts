import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", async () => {
  const { createElement } = await import("react");
  return {
    Link: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => createElement("a", props as never),
  };
});

import { OwnFactLink } from "@/components/app/cv/own-fact-link";
import { WeekStrip } from "@/components/app/workspace/week-strip";
import { tabForHash } from "@/components/app/hash-tab-redirect";
import { DOC_CENTRE_EDITOR_ID, documentEditorHref } from "@/lib/documents/document-centre-model";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
/** The opening tag that carries this test id. */
const tagWith = (src: string, testid: string) => {
  const at = src.indexOf(testid);
  expect(at, testid).toBeGreaterThan(-1);
  return src.slice(src.lastIndexOf("<", at), at);
};

/**
 * Owner order 2026-12-22: a person opens or changes their own information
 * where they see it. A figure opens its records, a stored item its editor.
 */
describe("a person's own space — what is seen is what opens", () => {
  it("home: the own photo and profession open their editors", () => {
    const src = read("components/app/today/today-screen.tsx");
    expect(src).toContain("/dashboard/profile?tab=details#profile-identity");
    expect(src).toContain("/dashboard/profile?tab=edit#profile-edit");
  });

  it("the avatar itself opens the photo picker, by keyboard too", () => {
    const src = read("components/app/profile-avatar.tsx");
    expect(src).toMatch(/<label\s+htmlFor=\{inputId\}[\s\S]*?<AvatarDisplay[\s\S]*?<\/label>/);
    expect(src).toMatch(/<input\s+id=\{inputId\}\s+type="file"/);
    expect(src).not.toMatch(/className="hidden"/);
  });

  it.each([
    ["components/app/worker-education-section.tsx", "worker-education-open-"],
    ["components/app/worker-achievements-section.tsx", "worker-achievements-open-"],
    ["components/app/worker-languages-section.tsx", "worker-language-open-"],
  ])("%s: the record is the button that opens it", (file, testid) => {
    const src = read(file);
    expect(tagWith(src, testid)).toMatch(/^<button[\s\S]*min-h-11/);
    // One way in, not a second edit button beside it.
    expect(src).not.toContain('{t("edit")}');
  });

  it("documents: a held document opens in the editor by its own id", () => {
    expect(documentEditorHref({ edit: "d1", country: "NL" })).toBe(
      `/dashboard/documents?country=NL&edit=d1#${DOC_CENTRE_EDITOR_ID}`,
    );
    expect(documentEditorHref({ type: "passport" })).toBe(
      `/dashboard/documents?type=passport#${DOC_CENTRE_EDITOR_ID}`,
    );
    const page = read("app/[locale]/dashboard/documents/page.tsx");
    expect(page).toContain("inv.documents.some((d) => d.id === sp.edit)");
    expect(page).toMatch(/editHref=\{documentEditorHref\(\{ edit: d\.id/);
  });

  it("documents: the editor reads only the person's own row and never saves under another key", () => {
    const reader = read("lib/documents/document-centre.ts");
    const body = reader.slice(reader.indexOf("export async function readOwnDocumentFields"));
    expect(body.slice(0, body.indexOf("\n}\n"))).toMatch(/\.eq\("worker_id", workerId\)[\s\S]*\.eq\("id", documentId\)/);
    // An empty form never starts on a document already held.
    expect(read("app/[locale]/dashboard/documents/page.tsx")).toMatch(
      /const newDocument =[\s\S]*?!inv\.documents\.some\(\(d\) => d\.documentTypeSlug === filters\.type && d\.country === country\)/,
    );
    const form = read("components/app/worker-document-form.tsx");
    expect(form).toMatch(/name=\{editing \? undefined : "document_type_slug"\}/);
    expect(form).toMatch(/name=\{editing \? undefined : "country"\}/);
  });

  it("chat calendar: each day of the person's week opens; the public picture stays a picture", () => {
    const week = {
      totalLabel: "8 h",
      scaleMinutes: 480,
      days: [{ day: "2026-12-21", weekday: "Pr", minutes: 480, hoursLabel: "8 h", confirmed: "all", isToday: false }],
    } as never;
    const own = renderToStaticMarkup(h(WeekStrip, { week, label: "Week", onOpenDay: () => {} }));
    expect(own).toMatch(/<button[^>]*aria-label="2026-12-21 · 8 h"/);
    expect(own).not.toContain('aria-hidden="true"');
    const picture = renderToStaticMarkup(h(WeekStrip, { week, label: "Week" }));
    expect(picture).not.toContain("<button");
    const result = read("components/app/workspace/calendar-result.tsx");
    expect(result).toContain("${FULL_ROUTE}?view=day&date=${day}");
    expect(tagWith(result, "calendar-result-open-")).toMatch(/^<button/);
  });

  it("bookings: dates and the calendar button open the booking's first day", () => {
    const src = read("app/[locale]/dashboard/bookings/page.tsx");
    expect(src).toContain("`/dashboard/planning?view=day&date=${startDate.slice(0, 10)}`");
    expect(tagWith(src, "booking-dates-calendar")).toContain("bookingDayHref(row.startDate)");
    expect(tagWith(src, "booking-accepted-planning-link")).toContain("bookingDayHref(startDate)");
  });

  it("planning: day totals and week bars are links to records", () => {
    const week = read("components/app/planning/work-week.tsx");
    expect(tagWith(week, "planning-rhythm-bar-")).toMatch(/^<Link/);
    expect(read("components/app/planning/work-day.tsx")).toContain("journalRecordReviewHref(");
  });

  it("journal: the period sum and a day's skills open their records", () => {
    expect(tagWith(read("components/app/journal/journal-calendar.tsx"), "journal-calendar-summary-records")).toContain(
      'journalRecordReviewHref("recorded"',
    );
    expect(tagWith(read("components/app/journal/journal-day-object.tsx"), "journal-day-object-skill-")).toContain(
      "/dashboard/journal?skill=",
    );
  });

  it("timesheets: only the person's OWN sheet links its days to the journal", () => {
    const src = read("app/[locale]/dashboard/planning/timesheets-section.tsx");
    expect(src.match(/<SheetLines sheet=\{sheet\} own \/>/g)).toHaveLength(1);
    expect(src.match(/<SheetLines sheet=\{sheet\} \/>/g)).toHaveLength(1);
    expect(src.indexOf("<SheetLines sheet={sheet} own />")).toBeLessThan(src.indexOf("<SheetLines sheet={sheet} />"));
  });

  it("CV: an own fact is one 44px link that prints as plain text", () => {
    const html = renderToStaticMarkup(h(OwnFactLink, { href: "/dashboard/journal" }, "8 h"));
    expect(html).toMatch(/^<a href="\/dashboard\/journal" class="[^"]*min-h-11[^"]*print:min-h-0[^"]*print:no-underline/);
  });

  it("profile: a tap on a link to another block of the same page changes the block", () => {
    expect(tabForHash("#capabilities", { capabilities: "skills" }, "details")).toBe("skills");
    const src = read("components/app/hash-tab-redirect.tsx");
    expect(src).toContain('document.addEventListener("click", onLinkClick)');
  });

  it("Player Card: own facts open the one work-card editor; the sample card stays link-free", () => {
    const card = read("components/app/worker-player-card.tsx");
    expect(card).toContain("<WorkCardEditorLink");
    expect(card).toContain("const own = (href: string) => (sample ? null : href);");
    expect(read("components/app/work-card-editor-link.tsx")).toContain("WORK_CARD_OPEN_EDITOR_EVENT");
  });
});
