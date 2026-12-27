import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VACANCY_CHIP_PREFIX, vacancyChip, vacancyChipTarget } from "@/lib/conversation/vacancy-chip";
import type { OpportunitiesResultExternalRow } from "@/lib/marketplace/worker-opportunities-contract";
import { INITIAL_WORLD_STATE, worldStateReducer } from "@/lib/world-state/world-state";

/**
 * AN IMPORTED AD IS AN ENTITY OF THE WORKSPACE — the row's interaction.
 *
 * Until this slice, the workspace could LIST an imported public advertisement
 * and could not OPEN it: the row's title was plain text, so the only way to
 * read the ad was its public page — outside the workspace. This file proves
 * the row's own behaviour, the part a source-text guard cannot:
 *
 *   1. the title is a real button, reachable by keyboard like a platform
 *      match's;
 *   2. activating it writes World State with the ad's own id — it opens no
 *      page and carries no address;
 *   3. that selection is the one the Context Panel shows as an entity;
 *   4. a row that cannot open anything is never drawn as a control;
 *   5. the row links to no internal page at all.
 *
 * The chat names imported ads in two more answers — "what new jobs came up?"
 * and "show my saved jobs". Their chips open the ad the same way (the last
 * describe below), so all three chat flows end in the Context Panel.
 *
 * vitest runs without a DOM, so the click is made on the React element the
 * row returns: every hook the row uses is a plain function here.
 */

const WEB = process.cwd(); // apps/web when vitest runs
const lt = JSON.parse(readFileSync(join(WEB, "messages/lt.json"), "utf8")) as Record<string, unknown>;

type Selection = { readonly type: string; readonly id: string };
const openEntity = vi.fn<(ref: Selection) => void>();
const world: { current: null | { state: { activeEntity: Selection | null }; openEntity: typeof openEntity } } = {
  current: null,
};

vi.mock("next-intl", () => ({
  useLocale: () => "lt",
  useTranslations: (ns: string) => (key: string, values?: Record<string, string | number>) => {
    const raw = `${ns}.${key}`
      .split(".")
      .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], lt);
    if (typeof raw !== "string") return `${ns}.${key}`;
    return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
  },
}));

vi.mock("@/components/app/world-state/world-state-provider", () => ({
  useWorldStateOptional: () => world.current,
}));

// Server actions and the canonical platform-interest control are not part of
// the imported row; their modules only need to load.
vi.mock("@/lib/marketplace/worker-opportunities-actions", () => ({
  loadOpportunitiesResultAction: vi.fn(),
  markOpportunitiesShownAction: vi.fn(),
}));
vi.mock("@/components/app/worker-interest-button", () => ({
  WorkerInterestButton: () => null,
}));

const { ExternalRow } = await import("@/components/app/workspace/opportunities-result");

const ID = "7b1d2c3e-4f50-4a61-8b72-9c8d0e1f2a3b";

function row(over: Partial<OpportunitiesResultExternalRow> = {}): OpportunitiesResultExternalRow {
  return {
    key: "arbetsformedlingen:29999001",
    vacancyId: ID,
    title: "Snickare till byggprojekt",
    employerName: "Bygg AB",
    city: "Stockholm",
    country: "SE",
    publishedAt: "2026-12-01",
    originalUrl: "arbetsformedlingen.se/platsbanken/annonser/29999001",
    attributionText: "Šaltinis: Arbetsförmedlingen",
    sourceName: "Arbetsförmedlingen",
    fitStatus: "possible",
    band: "possible",
    gapCodes: [],
    missingDataCodes: [],
    ...over,
  };
}

/** Every element in the tree the row returned, depth first. */
function elements(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) elements(child as ReactNode, out);
  } else if (isValidElement<Record<string, unknown>>(node)) {
    out.push(node);
    elements(node.props.children as ReactNode, out);
  }
  return out;
}

function openControl(r: OpportunitiesResultExternalRow) {
  return elements(ExternalRow({ row: r })).find(
    (el) => el.props["data-testid"] === "opportunities-external-open",
  );
}

const html = (r: OpportunitiesResultExternalRow) =>
  renderToStaticMarkup(createElement(ExternalRow, { row: r }));

beforeEach(() => {
  openEntity.mockReset();
  world.current = { state: { activeEntity: null }, openEntity };
});

