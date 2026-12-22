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

import { ScreenLink } from "@/components/app/cv/screen-link";
import { WeekStrip } from "@/components/app/workspace/week-strip";
import { tabForHash } from "@/components/app/hash-tab-redirect";
import { fitBandAnchor, fitBandHref } from "@/lib/opportunities/fit-band";
import { WORK_EXPERIENCE_HREF, WORK_EXPERIENCE_ID } from "@/lib/worker/editor-anchor";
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
    // Adding a type never narrows the list above the editor.
    expect(documentEditorHref({ type: "passport" })).toBe(
      `/dashboard/documents?add=passport#${DOC_CENTRE_EDITOR_ID}`,
    );
    const page = read("app/[locale]/dashboard/documents/page.tsx");
    expect(page).toContain("inv.documents.some((d) => d.id === sp.edit)");
    expect(page).toMatch(/editHref=\{documentEditorHref\(\{ edit: d\.id/);
  });

  it("documents: the editor reads only the person's own row and never saves under another key", () => {
    const reader = read("lib/documents/document-centre.ts");
    const body = reader.slice(reader.indexOf("export async function readOwnDocumentFields"));
    expect(body.slice(0, body.indexOf("\n}\n"))).toMatch(/\.eq\("worker_id", workerId\)[\s\S]*\.eq\("id", documentId\)/);
    // Stored fields that could not be read are named, never an empty form.
    const page = read("app/[locale]/dashboard/documents/page.tsx");
    expect(page).toMatch(/\{editId && !editedDocument \? \([\s\S]*?id=\{DOC_CENTRE_EDITOR_ID\}[\s\S]*?\) : \(\s*<WorkerDocumentForm/);
    // The form's key follows the address, so a save keeps its own answer.
    expect(page).toContain('key={editId ?? (addType ? `${addType}-${country ?? ""}` : "new")}');
    const form = read("components/app/worker-document-form.tsx");
    expect(form).toMatch(/name=\{editing \? undefined : "document_type_slug"\}/);
    expect(form).toMatch(/name=\{editing \? undefined : "country"\}/);
  });

  it("every work-history link lands on the block that renders the work-history rows", () => {
    expect(WORK_EXPERIENCE_HREF).toBe(`/dashboard/profile?tab=skills#${WORK_EXPERIENCE_ID}`);
    // The element that carries the anchor contains the rows themselves…
    const block = read("components/app/capability-profile-section.tsx");
    const start = block.indexOf("<div id={WORK_EXPERIENCE_ID}");
    expect(start).toBeGreaterThan(-1);
    const indent = block.slice(block.lastIndexOf("\n", start) + 1, start);
    const list = block.slice(start, block.indexOf(`\n${indent}</div>`, start));
    expect(list).toContain("engagementRows.map(");
    expect(list).toContain('data-testid="capability-experience-row"');
    // …and with no row yet it is the form that adds the first one.
    expect(block).toMatch(/id=\{hasEngagements \? undefined : WORK_EXPERIENCE_ID\}[\s\S]{0,600}add-experience-open/);
    // …on the tab the link names.
    const page = read("app/[locale]/dashboard/profile/page.tsx");
    expect(page).toContain(`"${WORK_EXPERIENCE_ID}": "skills",`);
    const skills = page.slice(page.indexOf('{tab === "skills" ? ('), page.indexOf('{tab === "direction" ? ('));
    expect(skills).toContain("<CapabilityProfileSection");
    const background = page.slice(page.indexOf('id="cv-background"'), page.indexOf('{tab === "skills" ? ('));
    expect(background).not.toContain("<CapabilityProfileSection");
    for (const file of [
      "components/app/cv/cv-editor-links.ts",
      "components/app/player-card/identity-stage.tsx",
      "components/app/worker-player-card.tsx",
      "components/app/profile-hub-overview.tsx",
    ]) {
      const src = read(file);
      expect(src, file).toContain("WORK_EXPERIENCE_HREF");
      expect(src, file).not.toContain("#cv-background");
    }
  });

  it("an address opened from another page brings its target into view after the loading state", () => {
    expect(read("app/[locale]/dashboard/journal/page.tsx")).toMatch(/hasRecordFocus \? \([\s\S]{0,240}<RevealOnMount key=\{JSON\.stringify\(sp\)\} targetId=\{JOURNAL_FOCUSED_RECORDS_ID\} block="start"/);
    expect(read("components/app/hash-scroll-on-load.tsx")).toContain("if (window.scrollY < LOADING_STATE_OFFSET) scrollToHash();");
    expect(read("app/[locale]/dashboard/documents/page.tsx")).toMatch(/editId \|\| addType \? \([\s\S]{0,120}targetId=\{DOC_CENTRE_EDITOR_ID\} block="start"/);
  });

  it("home: an opportunity band opens that band's own section", () => {
    expect(fitBandHref("possible")).toBe(`/dashboard/opportunities?view=all#${fitBandAnchor("possible")}`);
    expect(read("components/app/home/home-regions.tsx")).toContain("href={fitBandHref(band)");
    expect(read("components/app/opportunities/opportunity-band-section.tsx")).toContain("id={fitBandAnchor(band)}");
  });

  it("card: the latest record opens by its own id, today's count by the day it counts", () => {
    expect(read("components/app/worker-player-card.tsx")).toContain("journalRecordHref(card.latestEvidenceId)");
    expect(read("components/app/profile-hub-overview.tsx")).toContain('journalRecordReviewHref("filed"');
  });

  it("chat calendar: each day of the person's week opens; the public picture stays a picture", () => {
    const week = {
      totalLabel: "8 h",
      scaleMinutes: 480,
      days: [{ day: "2026-12-21", weekday: "Pr", minutes: 480, hoursLabel: "8 h", confirmed: "all", isToday: false }],
    } as never;
    const own = renderToStaticMarkup(h(WeekStrip, { week, label: "Week", onOpenDay: () => {} }));
    expect(own).toMatch(/<button[^>]*aria-label="Pr · 8 h"/);
    expect(own).not.toContain('aria-hidden="true"');
    const picture = renderToStaticMarkup(h(WeekStrip, { week, label: "Week" }));
    expect(picture).not.toContain("<button");
    const result = read("components/app/workspace/calendar-result.tsx");
    expect(result).toContain("${FULL_ROUTE}?view=day&date=${day}");
    expect(result).toContain("onOpenFull(item.href)");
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
    const html = renderToStaticMarkup(h(ScreenLink, { href: "/dashboard/journal", className: "min-h-11", children: "8 h" }));
    expect(html).toMatch(/^<a href="\/dashboard\/journal" class="min-h-11 print:hidden">8 h<\/a><span class="hidden print:inline">8 h<\/span>$/);
    const cv = read("app/[locale]/cv/page.tsx");
    for (const review of ["recorded", "confirmed"]) expect(cv).toContain(`<ScreenLink href={allTimeRecordsHref("${review}")}`);
    expect(cv).toContain("id={e.id ? `cv-history-${e.id}` : undefined}");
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
