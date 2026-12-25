import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseRecognitionForm } from "./recognition-model";
import {
  buildRequirementOptions,
  capRequirementRows,
  filterRequirementOptions,
  REQUIREMENT_READ_LIMIT,
  requirementKeyMode,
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

describe("SKL-9 requirement picker — no key is lost (crystal growth)", () => {
  const opts = buildRequirementOptions(["welding", "tile-laying"], nameOf, "en");

  it("the list is the main path for a new recognition and for a key the list holds", () => {
    expect(requirementKeyMode(opts, "")).toBe("pick");
    expect(requirementKeyMode(opts, "welding")).toBe("pick");
  });

  it("a recorded key the list does not hold (free-typed, deactivated, beyond the cap) opens the typed box", () => {
    expect(requirementKeyMode(opts, "isolated-practice-x")).toBe("manual");
    expect(requirementKeyMode(opts, " legacy_key ")).toBe("manual");
  });

  it("without a list the key is always typed, exactly as before", () => {
    expect(requirementKeyMode(null, "")).toBe("manual");
    expect(requirementKeyMode([], "welding")).toBe("manual");
  });

  it("a key typed by hand passes the same parser as a picked one", () => {
    const fd = new FormData();
    const base: Record<string, string> = {
      subjectProfileId: "11111111-1111-4111-8111-111111111111",
      assessorOrganizationId: "22222222-2222-4222-8222-222222222222",
      requirementKind: "document_type",
      requirementKey: "isolated-practice-x",
      requirementCountry: "LT",
      evidenceEntryIds: "33333333-3333-4333-8333-333333333333",
      decision: "recognised",
    };
    for (const [k, v] of Object.entries(base)) fd.set(k, v);
    expect(parseRecognitionForm(fd).ok).toBe(true);
  });
});

describe("SKL-9 requirement picker — a capped list is said, never silent", () => {
  it("reads one row more than it shows and flags the overflow", () => {
    const rows = Array.from({ length: REQUIREMENT_READ_LIMIT + 1 }, (_, i) => `k${i}`);
    const capped = capRequirementRows(rows);
    expect(capped.truncated).toBe(true);
    expect(capped.rows).toHaveLength(REQUIREMENT_READ_LIMIT);
  });

  it("a registry that fits is not flagged, and an unreadable one stays null", () => {
    expect(capRequirementRows(["a", "b"], 2)).toEqual({ rows: ["a", "b"], truncated: false });
    expect(capRequirementRows(null)).toEqual({ rows: null, truncated: false });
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

  it("manual entry stays reachable beside the list, and the cap is shown to the assessor", () => {
    expect(FORM).toMatch(/data-testid="recognition-requirement-manual"/);
    expect(FORM).toMatch(/data-testid="recognition-requirement-use-list"/);
    expect(FORM).toMatch(/data-testid="recognition-requirement-capped"/);
    expect(FORM).toMatch(/requirementKeyMode\(/);
    expect(SECTION).toMatch(/requirementsTruncated=\{requirementRead\.truncated\}/);
    const LOADER = read("lib/education/recognition-requirements.ts");
    expect(LOADER).toMatch(/REQUIREMENT_READ_LIMIT \+ 1/);
    expect(LOADER).toMatch(/capRequirementRows\(/);
  });

  it("the manual and back-to-list buttons are 44 px touch targets", () => {
    for (const id of ["recognition-requirement-manual", "recognition-requirement-use-list"]) {
      const at = FORM.indexOf(`data-testid="${id}"`);
      expect(FORM.slice(FORM.lastIndexOf("<button", at), at), id).toMatch(/min-h-11/);
    }
  });

  it("every catalogue carries the manual-entry and cap texts", () => {
    for (const loc of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const msgs = JSON.parse(read(`messages/${loc}.json`));
      const r = msgs.roleDashboards.company.programs.recognition;
      for (const k of ["keyManual", "keyUseList", "keyManualHint", "keyListCapped"]) {
        expect(typeof r[k], `${loc}.${k}`).toBe("string");
      }
      expect(r.keyListCapped, loc).toContain("{count}");
    }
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
