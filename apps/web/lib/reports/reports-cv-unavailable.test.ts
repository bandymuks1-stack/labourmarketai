import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DECISION 0022 — when the Living CV could not be read, the reports hub said
 * "No evidence data yet", the assist centre said "No summary exists for this
 * role", and the chat said "You have no recorded work evidence yet". Each now
 * carries the builder's `unavailable` through and says it could not be read.
 */
const web = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(web, ...p), "utf8");

describe("reports, assist and the chat: an unreadable CV is not 'no evidence'", () => {
  it("the hub and assist readers keep 'unavailable' apart from 'no worker'", () => {
    const hub = read("lib", "reports", "reports-hub.ts");
    expect(hub).toContain('if (!cvRes.ok) return cvRes.code === "unavailable" ? "unavailable" : null;');
    expect(hub).toContain('evidenceUnavailable: evidence === "unavailable",');
    const assist = read("lib", "assist", "assist.ts");
    expect(assist).toContain('if (!cvRes.ok) return cvRes.code === "unavailable" ? "unavailable" : null;');
    expect(assist).toContain('workerSummaryUnavailable: workerSummary === "unavailable",');
  });

  it("a thrown read is logged by its kind only, never its message", () => {
    for (const [file, tag] of [
      [["lib", "reports", "reports-hub.ts"], "[reports] worker evidence read threw:"],
      [["lib", "assist", "assist.ts"], "[assist] worker summary read threw:"],
    ] as const) {
      const src = read(...file);
      expect(src).toContain(`console.error("${tag}", err instanceof Error ? err.name : typeof err);`);
      expect(src).not.toContain(`console.error("${tag}", err)`);
      expect(src).not.toMatch(/err\.message/);
    }
  });

  it("each surface says it could not be read before any 'empty' line", () => {
    const page = read("app", "[locale]", "dashboard", "reports", "page.tsx");
    expect(page.indexOf("reports-worker-evidence-unavailable")).toBeGreaterThan(-1);
    expect(page.indexOf("reports-worker-evidence-unavailable")).toBeLessThan(page.indexOf("reports-worker-evidence-empty"));
    const assistPage = read("app", "[locale]", "dashboard", "assist", "page.tsx");
    expect(assistPage).toContain("assist-worker-summary-unavailable");
    expect(assistPage).toContain("!view.workerSummaryUnavailable && view.projects.state");
    const wf = read("lib", "ai-workspace", "workflows.ts");
    expect(wf.indexOf("view.evidenceUnavailable")).toBeLessThan(wf.indexOf('t("figuresWorkerEmpty")'));
  });
});
