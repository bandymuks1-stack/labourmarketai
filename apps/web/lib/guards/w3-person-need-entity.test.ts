import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  JOB_CHIP_PREFIX,
  VACANCY_CHIP_PREFIX,
  jobChip,
  jobChipTarget,
} from "@/lib/conversation/vacancy-chip";
import { mayOpenAsPerson, openablePersonCrew } from "@/lib/world-state/person-ref";
import type { EntityContextView } from "@/lib/world-state/entity-context";

/**
 * PERSON AND NEED ARE ENTITIES OF THE WORKSPACE (FN-12.1, slice F).
 *
 * A person on the viewer's roster and an organization's own need open in the
 * Context Panel, the address unchanged; the worker's side of a need opens as
 * the `job` it always was. This file pins the parts a resolver test cannot:
 *
 *   1. both types are registrations — the panel names neither;
 *   2. a crew name opens only where the person resolver can answer (an
 *      individual assignment, a worker record, a roster row) — team-only and
 *      other organizations' people stay plain names;
 *   3. the evaluated need opens once, only for the viewer's own need and only
 *      with World State; the list text is unchanged;
 *   4. a related entry with a reference is a button that opens it in the SAME
 *      World State, one without is text; an action chip lets the object go
 *      before the conversation acts; recommendations dispatch as before;
 *   5. the home's named opportunities open their entity inside the workspace
 *      and are the identical link outside it;
 *   6. a saved platform need named by the chat opens as `job`, never under a
 *      raw id;
 *   7. the one new sentence exists in every catalogue.
 */

const WEB = process.cwd(); // apps/web when vitest runs
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
/** Code without comments: these files explain in prose what they must not do. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const lt = JSON.parse(read("messages/lt.json")) as Record<string, unknown>;

vi.mock("next-intl", () => ({
  useLocale: () => "lt",
  useTranslations: (ns: string) => {
    const fn = (key: string) => {
      const raw = `${ns}.${key}`
        .split(".")
        .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], lt);
      return typeof raw === "string" ? raw : `${ns}.${key}`;
    };
    (fn as unknown as { has: (k: string) => boolean }).has = () => true;
    return fn;
  },
}));

type Selection = { readonly type: string; readonly id: string };
const openEntity = vi.fn<(ref: Selection) => void>();
const world: {
  current: null | { state: { activeEntity: Selection | null }; openEntity: typeof openEntity };
} = { current: null };

vi.mock("@/components/app/world-state/world-state-provider", () => ({
  useWorldStateOptional: () => world.current,
  useWorldState: () => world.current,
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: (props: Record<string, unknown>) => ({ type: "a", props }),
}));
// The panel's server-action entrypoints and canonical controls only need to load.
vi.mock("@/lib/world-state/context-actions", () => ({
  loadEntityContext: () => new Promise(() => {}),
  loadWorkContext: () => new Promise(() => {}),
}));
vi.mock("@/components/app/worker-interest-button", () => ({ WorkerInterestButton: () => null }));
vi.mock("@/components/app/vacancy-interest-button", () => ({ VacancyInterestButton: () => null }));
vi.mock("@/components/app/workspace/player-card-result", () => ({ PlayerCardResult: () => null }));
vi.mock("@/components/app/workspace/result-body", () => ({ ResultBody: () => null }));

const { EntityBody } = await import("@/components/app/world-state/context-panel");
const { HomeEntityRow } = await import("@/components/app/home/home-entity-row");

/** Every element in a tree, depth first. */
function elements(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) elements(child as ReactNode, out);
  } else if (isValidElement<Record<string, unknown>>(node)) {
    out.push(node);
    elements(node.props.children as ReactNode, out);
  }
  return out;
}

const W1 = "5a0e9c2b-1d3f-4e6a-8b7c-9d0e1f2a3b4c";
const W2 = "6b1f0d3c-2e4a-4f7b-9c8d-0e1f2a3b4c5d";
const P1 = "7c2a1e4d-3f5b-4a8c-8d9e-1f2a3b4c5d6e";
const NEED = "c0ffee00-1111-4222-8333-444455556666";

beforeEach(() => {
  openEntity.mockReset();
  world.current = { state: { activeEntity: null }, openEntity };
});

