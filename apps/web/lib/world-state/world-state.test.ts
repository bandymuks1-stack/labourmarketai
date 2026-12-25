import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { readMapRequest } from "@/lib/conversation/map-request";
import { WORLD_STATE_SLOTS, AI_OPERATOR_ACTIONS } from "@/lib/product-gate/world-state";
import {
  INITIAL_WORLD_STATE,
  NO_MAP,
  SLOT_FIELDS,
  SLOTS_WRITTEN_IN_PRODUCTION,
  entityKey,
  mapFocusOf,
  mapTakesFocus,
  panelShowsEntity,
  sameEntity,
  worldStateReducer,
  type WorldState,
  type WorldStateAction,
} from "./world-state";

const WEB = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

/** The files that dispatch into World State in production. */
const DISPATCHERS = [
  "components/app/world-state/world-state-provider.tsx",
  "components/app/world-state/ai-workspace-bridge.tsx",
  "components/app/world-state/workspace-map.tsx",
];

/**
 * One action of every kind production dispatches, each found in a dispatching
 * file below — so this list cannot claim a write nothing makes.
 */
const VILNIUS = { country: "LT", city: "vilnius" } as const;
const PRODUCTION_ACTIONS: readonly WorldStateAction[] = [
  { kind: "open_object", ref: { type: "job", id: "req-1" } },
  { kind: "map_presence", layers: ["demand", "projects"] },
  { kind: "update_map", focus: { layer: "projects", place: VILNIUS, time: "now" } },
  { kind: "record_change" },
];

/**
 * World State — the runtime object against its own lock (W3).
 *
 * These are behaviour tests, not shape tests: the point is that the world can
 * only change in the ways the owner's lock allows, and that the panel and the
 * conversation can never disagree about what is selected.
 */

const JOB = { type: "job", id: "req-1" } as const;
const OTHER = { type: "job", id: "req-2" } as const;

describe("World State — slot coverage against the lock", () => {
  it("has a field for every slot the lock defines", () => {
    for (const slot of WORLD_STATE_SLOTS) {
      expect(SLOT_FIELDS[slot], `slot ${slot} has no field`).toBeTruthy();
      expect(INITIAL_WORLD_STATE).toHaveProperty(SLOT_FIELDS[slot]);
    }
  });

  it("declares honestly which slots production actually writes", () => {
    // The claim in the file header is testable: everything the file says it
    // does not write must still be at its empty value after the actions
    // production code can produce.
    let state: WorldState = INITIAL_WORLD_STATE;
    for (const action of PRODUCTION_ACTIONS) state = worldStateReducer(state, action);
    state = worldStateReducer(state, { kind: "close_object" });

    expect(state.aiGoal).toBeNull();
    expect(state.selectedEntities).toEqual([]);
    expect(state.activeActions).toEqual([]);

    for (const slot of SLOTS_WRITTEN_IN_PRODUCTION) {
      expect(WORLD_STATE_SLOTS).toContain(slot);
    }
    // A slot that is not declared written stays at its empty value.
    for (const slot of WORLD_STATE_SLOTS) {
      if ((SLOTS_WRITTEN_IN_PRODUCTION as readonly string[]).includes(slot)) continue;
      const field = SLOT_FIELDS[slot] as keyof WorldState;
      expect(state[field], `${slot} is written but not declared`).toEqual(INITIAL_WORLD_STATE[field]);
    }
  });

  it("a slot is declared written only when a dispatched action really writes it", () => {
    const sources = DISPATCHERS.map(read).join("\n");
    for (const action of PRODUCTION_ACTIONS) {
      expect(sources, `${action.kind} is never dispatched`).toContain(`kind: "${action.kind}"`);
    }
    // `active_avatar` is written once, as the provider starts the world.
    expect(read(DISPATCHERS[0])).toMatch(/\.\.\.INITIAL_WORLD_STATE,\s*activeAvatarId: avatarId,/);

    for (const slot of SLOTS_WRITTEN_IN_PRODUCTION) {
      if (slot === "active_avatar") continue;
      const field = SLOT_FIELDS[slot] as keyof WorldState;
      const writtenBy = PRODUCTION_ACTIONS.filter((action) => {
        const before = PRODUCTION_ACTIONS.slice(0, PRODUCTION_ACTIONS.indexOf(action)).reduce(
          worldStateReducer,
          INITIAL_WORLD_STATE,
        );
        return worldStateReducer(before, action)[field] !== before[field];
      });
      expect(writtenBy.length, `nothing dispatched writes ${slot}`).toBeGreaterThan(0);
    }
  });
});

