import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { expect, it, vi } from "vitest";

/** Work recorded in days states its duration: the growth section counts such
 *  an entry and never says it is "without a duration". */
const tr = Object.assign((k: string, v?: Record<string, unknown>) => `${k}${v ? JSON.stringify(v) : ""}`, { has: () => true });
vi.mock("next-intl/server", () => ({ getTranslations: async () => tr, setRequestLocale: () => {} }));
vi.mock("next-intl", () => ({ useTranslations: () => tr, useLocale: () => "en" }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
}));

const { JournalWorkIntelligence } = await import("@/components/app/journal-work-intelligence");
const { deriveWorkIntelligence } = await import("./work-intelligence");
const { deriveGrowthReading } = await import("./growth-reading");

const entry = (id: string, skill: string, days: number | null) => ({
  entryId: id,
  createdAt: "2026-09-09T09:00:00Z",
  metrics:
    days === null
      ? []
      : [{ metric_slug: "quantity", value_text: null, value_numeric: days, unit_slug: "days", source: "worker_input", created_at: "2026-09-09T09:00:00Z" }],
  engagementContextId: null,
  reviewResult: "submitted" as const,
  linkedSkillIds: [skill],
});
const wi = deriveWorkIntelligence({
  todayIso: "2026-09-11",
  focus: "all",
  skills: [
    { skillId: "s1", slug: "tiling", verified: false, source: null },
    { skillId: "s2", slug: "plastering", verified: false, source: null },
  ],
  entries: [entry("e1", "s1", 2), entry("e2", "s2", null)],
} as never);

it("the section counts an entry in days, and names the one without a duration", async () => {
  const labels = {
    skillName: (s: string) => s,
    professionName: () => null,
    unitName: () => null,
    contextLabel: () => "",
    primaryProfessionSlug: null,
  };
  const stream = await renderToReadableStream(await JournalWorkIntelligence({ wi, locale: "en", labels, audience: "self" } as never));
  await stream.allReady;
  const html = (await new Response(stream).text()).replaceAll("&quot;", '"').replaceAll("<!-- -->", "");
  expect(html).toContain('tiling entriesCount{"count":1}');
  expect(html).toContain('growthBasisSkillUntimed{"skill":"plastering","entries":1}');
  expect(html).not.toContain('growthBasisSkillUntimed{"skill":"tiling"');
});

it("only the skill whose entries state nothing is suggested to add a duration", () => {
  const reasons = new Map(deriveGrowthReading(wi, { primaryProfessionSlug: null }).deepen.map((d) => [d.slug, d.reasons]));
  expect(reasons.get("plastering")).toContain("untimed");
  expect(reasons.get("tiling") ?? []).not.toContain("untimed");
});
