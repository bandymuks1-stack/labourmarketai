import { describe, expect, it } from "vitest";

import { readMapRequest } from "@/lib/conversation/map-request";
import { worldFocus } from "@/lib/market-map/world-address";
import { demandPeriod, projectPeriod } from "@/lib/market-map/world-time";
import {
  buildWorkspaceMapView,
  clusterWorkspaceEntities,
  parseWorkspaceMapFocus,
  readInFull,
  workspaceMapReadKey,
  type WorkspaceMapRow,
} from "./workspace-map-model";
import {
  INITIAL_WORLD_STATE,
  mapFocusOf,
  worldStateReducer,
  type WorldMapFocus,
} from "./world-state";

/**
 * The workspace map under the conversation's focus (owner order 2026-12-19).
 *
 * The rule under test: a focus the conversation wrote into World State only
 * NARROWS what the map's own reads returned. It never adds a row, never places
 * a row somewhere it is not, and what a chosen time cannot be told for is
 * counted, not guessed.
 */

const TODAY = "2026-12-19";
const VILNIUS = worldFocus({ country: "LT", city: "vilnius" });
const KAUNAS = worldFocus({ country: "LT", city: "kaunas" });
const LT = worldFocus({ country: "LT", city: null });
const AMSTERDAM = worldFocus({ country: "NL", city: "amsterdam" });

function row(
  type: "job" | "project",
  id: string,
  country: string | null,
  at: { lat: number; lng: number } | null,
  precision: "city" | "country" = "city",
  period?: WorkspaceMapRow["period"],
): WorkspaceMapRow {
  return {
    ref: { type, id },
    label: id,
    country,
    at: at ? { lat: at.lat, lng: at.lng, precision, placeLabel: id } : null,
    ...(period ? { period } : {}),
  };
}

const ROWS: readonly WorkspaceMapRow[] = [
  row("project", "p-vilnius-now", "LT", VILNIUS, "city", projectPeriod("2026-01-01", "2027-06-30", "live")),
  row("project", "p-vilnius-done", "LT", VILNIUS, "city", projectPeriod("2025-01-01", "2025-06-30", "completed")),
  row("project", "p-kaunas-planned", "LT", KAUNAS, "city", projectPeriod("2027-03-01", null, "live")),
  row("project", "p-lt-undated", "LT", LT, "country"),
  row("project", "p-unplaced", "LT", null),
  row("job", "j-vilnius", "LT", VILNIUS, "city", demandPeriod({ start_earliest: "2026-12-01" })),
  row("job", "j-amsterdam", "NL", AMSTERDAM),
];

const view = (focus: WorldMapFocus | null) =>
  buildWorkspaceMapView({ rows: ROWS, home: null, layers: ["demand", "projects"], focus, today: TODAY });
const ids = (v: ReturnType<typeof view>) =>
  v.clusters.flatMap((c) => c.entities.map((e) => e.ref.id)).sort();

describe("the map's own view is unchanged", () => {
  it("without a focus it is exactly the clustered rows the reads returned", () => {
    const own = view(null);
    const placed = ROWS.filter((r) => r.at).map((r) => ({
      ref: r.ref,
      label: r.label,
      lat: r.at!.lat,
      lng: r.at!.lng,
      precision: r.at!.precision,
      placeLabel: r.at!.placeLabel,
    }));
    const before = clusterWorkspaceEntities(placed, 1, null);
    expect(own.clusters).toEqual(before.clusters);
    expect(own.unmapped).toBe(1);
    expect(own.focus).toBeNull();
    expect(own.frame).toBeNull();
    expect(own.timeUnknown).toBeNull();
  });
});

describe("a focus narrows, it never widens", () => {
  it("a layer keeps that layer's rows only", () => {
    expect(ids(view({ layer: "projects", place: null, time: null }))).toEqual([
      "p-kaunas-planned",
      "p-lt-undated",
      "p-vilnius-done",
      "p-vilnius-now",
    ]);
    expect(ids(view({ layer: "demand", place: null, time: null }))).toEqual(["j-amsterdam", "j-vilnius"]);
  });

  it("a city keeps the rows placed at that city, and frames it as the World map does", () => {
    const v = view({ layer: "projects", place: { country: "LT", city: "vilnius" }, time: null });
    expect(ids(v)).toEqual(["p-vilnius-done", "p-vilnius-now"]);
    // A row placed only at its country is not claimed for a city; an unplaced
    // row of the same country may be there, so it stays counted.
    expect(v.unmapped).toBe(1);
    expect(v.frame).toEqual(VILNIUS);
  });

  it("a country keeps every row in it, placed or approximate", () => {
    const v = view({ layer: null, place: { country: "LT", city: null }, time: null });
    expect(ids(v)).toEqual(["j-vilnius", "p-kaunas-planned", "p-lt-undated", "p-vilnius-done", "p-vilnius-now"]);
    expect(v.frame).toEqual(LT);
  });

  it("a time keeps the rows in it and counts the ones it cannot tell", () => {
    const now = view({ layer: "projects", place: null, time: "now" });
    expect(ids(now)).toEqual(["p-vilnius-now"]);
    // `p-lt-undated` and the unplaced project have no dates.
    expect(now.timeUnknown).toBe(2);
    expect(ids(view({ layer: "projects", place: null, time: "past" }))).toEqual(["p-vilnius-done"]);
    expect(ids(view({ layer: "projects", place: null, time: "planned" }))).toEqual(["p-kaunas-planned"]);
    expect(ids(view({ layer: "projects", place: null, time: "2027-03" }))).toEqual([
      "p-kaunas-planned",
      "p-vilnius-now",
    ]);
  });

  it("every focus is a subset of the map's own view", () => {
    const own = new Set(ids(view(null)));
    const layers = [null, "demand", "projects"] as const;
    const places = [null, { country: "LT", city: null }, { country: "LT", city: "vilnius" }, { country: "NL", city: null }];
    const times = [null, "past", "now", "planned", "undated", "2027-03"] as const;
    for (const layer of layers) {
      for (const place of places) {
        for (const time of times) {
          const v = view({ layer, place, time });
          for (const id of ids(v)) expect(own.has(id), `${id} added by a focus`).toBe(true);
          expect(v.unmapped).toBeLessThanOrEqual(view(null).unmapped);
        }
      }
    }
  });
});