describe("World State — the AI may never change the page", () => {
  it("has no action that could navigate", () => {
    // The alphabet IS the guarantee. Every reducer action maps onto one of the
    // lock's operator actions plus `set_avatar` (who the world belongs to);
    // there is no route, page or workspace action to reach for.
    const kinds = [
      "set_avatar",
      "open_object",
      "close_object",
      "change_world_state",
      "update_map",
      "show_information",
      "return_to_conversation",
      "map_presence",
      "record_change",
    ] as const satisfies readonly WorldStateAction["kind"][];
    // Facts the workspace reports about itself, not operator actions: whose
    // world it is, whether a map is on screen, that a confirmed write landed.
    const REPORTS = new Set<string>(["set_avatar", "map_presence", "record_change"]);
    for (const k of kinds) {
      if (REPORTS.has(k)) continue;
      expect(AI_OPERATOR_ACTIONS, `${k} is not an operator action`).toContain(k);
    }
    expect(kinds).not.toContain("navigate");
    expect(kinds).not.toContain("open_page");
    // The world-state source has no other kind than these.
    const declared = [...read("lib/world-state/world-state.ts").matchAll(/readonly kind: "([a-z_]+)"/g)].map((m) => m[1]);
    expect([...declared].sort()).toEqual([...kinds].sort());
  });

  it("the AI's hand on World State cannot navigate either", () => {
    const bridge = read("components/app/world-state/ai-workspace-bridge.tsx");
    expect(bridge).not.toMatch(/useRouter|router\.push|redirect\(|<Link\b|href=/);
  });
});

describe("World State — selection", () => {
  it("open_object focuses the entity, opens the panel on it and scopes the conversation", () => {
    const state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    expect(state.activeEntity).toEqual(JOB);
    expect(state.contextPanel).toEqual({ mode: "entity", ref: JOB });
    // The panel and the conversation must never disagree about the subject.
    expect(state.conversationState.aboutEntity).toEqual(JOB);
    expect(panelShowsEntity(state)).toBe(true);
  });

  it("re-opening the SAME entity is a no-op (identity, not a new object)", () => {
    const first = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    const again = worldStateReducer(first, { kind: "open_object", ref: { ...JOB } });
    expect(again).toBe(first);
  });

  it("switching entity drops the previous entity's actions", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    state = worldStateReducer(state, { kind: "show_information", actions: ["express_interest"] });
    expect(state.activeActions).toEqual(["express_interest"]);

    state = worldStateReducer(state, { kind: "open_object", ref: OTHER });
    // Offering the previous demand's action against a different demand is the
    // exact class of bug this clears.
    expect(state.activeActions).toEqual([]);
    expect(state.activeEntity).toEqual(OTHER);
  });

  it("close_object returns the panel to the work context and unscopes the conversation", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    state = worldStateReducer(state, { kind: "close_object" });
    expect(state.activeEntity).toBeNull();
    expect(state.contextPanel).toEqual({ mode: "work_context" });
    expect(state.conversationState.aboutEntity).toBeNull();
    expect(panelShowsEntity(state)).toBe(false);
  });

  it("closing when nothing is open is a no-op", () => {
    const closed = worldStateReducer(INITIAL_WORLD_STATE, { kind: "close_object" });
    expect(closed).toBe(INITIAL_WORLD_STATE);
  });

  it("return_to_conversation KEEPS the selection", () => {
    const open = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    const back = worldStateReducer(open, { kind: "return_to_conversation" });
    // "Tolimesnis pokalbis vyksta apie pasirinktą objektą" — going back to the
    // conversation must not silently forget what the conversation is about.
    expect(back.activeEntity).toEqual(JOB);
    expect(back).toBe(open);
  });
});

