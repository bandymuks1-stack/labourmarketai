import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));

import { CV_EDITORS } from "@/components/app/cv/cv-editor-links";
import { CvProjectCards, CvSkillOverview, CvTimeline, type CvSkillOverviewRow } from "@/components/app/cv/cv-overview-analytics";
import { WORK_EXPERIENCE_ID } from "@/lib/worker/editor-anchor";
import { PremiumLivingCv } from "@/components/app/cv/premium-living-cv";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");
const CV = read("app/[locale]/cv/page.tsx");
const EDITORS = [
  read("app/[locale]/dashboard/profile/page.tsx"),
  read("components/app/worker-education-section.tsx"),
  read("components/app/worker-achievements-section.tsx"),
  read("components/app/capability-profile-section.tsx").replace("id={WORK_EXPERIENCE_ID}", `id="${WORK_EXPERIENCE_ID}"`),
].join("\n");

/** On their own CV a person changes a fact where they read it (owner order 2026-12-22). */
describe("Living CV facts open", () => {
  it("every editor address lands on a section that exists", () => {
    for (const href of Object.values(CV_EDITORS)) {
      const anchor = href.split("#")[1];
      if (anchor) expect(EDITORS, href).toContain(`id="${anchor}"`);
    }
  });

  it("each block's rows open their own editor", () => {
    for (const editor of ["education", "languages", "achievements", "documents", "history", "summary", "workFacts"])
      expect(CV, editor).toContain(`CV_EDITORS.${editor}`);
  });

  it("a skill with records opens those records, and one without opens the skills editor", () => {
    expect(CV).toMatch(/slug !== null && facts && facts\.entries > 0\s*\? `\/dashboard\/journal\?skill=\$\{encodeURIComponent\(slug\)\}#journal-entries`\s*: CV_EDITORS\.skills/);
  });

  it("a project opens only when its page serves this person", () => {
    expect(CV).toContain("openableProjects.has(p.projectId) ? `/${locale}/dashboard/projects/${p.projectId}` : null");
    const card = (href: string | null) =>
      renderToStaticMarkup(
        createElement(CvProjectCards, {
          title: "Projects",
          action: null,
          projects: [{ key: "a", title: "Project A", detail: "", confirmation: null, hours: null, href }],
        }),
      );
    expect(card("/en/dashboard/projects/a")).toMatch(/<a href="\/en\/dashboard\/projects\/a"[^>]*>Project A<\/a>/);
    expect(card(null)).not.toContain("<a ");
  });

  it("the hero's photo, profession, summary and languages open their editors", () => {
    const html = renderToStaticMarkup(
      createElement(PremiumLivingCv, {
        name: "Worker 1",
        eyebrow: "Roofer",
        summary: "Ten roofs",
        facts: [],
        languages: ["LT"],
        editors: { photo: "/p", profession: "/f", summary: "/s", languages: "/l" },
      }),
    );
    expect(html).toMatch(/<a href="\/p" aria-label="Worker 1"/);
    expect(html).toMatch(/<a href="\/f"[^>]*>Roofer<\/a>/);
    expect(html).toMatch(/<a href="\/s"[^>]*>Ten roofs<\/a>/);
    expect(html).toMatch(/<a href="\/l"[^>]*>LT<\/a>/);
  });

  it("the work behind a skill and a stop on the timeline open their records", () => {
    const row: CvSkillOverviewRow = {
      key: "roofing", name: "Roofing", tier: "Recorded", level: "recorded", activity: null, context: null,
      attributedHours: null, involvementHours: null, confirmation: null, detail: null, share: null, shareLabel: null,
      connections: [{ key: "entry:1", label: "Laid tiles", detail: "Laid tiles", href: "/en/dashboard/journal?entry=1" }],
    };
    expect(renderToStaticMarkup(createElement(CvSkillOverview, { title: "Skills", basis: null, rows: [row], action: null })))
      .toMatch(/<a href="\/en\/dashboard\/journal\?entry=1"[^>]*>Laid tiles<\/a>/);
    expect(
      renderToStaticMarkup(
        createElement(CvTimeline, {
          title: "Journey",
          action: null,
          stops: [{ key: "s", title: "Org 1", subtitle: null, meta: null, level: "recorded", levelLabel: "Recorded", href: "?tab=experience#cv-work-history" }],
        }),
      ),
    ).toMatch(/<a href="\?tab=experience#cv-work-history"[^>]*>Org 1<\/a>/);
  });
});
