import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Design QA 2026-12-20 (A1): on /for-workers and /for-companies the chosen
 * lifecycle stage sat in a tall frame — its name top-left, the sign-up button
 * bottom-right, nothing between them — and read as broken. With nothing
 * recorded the name and the action now share one line. The public panel
 * still prints no explaining sentence: that rule (owner decisions 2026-11-24,
 * #3814) is pinned by work-lifecycle-compact-record.test.ts and is not
 * changed here. A recorded chain keeps its layout and its sentence.
 */
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) =>
    createElement("a", { href: String(href), ...rest }, children as ReactNode),
}));

const { WorkLifecycleGraph } = await import("@/components/marketing/work-lifecycle-graph");

const base = [
  { key: "person", icon: "person", label: "You", detail: "One identity that is yours.", href: "/dashboard/profile" },
  { key: "team", icon: "team", label: "Team", detail: "You join a real team.", href: "/dashboard/network" },
] as const;

function render(withFacts: boolean): string {
  const stages = base.map((s) => ({
    ...s,
    guestHref: `/auth/signup?next=${encodeURIComponent(s.href)}`,
    ...(withFacts ? { fact: `${s.label} fact` } : {}),
  }));
  return renderToStaticMarkup(
    createElement(WorkLifecycleGraph, {
      title: "What happens to your work",
      openLabel: "Open",
      accountLabel: "Sign up",
      listLabel: "Steps",
      pendingLabel: "Not yet",
      stages,
      testId: "wl",
    }),
  );
}

const recordRows = (html: string) =>
  html.split('data-testid="wl-record"')[1]?.match(/<li [^>]*>/g) ?? [];

describe("public work lifecycle panel", () => {
  it("without facts: one row, name and sign-up on one line, no sentence", () => {
    const html = render(false);
    const rows = recordRows(html);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/class="[^"]*\bflex\b[^"]*\bjustify-between\b/);
    // The panel autoplays: below sm the row stacks for every stage and never
    // wraps per stage, so its height does not jump between stages.
    expect(rows[0]).toMatch(/\bflex-col\b/);
    expect(rows[0]).not.toMatch(/(^|[\s"])flex-wrap\b/);
    // The action wrapper is a plain block (not a flex column), so the empty
    // placeholder span pinned by work-lifecycle-compact-record adds no gap.
    expect(html).toMatch(/<div class="shrink-0 pl-7 sm:pl-0"><span><\/span>/);
    expect(html).toContain("Sign up →");
    expect(html).toContain('href="/auth/signup?next=%2Fdashboard%2Fprofile"');
    expect(html).not.toContain("One identity that is yours.");
  });

  it("with facts: every stage is listed and the chosen one is explained", () => {
    const html = render(true);
    const rows = recordRows(html);
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toMatch(/\bjustify-between\b/);
    expect(html).toContain("One identity that is yours.");
  });
});