describe("World State — the map (update_map, map_presence)", () => {
  const VILNIUS_PROJECTS = { layer: "projects", place: VILNIUS, time: "now" } as const;

  it("starts with no map on screen and nothing asked of it", () => {
    expect(INITIAL_WORLD_STATE.mapState).toEqual(NO_MAP);
    expect(INITIAL_WORLD_STATE.revision).toBe(0);
  });

  it("update_map writes the focus and the same focus as filter dimensions, in one transition", () => {
    const state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus: VILNIUS_PROJECTS });
    expect(state.mapState.focus).toEqual(VILNIUS_PROJECTS);
    expect(state.mapState.asked).toBe(1);
    expect(state.activeFilters).toEqual({ objectType: "projects", location: "LT/vilnius", time: "now" });
    // Nothing else moves: the selection, the panel and the conversation stay.
    expect(state.activeEntity).toBeNull();
    expect(state.contextPanel).toEqual(INITIAL_WORLD_STATE.contextPanel);
    expect(state.revision).toBe(0);
  });

  it("a later request replaces the map's dimensions; a part it does not state is not kept", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus: VILNIUS_PROJECTS });
    state = worldStateReducer(state, {
      kind: "update_map",
      focus: { layer: "demand", place: { country: "NL", city: null }, time: null },
    });
    expect(state.activeFilters).toEqual({ objectType: "demand", location: "NL" });
    expect(state.mapState.focus).toEqual({ layer: "demand", place: { country: "NL", city: null }, time: null });
  });

  it("keeps a dimension the map does not own", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, {
      kind: "change_world_state",
      dimension: "skill",
      value: "welding",
    });
    state = worldStateReducer(state, { kind: "update_map", focus: VILNIUS_PROJECTS });
    state = worldStateReducer(state, { kind: "update_map", focus: null });
    expect(state.activeFilters).toEqual({ skill: "welding" });
  });

  it("null — or a focus that asks for nothing — returns the map to its own view", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus: VILNIUS_PROJECTS });
    state = worldStateReducer(state, { kind: "update_map", focus: { layer: null, place: null, time: "any" } });
    expect(state.mapState.focus).toBeNull();
    expect(state.activeFilters).toEqual({});
  });

  it("the same focus again is still a request: counted, so the map frames it again — nothing else moves", () => {
    const first = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus: VILNIUS_PROJECTS });
    const again = worldStateReducer(first, {
      kind: "update_map",
      focus: { ...VILNIUS_PROJECTS, place: { ...VILNIUS } },
    });
    expect(again.mapState.asked).toBe(first.mapState.asked + 1);
    expect({ ...again, mapState: { ...again.mapState, asked: 0 } }).toEqual({
      ...first,
      mapState: { ...first.mapState, asked: 0 },
    });
  });

  it("a city's written name rides with the focus, only beside a city, and never as a filter", () => {
    const state = worldStateReducer(INITIAL_WORLD_STATE, {
      kind: "update_map",
      focus: { layer: "projects", place: { country: "LT", city: "siauliai" }, placeName: "Šiauliai", time: null },
    });
    expect(state.mapState.focus?.placeName).toBe("Šiauliai");
    expect(state.activeFilters).toEqual({ objectType: "projects", location: "LT/siauliai" });
    const country = worldStateReducer(INITIAL_WORLD_STATE, {
      kind: "update_map",
      focus: { layer: "projects", place: { country: "LT", city: null }, placeName: "Šiauliai", time: null },
    });
    expect(country.mapState.focus).toEqual({ layer: "projects", place: { country: "LT", city: null }, time: null });
  });

  it("map_presence records the layers the map on screen holds in full, and that it left", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "map_presence", layers: [] });
    expect(state.mapState.onScreen).toEqual([]);
    state = worldStateReducer(state, { kind: "map_presence", layers: ["demand"] });
    expect(state.mapState.onScreen).toEqual(["demand"]);
    expect(worldStateReducer(state, { kind: "map_presence", layers: ["demand"] })).toBe(state);
    state = worldStateReducer(state, { kind: "map_presence", layers: null });
    expect(state.mapState.onScreen).toBeNull();
  });

  it("the map on screen takes a request in place only for a layer it holds in full", () => {
    const drawn = { ...NO_MAP, onScreen: ["demand", "projects"] as const };
    expect(mapTakesFocus(drawn, VILNIUS_PROJECTS)).toBe(true);
    expect(mapTakesFocus(drawn, { layer: null, place: VILNIUS, time: null })).toBe(true);
    // People and the person's own work are the World map page's layers.
    expect(mapTakesFocus(drawn, { layer: "supply", place: null, time: null })).toBe(false);
    expect(mapTakesFocus(drawn, { layer: "work", place: null, time: null })).toBe(false);
    // A map whose reads have not answered — or no map at all — takes nothing.
    expect(mapTakesFocus({ ...NO_MAP, onScreen: [] }, VILNIUS_PROJECTS)).toBe(false);
    expect(mapTakesFocus(NO_MAP, VILNIUS_PROJECTS)).toBe(false);
    // Projects read in part (a bucket at its ceiling, or the finished bucket
    // unread) are not held in full: the World map page answers.
    expect(mapTakesFocus({ ...NO_MAP, onScreen: ["demand"] }, VILNIUS_PROJECTS)).toBe(false);
  });

  it("no layer asks for everything the map draws: every one of its layers must be held in full", () => {
    const anywhere = { layer: null, place: VILNIUS, time: null } as const;
    expect(mapTakesFocus({ ...NO_MAP, onScreen: ["demand", "projects"] }, anywhere)).toBe(true);
    // Demand not held in full (the viewer's own needs, which only the World
    // map page draws), or projects not — the answer would leave rows out.
    expect(mapTakesFocus({ ...NO_MAP, onScreen: ["projects"] }, anywhere)).toBe(false);
    expect(mapTakesFocus({ ...NO_MAP, onScreen: ["demand"] }, anywhere)).toBe(false);
  });

  it("builds the focus from #4129's map request — what was read, never what was said back", () => {
    const focus = mapFocusOf(readMapRequest("parodyk projektus Vilniuje kovo mėnesį", "2026-12-19"));
    expect(focus?.layer).toBe("projects");
    expect(focus?.place).toEqual({ country: "LT", city: "vilnius" });
    expect(focus?.time).toMatch(/^\d{4}-03$/);
    // The city in the words the answer says it in, not the table's key.
    expect(mapFocusOf(readMapRequest("parodyk projektus Šiauliuose", "2026-12-19"))?.placeName).toBe("Šiauliai");
    const narnia = readMapRequest("show projects in Narnia", "2026-12-19");
    expect(narnia.unreadPlace).toBeTruthy();
    expect(mapFocusOf(narnia)).toEqual({ layer: "projects", place: null, time: null });
  });
});

