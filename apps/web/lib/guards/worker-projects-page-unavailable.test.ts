import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A worker's own projects page (/dashboard/projects, worker branch) reads the
 * failure-keeping `listWorkerProjectsResult`: a read that did not answer is
 * named and can be read again — never "You are not assigned to any project
 * yet" (decisions 0022 / 0025, UNKNOWN is not ZERO).
 */
const PAGE = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/projects/page.tsx"), "utf8");
const LOCALES = ["en", "lt", "ru", "nl", "de", "pl", "sv", "da", "et", "lv", "no", "uk"] as const;

describe("worker projects page keeps a failed read apart from none", () => {
  it("reads the failure-keeping result, not the lossy list", () => {
    expect(PAGE).toMatch(/const \[myProjectsRead, responsibilities, labels\] = await Promise\.all\(\[\s*listWorkerProjectsResult\(\),/);
    expect(PAGE).not.toMatch(/\blistWorkerProjects\(\)/);
  });

  it("a failed read renders the unavailable notice with a retry before any empty state", () => {
    const failed = PAGE.indexOf('myProjectsRead.status !== "ok"');
    const empty = PAGE.indexOf('t("myProjectsEmpty")');
    expect(failed).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(failed);
    const branch = PAGE.slice(failed, empty);
    expect(branch).toContain('t("myProjectsUnavailable")');
    expect(branch).toContain('testid="worker-projects-unavailable-retry"');
  });

  it("every locale names the unavailable state", () => {
    for (const locale of LOCALES) {
      const m = JSON.parse(readFileSync(resolve(__dirname, `../../messages/${locale}.json`), "utf8")) as {
        projects: Record<string, string>;
      };
      expect(m.projects.myProjectsUnavailable, locale).toBeTruthy();
      expect(m.projects.myProjectsUnavailable, locale).not.toMatch(/\bdemo\b/i);
    }
  });
});