describe("a focus is answered only from layers held in full (UNKNOWN ≠ 0)", () => {
  const VILNIUS_PROJECTS: WorldMapFocus = { layer: "projects", place: { country: "LT", city: "vilnius" }, time: null };
  const partly = (layers: readonly ("demand" | "projects")[], focus: WorldMapFocus) =>
    buildWorkspaceMapView({ rows: ROWS, home: null, layers, focus, today: TODAY });

  it("a layer read in part is not narrowed into a count: the map's own view comes back, with no focus", () => {
    const v = partly(["demand"], VILNIUS_PROJECTS);
    expect(v.focus).toBeNull();
    expect(v.frame).toBeNull();
    expect(ids(v)).toEqual(ids(view(null)));
  });

  it("no layer named needs every layer the map draws held in full", () => {
    const anywhere: WorldMapFocus = { layer: null, place: { country: "LT", city: "vilnius" }, time: null };
    expect(partly(["projects"], anywhere).focus).toBeNull();
    expect(partly(["demand", "projects"], anywhere).focus).toEqual(anywhere);
  });

  it("a capped list is whole only when no bucket reached its ceiling and every bucket was read", () => {
    expect(readInFull([99, 0], 100, true)).toBe(true);
    expect(readInFull([0, 0], 100, true)).toBe(true);
    // 100 working projects may be the first 100 of more.
    expect(readInFull([100, 3], 100, true)).toBe(false);
    expect(readInFull([3, 100], 100, true)).toBe(false);
    // The finished bucket could not be read.
    expect(readInFull([3, 0], 100, false)).toBe(false);
  });
});

describe("the focus that arrives from the browser is validated", () => {
  it("keeps what validates and leaves out what does not", () => {
    expect(parseWorkspaceMapFocus({ layer: "projects", place: { country: "lt", city: "Vilnius" }, time: "now" }, TODAY))
      .toEqual({ layer: "projects", place: { country: "LT", city: "vilnius" }, time: "now" });
    expect(parseWorkspaceMapFocus({ layer: "projects", place: { country: "XX" }, time: "soon" }, TODAY)).toEqual({
      layer: "projects",
      place: null,
      time: null,
    });
    // A month the time layer does not offer is no time.
    expect(parseWorkspaceMapFocus({ layer: null, place: null, time: "1999-01" }, TODAY)).toBeNull();
  });

  it("a layer this map does not draw is no focus at all", () => {
    expect(parseWorkspaceMapFocus({ layer: "supply", place: { country: "LT" } }, TODAY)).toBeNull();
    expect(parseWorkspaceMapFocus({ layer: "work" }, TODAY)).toBeNull();
    expect(parseWorkspaceMapFocus({ layer: "drop table" }, TODAY)).toBeNull();
  });

  it("anything else is the map's own view", () => {
    for (const input of [null, undefined, "projects", 42, [], {}]) {
      expect(parseWorkspaceMapFocus(input, TODAY)).toBeNull();
    }
  });
});

describe("World State drives the map's read", () => {
  it("a chat map request is a new read key: the map reads again, in place", () => {
    const request = readMapRequest("parodyk projektus Vilniuje", TODAY);
    const before = workspaceMapReadKey(INITIAL_WORLD_STATE.mapState.focus, INITIAL_WORLD_STATE.revision);
    const state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus: mapFocusOf(request) });
    const after = workspaceMapReadKey(state.mapState.focus, state.revision);
    expect(after).not.toBe(before);
    // …and the read it causes is the request's own narrowing. The written
    // name is the conversation's own; the server reads the place.
    expect(state.mapState.focus?.placeName).toBe("Vilnius");
    expect(parseWorkspaceMapFocus(state.mapState.focus, TODAY)).toEqual({
      layer: "projects",
      place: { country: "LT", city: "vilnius" },
      time: null,
    });
    expect(ids(view(state.mapState.focus))).toEqual(["p-vilnius-done", "p-vilnius-now"]);
  });

  it("a confirmed write is a new read key; the same focus keeps its framing", () => {
    const focus: WorldMapFocus = { layer: "projects", place: null, time: null };
    let state = worldStateReducer(INITIAL_WORLD_STATE, { kind: "update_map", focus });
    const before = workspaceMapReadKey(state.mapState.focus, state.revision);
    state = worldStateReducer(state, { kind: "record_change" });
    expect(workspaceMapReadKey(state.mapState.focus, state.revision)).not.toBe(before);
    expect(workspaceMapReadKey(state.mapState.focus, state.revision).split("#")[0]).toBe(before.split("#")[0]);
  });
});
