import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * EVERY DASHBOARD SECTION WITH MORE THAN ONE PAGE HAS ITS OWN LOADING
 * BOUNDARY (phone INP/navigation pass, 2026-12-02).
 *
 * `dashboard/loading.tsx` answers a click that changes the dashboard's child
 * segment. A click between two pages of ONE section (journal -> journal/voice,
 * company/people -> company/needs, a project -> its operations) keeps that
 * segment, finds no boundary, and holds the old page frozen until the new one
 * has rendered on the server. ux-metrics phone 46922586504 measured
 * journal -> journal/voice at 0.7-1.3 s and journal/voice -> journal at 7.3 s.
 *
 * The rule is derived from the tree, never a pinned list: a directory under
 * `dashboard` whose subtree holds two or more pages has a `loading.tsx`, and
 * that loader is the ONE section frame. The superadmin tree is out of scope.
 */
const DASHBOARD = join(__dirname, "..", "..", "app", "[locale]", "dashboard");

function dirs(root: string, out: string[] = []): string[] {
  for (const name of readdirSync(root)) {
    const abs = join(root, name);
    if (statSync(abs).isDirectory()) {
      out.push(abs);
      dirs(abs, out);
    }
  }
  return out;
}

function pagesUnder(dir: string): number {
  let n = existsSync(join(dir, "page.tsx")) ? 1 : 0;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) n += pagesUnder(abs);
  }
  return n;
}

const rel = (abs: string) => relative(DASHBOARD, abs).split(sep).join("/");
const sections = dirs(DASHBOARD).filter((d) => !rel(d).startsWith("admin") && pagesUnder(d) >= 2);

describe("nested dashboard sections answer a click at once", () => {
  it("the scan finds the known sections (not vacuous)", () => {
    const found = sections.map(rel);
    for (const known of ["journal", "company", "company/people", "projects", "projects/[id]", "inbox"]) {
      expect(found).toContain(known);
    }
  });

  it("every multi-page section has its own loading boundary", () => {
    const missing = sections.filter((d) => !existsSync(join(d, "loading.tsx"))).map(rel);
    expect(missing, `add a loading.tsx (the DashboardSectionSkeleton) to: ${missing.join(", ")}`).toEqual([]);
  });

  it("each section loader is the one dashboard section frame, synchronous", () => {
    for (const d of sections) {
      const src = readFileSync(join(d, "loading.tsx"), "utf8");
      expect(src, rel(d)).toMatch(/import \{ DashboardSectionSkeleton \} from "@\/components\/app\/skeleton";/);
      expect(src, rel(d)).toMatch(/return <DashboardSectionSkeleton \/>;/);
      expect(src, rel(d)).not.toMatch(/export\s+default\s+async\s+function|["']use client["']/);
    }
  });

  it("the dashboard's own loader shows the same frame", () => {
    const own = readFileSync(join(DASHBOARD, "loading.tsx"), "utf8");
    expect(own).toMatch(/return <DashboardSectionSkeleton \/>;/);
  });
});
