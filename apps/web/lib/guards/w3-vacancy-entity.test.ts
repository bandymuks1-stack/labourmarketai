import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
