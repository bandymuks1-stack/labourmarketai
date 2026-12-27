import { readFileSync } from "node:fs";
import { join } from "node:path";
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
 *
 * Review 2026-12-20: the bare "Sign up →" named no stage, and it changed by
 * itself while the rail auto-played. The action now names its stage and moves
 * only when the visitor picks one; until then it holds the first stage.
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
    // No record row repeats a stage name: "Team" is on its rail button only,
    // and "You" is on its button and in the action that acts on it.
    expect(html.match(/>Team</g)).toHaveLength(1);
    const action = html.split('data-testid="wl-action"')[1] ?? "";
    expect(action).toMatch(/Sign up<span aria-hidden="true">→<\/span><span class="sr-only">: <\/span>You<\/a>/);
    expect(action).toContain('href="/auth/signup?next=%2Fdashboard%2Fprofile"');
    expect(html).toContain('<div class="mt-6" data-testid="wl-action" aria-live="polite">');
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

describe("the public action never moves by itself", () => {
  const graph = readFileSync(join(process.cwd(), "components/marketing/work-lifecycle-graph.tsx"), "utf8");

  it("acts on the picked stage, else the first, never on the auto-played one", () => {
    expect(graph).toContain("const target = hasFacts ? current : stages[picked ?? 0];");
    // Only the visitor's own choice sets it; the auto-play timer does not.
    expect(graph.match(/setPicked\(/g)).toHaveLength(1);
    expect(graph).toMatch(/const choose = \(i: number\) => \{[^}]*setPicked\(i\);/);
  });
});
