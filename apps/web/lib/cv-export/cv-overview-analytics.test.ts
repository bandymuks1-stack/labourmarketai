import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CvEvidenceMix, CvProjectCards, CvSkillOverview, CvTimeline, type CvEvidenceSlice, type CvSkillOverviewRow } from "@/components/app/cv/cv-overview-analytics";
import { deriveHoursLedger, type LedgerLine } from "@/lib/journal/hours-ledger";

vi.mock("@/lib/i18n/navigation", async () => {
  const { createElement: h } = await import("react");
  return { Link: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => h("a", props as never) };
});

const line = (patch: Partial<LedgerLine> & Pick<LedgerLine, "key" | "hours">): LedgerLine => ({
  source: "organization_period", counted: true, from: "2025-01-01", to: "2025-01-10", confirmedHours: 0, ...patch,
});
const mix = (total: number, slices: readonly CvEvidenceSlice[]) => renderToStaticMarkup(createElement(CvEvidenceMix, {
  title: "Hours", total, totalValue: `${total} h`, totalLabel: "Professional experience in total", locale: "en", slices, scope: ["Included records"], action: null,
}));
const slice = (key: CvEvidenceSlice["key"], hours: number): CvEvidenceSlice => ({ key, hours, label: key, value: `${hours} h` });
const skillOverview = (rows: readonly CvSkillOverviewRow[]) => renderToStaticMarkup(createElement(CvSkillOverview, {
  title: "Skills", basis: "Showing 6 of 7 skills.", attributedLabel: "Attributed",
  activityLabel: "Entry excerpt", locale: "en", action: null, rows,
}));

