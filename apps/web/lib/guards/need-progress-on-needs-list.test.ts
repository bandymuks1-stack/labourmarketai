import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WHERE EACH NEED STANDS, ON THE NEEDS LIST. An employer with several open
 * needs saw on each row only how many people raised a hand; who was in
 * review, which booking proposals waited for an answer, who had agreed and
 * who had declined was known only inside each need's own scouting page.
 * The needs list now shows those counts per need, each a link to where its
 * next step happens.
 *
 * Pinned here: the counts come from the SAME owner-scoped rows the scouting
 * page reads, through the canonical pipeline derivation (no seventh status
 * model), an unread fact is said once and never shown as zero, and the links
 * keep the workspace the page rendered for.
 */
const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

describe("needs list: per-need progress", () => {
  const page = read("app/[locale]/dashboard/company/needs/page.tsx");
  const readback = read("components/app/demand-requests-readback.tsx");
  const loader = read("lib/demand/need-progress-read.ts");
  const model = read("lib/demand/need-progress.ts");

  it("the page loads the progress of its own needs and hands it to the list with its workspace", () => {
    expect(page).toContain('import { loadNeedProgress } from "@/lib/demand/need-progress-read";');
    expect(page).toMatch(/demandReadback\.rows\.filter\(\(r\) => r\.direction === "demand"\)\.map\(\(r\) => r\.id\)/);
    expect(page).toContain("progress={needProgress}");
    expect(page).toContain("workspaceOrg={currentOrg}");
  });

  it("reads the caller's own shortlist and booking rows, through the session", () => {
    expect(loader).toContain('import "server-only";');
    expect(loader).toContain('.from("demand_shortlist")');
    expect(loader).toContain('.from("booking_requests")');
    expect(loader.match(/\.eq\("owner_id", user\.id\)/g)?.length).toBe(2);
    expect(loader).not.toMatch(/createAdminClient|service_role/);
    expect(loader).toContain('return { kind: "unreadable" };');
  });

  it("derives the buckets from the canonical pipeline stage", () => {
    expect(model).toContain('import { deriveCandidatePipelineStage } from "@/lib/pipeline/candidate-pipeline";');
    expect(model).not.toMatch(/\.from\(|createClient|server-only/);
  });

  it("each count is a door to its next step; zeros and unread facts are never shown as progress", () => {
    expect(readback).toContain("if (needProgressIsEmpty(progress)) return null;");
    expect(readback).toContain(".filter((i) => i.count > 0)");
    expect(readback).toContain("keepWorkspaceParam(`/${locale}/dashboard/projects`, workspaceOrg)");
    expect(readback).toContain("keepWorkspaceParam(`/${locale}/dashboard/bookings`, workspaceOrg)");
    expect(readback).toContain("keepWorkspaceParam(`/${locale}/dashboard/company/scouting?request=${requestId}`, workspaceOrg)");
    expect(readback).toContain('data-testid="demand-readback-progress-unreadable"');
  });

  it("all twelve locales carry the strings", () => {
    for (const l of ["en", "lt", "de", "da", "et", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const ns = (JSON.parse(read(`messages/${l}.json`)) as { demandReadback: { progress?: Record<string, string> } })
        .demandReadback.progress;
      for (const key of ["label", "reviewing", "awaiting", "agreed", "declined", "unreadable"]) {
        expect(ns?.[key], `${l}.demandReadback.progress.${key}`).toBeTruthy();
      }
      for (const key of ["reviewing", "awaiting", "agreed", "declined"]) {
        expect(ns![key], `${l}.${key}`).toContain("{count}");
      }
    }
  });
});
