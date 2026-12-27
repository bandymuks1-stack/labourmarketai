import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A slow translation engine must not hold the instructions page: the card is
 * readable in its original at once, and the rendering replaces the "not ready"
 * line when it arrives. The suite has no DOM, so the card runs on a minimal set
 * of hooks.
 */
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], at: 0, effects: [] as (() => void)[] }));
vi.mock("react", async (orig) => {
  const cell = (init: unknown) => {
    const i = hooks.at++;
    if (!(i in hooks.cells)) hooks.cells[i] = init;
    return i;
  };
  return {
    ...(await orig<typeof import("react")>()),
    useState: (v: unknown) => {
      const i = cell(v);
      return [hooks.cells[i], (n: unknown) => { hooks.cells[i] = n; }];
    },
    useTransition: () => [false, (f: () => void) => f()],
    useEffect: (f: () => void, deps: unknown[]) => {
      const first = !(hooks.at in hooks.cells);
      const i = cell(deps);
      if (first || (hooks.cells[i] as unknown[]).some((d, k) => d !== deps[k])) hooks.effects.push(f);
      hooks.cells[i] = deps;
    },
  };
});
vi.mock("next-intl", () => ({ useLocale: () => "en" }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: () => null }));
vi.mock("@/lib/instructions/actions", () => ({ requestInstructionClarificationAction: vi.fn() }));

import { WorkerInstructionCard, type InstructionCardLabels } from "@/components/app/worker-instruction-card";
import type { WorkerInstruction } from "./instructions";

const labels = new Proxy({}, { get: (_t, key) => String(key) }) as InstructionCardLabels;
const instruction = {
  id: "i1", conversationId: "c1", authorName: "A", createdAt: "2026-12-23T08:00:00Z",
  originalText: "Pradedame septintą.", originalLanguage: "lt", translatedText: null, translationStatus: "unavailable",
} as unknown as WorkerInstruction;

type El = { props?: Record<string, unknown> & { children?: unknown } };
const render = (translation?: Promise<string | null>): El => {
  hooks.at = 0;
  const el = WorkerInstructionCard({ instruction, translation, labels }) as unknown as El;
  for (const f of hooks.effects.splice(0)) f();
  return el;
};
const find = (node: unknown, id: string): El | null => {
  if (Array.isArray(node)) return node.map((n) => find(n, id)).find(Boolean) ?? null;
  const el = node as El | null;
  if (!el?.props) return null;
  return el.props["data-testid"] === id ? el : find(el.props.children, id);
};
const words = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(words).join(" ")
    : typeof node === "string"
      ? node
      : words((node as El | null)?.props?.children ?? "");
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the instruction card while its translation is on the way", () => {
  beforeEach(() => {
    hooks.cells = [];
    hooks.effects = [];
  });

  it("shows the original at once, then the translation, without closing what the reader opened", async () => {
    let arrive: (text: string | null) => void = () => undefined;
    const translation = new Promise<string | null>((r) => { arrive = r; });
    const before = render(translation);
    expect(words(before)).toContain("Pradedame septintą.");
    expect(find(before, "instruction-translation-unavailable")).not.toBeNull();

    arrive("We start at seven.");
    await settle();
    const after = render(translation);
    expect(words(after)).toContain("We start at seven.");
    expect(find(after, "instruction-translation-unavailable")).toBeNull();
    expect(find(after, "instruction-original")).toBeNull();
    expect(after.props!["data-translation"]).toBe("available");

    (find(after, "instruction-show-original")!.props!.onClick as () => void)();
    expect(find(render(translation), "instruction-original")).not.toBeNull();
  });

  it.each([["nothing arrives", async () => null], ["the read fails", async () => { throw new Error("x"); }]])(
    "%s: the original stays",
    async (_label, read) => {
      const translation = read();
      render(translation);
      await settle();
      expect(words(render(translation))).toContain("Pradedame septintą.");
    },
  );

  it("the page starts the translations and does not wait for them", () => {
    const page = readFileSync(join(process.cwd(), "app/[locale]/dashboard/instructions/page.tsx"), "utf8");
    expect(page).toContain("viewerTexts = resolveViewerTexts(");
    expect(page).not.toMatch(/await (resolveViewerTexts|viewerTexts|translationOf)/);
    expect(page).toContain("translation={translationOf(ins.id)}");
  });
});
