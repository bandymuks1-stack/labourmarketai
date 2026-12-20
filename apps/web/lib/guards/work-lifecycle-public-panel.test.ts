import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Owner rule 2026-12-20: no repeated or explaining text; the design must say
 * what happens. On /for-workers and /for-companies the chosen lifecycle stage
 * sat in a frame of its own under the rail, repeating the stage name the rail
 * already marks (e.g. "CONFIRMED"), beside a sign-up button. With nothing
 * recorded the panel is now the rail and the action alone: no record frame,
 * no repeated stage name, no sentence. A recorded chain keeps its rows and
 * its sentence.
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

describe("public work lifecycle panel", () => {
  it("without facts: the rail and one action, no record frame, no repeated name, no sentence", () => {
    const html = render(false);
    expect(html).not.toContain('data-testid="wl-record"');
    expect(html).not.toMatch(/<li [^>]*data-state=/);
    // Each stage name appears once: on its rail button.
    expect(html.match(/>You</g)).toHaveLength(1);
    expect(html.match(/>Team</g)).toHaveLength(1);
    const action = html.split('data-testid="wl-action"')[1] ?? "";
    expect(action).toContain("Sign up →");
    expect(action).toContain('href="/auth/signup?next=%2Fdashboard%2Fprofile"');
    expect(html).not.toContain("One identity that is yours.");
    expect(html).not.toContain("Not yet");
  });

  it("with facts: every stage is listed and the chosen one is explained", () => {
    const html = render(true);
    const rows = html.split('data-testid="wl-record"')[1]?.match(/<li [^>]*>/g) ?? [];
    expect(rows).toHaveLength(2);
    expect(html).toContain("One identity that is yours.");
    expect(html).not.toContain('data-testid="wl-action"');
  });
});
