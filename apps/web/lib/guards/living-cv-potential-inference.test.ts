import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { derivePotentialSkills } from "@/lib/skills/potential-skills";
import { COMPETENCE_DIRECTION_SLUGS } from "@/lib/structuring/keywords";

/**
 * Living CV constitution (owner decision 2026-10-11, docs/DECISIONS/0023):
 * indirect / POTENTIAL capabilities are discovered from evidenced work and
 * shown as a separate evidence state — never dropped, never stored as a skill,
 * never shown as confirmed. Relabelling `welding-blueprint` to "Welding" must
 * not remove the potential blueprint-reading signal.
 */
const APP = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(resolve(APP, rel), "utf8");
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)) out.push(p);
  }
  return out;
}

describe("Living CV keeps potential-capability discovery", () => {
  it("welding still points at blueprint reading after the label fix", () => {
    const map = read("lib/skills/potential-skills.ts");
    expect(map).toMatch(/"welding-blueprint": \["blueprint-reading"\]/);
    expect(JSON.parse(read("messages/en/skill-names.json"))["welding-blueprint"]).toBe("Welding");
  });

  it("the growth reading carries potential, computed before the two-skill floor", () => {
    const g = read("lib/journal/growth-reading.ts");
    const at = g.indexOf("derivePotentialSkills(");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(g.indexOf("if (evidenced.length < 2)"));
    expect(g.match(/\bpotential,\n/g)?.length).toBe(2);
  });

  it("is rendered as its own, labelled evidence state on both growth surfaces", () => {
    const k = read("components/app/work-in-numbers/growth-kinds.tsx");
    expect(k).toContain('data-evidence-state="potential"');
    expect(k).toContain('t("potentialFrom"');
    for (const rel of ["components/app/journal-work-intelligence.tsx", "app/[locale]/dashboard/work-in-numbers/page.tsx"]) {
      expect(read(rel)).toContain("potential={potential}");
    }
  });

  it("reaches the Living CV itself, from evidenced tiers only, on screen and never in print", () => {
    const cv = read("app/[locale]/cv/page.tsx");
    // Evidence = confirmed + LIVE practice (never the raw journal links);
    // known includes declared claims' mapped slugs.
    expect(cv).toMatch(/const livePracticeSlugs = Object\.keys\(cv\.skillPractice \?\? \{\}\)/);
    expect(cv).toMatch(/derivePotentialSkills\(\s*\[\.\.\.cv\.tiers\.confirmed, \.\.\.livePracticeSlugs\],/);
    expect(cv).toMatch(/cv\.declaredClaims\.flatMap\(\(c\) => c\.mappedSlugs \?\? \[\]\)/);
    const block = cv.slice(cv.indexOf('data-testid="cv-potential"') - 120, cv.indexOf('data-testid="cv-potential"') + 40);
    expect(block).toContain("print:hidden");
    expect(cv).toContain('data-evidence-state="potential"');
    expect(cv).toContain('tIntel("potentialFrom"');
  });

  it("is never written: no write path imports the potential map", () => {
    const writers = walk(resolve(APP, "lib")).filter((p) => {
      const s = readFileSync(p, "utf8");
      return /from\("worker_skills"\)[\s\S]{0,200}\.(insert|upsert|update)\(/.test(s);
    });
    for (const p of writers) expect(readFileSync(p, "utf8")).not.toMatch(/potential-skills/);
  });
});

describe("owner competence directions 2026-12-05 — cross-sector potential, never confirmed", () => {
  const potentialOf = (evidenced: string[]) =>
    derivePotentialSkills(evidenced, evidenced, 12).map((p) => p.slug);

  it("software work points at reviewing and testing it", () => {
    expect(potentialOf(["programming"])).toEqual(expect.arrayContaining(["code-review", "qa-testing"]));
  });

  it("coordinating AI agents points at architecture and testing", () => {
    expect(potentialOf(["ai-agent-orchestration"])).toEqual(
      expect.arrayContaining(["software-architecture", "qa-testing"]),
    );
  });

  it("negotiation points at business development; any project coordination at technology projects", () => {
    expect(potentialOf(["negotiation"])).toContain("business-development");
    expect(potentialOf(["project-coordination"])).toContain("technology-project-management");
  });

  it("a potential capability disappears once the person holds it in any state", () => {
    expect(derivePotentialSkills(["programming"], ["programming", "code-review"], 12).map((p) => p.slug)).not.toContain(
      "code-review",
    );
  });

  it("every new row names its source and points only at catalogue skills", () => {
    const catalogue = new Set(Object.keys(JSON.parse(read("messages/en/skill-names.json"))));
    for (const slug of COMPETENCE_DIRECTION_SLUGS) expect(catalogue.has(slug), slug).toBe(true);
    for (const p of derivePotentialSkills(["ai-agent-orchestration", "b2b-sales"], [], 12)) {
      expect(p.fromSlugs.length).toBeGreaterThan(0);
      expect(catalogue.has(p.slug), p.slug).toBe(true);
    }
  });
});
