import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { activeLocales } from "@/lib/i18n/config";

/**
 * Work-card editor — saved figures can be changed, never silently "cleared".
 *
 * `save_worker_card` coalesces every null parameter to the stored value
 * (null = keep). Production 2026-09-21: the editor offered "not stated" over a
 * saved availability, reported "Saved", and the row kept `available` — a
 * control that visually succeeds and does not persist (SEP-8). The honest
 * contract until a write path with explicit clear flags exists (RED):
 *   1. a field holding a saved value offers no empty choice;
 *   2. a field holding a saved value cannot be submitted empty (`required`),
 *      so the form itself refuses what the RPC would ignore;
 *   3. no sentence explains it (owner rule 2026-12-20): the former
 *      `keepOnlyHint` is gone from the editor and from every catalogue.
 */
const web = join(__dirname, "..", "..");
const editor = readFileSync(join(web, "components", "app", "work-card-editor.tsx"), "utf8");

describe("work-card editor keep-only contract", () => {
  it("offers the empty availability and location choice only while nothing is saved", () => {
    expect(editor).toMatch(
      /values\.availabilityStatus \? null : \(\s*<option value="">\{labels\.availabilityOptionNone\}<\/option>/,
    );
    expect(editor).toMatch(/values\.locationCountry \? null : <option value="">/);
  });

  it("a saved place outside the country list stays selectable as itself, never replaced by the first country", () => {
    expect(editor).toMatch(
      /!labels\.locationOptions\.some\(\s*\(c\) => c\.code === values\.locationCountry,?\s*\)[\s\S]{0,40}<option value=\{values\.locationCountry\}>\s*\{values\.locationCountry\}\s*<\/option>/,
    );
  });

  it("every saved figure is required, so an empty field is refused, not silently kept", () => {
    for (const field of ["availableFrom", "locationCountry"]) {
      expect(editor, field).toContain(`required={values.${field} !== null}`);
    }
    // The pay is one whole statement (2026-12-22): its unit always travels with it,
    // so emptied figures clear it (save_worker_card_v2) and are never silently kept.
    expect(editor).toMatch(/name="pay_unit"[\s\S]{0,60}required=\{stated\}/);
    expect(editor).toMatch(/pay === null \? <option value="">/);
  });

  it("no explaining sentence: the hint is gone from the editor and every catalogue", () => {
    expect(editor).not.toContain("keepOnlyHint");
    expect(editor).not.toContain("work-card-keep-only-hint");
    for (const locale of activeLocales) {
      const catalog = JSON.parse(readFileSync(join(web, "messages", `${locale}.json`), "utf8"));
      expect(catalog?.auth?.dashboard?.workCard?.editor?.keepOnlyHint, locale).toBeUndefined();
    }
  });
});
