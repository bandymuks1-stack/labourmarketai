import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Owner order 2026-12-20: after the text sweep, every function must be
 * understandable by its design, name and action logic. Where a sentence used
 * to carry the meaning, the interface now does. Each case pins the
 * replacement behaviour AND the absence of the old sentence in every
 * catalogue, so neither can come back alone.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
type Json = Record<string, unknown>;
const CATALOGUES: readonly [string, Json][] = readdirSync(join(WEB, "messages"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(read(`messages/${f}`)) as Json]);
const at = (json: Json, key: string): unknown =>
  key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), json);
const gone = (key: string) => {
  for (const [file, json] of CATALOGUES) expect(at(json, key), `${file}: ${key}`).toBeUndefined();
};

describe("documents: a missing availability is a door, not a request in words", () => {
  const page = read("app/[locale]/dashboard/documents/page.tsx");
  it("links to the work card editor with a named action", () => {
    expect(page).toMatch(
      /!inv\.readiness\.availabilitySet \? \([\s\S]{0,200}"\/dashboard\/profile#work-card-editor-section"[\s\S]{0,300}t\("overall\.setAvailability"\)/,
    );
    expect(page).not.toContain("availabilityHint");
    gone("documents.overall.availabilityHint");
  });

  it("the action name exists in every catalogue, short", () => {
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "documents.overall.setAvailability");
      expect(typeof v, file).toBe("string");
      expect((v as string).split(/\s+/).length, file).toBeLessThanOrEqual(3);
    }
  });
});

describe("organization projects: the card and the objects list explain nothing", () => {
  it("no linking note and no objects intro", () => {
    const page = read("app/[locale]/dashboard/projects/page.tsx");
    expect(page).not.toMatch(/projectsLinkingNote|objectsIntro/);
    gone("companyOps.projectsLinkingNote");
    gone("organizationDoors.pages.work.objectsIntro");
  });
});

describe("opportunities compare: the limits are in the controls", () => {
  it("the bar shows selected / capacity, and no limit sentence", () => {
    const bar = read("components/app/opportunity-compare.tsx");
    expect(bar).toContain("{labels.selectedLabel}: {selected.length} / {COMPARE_MAX}");
    expect(bar).toMatch(/disabled=\{!canCompare\}/);
    expect(bar).toMatch(/const full = !isSelected && selected\.length >= COMPARE_MAX/);
    expect(bar).not.toContain("limitNote");
    gone("opportunities.compare.limitNote");
  });
});

describe("journal quick record: the example is the placeholder, nothing above it", () => {
  it("no hint line; the textarea keeps its example placeholder", () => {
    const src = read("app/[locale]/dashboard/journal/quick-record.tsx");
    expect(src).not.toContain('t("hint")');
    expect(src).toContain('placeholder={t("placeholder")}');
    for (const dir of readdirSync(join(WEB, "messages"), { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      let journal: Json;
      try {
        journal = JSON.parse(read(`messages/${dir.name}/journal.json`)) as Json;
      } catch {
        continue;
      }
      expect(at(journal, "record.hint"), `${dir.name}/journal.json`).toBeUndefined();
    }
  });
});

describe("organization network, approvals and lifecycle: titles without intros", () => {
  it("no intro line under the section and page titles", () => {
    expect(read("app/[locale]/dashboard/network/approvals-section.tsx")).not.toContain('t("intro")');
    expect(read("app/[locale]/dashboard/company/lifecycle-section.tsx")).not.toContain('t("intro")');
    const network = read("app/[locale]/dashboard/network/page.tsx");
    expect(network).not.toContain('t("intro")');
    expect(network).not.toContain('t("admin.hint")');
    for (const key of ["approvals.intro", "network.intro", "network.admin.hint", "lifecycle.intro"]) gone(key);
  });

  it("the action-consequence notes stay (nothing is sent outside the product)", () => {
    expect(read("app/[locale]/dashboard/network/approvals-section.tsx")).toContain('t("honestNote")');
    expect(read("app/[locale]/dashboard/company/lifecycle-section.tsx")).toContain('t("honestNote")');
  });
});

describe("timesheet period: the date pickers never lock the person inside one month", () => {
  const limits = read("components/app/timesheet-period-limits.tsx");
  const section = read("app/[locale]/dashboard/planning/timesheets-section.tsx");

  it("the start date is not capped by the current end date", () => {
    expect(limits).not.toMatch(/start\.max\s*=/);
    expect(section).not.toMatch(/name="periodStart"[\s\S]{0,120}max=/);
  });

  it("moving the start carries an end that no longer fits to the latest allowed day", () => {
    expect(limits).toMatch(/start\.addEventListener\("change", followStart\)/);
    expect(limits).toMatch(/end\.value < start\.value \|\| end\.value > latest\) end\.value = latest/);
  });
});