describe("the imported ad's title opens it in the workspace", () => {
  it("is a real button — keyboard and screen reader reach it like a platform match", () => {
    const control = openControl(row());
    expect(control, "the title must be a control").toBeTruthy();
    // A native button: focusable, and Enter / Space activate it with no
    // key handling of its own to get wrong.
    expect(control?.type).toBe("button");
    expect(control?.props.type).toBe("button");
    expect(control?.props.tabIndex).toBeUndefined();
    expect(control?.props.disabled).toBeUndefined();
    expect(control?.props.children).toBe("Snickare till byggprojekt");
    // The 44px touch floor, the same as the platform row's control.
    expect(String(control?.props.className)).toContain("min-h-11");
  });

  it("activating it writes World State with the ad's own id — and nothing else", () => {
    const control = openControl(row());
    (control?.props.onClick as () => void)();
    expect(openEntity).toHaveBeenCalledTimes(1);
    expect(openEntity).toHaveBeenCalledWith({ type: "vacancy", id: ID });
  });

  it("that selection is the entity the Context Panel shows — the same transition a platform match makes", () => {
    (openControl(row())?.props.onClick as () => void)();
    const ref = openEntity.mock.calls[0][0];
    const next = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref });
    expect(next.activeEntity).toEqual({ type: "vacancy", id: ID });
    expect(next.contextPanel).toEqual({ mode: "entity", ref: { type: "vacancy", id: ID } });
    // Closing it comes back to where the person was: the workspace.
    expect(worldStateReducer(next, { kind: "close_object" }).contextPanel).toEqual({
      mode: "work_context",
    });
  });

  it("is pressed while its ad is the one the panel shows, and only then", () => {
    expect(html(row())).toContain('aria-pressed="false"');
    expect(html(row())).not.toContain('data-selected="true"');

    world.current = { state: { activeEntity: { type: "vacancy", id: ID } }, openEntity };
    expect(html(row())).toContain('aria-pressed="true"');
    expect(html(row())).toContain('data-selected="true"');

    // Another ad, or a platform demand that happens to share the id, is not it.
    world.current = { state: { activeEntity: { type: "job", id: ID } }, openEntity };
    expect(html(row())).toContain('aria-pressed="false"');
  });
});

describe("a row that cannot open anything is never a control", () => {
  it("without a World State provider the title is plain text", () => {
    world.current = null;
    expect(openControl(row())).toBeUndefined();
    expect(html(row())).toContain("Snickare till byggprojekt");
    expect(html(row())).not.toContain("aria-pressed");
  });

  it("a row that carries no store id is plain text — older payloads included", () => {
    expect(openControl(row({ vacancyId: null }))).toBeUndefined();
    const legacy = { ...row() } as Record<string, unknown>;
    delete legacy.vacancyId;
    expect(openControl(legacy as unknown as OpportunitiesResultExternalRow)).toBeUndefined();
    expect(openEntity).not.toHaveBeenCalled();
  });
});

describe("the row never sends the person out to an internal page", () => {
  it("renders no link at all until the person confirms leaving for the publisher's portal", () => {
    const out = html(row());
    // The only way out is the original advertisement, and it is a button
    // that first informs — no anchor exists in the row's resting markup.
    expect(out).not.toMatch(/<a\s/);
    expect(out).not.toContain("href=");
    expect(out).not.toContain("/jobs/");
    expect(out).toContain('data-testid="opportunities-external-original-confirm"');
    expect(out).toContain("Atidaryti originalų skelbimą");
  });

  it("keeps the source on the row: publisher, attribution, publication date", () => {
    const out = html(row());
    expect(out).toContain("Arbetsförmedlingen");
    expect(out).toContain("Šaltinis: Arbetsförmedlingen");
    expect(out).toContain("Paskelbta 2026-12-01");
  });
});

