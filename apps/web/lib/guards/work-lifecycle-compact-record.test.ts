import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Owner order 2026-11-24 (decisions 0032 and 0034): on the public pages the
 * "what happens to your work" block listed six stages that each said "not
 * yet" under a rail that already names them. Owner rule 2026-12-20: no
 * repeated or explaining text. With nothing recorded to show there is no
 * record at all, only the rail and the chosen stage's action. A record that
 * carries facts (a signed-in person's own chain) still lists every stage.
 */
const graph = readFileSync(
  join(process.cwd(), "components/marketing/work-lifecycle-graph.tsx"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("work lifecycle — the record is compact when there is nothing recorded", () => {
  it("knows whether any stage carries a fact", () => {
    expect(graph).toContain("const hasFacts = stages.some((st) => Boolean(st.fact));");
  });

  it("without facts there is no record row, only the action; the explaining sentence needs facts", () => {
    expect(graph).toContain("{hasFacts || subject ? (");
    expect(graph).toContain("{hasFacts ? (\n          <ul ");
    expect(graph).toMatch(/\{hasFacts \? null : \(\s*<div [^>]*data-testid=\{`\$\{testId\}-action`\}[^>]*>\s*\{action\}/);
    expect(graph).toContain("ctaId={`lifecycle_${target.key}`}");
  });

  it("the rail above still names every stage", () => {
    expect(graph).toContain("data-testid={`${testId}-stages`}");
    expect(graph).toContain("data-testid={`${testId}-stage-${s.key}`}");
  });
});
