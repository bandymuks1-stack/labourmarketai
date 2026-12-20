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
vi.mock("@/lib/company/organization-actions", () => ({ switchWorkspaceAction: vi.fn() }));
vi.mock("@/lib/conversation/project-move", () => ({
  loadGroupMoveProjects: vi.fn(),
  loadGroupMovePeople: vi.fn(),
  loadProjectGroupMoveWhatIf: vi.fn(),
}));

import { MoveSimulation } from "@/components/app/move-simulation";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";
import { workspaceResolvesEmployerCompany } from "@/lib/company/organization-authority";
import { noticeIsFailure } from "@/lib/conversation/project-group-move-model";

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

  it("without an organization to switch into, nothing asks to choose: nothing is rendered", () => {
    for (const none of [undefined, null]) {
      expect(renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: null, switchWorkspace: none }))).toBe("");
    }
  });
});

describe("a source asked by the address (a door from a project's team)", () => {
  const PROJECT = "11111111-1111-4111-8111-111111111111";
  /** The attributes of the simulation's own body (`hidden` while it is closed). */
  const body = (html: string) => /<div id="[^"]*-body"([^>]*)>/.exec(html)?.[1] ?? "no body";

  it("opens the simulation in an organization workspace", () => {
    const html = renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: "org-a", initialFromId: PROJECT }));
    expect(html).toContain('aria-expanded="true"');
    expect(body(html)).not.toContain("hidden");
  });

  it("opens nothing and asks nothing without an organization workspace: the sentence and the switch only", () => {
    const html = renderToStaticMarkup(
      createElement(MoveSimulation, { workspaceId: null, initialFromId: PROJECT, switchWorkspace: switchDoor }),
    );
    expect(body(html)).toContain("hidden");
    expect(html.split(noCompany).length - 1).toBe(1);
    expect(html).toContain('data-testid="the-switch"');
    expect(html).not.toContain("move-simulation-toggle");
    expect(html).not.toContain("move-simulation-notice");
  });

  it("no source asked: closed, as before", () => {
    const html = renderToStaticMarkup(createElement(MoveSimulation, { workspaceId: "org-a" }));
    expect(html).toContain('aria-expanded="false"');
    expect(body(html)).toContain("hidden");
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

  it("is a plain state without a retry only where no organization workspace is active", () => {
    expect(noticeIsFailure("noCompany", null)).toBe(false);
  });

  it("in an organization workspace it stays a failure with its retry: a read that failed for a moment answers the same", () => {
    // The project list folds EVERY refusal of the employer resolver into "no
    // company", a transient error included; there the retry can help.
    expect(read("lib/projects/project-workspace.ts")).toMatch(
      /const ctx = await resolveEmployerCompanyContext\(\);\s+if \(ctx\.kind !== "ok"\) return \{ kind: "no-company-context" \};/,
    );
    expect(noticeIsFailure("noCompany", "org-a")).toBe(true);
    for (const workspaceId of [null, "org-a"]) {
      for (const notice of ["unavailable", "changed", "stale"]) expect(noticeIsFailure(notice, workspaceId), notice).toBe(true);
    }
  });

  it("the screen styles and retries by that one rule", () => {
    expect(UI).toContain("const failed = notice !== null && noticeIsFailure(notice, workspaceId);");
    expect(UI).toContain('className={failed ? "text-state-danger" : "text-text-secondary"}');
    expect(UI).toContain("{failed && projects === null ? (");
    // One retry button, one condition.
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
    expect(page.split("<MoveSimulation key={moveSimulationKey} workspaceId={currentOrg} initialFromId={moveSimulationSource} switchWorkspace={moveSimulationSwitch} />").length - 1).toBe(2);
    expect(page.split("<MoveSimulation ").length - 1).toBe(2);
  });

  it("offers only organizations the simulation can read after the switch, through the existing membership-checked switch", () => {
    // The employer resolver's own rule, not "may open the workspace": the
    // simulation reads through that resolver, so an organization it refuses
    // would answer "no company" again after the switch, with no way on.
    expect(door).toContain("(await getWorkspaceContext()).workspaces.filter(workspaceResolvesEmployerCompany)");
    expect(page).not.toContain("authorityForWorkspace");
    expect(door.split("<OpenWorkspaceButton").length - 1).toBe(1);
    expect(door).toContain("organizationId={o.id}");
    // No new words: the switch's existing catalogue keys.
    expect(door).toContain('getTranslations("companyWorkHistory.business.workspace")');
    expect(door).toContain('tOpen("open", { name: o.name.trim() || tChat("workspaceUnnamed") })');
    // The page hands the simulation no organization id of its own choosing.
    expect(door).not.toMatch(/workspaceId=|expectedWorkspaceId/);
  });

  it("several organizations are equal choices: none of them is a primary action", () => {
    expect(door).toContain('const variant = readable.length === 1 ? "primary" : "quiet";');
    expect(door).toContain("variant={variant}");
    expect(door).toContain('<ul className="flex flex-wrap gap-2" data-testid="move-simulation-switch">');
    const button = (variant?: "primary" | "quiet") =>
      renderToStaticMarkup(
        createElement(OpenWorkspaceButton, { organizationId: "org-a", label: "Open Alfa workspace", pendingLabel: "…", errorLabel: "!", variant }),
      );
    expect(button()).toContain("bg-gradient-cta");
    expect(button("primary")).toBe(button());
    expect(button("quiet")).not.toContain("bg-gradient-cta");
    // The quiet one is the canonical pill, still a 44px target with the same label.
    expect(button("quiet")).toContain("min-h-11");
    expect(button("quiet")).toContain(">Open Alfa workspace</button>");
  });
});