describe("World State — a confirmed write moves the revision", () => {
  it("record_change counts, and touches nothing else", () => {
    const open = worldStateReducer(INITIAL_WORLD_STATE, { kind: "open_object", ref: JOB });
    const once = worldStateReducer(open, { kind: "record_change" });
    const twice = worldStateReducer(once, { kind: "record_change" });
    expect(once.revision).toBe(1);
    expect(twice.revision).toBe(2);
    expect({ ...twice, revision: 0 }).toEqual({ ...open, revision: 0 });
  });
});

describe("World State — filters (the general transition)", () => {
  it("change_world_state sets and clears a dimension", () => {
    let state = worldStateReducer(INITIAL_WORLD_STATE, {
      kind: "change_world_state",
      dimension: "location",
      value: "Amsterdam",
    });
    expect(state.activeFilters).toEqual({ location: "Amsterdam" });

    state = worldStateReducer(state, {
      kind: "change_world_state",
      dimension: "location",
      value: null,
    });
    expect(state.activeFilters).toEqual({});
  });
});

describe("entity identity", () => {
  it("compares by type AND id", () => {
    expect(sameEntity(JOB, { ...JOB })).toBe(true);
    expect(sameEntity(JOB, OTHER)).toBe(false);
    expect(sameEntity(JOB, { type: "person", id: JOB.id })).toBe(false);
    expect(sameEntity(null, null)).toBe(true);
    expect(sameEntity(JOB, null)).toBe(false);
  });

  it("keys are stable and type-scoped", () => {
    expect(entityKey(JOB)).toBe("job:req-1");
    expect(entityKey({ type: "person", id: "req-1" })).not.toBe(entityKey(JOB));
  });
});
