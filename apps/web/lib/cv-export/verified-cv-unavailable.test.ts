import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DECISION 0022 / SEP-7 — the Living CV's core reads. A failed read of the
 * worker, profile, professions, skills or work history used to become an
 * empty section ("no work history", "no skills") or "not a worker", and an
 * unread self-confirmation printed as an independent confirmation. The
 * builder now answers `unavailable`; the CV page, the evidence report, the
 * chat's CV state and the capability say so.
 */
const web = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(web, ...p), "utf8");

describe("Living CV: a core read that did not answer is 'unavailable'", () => {
  const src = read("lib", "cv-export", "verified-cv.ts");

  it("the builder checks every core read's error", () => {
    expect(src).toContain('if (workerError) return { ok: false, code: "unavailable" };');
    expect(src).toMatch(/profileRes\.error && profileRes\.error\.code !== "PGRST116"\) \|\|\s*wpRes\.error \|\|\s*wsRes\.error \|\|\s*ecRes\.error/);
    expect(src).toContain('if (selfRows === null) return { ok: false, code: "unavailable" };');
  });

  it("the CV page and the evidence report say it could not be read, not 'not a worker'", () => {
    const page = read("app", "[locale]", "cv", "page.tsx");
    expect(page).toContain('result.code === "unavailable" ? (');
    expect(page).toContain('data-testid="cv-unavailable"');
    const report = read("app", "[locale]", "dashboard", "reports", "evidence", "page.tsx");
    expect(report).toContain('cvRes.code === "unavailable"');
    expect(report).toContain('data-testid="evidence-report-unavailable"');
  });
});