describe("Living CV overview: evidence, never a person rating", () => {
  it("shows the composition at once, as the owner's final standard draws it (2026-11-26); it can still be folded", () => {
    const html = mix(100, [slice("actual", 70), slice("confirmed", 30)]);
    expect(html).toContain("<details");
    expect(html).toContain("<details open");
    expect(html).toContain("<summary");
    expect(html).toContain('<div class="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border-subtle pb-2 text-meta" data-testid="cv-evidence-total"><span class="text-text-muted">Professional experience in total</span><span class="font-semibold tabular-nums text-text-secondary">100 h</span></div>');
    expect(html.indexOf("100 h")).toBeLessThan(html.indexOf('data-testid="cv-evidence-chart"'));
  });

  it("shows compact labelled bars using the same composition denominator as the legend", () => {
    const html = mix(100, [slice("actual", 25), slice("reported", 75)]);
    expect(html).toContain('data-evidence-state="actual"');
    expect(html).toContain('data-evidence-state="reported"');
    expect(html.match(/data-testid="cv-evidence-share"/g)).toHaveLength(2);
    expect(html.match(/style="width:25%"/g)).toHaveLength(1);
    expect(html.match(/style="width:75%"/g)).toHaveLength(1);
    expect(html).toContain("25%");
    expect(html).toContain("75%");
  });

  it("uses the capacity-adjusted ledger and counts confirmed hours only once", () => {
    const ledger = deriveHoursLedger({ lines: [
      line({ key: "journal", source: "journal", hours: 80, confirmedHours: 40 }),
      line({ key: "period", hours: 150 }),
    ] });
    expect(ledger.total).toBe(160);
    const html = mix(ledger.total, Object.entries(ledger.byState).map(([key, hours]) => slice(key as CvEvidenceSlice["key"], hours)));
    expect(html).toContain('data-evidence-state="confirmed"');
    expect(html).toContain('stroke-dasharray="25 75"');
    expect(html).toContain('data-evidence-state="reported"');
    expect(html).toContain('stroke-dasharray="50 50"');
    expect(html).not.toContain("150 h");
  });

  it("uses the same denominator for arcs and percentages when state rounding differs", () => {
    const html = mix(1, [slice("actual", 0.51), slice("confirmed", 0.51)]);
    expect(html.match(/stroke-dasharray="50 50"/g)).toHaveLength(2);
    expect(html.match(/>50%<\/span>/g)).toHaveLength(2);
    expect(html).not.toContain("51%");
  });

  it.each([
    [0, [slice("actual", 0)]],
    [100, [slice("actual", 70), slice("confirmed", 40)]],
    [100, [slice("actual", 100), slice("reported", -1)]],
    [100, [slice("actual", 100), slice("estimated", Number.NaN)]],
  ])("does not draw an unavailable, invalid or overlapping composition (%s)", (total, slices) => {
    expect(mix(total as number, slices as CvEvidenceSlice[])).toBe("");
  });

  const row = (patch: Partial<CvSkillOverviewRow> & Pick<CvSkillOverviewRow, "key" | "name">): CvSkillOverviewRow => ({
    tier: "Recorded", activity: null, context: null, attributedHours: null, involvementHours: null, confirmation: null,
    detail: null, share: null, shareLabel: null, level: "recorded", connections: [], ...patch,
  });

  it("a skill with only shared time states it at once, without a bar or a share", () => {
    const html = skillOverview([row({
      key: "welding", name: "Welding", activity: "Fitted steel pipe supports",
      involvementHours: "8 h together with other work", detail: "4 work entries",
    })]);
    expect(html).toContain('data-node-id="skill:welding"');
    expect(html).toContain('data-level="recorded"');
    expect(html).not.toContain("cv-overview-skill-share");
    expect(html).not.toContain("0%");
    expect(html).not.toContain("<details open");
    expect(html.indexOf("Fitted steel pipe supports")).toBeGreaterThan(html.indexOf("</summary>"));
    expect(html.indexOf("8 h together with other work")).toBeLessThan(html.indexOf("</summary>"));
  });

  it("the bar is the share of attributed time, and the row opens its own work records", () => {
    const html = skillOverview([row({
      key: "masonry", name: "Masonry", attributedHours: "12 h", share: 0.24, shareLabel: "24%", level: "confirmed",
      confirmation: "5 h confirmed by a manager",
      connections: [{ key: "entry:a", label: "Built retaining…", detail: "Built retaining walls", meta: "2025" }],
    })]);
    expect(html).toContain('style="width:24%"');
    expect(html).toContain("12 h");
    expect(html).toContain('data-level="confirmed"');
    expect(html).toContain('data-node-id="connection:entry%3Aa"');
    expect(html).toContain("Built retaining walls");
    expect(html).toContain("5 h confirmed by a manager");
  });

  it("projects and stops are stated as given; an empty list draws nothing", () => {
    const projects = renderToStaticMarkup(createElement(CvProjectCards, {
      title: "Projects", action: null, projects: [{ key: "p", title: "House", detail: "Org · 2025", confirmation: null, hours: null }],
    }));
    expect(projects).toContain("House");
    expect(projects).toContain("Org · 2025");
    expect(renderToStaticMarkup(createElement(CvProjectCards, { title: "Projects", action: null, projects: [] }))).toBe("");
    const stops = renderToStaticMarkup(createElement(CvTimeline, {
      title: "Journey", action: null, stops: [{ key: "s", title: "Carpenter", subtitle: "Org", meta: "2021–2024", level: "declared", levelLabel: "declared" }],
    }));
    expect(stops).toContain("Carpenter");
    expect(stops).toContain("2021–2024 · declared");
    expect(renderToStaticMarkup(createElement(CvTimeline, { title: "Journey", action: null, stops: [] }))).toBe("");
  });

  it("uses theme tokens", () => {
    const html = mix(100, [slice("actual", 100)]);
    expect(html).toContain("bg-surface-1/70");
    expect(html).not.toContain("bg-ink-800/40");
    const skills = skillOverview([{
      key: "welding", name: "Welding", tier: "Recorded", activity: null, context: null,
      attributedHours: null, involvementHours: null, confirmation: null, detail: null, share: null, shareLabel: null,
      level: "declared", connections: [],
    }]);
    expect(skills).toContain("bg-surface-1");
    expect(skills).not.toContain("bg-ink-800/40");
    expect(skills).toContain("border-dashed");
  });
});
