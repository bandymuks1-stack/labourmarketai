import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { PLAN_CATALOGUE, PERSON_ADDON_CATALOGUE } from "@/lib/commercial/plan-catalogue";

/**
 * PERSON ADD-ONS NEVER GATE A PERSON'S OWN HISTORY (OI-197).
 *
 * Owner rule 2026-12-09: free base stays free; add-ons never restrict
 * professional history, competences or Living CV. An add-on may only ADD
 * something next to the base; it never decides whether the base works.
 *
 * Pinned here:
 *   1. no module under the personal history, Living CV, journal, evidence,
 *      skills, profile, worker or CV-export trees reads the add-on layer
 *      (`person-addons*`, `personHasAddOn`, `resolvePersonAddOns`,
 *      `readPersonAddOns`, `personAddOns`) or the add-on catalogue;
 *   2. the free person base keeps its personal-history features (`free_worker`:
 *      profile, journal, basic skills) as FREE features, so no add-on can be
 *      required for them;
 *   3. an add-on grant lives in its own namespace and can never be a plan
 *      feature key, so `entitlementAllows` can never be made to depend on it.
 *
 * Complements the OI-196 guard `personal-history-never-plan-capped` (#4051),
 * which pins the same write paths against organization caps and plans.
 */

const ROOT = join(__dirname, "..", "..");

/** Personal history, Living CV, journal, evidence, competences and export trees. */
const PERSONAL_TREES = [
  "lib/journal",
  "lib/cv-export",
  "lib/profile",
  "lib/worker",
  "lib/skills",
  "lib/evidence",
  // Catalogue report 2026-12-09: CV import / structuring (how history enters
  // the Living CV) and the person's own documents and their storage stay free,
  // so no add-on may ever be consulted there either.
  "lib/cv",
  "lib/documents",
] as const;

const FORBIDDEN: readonly RegExp[] = [
  /from\s+["'][^"']*billing\/person-addons(-core)?["']/,
  /\bpersonHasAddOn\s*\(/,
  /\bresolvePersonAddOns\s*\(/,
  /\breadPersonAddOns\s*\(/,
  /\bpersonAddOns\b/,
  /\bPERSON_ADDON_CATALOGUE\b/,
  /\bgetPersonAddOn\s*\(/,
];

function sourceFiles(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  const out: string[] = [];
  for (const name of readdirSync(abs)) {
    const p = join(abs, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(relative(ROOT, p)));
    else if (/\.(ts|tsx|mts)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(relative(ROOT, p));
  }
  return out;
}

describe("person add-ons never gate personal history, Living CV, journal, evidence or export", () => {
  it("every personal tree exists (a rename must move this pin, not drop it)", () => {
    for (const dir of PERSONAL_TREES) expect(existsSync(join(ROOT, dir)), dir).toBe(true);
  });

  const files = PERSONAL_TREES.flatMap(sourceFiles);

  it("the scan covers real modules", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("no personal module reads the add-on layer or the add-on catalogue", () => {
    const offenders: string[] = [];
    for (const rel of files) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      for (const re of FORBIDDEN) if (re.test(src)) offenders.push(`${rel} ~ ${re}`);
    }
    expect(offenders).toEqual([]);
  });

  it("the free person base keeps profile, journal and basic skills as free features", () => {
    const base = PLAN_CATALOGUE.find((p) => p.slug === "free_worker");
    expect(base?.accessState).toBe("free");
    expect(base?.entitlements.worker_profile).toBe(true);
    expect(base?.entitlements.worker_journal).toBe(true);
    expect(base?.entitlements.worker_basic_skills).toBe(true);
  });

  it("an add-on grant can never be a plan feature key", () => {
    const featureKeys = new Set(PLAN_CATALOGUE.flatMap((p) => Object.keys(p.entitlements)));
    for (const a of PERSON_ADDON_CATALOGUE) {
      for (const g of a.grants) {
        expect(g.startsWith("person_addon.")).toBe(true);
        expect(featureKeys.has(g)).toBe(false);
      }
    }
    for (const k of featureKeys) expect(k.startsWith("person_addon.")).toBe(false);
  });

  it("NEGATIVE CONTROL: the scan would catch an import of the add-on layer", () => {
    const sample = `import { personHasAddOn } from "@/lib/billing/person-addons-core";`;
    expect(FORBIDDEN.some((re) => re.test(sample))).toBe(true);
  });
});