describe("1 — person and need are registrations", () => {
  const src = read("lib/world-state/resolvers.ts");

  it("both are registered and allowlisted, through their own resolver modules", () => {
    expect(src).toMatch(/registerEntityContextResolver\("person", resolvePersonContext\)/);
    expect(src).toMatch(/registerEntityContextResolver\("need", resolveNeedContext\)/);
    expect(src).toMatch(/REGISTERED_ENTITY_TYPES = \[[^\]]*"person"[^\]]*\]/);
    expect(src).toMatch(/REGISTERED_ENTITY_TYPES = \[[^\]]*"need"[^\]]*\]/);
  });

  it("the panel names neither type — it renders what a resolver sent", () => {
    const panel = read("components/app/world-state/context-panel.tsx");
    expect(panel).not.toMatch(/["']person["']|["']need["']/);
  });

  it("each resolver reads only through the surface that already shows it", () => {
    const person = code(read("lib/world-state/person-context-server.ts"));
    expect(person).toMatch(/listActiveCompanyWorkers\(employer\.companyId\)/);
    expect(person).toMatch(/getWorkerReadiness\(\[workerId\]\)/);
    expect(person).toMatch(/readRecordedWorkFor\(/);
    expect(person).toMatch(/viewerHasWorkerRelation\(supabase, workerId, profileId\)/);
    expect(person).toMatch(/experienceFiguresOf\(wi, relationships\)/);
    const need = code(read("lib/world-state/need-context-server.ts"));
    expect(need).toMatch(/listOwnCustomerRequests\(EMPLOYER_DEMAND_KINDS\)/);
    expect(need).toMatch(/listOwnCustomerRequests\(\)/);
    for (const src of [person, need]) {
      expect(src).not.toMatch(/\.from\(|\.rpc\(|createAdminClient|service_role/);
    }
  });

  it("neither resolver emits a navigation chip or an address", () => {
    for (const file of [
      "lib/world-state/person-context-server.ts",
      "lib/world-state/need-context-server.ts",
      "lib/world-state/need-context-model.ts",
    ]) {
      const src = code(read(file));
      expect(src, file).not.toMatch(/\b(chipId|id)\s*:\s*["'`]link:/);
      expect(src, file).not.toMatch(/href|router|redirect\(/);
    }
  });
});

describe("2 — a crew name opens only where the person resolver can answer", () => {
  const roster = new Set([W1, W2]);

  it("an individually assigned roster member with a worker record opens", () => {
    const crew = [{ workerId: W1, workerProfileId: P1, viaTeam: false }];
    expect([...openablePersonCrew(crew, roster)]).toEqual([W1]);
  });

  it("team-only crew, crew without a worker record, and off-roster crew stay names", () => {
    expect(mayOpenAsPerson({ workerId: W1, workerProfileId: P1, viaTeam: true })).toBe(false);
    // No worker record: the profile id stands in as the row key.
    expect(mayOpenAsPerson({ workerId: P1, workerProfileId: P1, viaTeam: false })).toBe(false);
    expect(mayOpenAsPerson({ workerId: "", workerProfileId: P1, viaTeam: false })).toBe(false);
    // Unknown assignment kind is not an individual assignment.
    expect(mayOpenAsPerson({ workerId: W1, workerProfileId: P1 })).toBe(false);
    const offRoster = "8d3b2f5e-4a6c-4b9d-9e0f-2a3b4c5d6e7f";
    expect(
      openablePersonCrew([{ workerId: offRoster, workerProfileId: P1, viaTeam: false }], roster).size,
    ).toBe(0);
  });

  it("an unread roster opens nobody", () => {
    expect(openablePersonCrew([{ workerId: W1, workerProfileId: P1, viaTeam: false }], null).size).toBe(0);
  });

  it("the project panel attaches a person ref only through that rule", () => {
    const src = code(read("lib/world-state/project-context-server.ts"));
    expect(src).toMatch(/openablePersonCrew\(crew, rosterIds\)/);
    expect(src).toMatch(/ref: openable\.has\(w\.workerId\) \? \{ type: "person", id: w\.workerId \} : null/);
    expect(src.match(/type: "person"/g) ?? []).toHaveLength(1);
    // The roster is read only when someone could qualify.
    expect(src).toMatch(/if \(!crew\.some\(mayOpenAsPerson\)\) return null;/);
  });

  it("the project result opens no person it cannot answer for", () => {
    const src = code(read("components/app/workspace/project-result.tsx"));
    expect(src).not.toMatch(/type: "person"/);
  });
});

describe("3 — the evaluated need opens once, only the viewer's own, only with World State", () => {
  const src = code(read("components/app/workspace/market-drilldown.tsx"));

  it("is offered behind all three conditions and opens the need entity", () => {
    expect(src).toMatch(/\{world && row\.unitKind === "need" && row\.ownedByViewer \? \(/);
    expect(src).toMatch(/world\.openEntity\(\{ type: "need", id: row\.projectId \}\)/);
    expect(src.match(/type: "need"/g) ?? []).toHaveLength(1);
    expect(src).toMatch(/data-testid="eval-open-need"/);
  });

  it("the evaluation's list stays text, exactly as before", () => {
    expect(src).toContain(
      '<li key={d.demandId} className="text-meta text-text-secondary">',
    );
  });

  it("the open-candidates step is unchanged", () => {
    expect(src).toMatch(/row\.unitKind === "need" && row\.ownedByViewer && onSelectDemand \? \(/);
    expect(src).toMatch(/onClick=\{\(\) => onSelectDemand\(row\.projectId\)\}/);
  });
});

describe("4 — the panel's related objects and action chips", () => {
  const view: EntityContextView = {
    ref: { type: "project", id: "p" },
    title: "Mokykla",
    badge: null,
    description: null,
    facts: [],
    contactNote: "",
    requirements: [],
    history: [],
    related: [
      { label: "Rasa", ref: { type: "person", id: W1 } },
      { label: "Komanda", ref: null },
    ],
    recommendations: [{ text: "Do it", basis: "because", chipId: "logwork" }],
    actions: [{ kind: "chip", chipId: "player-card", label: "Card" }],
  };
  const onChip = vi.fn();
  const onOpenRelated = vi.fn();
  const onActionChip = vi.fn();
  const tree = () =>
    elements(EntityBody({ view, locale: "lt", onChip, onOpenRelated, onActionChip }));

  beforeEach(() => {
    onChip.mockReset();
    onOpenRelated.mockReset();
    onActionChip.mockReset();
  });

  it("a related entry with a reference is a real button that opens it in World State", () => {
    const buttons = tree().filter((el) => el.props["data-testid"] === "context-panel-related-open");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].type).toBe("button");
    expect(buttons[0].props.type).toBe("button");
    expect(buttons[0].props.children).toBe("Rasa");
    (buttons[0].props.onClick as () => void)();
    expect(onOpenRelated).toHaveBeenCalledWith({ type: "person", id: W1 });
    expect(onChip).not.toHaveBeenCalled();
  });

  it("a related entry without a reference stays text", () => {
    const items = tree().filter((el) => el.type === "li");
    const plain = items.find((el) => el.props.children === "Komanda" || JSON.stringify(el.props.children ?? "").includes("Komanda"));
    expect(plain).toBeTruthy();
    expect(elements(plain?.props.children as ReactNode).some((el) => el.type === "button")).toBe(false);
  });

  it("an action chip goes through the action path; a recommendation through the chat's handler", () => {
    const all = tree().filter((el) => el.type === "button");
    const action = all.find((el) => el.props.children === "Card");
    (action?.props.onClick as () => void)();
    expect(onActionChip).toHaveBeenCalledWith("player-card");
    expect(onChip).not.toHaveBeenCalled();
  });

  it("the panel's action path lets the object go before the conversation acts", () => {
    const src = code(read("components/app/world-state/context-panel.tsx"));
    expect(src).toMatch(/onActionChip=\{\(chipId\) => \{\s*closeEntity\(\);\s*onChip\(chipId\);\s*\}\}/);
    expect(src).toMatch(/onOpenRelated=\{openEntity\}/);
  });
});

describe("5 — the home's named opportunities open their entity in the workspace", () => {
  const props = {
    href: "/dashboard/opportunities?view=all#opp-x",
    className: "row",
    testId: "home-opportunity-row-match",
    band: "strong",
    children: "Plytelių klojėjas",
  };

  it("with World State: a button that selects the entity — no address", () => {
    const el = HomeEntityRow({ ...props, entity: { type: "job", id: NEED } }) as ReactElement<
      Record<string, unknown>
    >;
    expect(el.type).toBe("button");
    expect(el.props.href).toBeUndefined();
    expect(el.props["data-testid"]).toBe("home-opportunity-row-match");
    expect(el.props["data-band"]).toBe("strong");
    (el.props.onClick as () => void)();
    expect(openEntity).toHaveBeenCalledWith({ type: "job", id: NEED });
  });

  it("without World State, or without an entity: the identical unprefetched link", () => {
    world.current = null;
    const outside = HomeEntityRow({ ...props, entity: { type: "job", id: NEED } }) as ReactElement<
      Record<string, unknown>
    >;
    expect(outside.props.href).toBe(props.href);
    expect(outside.props.prefetch).toBe(false);
    world.current = { state: { activeEntity: null }, openEntity };
    const noEntity = HomeEntityRow({ ...props, entity: null }) as ReactElement<Record<string, unknown>>;
    expect(noEntity.props.href).toBe(props.href);
    expect(openEntity).not.toHaveBeenCalled();
  });

  it("the home hands each row its own entity: a need as `job`, an ad as `vacancy`", () => {
    const src = code(read("components/app/home/home-regions.tsx"));
    expect(src).toMatch(/row\.kind === "match"\s*\?\s*\{ type: "job", id: row\.requestId \}/);
    expect(src).toMatch(/\{ type: "vacancy", id: row\.vacancyId \}/);
    expect(read("lib/home/opportunity-focus.ts")).toMatch(/vacancyId: r\.vacancyId \?\? null/);
  });
});

describe("6 — a saved platform need opens as the worker's job", () => {
  it("the chip names a row id only, and opens `job` or falls back to the board", () => {
    expect(jobChip(NEED, "Plytelių klojėjas")).toEqual({
      id: `${JOB_CHIP_PREFIX}${NEED}`,
      label: "Plytelių klojėjas",
    });
    expect(jobChip("not-an-id", "x")).toBeNull();
    expect(jobChipTarget(`${JOB_CHIP_PREFIX}${NEED}`, true)).toEqual({
      kind: "open",
      ref: { type: "job", id: NEED },
    });
    expect(jobChipTarget(`${JOB_CHIP_PREFIX}${NEED}`, false)).toEqual({
      kind: "navigate",
      href: `/dashboard/opportunities?view=all#opp-${NEED}`,
    });
    expect(jobChipTarget(`${JOB_CHIP_PREFIX}nope`, true)).toBeNull();
    expect(jobChipTarget(`${VACANCY_CHIP_PREFIX}${NEED}`, true)).toBeNull();
  });

  it("the saved-jobs answer names at most two needs, never under a raw id", () => {
    const chat = code(read("components/app/conversation/chat/conversation-chat.tsx"));
    const from = chat.indexOf("savedOpportunities: () => {");
    const saved = chat.slice(from, chat.indexOf("skillStatement: () => {", from));
    expect(saved).toContain('.filter((it) => it.kind === "need" && it.label !== it.id)');
    expect(saved).toContain(".map((it) => jobChip(it.id, it.label.slice(0, 40)))");
  });

  it("the tap is handled after the vacancy chip and before any link", () => {
    const chat = code(read("components/app/conversation/chat/conversation-chat.tsx"));
    const vacancy = chat.indexOf("chip.id.startsWith(VACANCY_CHIP_PREFIX)");
    const job = chat.indexOf("chip.id.startsWith(JOB_CHIP_PREFIX)");
    const link = chat.indexOf('chip.id.startsWith("link:")', job);
    expect(vacancy).toBeGreaterThan(-1);
    expect(job).toBeGreaterThan(vacancy);
    expect(link).toBeGreaterThan(job);
    const branch = chat.slice(job, link);
    expect(branch).toContain("jobChipTarget(chip.id, worldRef.current !== null)");
    expect(branch).toContain('if (target?.kind === "open") worldRef.current?.openEntity(target.ref);');
  });
});

describe("7 — the one new sentence", () => {
  it("exists, as real copy, in every catalogue that carries the panel", () => {
    for (const locale of ["lt", "en", "ru", "nl", "de", "da", "et", "lv", "no", "pl", "sv", "uk"]) {
      const json = JSON.parse(read(`messages/${locale}.json`)) as {
        workspace: { panel: Record<string, string> };
      };
      const text = json.workspace.panel.unavailablePersonOffRoster ?? "";
      expect(text, locale).not.toBe("");
      expect(text, locale).not.toMatch(/^\[EN\]/);
    }
  });

  it("never claims the person is not on the viewer's team", () => {
    const en = JSON.parse(read("messages/en.json")) as { workspace: { panel: Record<string, string> } };
    expect(en.workspace.panel.unavailablePersonOffRoster.toLowerCase()).not.toMatch(/not on your|not in your/);
  });
});
