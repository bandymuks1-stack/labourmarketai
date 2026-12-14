import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseRecognitionForm } from "./recognition-model";
import {
  buildRequirementOptions,
  filterRequirementOptions,
  requirementLabel,
} from "./recognition-requirements-model";

const NAMES: Record<string, string> = { "tile-laying": "Tile laying", welding: "Welding", "electrician": "Électricien" };
const nameOf = (s: string) => NAMES[s] ?? null;

describe("SKL-9 requirement picker — options from the existing registries", () => {
  it("names every registry slug, sorts by the shown name and keeps an unnamed slug as itself", () => {
    const opts = buildRequirementOptions(["welding", "tile-laying", "zz-unnamed"], nameOf, "en");
    expect(opts).toEqual([
      { value: "tile-laying", label: "Tile laying" },
      { value: "welding", label: "Welding" },
      { value: "zz-unnamed", label: "zz-unnamed" },
    ]);
  });

  it("never offers a key the form parser would refuse, and offers each slug once", () => {
    const opts = buildRequirementOptions(["Welding", "a.b", "", null, "welding", "welding"], nameOf, "en")!;
    expect(opts.map((o) => o.value)).toEqual(["welding"]);
    for (const o of opts) {
      const fd = new FormData();
      const base: Record<string, string> = {
        subjectProfileId: "11111111-1111-4111-8111-111111111111",
        assessorOrganizationId: "22222222-2222-4222-8222-222222222222",
        requirementKind: "skill",
        requirementKey: o.value,
        requirementCountry: "LT",
        evidenceEntryIds: "33333333-3333-4333-8333-333333333333",
        decision: "recognised",
      };
      for (const [k, v] of Object.entries(base)) fd.set(k, v);
      expect(parseRecognitionForm(fd).ok).toBe(true);
    }
  });

  it("an unreadable registry stays unknown (null), never an empty list", () => {
    expect(buildRequirementOptions(null, nameOf, "en")).toBeNull();
    expect(buildRequirementOptions([], nameOf, "en")).toEqual([]);
  });

  it("search matches the name without case or accents, or the slug, and keeps the current pick", () => {
    const opts = buildRequirementOptions(["welding", "tile-laying", "electrician"], nameOf, "en")!;
    expect(filterRequirementOptions(opts, "ELECTR").map((o) => o.value)).toEqual(["electrician"]);
    expect(filterRequirementOptions(opts, "tile-").map((o) => o.value)).toEqual(["tile-laying"]);
    expect(filterRequirementOptions(opts, "  ").length).toBe(3);
    expect(filterRequirementOptions(opts, "tile", "welding").map((o) => o.value)).toEqual(["tile-laying", "welding"]);
  });

  it("a recorded requirement is shown by its name, and an unknown key is still shown", () => {
    const names = { document_type: () => null, skill: nameOf, profession: nameOf };
    expect(requirementLabel("skill", "welding", names)).toBe("Welding");
    expect(requirementLabel("document_type", "isolated-practice-x", names)).toBe("isolated-practice-x");
  });
});

describe("SKL-9 requirement picker — wiring guards", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");
  const FORM = read("components/app/institution-recognition-form.tsx");
  const SECTION = read("components/app/institution-recognition-section.tsx");
  const OWN = read("components/app/own-recognitions-block.tsx");

  it("the key is chosen from a list when the registry was read, typed only when it was not", () => {
    expect(FORM).toMatch(/<select\s+name="requirementKey"/);
    expect(FORM).toMatch(/data-testid="recognition-requirement-unavailable"/);
    expect(SECTION).toMatch(/readRequirementCatalogue\(/);
  });

  it("the requirement controls are 44 px touch targets", () => {
    for (const id of ["recognition-requirement-kind", "recognition-requirement-search", "recognition-requirement-key"]) {
      const at = FORM.indexOf(`data-testid="${id}"`);
      expect(at, id).toBeGreaterThan(-1);
      const open = FORM.slice(FORM.lastIndexOf("<", at), at);
      expect(open, id).toMatch(/className=\{inputCls\}/);
    }
    expect(FORM).toMatch(/const inputCls =\s*"min-h-11 /);
  });

  it("the learner's own list names the requirement and its next steps are 44 px links", () => {
    expect(OWN).not.toMatch(/\{i\.requirementKey\}/);
    expect(OWN).toMatch(/requirementLabel\(i\.requirementKind, i\.requirementKey, names\)/);
    for (const id of ["own-recognitions-cv-link", "own-recognitions-jobs-link"]) {
      const at = OWN.indexOf(`data-testid="${id}"`);
      expect(OWN.slice(OWN.lastIndexOf("<Link", at), at), id).toMatch(/min-h-11/);
    }
  });
});
