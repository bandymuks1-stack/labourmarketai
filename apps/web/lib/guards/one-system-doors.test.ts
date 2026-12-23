import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * JOURNAL ↔ CALENDAR ↔ PLAYER CARD ↔ LIVING CV — ONE SYSTEM (owner
 * decision 2026-09-29 item 5). One fact, one source, several projections,
 * and a door from each projection to the surface that owns the fact.
 */
const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const CARD = read("components/app/worker-player-card.tsx");
const CV = read("app/[locale]/cv/page.tsx");
const WEEK = read("components/app/planning/work-week.tsx");
const DAY = read("components/app/planning/work-day.tsx");
const JOURNAL = read("app/[locale]/dashboard/journal/page.tsx");

describe("every projection has a door to the surface that owns its facts", () => {
  it("card: WORK → calendar week, RECORDS → journal, HISTORY → Living CV, NEXT → opportunities", () => {
    expect(CARD).toContain('door("/dashboard/planning?view=week", "player-card-work-calendar"');
    expect(CARD).toContain('door("/dashboard/journal#journal-entries", "player-card-records-journal"');
    // The history lives in the CV's Experience block (decision 0034).
    expect(CARD).toContain('door("/cv?tab=experience#cv-work-history", "player-card-history-cv"');
    expect(CARD).toContain("player-card-next-opportunities");
    // the public sample card never leads into /dashboard
    expect(CARD).toMatch(/const door = \(href: string, testid: string, text: string\) =>\s*sample \? null/);
  });

  it("Living CV: a confirmation leads to the day of the work it confirms", () => {
    // The day of the WORK, else the day the entry was saved: one rule, used by
    // the history's confirmations and by the confirmed-work register alike.
    expect(CV).toContain("const day = c.entryDate?.slice(0, 10) ?? c.entrySavedDay;");
    expect(CV).toContain("/dashboard/journal?date=${day}#journal-entries");
    expect(CV).toMatch(/confirmations\.slice\(0, 3\)\.map[\s\S]*?href=\{confirmedRecordHref\(c\)\}/);
    expect(CV).toMatch(/data-testid="cv-proof"[\s\S]*?href=\{confirmedRecordHref\(row\)\}/);
    expect(CV).not.toContain("/dashboard/journal?date=${c.confirmedAt");
    expect(read("lib/cv-export/verified-cv.ts")).toMatch(/cvProofDates\([\s\S]*?row\.confirmedAt, presentation\)/);
    expect(read("lib/capabilities/domain-action-capabilities.ts")).toMatch(/read\("cv\.verified\.get"[^\n]*\n[^\n]*\.buildVerifiedCv\(\)/);
  });

  it("keeps every confirmation readable on paper without printing its private journal link", () => {
    // Both lists: the confirmations under a job, and the confirmed-work register.
    const history = CV.slice(CV.indexOf("confirmations.slice(0, 3).map"), CV.indexOf('data-testid="cv-proof"'));
    const register = CV.slice(CV.indexOf('data-testid="cv-proof"'));
    expect(history).toMatch(/<ScreenLink\s+raw\s+href=\{confirmedRecordHref\(c\)\}[\s\S]*?\{confirmationDescription\(c\)\}\s*<\/ScreenLink>/);
    expect(register).toMatch(/<ScreenLink raw href=\{confirmedRecordHref\(row\)\}[\s\S]*?confirmationDateLabel\(row\)\}\s*<\/ScreenLink>/);
    expect(CV.match(/href=\{confirmedRecordHref\(/g)).toHaveLength(2);
    expect(CV).not.toMatch(/<(?:a|Link)\b[^>]*confirmedRecordHref/);
    // The one shared link: off paper, with its words left there.
    const LINK = read("components/app/cv/screen-link.tsx");
    expect(LINK).toContain("const screen = `${className} print:hidden`.trim();");
    expect(LINK.match(/className=\{screen\}/g)).toHaveLength(2);
    expect(LINK).toContain("<span className={`hidden ${paperClassName}`}>{children}</span>");
  });

  it("calendar week and day lead to the same day in the journal; the journal leads back to the calendar day", () => {
    expect(WEEK).toContain("/dashboard/journal?date=${d.day}#journal-entries");
    expect(DAY).toContain("/dashboard/journal?date=${day.day}#journal-entries");
    expect(JOURNAL).toContain("/dashboard/planning?view=day&date=${selectedDate}");
  });
});
