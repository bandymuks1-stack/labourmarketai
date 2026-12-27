import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "../..", p), "utf8");
const STRIP = read("components/app/today/stated-facts.tsx");
const EDITOR = read("components/app/work-card-editor.tsx");

/** Owner order 2026-12-22: start date, countries and pay are changed where they are read. */
describe("the home's stated facts are edited in place", () => {
  it("each fact is a button that opens its own fields, never a link to another surface", () => {
    expect(STRIP).toMatch(
      /<button[\s\S]*?aria-expanded=\{isOpen\}[\s\S]*?data-testid=\{`today-fact-\$\{fact\.id\}`\}/,
    );
    expect(STRIP).toMatch(/<WorkCardFactForm\b[\s\S]*?fact=\{fact\.id\}/);
    expect(STRIP).not.toMatch(/<Link\b|href=/);
  });

  it("one set of fields and one save action serve the whole card and a single fact", () => {
    expect(EDITOR.match(/useActionState/g)?.length).toBe(3); // the import and the two forms
    expect(EDITOR.match(/\(saveWorkerCardAction, null\)/g)?.length).toBe(2);
    expect(EDITOR.match(/<WorkCardFields\b/g)?.length).toBe(2);
    for (const name of [
      "availability_status",
      "available_from",
      "location_country",
      "pay_unit",
      "pay_basis",
    ])
      expect(EDITOR, name).toContain(`name="${name}"`);
    for (const name of ["salary_min", "salary_max"]) expect(EDITOR, name).toContain(`{figure("${name}",`);
  });

  it("a save tells every open surface, so no other view keeps the old value", () => {
    const form = EDITOR.slice(
      EDITOR.indexOf("export function WorkCardFactForm"),
    );
    expect(form).toMatch(
      /window\.dispatchEvent\(new Event\(WORK_CARD_SAVED_EVENT\)\);\s*onSaved\(\);/,
    );
  });

  // Measured in Chromium 2026-12-22: with a key on the values the fresh row
  // re-mounted the form, the action's answer was lost and it never closed.
  it("a saved form is never re-mounted by the value it saved", () => {
    const form = STRIP.slice(STRIP.indexOf("<WorkCardFactForm"));
    expect(form.slice(0, form.indexOf("/>"))).not.toMatch(/\bkey=/);
  });

  // React resets a form whose `action` it ran: the unit list fell back to the
  // hour, so a second save made a day's or a month's pay an hourly one.
  it("no save runs as a form's action, which would reset the pay's unit", () => {
    expect(EDITOR).not.toMatch(/<form[^>]*\baction=/);
    expect(EDITOR.match(/onSubmit=\{submitTo\(/g)?.length).toBe(2);
  });
});