describe("all three chat flows open an imported ad in the Context Panel", () => {
  // Comments may name the old route while explaining it; only code counts.
  const code = (src: string) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
  const chat = code(readFileSync(join(WEB, "components/app/conversation/chat/conversation-chat.tsx"), "utf8"));
  const handler = (start: string, end: string) => {
    const from = chat.indexOf(start);
    expect(from, start).toBeGreaterThan(-1);
    const to = chat.indexOf(end, from);
    expect(to, end).toBeGreaterThan(from);
    return chat.slice(from, to);
  };

  it("find work: the result row opens the ad (the describes above)", () => {
    (openControl(row())?.props.onClick as () => void)();
    expect(openEntity).toHaveBeenCalledWith({ type: "vacancy", id: ID });
  });

  it("new jobs: every ad the answer names is a vacancy chip, never a public-page link", () => {
    const newJobs = handler("newJobs: () => {", "productHelp: () => {");
    expect(newJobs).toContain("res.jobs.map((j) => vacancyChip(j.id, j.title.slice(0, 40)))");
    expect(newJobs).not.toContain("/jobs/");
    // The board stays the answer's way to everything else.
    expect(newJobs).toContain('{ id: "link:/dashboard/opportunities", label: t("newJobsAll") }');
  });

  it("saved jobs: every saved ad the answer names is a vacancy chip, never a public-page link", () => {
    const saved = handler("savedOpportunities: () => {", "skillStatement: () => {");
    expect(saved).toContain(".map((it) => vacancyChip(it.id, it.label.slice(0, 40)))");
    expect(saved).toContain('.filter((it) => it.kind === "vacancy")');
    expect(saved).not.toContain("/jobs/");
    expect(saved).toContain('{ id: "link:/dashboard/opportunities#opportunities-saved", label: t("savedOpportunities.chipOpen") }');
  });

  it("no chat answer builds a public-page chip of its own any more", () => {
    expect(chat).not.toContain("link:/jobs/");
  });

  it("a tap on the chip writes World State through the bridge — the find-work row's transition", () => {
    const branch = handler("chip.id.startsWith(VACANCY_CHIP_PREFIX)", 'chip.id.startsWith("link:")');
    expect(branch).toContain("vacancyChipTarget(chip.id, worldRef.current !== null)");
    expect(branch).toContain('if (target?.kind === "open") worldRef.current?.openEntity(target.ref);');
    expect(branch).toContain('else if (target?.kind === "navigate") router.push(target.href as "/dashboard");');
    // Handled BEFORE the generic link branch, so it can never fall into it.
    expect(chat.indexOf("chip.id.startsWith(VACANCY_CHIP_PREFIX)")).toBeLessThan(
      chat.indexOf('chip.id.startsWith("link:")'),
    );

    const chip = vacancyChip(ID, "Snickare till byggprojekt");
    expect(chip).toEqual({ id: `${VACANCY_CHIP_PREFIX}${ID}`, label: "Snickare till byggprojekt" });
    const target = vacancyChipTarget(chip.id, true);
    expect(target).toEqual({ kind: "open", ref: { type: "vacancy", id: ID } });
    const next = worldStateReducer(INITIAL_WORLD_STATE, {
      kind: "open_object",
      ref: (target as { ref: { type: "vacancy"; id: string } }).ref,
    });
    expect(next.contextPanel).toEqual({ mode: "entity", ref: { type: "vacancy", id: ID } });
  });

  it("no test the dispatcher runs first can claim a vacancy chip, so the tap reaches its branch", () => {
    // A tap runs the pin handler, then the chip dispatcher top to bottom. The
    // branch above can only work if nothing before it takes the id. Every test
    // on the id that runs first is required to be a string literal, and each
    // one is EVALUATED against a real vacancy chip id: a generic branch added
    // above (`startsWith("open")`, a regex, `includes`) fails here even though
    // the branch's own lines are unchanged.
    const start = chat.indexOf("const runPinChip = useCallback(");
    const branch = chat.indexOf("chip.id.startsWith(VACANCY_CHIP_PREFIX)");
    expect(start).toBeGreaterThan(-1);
    expect(chat.indexOf("const handleChip = useCallback(")).toBeGreaterThan(start);
    expect(branch).toBeGreaterThan(chat.indexOf("const handleChip = useCallback("));
    const before = chat.slice(start, branch);
    const id = vacancyChip(ID, "x").id;

    const prefixes = [...before.matchAll(/\.startsWith\(([^)]*)\)/g)].map((m) => m[1].trim());
    // The real dispatcher, not an empty slice.
    expect(prefixes.length).toBeGreaterThan(30);
    for (const arg of prefixes) {
      expect(arg, "a prefix test that runs before the vacancy branch must be a literal").toMatch(/^"[^"]*"$/);
      expect(id.startsWith(JSON.parse(arg) as string), `${arg} would claim ${id}`).toBe(false);
    }
    const exact = [...before.matchAll(/(?:chip\.id|\bid) === "([^"]*)"|case "([^"]*)":/g)].map(
      (m) => m[1] ?? m[2],
    );
    expect(exact.length).toBeGreaterThan(10);
    expect(exact).not.toContain(id);
    // No other kind of test on the id runs first.
    expect(before).not.toMatch(
      /\.test\(\s*(chip\.)?id\s*\)|(chip\.id|\bid)\.(includes|match|search|endsWith)\(/,
    );
  });

  it("falls back to the public page only without a store id or without World State", () => {
    // No World State to write: the page the chip always opened.
    expect(vacancyChipTarget(vacancyChip(ID, "x").id, false)).toEqual({ kind: "navigate", href: `/jobs/${ID}` });
    // No store id: the chip stays the link it always was.
    expect(vacancyChip("arbetsformedlingen:29999001", "x")).toEqual({
      id: "link:/jobs/arbetsformedlingen:29999001",
      label: "x",
    });
    // A forged or truncated id opens nothing — never a guessed page.
    expect(vacancyChipTarget(`${VACANCY_CHIP_PREFIX}not-an-id`, true)).toBeNull();
    expect(vacancyChipTarget(`${VACANCY_CHIP_PREFIX}${ID}/../x`, true)).toBeNull();
    // Other chips are not this branch's business.
    expect(vacancyChipTarget(`link:/jobs/${ID}`, true)).toBeNull();
    expect(vacancyChipTarget(`project:${ID}`, true)).toBeNull();
  });
});
