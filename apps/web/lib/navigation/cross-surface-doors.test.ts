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
import { WORLD_STATIC_LAYERS, readWorldAddress } from "@/lib/market-map/world-address";
import {
  isOrganizationScopedDestination,
  keepWorkspaceParam,
  linkedWorkspaceParam,
  linkedWorkspaceState,
  rowWorkspaceOf,
} from "@/lib/navigation/workspace-href";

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
    // the layer: the door's address names the vacancy layer, the map's one
    // address reader (#4129) accepts it, and the map offers it only when its
    // data exists
    const href = professionMapHref("painter") as string;
    const asked = readWorldAddress(new URLSearchParams(href.slice(href.indexOf("?") + 1)));
    expect(asked.layer).toBe(MAP_VACANCY_LAYER);
    expect(WORLD_STATIC_LAYERS).toContain(MAP_VACANCY_LAYER);
    expect(world).toContain("const asked = readWorldAddress(new URLSearchParams(window.location.search)");
    expect(world).toContain("const offered = [...WORLD_LAYERS, ...STATIC_LAYER_ORDER.filter((k) => staticLayers?.[k])];");
    expect(world).toContain("const STATIC_LAYER_ORDER: readonly StaticLayerKey[] = WORLD_STATIC_LAYERS;");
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
    expect(page.split(`<MoveSimulation key={moveSimulationKey} workspaceId={currentOrg} initialFromId={moveSimulationSource} switchWorkspace={moveSimulationSwitch} />`).length - 1).toBe(2);
    const sim = read("components/app/move-simulation.tsx");
    expect(sim).toContain(`<section id="${MOVE_SIMULATION_ANCHOR}"`);
    expect(sim).toContain("const askedFromId = workspaceId === null ? null : initialFromId;");
    expect(sim).toContain("const [open, setOpen] = useState(askedFromId !== null);");
    expect(sim).toContain("const source = moveSourceIn(r.projects, asked);");
    expect(sim).toContain("if (source) pickFrom(source);");
    // the same guarded read every other choice of a source goes through
    expect(sim).toContain("() => loadGroupMovePeople({ fromProjectId: id, expectedWorkspaceId }),");
  });
});

describe("the door from a project opened without a workspace in its address", () => {
  const OTHER_ORG = "55555555-5555-4555-8555-555555555555";
  const workspaces = [
    { id: "personal", kind: "personal", name: "" },
    { id: ORG, kind: "organization", name: "Alfa" },
    { id: OTHER_ORG, kind: "organization", name: "Beta" },
  ];
  /** The project page's own binding of the door (`moveWorkspace`). */
  const door = (projectOrg: string | null, urlOrg: string | null) =>
    keepWorkspaceParam(moveSimulationHref(PROJECT), rowWorkspaceOf(projectOrg, workspaces) ?? urlOrg);
  /** What the planning page's gate answers for that address in a workspace. */
  const gate = (href: string, active: string) =>
    linkedWorkspaceState(
      (() => {
        const linked = linkedWorkspaceParam(new URL(href, "https://x.test").searchParams);
        return linked.kind === "one" ? linked.id : null;
      })(),
      workspaces,
      active,
      true,
    );

  it("names the project's own organization and keeps the asked source", () => {
    expect(door(ORG, null)).toBe(`/dashboard/company/planning?move=${PROJECT}&org=${ORG}#move-simulation`);
  });

  it("from the personal workspace, or another organization's, the planning page offers the switch before any read", () => {
    expect(gate(door(ORG, null), "personal")).toMatchObject({ kind: "changed", organizationId: ORG });
    expect(gate(door(ORG, null), OTHER_ORG)).toMatchObject({ kind: "changed", organizationId: ORG });
    // a project of another organization than the one the page was opened in
    expect(gate(door(ORG, OTHER_ORG), OTHER_ORG)).toMatchObject({ kind: "changed", organizationId: ORG });
    // already there: the page renders and the simulation takes the source
    expect(gate(door(ORG, null), ORG)).toEqual({ kind: "none" });
  });

  it("an organization that is not one of the person's workspaces binds nothing of its own", () => {
    const foreign = "66666666-6666-4666-8666-666666666666";
    expect(door(foreign, null)).toBe(moveSimulationHref(PROJECT));
    expect(door(null, null)).toBe(moveSimulationHref(PROJECT));
    expect(door(foreign, ORG)).toBe(`/dashboard/company/planning?move=${PROJECT}&org=${ORG}#move-simulation`);
  });

  it("the project page binds the door that way, and gives a merged duplicate none", () => {
    const page = read("app/[locale]/dashboard/projects/[id]/page.tsx");
    expect(page).toMatch(
      /const moveWorkspace =\s+rowWorkspaceOf\(ops\.project\.organizationId, \(await getWorkspaceContext\(\)\)\.workspaces\) \?\? currentOrg;/,
    );
    expect(page).toContain("bindMove: (href) => keepWorkspaceParam(href, moveWorkspace),");
    expect(page).toContain("merged: mergedInto !== null,");
    // the page knows the merge before it builds the view
    const known = page.lastIndexOf("const mergedInto = canonicalOf.get(id) ?? null;");
    expect(known).toBeGreaterThan(page.indexOf("export default async function ProjectStadiumPage"));
    expect(known).toBeLessThan(page.indexOf("buildProjectTeamView({"));
    const model = read("lib/projects/team-view-model.ts");
    expect(model).toContain("? (input.bindMove ?? bind)(moveSimulationHref(projectId))");
  });

  it("without an organization workspace the planning page hands over no source, and the simulation is new after a switch", () => {
    const page = read("app/[locale]/dashboard/company/planning/page.tsx");
    expect(page).toContain("const moveSimulationSource = currentOrg ? moveSource : null;");
    expect(page).toContain('const moveSimulationKey = currentOrg ?? "personal";');
    expect(page).not.toContain("initialFromId={moveSource}");
  });

  it("the asked source waits for a list that answered: a retry after a failed read still takes it", () => {
    const sim = read("components/app/move-simulation.tsx");
    expect(sim).toContain("const askedSource = useRef(askedFromId);");
    expect(sim).toContain("function loadProjects(asked: string | null = askedSource.current) {");
    // cleared only in the answer that carried a list, never before it
    const load = sim.slice(sim.indexOf("function loadProjects("), sim.indexOf("function pickFrom("));
    expect(load.split("askedSource.current = null;").length - 1).toBe(1);
    expect(load.indexOf('if (r.kind !== "ok") return setNotice(noticeOf(r.kind));')).toBeLessThan(load.indexOf("askedSource.current = null;"));
    expect(load.indexOf("setProjects(r.projects);")).toBeLessThan(load.indexOf("askedSource.current = null;"));
    expect(load).toContain("if (askedSource.current) loadProjects();");
    // the retry and a reopening ask through the same default
    expect(sim).toContain("onClick={() => loadProjects()}");
    expect(sim).toContain("if (next && projects === null) loadProjects();");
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
