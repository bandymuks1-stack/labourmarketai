import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DIRECTION_TAB_HREF,
  MAP_PROFESSION_PARAM,
  MAP_VACANCY_LAYER,
  MARKET_MAP_HREF,
  MOVE_SIMULATION_ANCHOR,
  MOVE_SOURCE_PARAM,
  PROJECT_TEAM_ANCHOR,
  mapProfessionParam,
  moveSimulationHref,
  moveSourceIn,
  moveSourceParam,
  professionMapHref,
  projectTeamHref,
} from "@/lib/navigation/cross-surface-doors";
import { isOrganizationScopedDestination, keepWorkspaceParam } from "@/lib/navigation/workspace-href";

/**
 * FN-11.3 — the vision surfaces lead into each other. Every door is an
 * address its destination really answers: the tests below read the
 * destinations' own source for the parameter and the anchor each href names.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ORG = "33333333-3333-4333-8333-333333333333";

describe("the map opened on one profession's vacancies", () => {
  it("names the vacancy layer and a catalogue profession", () => {
    expect(professionMapHref("painter")).toBe("/dashboard/market-map?layer=jobs&profession=painter");
    expect(professionMapHref("heavy_equipment_operator")).toBe(
      "/dashboard/market-map?layer=jobs&profession=heavy_equipment_operator",
    );
  });

  it("no address for words that are not a catalogue slug", () => {
    for (const bad of [null, undefined, "", "LLM programuotojas", "painter&layer=work", "../admin", "Painter"]) {
      expect(professionMapHref(bad as string | null), String(bad)).toBeNull();
    }
  });

  it("the page reads the profession once: a repeated or foreign value asks for nothing", () => {
    expect(mapProfessionParam("painter")).toBe("painter");
    expect(mapProfessionParam(" painter ")).toBe("painter");
    expect(mapProfessionParam(["painter", "welder"])).toBeNull();
    expect(mapProfessionParam("not-a-profession")).toBeNull();
    expect(mapProfessionParam(undefined)).toBeNull();
  });

  it("the map really restores both parameters", () => {
    const world = read("components/app/market-map/world-discovery.tsx");
    // the layer: read from the address, offered only when its data exists
    expect(world).toContain('const asked = params.get("layer");');
    expect(world).toContain(`const STATIC_LAYER_ORDER: readonly StaticLayerKey[] = ["${MAP_VACANCY_LAYER}", "territory"];`);
    // a layer or time choice keeps every other parameter, the profession too
    expect(world).toContain("[...url.searchParams].filter(([k]) => k !== param)");
    // the profession: read by the page and handed to the vacancy read
    const page = read("app/[locale]/dashboard/market-map/page.tsx");
    expect(page).toContain(`const askedProfession = (await searchParams)?.${MAP_PROFESSION_PARAM};`);
    expect(page).toContain("loadVacancyVolume(askedProfession)");
    const volume = read("lib/market-map/vacancy-volume.ts");
    expect(volume).toContain("readVacancyVolume(mapProfessionParam(askedProfession))");
    // the caller's own occupation stays the answer when nothing valid is asked
    expect(volume).toContain("const declared = asked ? null : await getPrimaryProfessionSlug();");
    expect(MARKET_MAP_HREF).toBe("/dashboard/market-map");
  });
});

describe("the move simulation opened from a project", () => {
  it("names the project as the source and lands on the simulation", () => {
    expect(moveSimulationHref(PROJECT)).toBe(`/dashboard/company/planning?move=${PROJECT}#move-simulation`);
    expect(MOVE_SOURCE_PARAM).toBe("move");
  });

  it("is an organization destination: the page's workspace stays on it", () => {
    expect(isOrganizationScopedDestination(moveSimulationHref(PROJECT))).toBe(true);
    expect(keepWorkspaceParam(moveSimulationHref(PROJECT), ORG)).toBe(
      `/dashboard/company/planning?move=${PROJECT}&org=${ORG}#move-simulation`,
    );
  });

  it("the page takes one project id and nothing else", () => {
    expect(moveSourceParam(PROJECT)).toBe(PROJECT);
    for (const bad of [undefined, null, "", "p1", [PROJECT, OTHER], `${PROJECT}'--`]) {
      expect(moveSourceParam(bad), String(bad)).toBeNull();
    }
  });

  it("the simulation takes the asked source only from the list it read for this viewer", () => {
    const list = [{ projectId: PROJECT }, { projectId: OTHER }];
    expect(moveSourceIn(list, PROJECT)).toBe(PROJECT);
    // another organization's project, or one already completed, is not in the list
    expect(moveSourceIn(list, "44444444-4444-4444-8444-444444444444")).toBe("");
    // nowhere to move to
    expect(moveSourceIn([{ projectId: PROJECT }], PROJECT)).toBe("");
    expect(moveSourceIn([], PROJECT)).toBe("");
    expect(moveSourceIn(list, null)).toBe("");
  });

  it("the planning page hands the parameter over and the simulation answers it", () => {
    const page = read("app/[locale]/dashboard/company/planning/page.tsx");
    expect(page).toContain(`${MOVE_SOURCE_PARAM}: rawMove } = await searchParams;`);
    expect(page).toContain("const moveSource = moveSourceParam(rawMove);");
    expect(page.match(/<MoveSimulation workspaceId=\{currentOrg\} initialFromId=\{moveSource\} switchWorkspace=\{moveSimulationSwitch\} \/>/g)?.length).toBe(2);
    const sim = read("components/app/move-simulation.tsx");
    expect(sim).toContain(`<section id="${MOVE_SIMULATION_ANCHOR}"`);
    expect(sim).toContain("const [open, setOpen] = useState(initialFromId !== null);");
    expect(sim).toContain("const source = moveSourceIn(r.projects, asked);");
    expect(sim).toContain("if (source) pickFrom(source);");
    // the same guarded read every other choice of a source goes through
    expect(sim).toContain("() => loadGroupMovePeople({ fromProjectId: id, expectedWorkspaceId }),");
  });
});

describe("back from the simulation to a project's team", () => {
  it("opens the project's page at its people", () => {
    expect(projectTeamHref(PROJECT)).toBe(`/dashboard/projects/${PROJECT}#stadium-field`);
    expect(read("app/[locale]/dashboard/projects/[id]/page.tsx")).toContain(`<section id="${PROJECT_TEAM_ANCHOR}"`);
  });

  it("both sides of the answer lead there, in the simulation's workspace", () => {
    const sim = read("components/app/move-simulation.tsx");
    expect(sim).toContain('keepWorkspaceParam(projectTeamHref(projectId) as "/dashboard", workspaceId)');
    expect(sim).toContain("href={teamHref(from.projectId, workspaceId)}");
    expect(sim).toContain("href={teamHref(to.projectId, workspaceId)}");
    expect(keepWorkspaceParam(projectTeamHref(PROJECT), ORG)).toBe(
      `/dashboard/projects/${PROJECT}?org=${ORG}#stadium-field`,
    );
  });
});

describe("the person's own card leads on", () => {
  it("to the direction block the profile really has", () => {
    expect(DIRECTION_TAB_HREF).toBe("/dashboard/profile?tab=direction");
    const profile = read("app/[locale]/dashboard/profile/page.tsx");
    expect(profile).toContain('"direction"');
    expect(profile).toContain('{tab === "direction" ? (');
  });

  it("the card's NEXT lens holds the two doors; the direction one only where the caller says the block exists", () => {
    const card = read("components/app/worker-player-card.tsx");
    expect(card).toContain('directionDoor ? door(DIRECTION_TAB_HREF, "player-card-next-direction", labels.modes.doorDirection) : null');
    expect(card).toContain('door(MARKET_MAP_HREF, "player-card-next-map", labels.modes.doorMap)');
    // the shared door: 44 px, and never on the public sample card
    expect(card).toMatch(/const door = \(href: string, testid: string, text: string\) =>\s*sample \? null/);
    expect(card).toContain("inline-flex min-h-11 w-fit items-center rounded-full");
    // the block exists for a person with a worker row: both mounts say so from their own read
    expect(read("components/app/workspace/player-card-result.tsx")).toContain("directionDoor={view.workEditor !== null}");
    expect(read("app/[locale]/dashboard/journal/page.tsx")).toMatch(/<WorkerPlayerCard[\s\S]{0,400}directionDoor\b/);
  });

  it("the labels are the destinations' own names, in every locale the card speaks", () => {
    const labels = read("lib/player-card/labels.ts");
    expect(labels).toContain('doorDirection: tQuickNav("direction")');
    expect(labels).toContain('doorMap: tMap("pageTitle")');
    for (const locale of ["lt", "en", "de", "nl", "pl", "ru", "sv", "da", "uk"]) {
      const m = JSON.parse(read(`messages/${locale}.json`)) as {
        playerCard?: unknown;
        quickNav?: { direction?: string };
        marketMap?: { pageTitle?: string };
      };
      expect(m.playerCard, locale).toBeTruthy();
      expect(typeof m.quickNav?.direction, `${locale}.quickNav.direction`).toBe("string");
      expect(typeof m.marketMap?.pageTitle, `${locale}.marketMap.pageTitle`).toBe("string");
    }
  });
});