describe("which organizations the switch offers", () => {
  const row = (extra: Record<string, unknown>) =>
    ({ id: "org", name: "Org", kind: "organization", accentIndex: 0, companyBound: true, ...extra }) as Parameters<
      typeof workspaceResolvesEmployerCompany
    >[0];

  it("an organization where the person is only a member is not offered", () => {
    expect(workspaceResolvesEmployerCompany(row({ governanceRole: "member", relationship: "other" }))).toBe(false);
  });

  it("an engagement-only manager or employee is not offered: employment is not employer authority", () => {
    expect(workspaceResolvesEmployerCompany(row({ relationship: "manager" }))).toBe(false);
    expect(workspaceResolvesEmployerCompany(row({ relationship: "employee" }))).toBe(false);
    expect(workspaceResolvesEmployerCompany(row({ relationship: "other" }))).toBe(false);
  });

  it("an owned organization and every governance role above member are offered", () => {
    expect(workspaceResolvesEmployerCompany(row({ relationship: "owner" }))).toBe(true);
    for (const governanceRole of ["owner", "admin", "manager", "external_manager"]) {
      expect(workspaceResolvesEmployerCompany(row({ governanceRole, relationship: "manager" })), governanceRole).toBe(true);
    }
  });

  it("an organization without a company, the personal workspace and nothing are not offered", () => {
    expect(workspaceResolvesEmployerCompany(row({ relationship: "owner", companyBound: false }))).toBe(false);
    expect(workspaceResolvesEmployerCompany(row({ relationship: "owner", companyBound: undefined }))).toBe(false);
    expect(workspaceResolvesEmployerCompany(row({ kind: "personal", relationship: "owner" }))).toBe(false);
    expect(workspaceResolvesEmployerCompany(null)).toBe(false);
  });

  it("is the resolver's own rule: the same role predicate, the same company binding", () => {
    const authority = readFileSync(join(WEB, "lib/company/organization-authority.ts"), "utf8");
    expect(authority).toContain('return membershipOpensEmployerSurface(workspace.governanceRole) || workspace.relationship === "owner";');
    const resolver = readFileSync(join(WEB, "lib/company/employer-company-context.ts"), "utf8");
    expect(resolver).toContain("if (role === null || !isEmployerSurfaceRole(role)) {");
    expect(resolver).toContain('return unavailable("no-company-binding", organizationName || label);');
  });
});
