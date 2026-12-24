import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Owner directive 2026-10-18: a worker reached through the employer-visibility
 * consent is anonymous by default; the name needs a real working relationship
 * (or the worker's own per-organization disclosure). The `workers` row is
 * readable through that consent, so the person page must not treat "the row
 * came back" as permission to print the name.
 */
const WEB = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(WEB, p), "utf8");

describe("person page — name only with a working relationship", () => {
  const page = read("app/[locale]/dashboard/people/[workerId]/page.tsx");
  // Executable code only: the helper's header comment explains the consent it must NOT rely on.
  const helper = read("lib/visibility/worker-identity-visibility.ts")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  it("the page derives the shown name through the relationship check", () => {
    expect(page).toContain('from "@/lib/visibility/worker-identity-visibility"');
    expect(page).toMatch(/const nameVisible = await viewerHasWorkerRelation\(/);
    expect(page).toMatch(/nameVisible \? \(worker\.display_name as string \| null\)\?\.trim\(\) : null/);
    // The anonymous name comes from the catalogue in the reader's language (never English on /lt).
    expect(page).toMatch(/t\("anonymousName", \{ token: anonymizedWorkerToken\(worker\.id as string\) \}\)/);
    expect(page).not.toMatch(/anonymizedWorkerLabel\(/);
  });

  it("every catalogue with a people namespace words the anonymous name itself", () => {
    const english = JSON.parse(read("messages/en.json")).people.anonymousName as string;
    expect(english).toBe("Candidate {token}");
    for (const locale of ["lt", "ru", "pl", "de", "nl", "da", "et", "lv", "no", "sv"]) {
      const value = JSON.parse(read(`messages/${locale}.json`)).people.anonymousName as string;
      expect(value, locale).toMatch(/^\S.* \{token\}$/);
      expect(value, `${locale} is not English copied over`).not.toBe(english);
    }
    for (const locale of ["lt", "en", "ru", "pl", "de", "nl", "sv", "da"]) {
      const consent = JSON.parse(read(`messages/${locale}.json`)).privacyConsent.preview.anonymousValue as string;
      expect(consent, locale).toBe(JSON.parse(read(`messages/${locale}.json`)).people.anonymousName);
    }
  });

  it("the relationship check uses only relationship-scoped reads, never discoverability", () => {
    expect(helper).toContain('rpc("caller_manages_worker"');
    expect(helper).toContain('.from("engagement_contexts")');
    expect(helper).toContain('.from("project_worker_assignments")');
    expect(helper).toContain('.from("company_workers")');
    // composite key table: selecting a non-existent `id` would make every roster read an error
    expect(helper).toMatch(/\.from\("company_workers"\)\s*\.select\("worker_id"\)/);
  });

  it("an engagement counts only when its relationship type grants worker visibility", () => {
    // student / intern enrolment must not disclose the name (20260827210000 least privilege).
    expect(helper).toContain('relationship_types!inner(grants_worker_visibility)');
    expect(helper).toContain('.eq("relationship_types.grants_worker_visibility", true)');
    expect(helper).not.toMatch(/worker_profile_discoverable|can_view_worker|profile_discoverability/);
  });

  it("prefers the ONE database predicate, with the relationship reads as the pre-apply fallback", () => {
    expect(helper).toContain('rpc("caller_has_worker_relation_v1"');
    expect(helper.indexOf('rpc("caller_has_worker_relation_v1"')).toBeLessThan(helper.indexOf('rpc("caller_manages_worker"'));
  });

  it("fails closed: any error means no relationship", () => {
    expect(helper).toMatch(/catch \{\s*return false;\s*\}/);
    expect(helper).toMatch(/return false;\s*\}\s*$/);
  });
});
