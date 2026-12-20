import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WORK MILESTONES LIVE INSIDE THE ACHIEVEMENTS BLOCK (FN-2.8).
 *
 * Achievements were only what a person typed in. The facts their recorded
 * work itself states (first recorded work, first confirmed work, a finished
 * project, a competence seen in work, confirmed hours) are now read from the
 * ONE professional history and printed in the SAME block, on the same three
 * surfaces that already show the person's achievements or record:
 *
 *   · the profile's achievements section (`?tab=background`),
 *   · the Living CV's achievements section (`/cv`, projects block),
 *   · an organization's page of a member, from what that viewer may see,
 *     narrowed to the organization the viewer stands in.
 *
 * This guard pins the structure: one derivation, no second page, no new
 * table or write, no client message bundle on `/cv`, the access rule and the
 * organization scope on the organization's page, and the print form of the
 * Living CV.
 */

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const DERIVATION = read("lib/journal/work-milestones.ts");
const ROWS = read("lib/journal/work-milestone-rows.ts");
const FINISHED = read("lib/journal/work-milestones-read.ts");
const BLOCK = read("components/app/work-milestones.tsx");
const SECTION = read("components/app/worker-achievements-section.tsx");
const PROFILE = read("app/[locale]/dashboard/profile/page.tsx");
const CV = read("app/[locale]/cv/page.tsx");
const PERSON = read("app/[locale]/dashboard/people/[workerId]/page.tsx");
const VERIFIED_CV = read("lib/cv-export/verified-cv.ts");

const LOCALES = ["lt", "en", "pl", "de", "ru", "uk", "nl", "sv", "da"] as const;

