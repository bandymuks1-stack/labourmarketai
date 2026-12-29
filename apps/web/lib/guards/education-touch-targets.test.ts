import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * FN-11.2 — student and education-institution usability (static audit S1–S13,
 * L3–L4 in #3265, build 7caa9409). Geometry needs a browser; this guard pins
 * the source-level shape of each fix so it cannot quietly regress. Runtime
 * proof stays with the student/institution production walk.
 */
const web = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(resolve(web, rel), "utf8");

const JOIN_FORMS = read("components/app/learner-cohort-join-forms.tsx");
const JOIN_SECTION = read("components/app/learner-cohort-join-section.tsx");
const COMPASS = read("components/app/learning-compass-section.tsx");
const PROGRAM_FORMS = read("components/app/institution-program-forms.tsx");
const PROGRAMS = read("components/app/institution-programs-section.tsx");
const RECOGNITION = read("components/app/institution-recognition-form.tsx");
const REVIEW = read("components/app/learning-review-section.tsx");
const LEARNERS = read("components/app/institution-learners-section.tsx");
const EDUCATION = read("components/app/worker-education-section.tsx");
const INBOX_ENTRY = read("components/app/journal-inbox-entry.tsx");

/** The opening tag of the element carrying this data-testid. */
function tagWith(src: string, testId: string): string {
  const at = src.indexOf(`data-testid="${testId}"`);
  const atTemplate = src.indexOf(`data-testid={\`${testId}`);
  const i = at >= 0 ? at : atTemplate;
  expect(i, `${testId} not found`).toBeGreaterThanOrEqual(0);
  const start = src.lastIndexOf("<", i);
  return src.slice(start, src.indexOf(">", i) + 1);
}

describe("FN-11.2 student taps (S1–S4)", () => {
  it("S1: the join form's field and button classes carry min-h-11", () => {
    expect(JOIN_FORMS).toMatch(/const inputCls =[\s\S]*?"[^"]*\bmin-h-11\b[^"]*";/);
    expect(JOIN_FORMS).toMatch(/const btnCls =[\s\S]*?"[^"]*\bmin-h-11\b[^"]*";/);
    const fields = JOIN_FORMS.match(/<(input|select|textarea)\b[^>]*>/g) ?? [];
    for (const f of fields.filter((f) => !/type="hidden"/.test(f))) expect(f, f).toMatch(/className=\{inputCls\}/);
  });
  it("S2: withdraw is a 44 px control", () => {
    expect(tagWith(JOIN_FORMS, "cohort-join-withdraw-")).toMatch(/\bmin-h-11\b/);
  });
  it("S3: the find-groups summary is 44 px", () => {
    expect(JOIN_SECTION).toMatch(/<summary className="[^"]*\bmin-h-11\b[^"]*\bcontent-center\b[^"]*">\{t\("find"/);
  });
  it("S4: every compass link is 44 px", () => {
    const links = COMPASS.match(/<Link\b[\s\S]*?>/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(6);
    for (const l of links) expect(l, l).toMatch(/\bmin-h-11\b/);
  });
});

describe("FN-11.2 institution taps (S5–S7, S13)", () => {
  it("S5: remove-member is named after the member, 44x44 and confirmed inline", () => {
    const fn = PROGRAM_FORMS.slice(PROGRAM_FORMS.indexOf("export function RemoveMemberButton"));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body).toMatch(/<InlineConfirm\b/);
    expect(body).toMatch(/ariaLabel=\{removeName\}/);
    expect(body).toMatch(/\bmin-h-11\b[^"]*\bmin-w-11\b/);
    expect(body).toMatch(/\btouch\b/);
    expect(PROGRAMS).toMatch(/removeName=\{t\("form\.removeMember", \{ name: m\.label \}\)\}/);
  });
  it("S6: edit summary, join toggle, decline and cancel are 44 px", () => {
    expect(PROGRAM_FORMS).toMatch(/<summary className="[^"]*\bmin-h-11\b[^"]*">\{labels\.editProgram\}/);
    expect(tagWith(PROGRAM_FORMS, "cohort-join-toggle-submit-")).toMatch(/\bmin-h-11\b/);
    expect(tagWith(PROGRAM_FORMS, "cohort-join-decline-")).toMatch(/\bmin-h-11\b/);
    const cancel = PROGRAM_FORMS.slice(PROGRAM_FORMS.indexOf('key="accept-cancel"'));
    expect(cancel.slice(0, cancel.indexOf(">\n"))).toMatch(/\bmin-h-11\b/);
  });
  it("S7: evidence checkboxes sit in a 44 px label at 20 px", () => {
    const option = RECOGNITION.slice(RECOGNITION.lastIndexOf("<label", RECOGNITION.indexOf("recognition-evidence-option")));
    expect(option).toMatch(/^<label className="[^"]*\bmin-h-11\b[^"]*\bitems-center\b/);
    expect(tagWith(RECOGNITION, "recognition-evidence-option")).toMatch(/\bsize-5\b/);
  });
  it("S13: the CSV export link is 44 px", () => {
    expect(tagWith(PROGRAMS, "institution-report-export")).toMatch(/\bmin-h-11\b/);
  });
});

describe("FN-11.2 reading, paths and structure (S8–S12)", () => {
  it("S8: review context links are 44 px and land on the entry", () => {
    expect(REVIEW).toMatch(/journalRecordHref\(item\.journalEntryId\)/);
    expect(REVIEW).toMatch(/workspaceHref\(`\/dashboard\/inbox\?learningReview=\$\{item\.id\}#inbox-entry-\$\{item\.journalEntryId\}`, item\.organizationId\)/);
    expect(INBOX_ENTRY).toMatch(/<li id=\{`inbox-entry-\$\{entry\.id\}`\}/);
    expect(tagWith(REVIEW, "learning-own-context-link")).toMatch(/\bmin-h-11\b/);
    expect(tagWith(REVIEW, "learning-review-context-link")).toMatch(/\bmin-h-11\b/);
  });
  it("S9: main reading text is text-sm, not text-xs", () => {
    for (const [src, id] of [
      [JOIN_SECTION, "learner-cohort-join-declared"],
      [JOIN_SECTION, "learner-cohort-join-unavailable"],
      [PROGRAMS, "institution-programs-unavailable"],
      [PROGRAMS, "institution-programs-empty"],
      [PROGRAMS, "institution-programs-pending-not-for-role"],
      [PROGRAMS, "institution-programs-no-pending"],
      [LEARNERS, "institution-learners-unavailable"],
      [LEARNERS, "institution-learner-outcomes-suppressed"],
      [LEARNERS, "institution-learners-empty"],
    ] as const) {
      const tag = tagWith(src, id);
      expect(tag, id).toMatch(/\btext-sm\b/);
      expect(tag, id).not.toMatch(/\btext-xs\b/);
    }
    expect(RECOGNITION).toMatch(/<p className="text-sm leading-relaxed text-text-secondary">\{labels\.hint\}/);
  });
  it("S10: empty states offer the next step instead of ending the path", () => {
    expect(JOIN_SECTION).toMatch(/data-testid="learner-cohort-join-empty-internships"/);
    expect(JOIN_SECTION).toMatch(/href="\/dashboard\/opportunities\?opportunityType=internship"/);
    expect(RECOGNITION).toMatch(/data-testid="recognition-evidence-review-link"/);
    expect(REVIEW).toMatch(/data-testid="learning-empty-action"/);
  });
  it("S11: the learning page's sections are h2 under the h1, and the policy panel needs manager authority", () => {
    expect(REVIEW).not.toMatch(/<h3\b/);
    // Behaviour (manager with no policy rows sees Off + inbox; others don't)
    // is rendered in lib/learning/learning-review-section-render.test.ts.
    expect(REVIEW).toMatch(/\{isManager && \(\s*<section[^>]*data-testid="learning-policy-panel"/);
  });
  it("S12: each education row's actions are named after it; remove is confirmed inline", () => {
    expect(EDUCATION).toMatch(/aria-label=\{t\("editNamed", \{ name: entry\.institutionName \}\)\}/);
    expect(EDUCATION).toMatch(/<InlineConfirm\b[\s\S]*?ariaLabel=\{t\("removeNamed"[\s\S]*?testId=\{`worker-education-remove-\$\{entry\.id\}`\}/);
  });
});

describe("FN-11.2 long labels (L3–L4)", () => {
  it("L3: the learner status chip is not uppercase-tracked", () => {
    const status = LEARNERS.slice(LEARNERS.lastIndexOf("<span", LEARNERS.indexOf('"statusAccepted"')));
    expect(status.slice(0, status.indexOf(">"))).not.toMatch(/\buppercase\b/);
  });
  it("L4: the 'becoming' heading is not uppercase", () => {
    expect(COMPASS).toMatch(/<h3 className="(?![^"]*\buppercase\b)[^"]*">\{t\("becoming"\)\}<\/h3>/);
  });
});

describe("FN-11.2 strings exist in every catalog that carries the namespace", () => {
  const LOCALES = ["en", "lt", "nl", "de", "pl", "ru", "sv", "uk", "da"] as const;
  for (const loc of LOCALES) {
    it(loc, () => {
      const m = JSON.parse(read(`messages/${loc}.json`));
      const edu = m.cvSections.education;
      const form = m.roleDashboards.company.programs.form;
      for (const v of [edu.editNamed, edu.removeNamed, edu.removeQuestion, form.removeMember, form.removeMemberQuestion]) {
        expect(typeof v).toBe("string");
        expect(v).toContain("{name}");
        expect(v).not.toMatch(/^\[EN\]/);
      }
    });
  }
});
