/**
 * THE MOVE SIMULATION WITHOUT AN ORGANIZATION WORKSPACE (FN-3.14, production
 * walk 2026-12-19). The planning page lists the person's own organizations in
 * every workspace, while the simulation reads the ACTIVE organization
 * workspace only. A manager standing in the personal workspace pressed "Try a
 * move" and met a red "Choose a company workspace." with a retry that could
 * never succeed. Rendered over the real catalogue: in that workspace the
 * scenario is not offered, the sentence is plain, and the existing switch
 * stands in its place.
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const WEB = join(__dirname, "..", "..");
const catalogs: Record<string, unknown> = {};
const catalog = (locale: string) =>
  (catalogs[locale] ??= JSON.parse(readFileSync(join(WEB, "messages", `${locale}.json`), "utf8")));

/** A `useTranslations`-shaped reader of the real catalogue; a missing key shows. */
function scoped(ns: string) {
  const root = ns.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], catalog("en"));
  return (key: string) => {
    const v = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], root);
    return typeof v === "string" ? v : `MISSING:${ns}.${key}`;
  };
}

vi.mock("next-intl", () => ({ useTranslations: (ns: string) => scoped(ns), useLocale: () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/conversation/dispatch", () => ({ dispatchWorkerAction: vi.fn(), prepareConfirmationAction: vi.fn() }));
vi.mock("@/lib/conversation/project-move", () => ({
  loadGroupMoveProjects: vi.fn(),
  loadGroupMovePeople: vi.fn(),
  loadProjectGroupMoveWhatIf: vi.fn(),
}));

import { MoveSimulation } from "@/components/app/move-simulation";

const sim = (locale = "en") => (catalog(locale) as { workforcePlanning: { moveSim: Record<string, unknown> } }).workforcePlanning.moveSim;
const noCompany = (sim().notice as Record<string, string>).noCompany;
const switchDoor = createElement("button", { type: "button", "data-testid": "the-switch" }, "Open Alfa workspace");

describe("in the personal workspace", () => {
  const html = renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: null, switchWorkspace: switchDoor }));

  it("the scenario is not offered: no control leads to a request that cannot be answered", () => {
    expect(html).toContain(sim().title as string);
    expect(html).not.toContain("move-simulation-toggle");
    expect(html).not.toContain(`>${sim().open as string}<`);
  });

  it("says which workspace is needed in one plain sentence, never as a failure and never with a retry", () => {
    expect(html).toContain(`data-testid="move-simulation-no-workspace">${noCompany}</p>`);
    expect(html.split(noCompany).length - 1).toBe(1);
    expect(html).not.toContain("text-state-danger");
    expect(html).not.toContain(`>${sim().retry as string}<`);
    expect(html).not.toContain("move-simulation-notice");
  });

  it("offers the switch the page hands it, right after that sentence", () => {
    expect(html.indexOf('data-testid="the-switch"')).toBeGreaterThan(html.indexOf(noCompany));
  });

  it("without an organization to switch into, the sentence stands alone", () => {
    const alone = renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: null }));
    expect(alone).toContain(noCompany);
    expect(alone).not.toContain("<button");
  });
});

describe("in an organization workspace", () => {
  const html = renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: "org-a", switchWorkspace: switchDoor }));

  it("the scenario is offered as before, and no switch is shown", () => {
    expect(html).toContain('data-testid="move-simulation-toggle"');
    expect(html).toContain(`>${sim().open as string}<`);
    expect(html).not.toContain("move-simulation-no-workspace");
    expect(html).not.toContain(noCompany);
    expect(html).not.toContain("the-switch");
  });
});

describe("'no company' answered by the read itself", () => {
  const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
  const UI = read("components/app/move-simulation.tsx");

  it("is shown plainly and is never retried: the same request can only answer the same", () => {
    expect(UI).toContain('className={notice === "noCompany" ? "text-text-secondary" : "text-state-danger"}');
    expect(UI).toContain('{notice && notice !== "noCompany" && projects === null ? (');
    // The retry stays for the failures it can help: one button, one condition.
    expect(UI.split('t("retry")').length - 1).toBe(1);
    expect(UI.split("text-state-danger").length - 1).toBe(2);
  });

  it("every locale has the sentence, apart from the one for a read that failed", () => {
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const notice = sim(locale).notice as Record<string, string>;
      expect(notice.noCompany, locale).toBeTruthy();
      expect(notice.noCompany, locale).not.toBe(notice.unavailable);
    }
  });
});

describe("the planning page", () => {
  const page = readFileSync(join(WEB, "app/[locale]/dashboard/company/planning/page.tsx"), "utf8");
  const door = page.slice(page.indexOf("let moveSimulationSwitch"), page.indexOf("// ── Market context"));

  it("offers the switch only when it rendered for no organization workspace", () => {
    expect(door).toMatch(/^let moveSimulationSwitch: ReactNode = null;\s+if \(currentOrg === null\) \{/);
    expect(page.split("<MoveSimulation workspaceId={currentOrg} switchWorkspace={moveSimulationSwitch} />").length - 1).toBe(2);
    expect(page.split("<MoveSimulation ").length - 1).toBe(2);
  });

  it("offers only organizations the person governs, through the existing membership-checked switch", () => {
    // The company gate's own projection: an employee-only organization opens
    // no employer surface, so switching into it would answer "no company" again.
    expect(door).toContain("(await getWorkspaceContext()).workspaces.filter((w) => authorityForWorkspace(w).canOpen)");
    expect(door.split("<OpenWorkspaceButton").length - 1).toBe(1);
    expect(door).toContain("organizationId={o.id}");
    // No new words: the switch's existing catalogue keys.
    expect(door).toContain('getTranslations("companyWorkHistory.business.workspace")');
    expect(door).toContain('tOpen("open", { name: o.name.trim() || tChat("workspaceUnnamed") })');
    // The page hands the simulation no organization id of its own choosing.
    expect(door).not.toMatch(/workspaceId=|expectedWorkspaceId/);
  });
});