describe("one derivation over the one history", () => {
  it("is pure: it reads nothing and imports no data client", () => {
    for (const source of [DERIVATION, ROWS]) {
      expect(source).not.toMatch(/server-only|supabase|createClient|\.from\(|fetch\(/);
      expect(source).not.toContain("use server");
    }
    expect(DERIVATION).toContain('from "@/lib/journal/professional-experience"');
    expect(DERIVATION).toContain("experience.ledger.byState.confirmed");
  });

  it("every surface derives through it, none computes a milestone of its own", () => {
    expect(PROFILE).toContain("workMilestonesOf(workIntelligence, experienceRelationships, finishedProjectsRes)");
    expect(VERIFIED_CV).toContain("workMilestones: deriveWorkMilestones({");
    expect(PERSON).toContain("workMilestonesOf(organizationScope.wi, organizationScope.relationships)");
    for (const page of [PROFILE, CV, PERSON]) expect(page).toContain("buildWorkMilestonesView(");
  });

  it("the CV model builds them for the person's own screen only: no other consumer pays for the read or carries the field", () => {
    expect(VERIFIED_CV).toContain('const withWorkMilestones = presentation === "own-screen";');
    expect(VERIFIED_CV).toContain("withWorkMilestones ? readFinishedProjects(supabase, workIntelligence).catch(() => null) : null,");
    expect(VERIFIED_CV).toMatch(/\.\.\.\(withWorkMilestones\s*\?\s*\{\s*workMilestones: deriveWorkMilestones\(\{/);
    expect(VERIFIED_CV.match(/readFinishedProjects\(/g) ?? []).toHaveLength(1);
    expect(CV).toContain('buildVerifiedCv({ includeSkillSamples: true }, "own-screen")');
  });

  it("a date is never taken from a project's planned end", () => {
    for (const source of [DERIVATION, ROWS, FINISHED]) expect(source).not.toMatch(/end_date|endDate/);
  });

  it("the one extra read is finished projects: a select of ids the work model already names, never a write", () => {
    expect(FINISHED.match(/\.from\("/g) ?? []).toHaveLength(1);
    expect(FINISHED).toContain('.from("projects")');
    // The status of EVERY project asked: a project that is not returned is
    // not visible to this reader, and is unknown rather than "not finished".
    expect(FINISHED).toContain('.select("id, title, status")');
    expect(FINISHED).not.toContain('.eq("status"');
    expect(FINISHED).toContain('.in("id", chunk)');
    expect(FINISHED).toContain("finishedProjectsOf(");
    expect(FINISHED).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });
});

describe("the profile", () => {
  it("prints the milestones inside the achievements section, beside the self-declared rows", () => {
    expect(PROFILE).toMatch(/<WorkerAchievementsSection[\s\S]{0,400}workMilestones=\{/);
    expect(SECTION).toContain('data-testid="worker-achievements-from-work"');
    // The self-declared rows keep their own label and their own note.
    expect(SECTION).toContain('t("declaredBadge")');
    expect(SECTION).toContain('data-testid="worker-achievements-self-stated"');
    expect(SECTION.indexOf('data-testid="worker-achievements-self-stated"')).toBeLessThan(
      SECTION.indexOf('data-testid="worker-achievements-from-work"'),
    );
  });

  it("adds no serial stage: its one read rides in the existing batch, on the background tab only", () => {
    expect(PROFILE).toMatch(/reads\.time\("finishedProjects", tab === "background"\s*\?\s*readOwnFinishedProjects\(\)/);
    expect(PROFILE).not.toMatch(/await readOwnFinishedProjects\(/);
    expect(PROFILE).toMatch(/getTranslations\("cvSections\.workMilestones"\),\n\s*\]\);/);
  });

  it("an unread work history is said, not drawn as an empty list", () => {
    expect(PROFILE).toContain('tMilestones("unreadable")');
    expect(PROFILE).toContain("workMilestonesHaveContent(workMilestonesView)");
  });

  it("lists each organization's first work: this tab shows no organizations with their dates", () => {
    expect(PROFILE).toMatch(/hrefFor: ownWorkMilestoneHref,[\s\S]{0,120}organizations: true,/);
  });
});

describe("the Living CV", () => {
  const start = CV.indexOf('id="cv-achievements"');
  const section = CV.slice(start, CV.indexOf("</section>", start));

  it("prints the milestones in its achievements section, from the verified CV model", () => {
    expect(start).toBeGreaterThan(0);
    expect(section).toContain('<WorkMilestones view={workMilestonesView} testId="cv-work-milestones" printAll />');
    expect(CV).toContain("cv.workMilestones");
    expect(CV).toContain("{visibility.achievements || hasWorkMilestones ? (");
  });

  it("a note about an unread part alone opens no section", () => {
    expect(CV).toContain("const hasWorkMilestones = workMilestonesHaveFacts(workMilestonesView);");
  });

  it("does not restate each organization's first work: its experience block shows them", () => {
    expect(CV).toMatch(/hrefFor: ownWorkMilestoneHref,[\s\S]{0,160}organizations: false,/);
  });

  it("on paper the whole list prints unfolded, and the switch, the folds and the notes do not", () => {
    expect(BLOCK).toContain('className="hidden print:flex print:flex-col print:gap-2"');
    expect(BLOCK).toContain('rowsOf("all")');
    expect(BLOCK).toContain('competencesOf("all")');
    expect(BLOCK).toMatch(/role="group" aria-label=\{labels\.periodLabel\} className="[^"]*print:hidden/);
    for (const fold of BLOCK.split("<details").slice(1)) expect(fold.slice(0, fold.indexOf(">"))).toContain("print:hidden");
    // The unread-history sentence sits in a wrapper that is itself off paper.
    expect(BLOCK).toMatch(/className="flex flex-col gap-2 print:hidden" data-testid=\{testId\} data-reading="unknown"/);
    const known = BLOCK.slice(BLOCK.indexOf('data-reading="known"'));
    for (const note of known.split("<p ").slice(1)) {
      const tag = note.slice(0, note.indexOf(">"));
      if (tag.includes('role="status"')) expect(tag).toContain("print:hidden");
    }
  });

  it("the profile and the Living CV open a record through one address helper", () => {
    expect(ROWS).toContain("export function ownWorkMilestoneHref(");
    for (const page of [PROFILE, CV]) {
      expect(page).toContain("hrefFor: ownWorkMilestoneHref,");
      expect(page).not.toMatch(/function ownMilestoneHref|function ownWorkMilestoneHref/);
    }
  });

  it("a self-declared achievement is labelled declared next to them", () => {
    expect(section).toContain('a.confirmedByManager ? t("confirmedByManager") : tAchievements("declaredBadge")');
    expect(section).toContain('data-standing={a.confirmedByManager ? "confirmed" : "declared"}');
  });

  it("the block needs no client message bundle: every text arrives resolved", () => {
    expect(BLOCK).toMatch(/^"use client";/);
    expect(BLOCK).not.toMatch(/useTranslations|useFormatter|useLocale|next-intl/);
  });
});

describe("an organization's page of a member", () => {
  it("derives only from the reading the access rule already let through", () => {
    expect(PERSON).toMatch(
      /const visibleExperience =\s*cardAccess === "record" && orgWorkIntelligence && visibleRelationships\s*\? deriveProfessionalExperience\(\{ wi: orgWorkIntelligence, relationships: \[\.\.\.visibleRelationships\] \}\)\s*: null;/,
    );
    expect(PERSON).toMatch(/const organizationScope =\s*visibleExperience && orgWorkIntelligence && visibleRelationships && /);
    expect(PERSON).toMatch(/const visibleMilestones = organizationScope\s*\?/);
    expect(PERSON).toContain('view: "organization"');
  });

  it("narrows the reading to the organization the viewer stands in before deriving", () => {
    // A viewer who manages several organizations reads the person's work in
    // all of them; "in your organization" must be one organization's alone.
    expect(PERSON).toContain("getWorkspaceContext().then((w) => w.activeWorkspaceId)");
    expect(PERSON).toContain("activeWorkspaceId !== PERSONAL_WORKSPACE_ID");
    expect(PERSON).toContain("scopeWorkModelToOrganization(orgWorkIntelligence, visibleRelationships, activeWorkspaceId)");
    // No unscoped derivation is left beside it.
    expect(PERSON).not.toMatch(/deriveWorkMilestones\(|workMilestonesOf\(orgWorkIntelligence/);
    const scope = DERIVATION.slice(DERIVATION.indexOf("export function scopeWorkModelToOrganization"));
    expect(scope).toContain("l.engagementContextId !== null && contexts.has(l.engagementContextId)");
    expect(scope).toContain("skills: [],");
  });

  it("reads nothing for it and prints it inside the existing work section", () => {
    expect(PERSON).not.toContain("readFinishedProjects");
    expect(PERSON).not.toContain("readOwnFinishedProjects");
    const work = PERSON.slice(PERSON.indexOf('id="person-work"'));
    expect(work.slice(0, work.indexOf("</section>"))).toContain('<WorkMilestones view={workMilestonesView} testId="person-work-milestones" />');
  });

  it("the organization view names no other organization, project or competence", () => {
    const kinds = ROWS.slice(ROWS.indexOf("const ORGANIZATION_VIEW_KINDS"), ROWS.indexOf("const COMPETENCE_KINDS"));
    expect(kinds).toContain('"first_recorded_work"');
    expect(kinds).toContain('"first_confirmed_work"');
    expect(kinds).toContain('"confirmed_hours_reached"');
    expect(kinds).not.toMatch(/organization_first_work|project_finished|skill_/);
  });
});

describe("the block on a phone, a keyboard and a screen reader", () => {
  it("every control is a 44 px target with a pressed state, and a row with a record is itself the link", () => {
    expect(BLOCK).toContain('role="group"');
    expect(BLOCK).toContain("aria-label={labels.periodLabel}");
    expect(BLOCK).toContain("aria-pressed={period === p}");
    expect(BLOCK).toContain("<Link href={href} className={LINK_CLASS}");
    expect(BLOCK).toMatch(/const LINK_CLASS = `\$\{ROW_CLASS\} min-h-11 /);
    expect((BLOCK.match(/min-h-11/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(BLOCK).toContain("<time dateTime={row.dateTime}>");
  });

  it("long names wrap and motion respects the reader's setting", () => {
    expect(BLOCK).toContain("[overflow-wrap:anywhere]");
    expect(BLOCK).toContain("motion-reduce:transition-none");
    expect(BLOCK).not.toMatch(/animate-|duration-\d/);
  });

  it("competences fold under one disclosure, and a step of confirmed work is a plain fact", () => {
    expect(BLOCK).toContain("data-testid={`${testId}-competences`}");
    expect(BLOCK).not.toMatch(/<progress|role="progressbar"|aria-valuenow/);
  });
});

describe("no explanatory text (owner rule 2026-12-20)", () => {
  it("the switch offers only periods that list something new, so no period needs an empty-period sentence", () => {
    expect(BLOCK).toContain("periodsOffered.length > 1 ?");
    expect(BLOCK).toContain("periodsOffered.map((p) =>");
    expect(BLOCK).not.toMatch(/nonePeriod|undatedCount|labels\.open/);
    expect(ROWS).not.toMatch(/t\("(nonePeriod|undatedCount|open|confirmedTotal)"/);
  });

  it("the confirmed-hours step repeats no total: the figure is the hours ledger's own", () => {
    expect(ROWS).toContain('if (m.kind === "confirmed_hours_reached") return null;');
  });

  it("one set of confirmed-hours steps, exported for every reader", () => {
    expect(DERIVATION).toMatch(/export const CONFIRMED_HOURS_MARKS: readonly number\[\] = \[/);
    expect(DERIVATION.match(/CONFIRMED_HOURS_MARKS\b[^=\n]*=\s*\[/g) ?? []).toHaveLength(1);
  });
});

describe("words", () => {
  const namespaceOf = (locale: string) =>
    (JSON.parse(read(`messages/${locale}.json`)) as { cvSections: { workMilestones: unknown } }).cvSections.workMilestones;
  const leaves = (node: unknown, path = ""): [string, string][] =>
    typeof node === "string"
      ? [[path, node]]
      : Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));

  it("every locale of the achievements block carries the same keys", () => {
    const master = leaves(namespaceOf("lt")).map(([k]) => k).sort();
    expect(master.length).toBeGreaterThan(25);
    for (const locale of LOCALES) {
      expect(leaves(namespaceOf(locale)).map(([k]) => k).sort(), locale).toEqual(master);
    }
  });

  it("every key the row builder and the pages ask for exists", () => {
    const keys = new Set(leaves(namespaceOf("lt")).map(([k]) => k));
    const asked = [...ROWS.matchAll(/\bt\("([A-Za-z0-9_.]+)"/g)].map((m) => m[1]);
    expect(asked.length).toBeGreaterThan(20);
    for (const key of [...asked, "state.recorded", "state.organization_reported", "state.confirmed", "unreadable", "title"]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  it("no percentage, grade or comparison in any language", () => {
    for (const locale of LOCALES) {
      for (const [path, value] of leaves(namespaceOf(locale))) {
        expect(value, `${locale}:${path}`).not.toContain("%");
      }
    }
    for (const [path, value] of leaves(namespaceOf("en"))) {
      expect(value, path).not.toMatch(/\b(level|tier|badge|points?|streak|rank|score|top|best|league|trophy|medal|leader\w*)\b/i);
    }
    for (const [path, value] of leaves(namespaceOf("lt"))) {
      expect(value, path).not.toMatch(/lyg(is|io|į)|ženklel|tašk|reiting|geriaus|lyderi|čempion|rekord/i);
    }
  });
});
