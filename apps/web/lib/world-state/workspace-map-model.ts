/**
 * WORKSPACE MAP — pure model (W6).
 *
 * The lock (`WORLD_STATE_UX_ARCHITECTURE_V1`) says the map is not a separate
 * screen: it is one of the three parts of the ONE workspace, and it REACTS to
 * World State. This module gives that a testable shape: real entities with
 * real (city-precision) coordinates, grouped per city so a busy market renders
 * as counted clusters — never as a hundred overlapping pins.
 *
 * HONESTY:
 *  - only entities whose location actually RESOLVES appear; an unmappable row
 *    is counted in `unmapped`, never invented onto the map;
 *  - precision is carried (`city` vs `country` centroid) so the UI can say
 *    "apytikslė vieta" instead of implying an address;
 *  - a cluster's count is the number of REAL entities behind it.
 *
 * THE CONVERSATION'S FOCUS (owner order 2026-12-19). When the conversation asks
 * the map for a layer, a place or a time (#4129's map request, held in World
 * State as `mapState.focus`), the SAME reads are narrowed to it here: rows of
 * another layer, outside the place or outside the time are left out, and what
 * cannot be told for a time is counted, never guessed. A focus only ever
 * removes rows from what the reads returned — it can never add one.
 *
 * Pure: no IO, no leaflet, no React.
 */

import { worldFocus, worldPlace, type WorldFocus } from "@/lib/market-map/world-address";
import type { WorldLayer } from "@/lib/market-map/world-model";
import {
  UNDATED_PERIOD,
  isOfferableWorldMonth,
  isWorldMonth,
  matchesWorldTime,
  parseWorldTime,
  phaseOf,
  type WorldPeriod,
} from "@/lib/market-map/world-time";
import {
  WORKSPACE_MAP_LAYERS,
  answersFocusInFull,
  type EntityRef,
  type WorkspaceMapLayer,
  type WorldMapFocus,
} from "./world-state";

/**
 * THE ENTITY TYPES THE MAP DRAWS — exactly the ones `loadWorkspaceMap` emits
 * (its pins are typed by this list, so a pin of another type does not
 * compile). A selection of any other type has no place on this map, so the
 * Context Panel does not mount the map for it: the person's other pins, with
 * no marker for the selected object and nothing to fly to, would read as that
 * object's location. Drawing a new type is two edits: its pins in
 * `map-actions.ts` and its name here.
 */
export const MAPPED_ENTITY_TYPES = ["job", "project"] as const;
export type MappedEntityType = (typeof MAPPED_ENTITY_TYPES)[number];

/** Whether the map can show a selection of this type at all. */
export function isMappedEntityType(type: string): type is MappedEntityType {
  return (MAPPED_ENTITY_TYPES as readonly string[]).includes(type);
}

export interface WorkspaceMapEntity {
  /** Only a type the map draws (`MAPPED_ENTITY_TYPES`). */
  readonly ref: EntityRef & { readonly type: MappedEntityType };
  /** Short human label (company / project title) — already localized. */
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
  /** `city` = named city resolved; `country` = country centroid (approximate). */
  readonly precision: "city" | "country";
  /** The place name shown in the cluster popup. */
  readonly placeLabel: string;
}

/** One rendered marker: a place with 1..n real entities. */
export interface WorkspaceMapCluster {
  readonly key: string;
  readonly lat: number;
  readonly lng: number;
  readonly placeLabel: string;
  readonly precision: "city" | "country";
  readonly entities: readonly WorkspaceMapEntity[];
}

/** The viewer's OWN market anchor — their stated location, country- or
 *  city-precision. Private to their own view (never another user's data),
 *  drawn as a distinct home marker so the map is centred on THEIR market
 *  even when every visible opportunity is elsewhere (owner audit §9.2:
 *  a Lithuanian worker must not open a map of the Netherlands). */
export interface WorkspaceMapHome {
  readonly lat: number;
  readonly lng: number;
  readonly precision: "city" | "country";
  readonly placeLabel: string;
}

export interface WorkspaceMapView {
  readonly clusters: readonly WorkspaceMapCluster[];
  /** Real rows that could not be placed — reported, never faked. */
  readonly unmapped: number;
  /** The viewer's own market anchor, when their location is stated. */
  readonly home: WorkspaceMapHome | null;
  /** The layers these reads hold IN FULL for this viewer (see
   *  `WORKSPACE_MAP_LAYERS`): only these answer the conversation's focus. A
   *  layer read in part may still be drawn in the map's own view. */
  readonly layers: readonly WorldLayer[];
  /** The focus the server validated and applied; `null` = the map's own view,
   *  also when the focus asked for a layer these reads do not hold in full. */
  readonly focus: WorldMapFocus | null;
  /** Where the map looks for a focused place; `null` = it fits the rows. */
  readonly frame: WorldFocus | null;
  /** Rows of the asked layer and place whose time is not known, so a chosen
   *  time leaves them out; `null` = no time was asked. */
  readonly timeUnknown: number | null;
}

// ═══════════════════════════════════════════════════════════════════════════
// The conversation's focus
// ═══════════════════════════════════════════════════════════════════════════

// The layers the workspace map draws are World State's (`WORKSPACE_MAP_LAYERS`
// in `world-state.ts`): the conversation decides against the same list.

const LAYER_OF_TYPE: Readonly<Record<string, WorkspaceMapLayer>> = { job: "demand", project: "projects" };

function workspaceLayerOf(value: unknown): WorkspaceMapLayer | null {
  return WORKSPACE_MAP_LAYERS.find((l) => l === value) ?? null;
}

/**
 * Read a focus that arrived from the browser. Untrusted: each part is
 * validated against the closed sets the map's own address uses
 * (`world-address.ts`), and a part that does not validate is left out — the
 * way the World map page reads its address. A layer the workspace map does
 * not draw is no focus at all: nothing is narrowed by a layer it cannot show.
 */
export function parseWorkspaceMapFocus(input: unknown, today: string | null): WorldMapFocus | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  if (raw.layer !== null && raw.layer !== undefined && workspaceLayerOf(raw.layer) === null) return null;
  const layer = workspaceLayerOf(raw.layer);
  const placeInput = raw.place && typeof raw.place === "object" ? (raw.place as Record<string, unknown>) : null;
  const place = placeInput ? worldPlace(placeInput.country, placeInput.city) : null;
  const parsed = parseWorldTime(raw.time);
  const time =
    parsed === null || parsed === "any"
      ? null
      : isWorldMonth(parsed) && (today === null || !isOfferableWorldMonth(parsed, today))
        ? null
        : parsed;
  if (layer === null && place === null && time === null) return null;
  return { layer, place, time };
}

/** One row a read returned, before the focus and the clustering. */
export interface WorkspaceMapRow {
  /** Only a type the map draws (`MAPPED_ENTITY_TYPES`). */
  readonly ref: EntityRef & { readonly type: MappedEntityType };
  readonly label: string;
  /** ISO-2, upper case; `null` when the row states none. */
  readonly country: string | null;
  /** Where it is drawn; `null` = no place the map can resolve (counted, never drawn). */
  readonly at: {
    readonly lat: number;
    readonly lng: number;
    readonly precision: "city" | "country";
    readonly placeLabel: string;
  } | null;
  /** The dates the row states. Read only when a time is asked; absent = none stated. */
  readonly period?: WorldPeriod;
}

const SAME_POINT = 1e-6;

/** Is a placed row inside the focused place? A city asks for that city's own
 *  point; a row placed only at its country is not claimed for any city. */
function inPlace(row: WorkspaceMapRow, place: NonNullable<WorldMapFocus["place"]>): boolean {
  if (row.country !== place.country) return false;
  if (!place.city) return true;
  if (!row.at || row.at.precision !== "city") return false;
  const city = worldFocus(place);
  return Math.abs(row.at.lat - city.lat) < SAME_POINT && Math.abs(row.at.lng - city.lng) < SAME_POINT;
}

/**
 * Did a capped list come back whole? Only when every bucket it was read in
 * came back under its ceiling — a bucket at its ceiling may hold more than it
 * returned (the project list's own `hasNext` rule) — and none failed.
 */
export function readInFull(bucketSizes: readonly number[], ceiling: number, everyBucketRead: boolean): boolean {
  return everyBucketRead && bucketSizes.every((n) => n < ceiling);
}

/**
 * The view the workspace map draws: the reads' rows, narrowed by the focus,
 * then grouped per place. Without a focus it is exactly the map's own view.
 *
 * A focus is applied only when `layers` hold what it asks for in full
 * (`answersFocusInFull`): a narrowed count from a list cut off by a ceiling, or
 * missing a source the World map page reads, could be a false zero. Otherwise
 * the map's own view comes back, with no focus — and the map returns World
 * State to it.
 */
export function buildWorkspaceMapView(input: {
  readonly rows: readonly WorkspaceMapRow[];
  readonly home: WorkspaceMapHome | null;
  /** The layers the reads hold in full. */
  readonly layers: readonly WorldLayer[];
  readonly focus: WorldMapFocus | null;
  /** The viewer's calendar day; needed only for a time. */
  readonly today: string | null;
}): WorkspaceMapView {
  const { rows, home, layers, today } = input;
  const focus = input.focus !== null && answersFocusInFull(layers, input.focus) ? input.focus : null;
  const time = focus?.time && today ? focus.time : null;
  let timeUnknown = 0;
  const kept = rows.filter((row) => {
    if (focus?.layer && LAYER_OF_TYPE[row.ref.type] !== focus.layer) return false;
    // A row with no place may still be in the place asked for: it stays
    // counted as unplaced, never drawn. A row whose country is known and
    // different is not there.
    if (focus?.place) {
      if (row.at ? !inPlace(row, focus.place) : row.country !== null && row.country !== focus.place.country) {
        return false;
      }
    }
    if (time && today) {
      const period = row.period ?? UNDATED_PERIOD;
      if (!matchesWorldTime(period, time, today)) {
        if (phaseOf(period, today) === "undated") timeUnknown += 1;
        return false;
      }
    }
    return true;
  });

  const entities: WorkspaceMapEntity[] = [];
  let unmapped = 0;
  for (const row of kept) {
    if (!row.at) {
      unmapped += 1;
      continue;
    }
    entities.push({
      ref: row.ref,
      label: row.label,
      lat: row.at.lat,
      lng: row.at.lng,
      precision: row.at.precision,
      placeLabel: row.at.placeLabel,
    });
  }
  const clustered = clusterWorkspaceEntities(entities, unmapped, home);
  return {
    ...clustered,
    layers,
    focus,
    frame: focus?.place ? worldFocus(focus.place) : null,
    timeUnknown: time ? timeUnknown : null,
  };
}

/** One string per focus: what the map was asked to show, never parsed back. */
export function workspaceMapFocusKey(focus: WorldMapFocus | null): string {
  if (!focus) return "own";
  return [focus.layer ?? "", focus.place?.country ?? "", focus.place?.city ?? "", focus.time ?? ""].join("|");
}

/**
 * What the workspace map reads under: the conversation's focus and World
 * State's revision. A new request, or a confirmed write anywhere in the
 * workspace, is a new key — and a new read.
 */
export function workspaceMapReadKey(focus: WorldMapFocus | null, revision: number): string {
  return `${workspaceMapFocusKey(focus)}#${revision}`;
}

/**
 * Group entities by their resolved coordinate (rounded to ~1km) — the honest
 * "cluster by place": three demands in Amsterdam become ONE marker with a
 * count of three, and clicking it lists the three real entities.
 */
export function clusterWorkspaceEntities(
  entities: readonly WorkspaceMapEntity[],
  unmapped: number,
  home: WorkspaceMapHome | null = null,
): Pick<WorkspaceMapView, "clusters" | "unmapped" | "home"> {
  const byPlace = new Map<string, WorkspaceMapEntity[]>();
  for (const e of entities) {
    const key = `${e.lat.toFixed(2)}|${e.lng.toFixed(2)}`;
    const list = byPlace.get(key) ?? [];
    list.push(e);
    byPlace.set(key, list);
  }
  const clusters: WorkspaceMapCluster[] = [...byPlace.entries()].map(([key, list]) => ({
    key,
    lat: list[0].lat,
    lng: list[0].lng,
    placeLabel: list[0].placeLabel,
    // A cluster is only city-precise when EVERY member is: one country-level
    // centroid in the group makes the pin approximate, and the UI must say so.
    precision: list.every((e) => e.precision === "city") ? "city" : "country",
    entities: list,
  }));
  // Deterministic order: biggest place first, then north→south for stability.
  clusters.sort((a, b) => b.entities.length - a.entities.length || b.lat - a.lat);
  return { clusters, unmapped, home };
}

/** Bounds that fit every cluster AND the viewer's own market anchor, or null
 *  when there is nothing to fit. Including `home` is what keeps the view
 *  anchored to the viewer's market instead of flying to a lone foreign pin. */
export function boundsFor(
  clusters: readonly WorkspaceMapCluster[],
  home: WorkspaceMapHome | null = null,
): [[number, number], [number, number]] | null {
  if (clusters.length === 0 && !home) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  const points: ReadonlyArray<{ lat: number; lng: number }> = home
    ? [...clusters, home]
    : [...clusters];
  for (const c of points) {
    minLat = Math.min(minLat, c.lat);
    maxLat = Math.max(maxLat, c.lat);
    minLng = Math.min(minLng, c.lng);
    maxLng = Math.max(maxLng, c.lng);
  }
  // A single point still deserves breathing room around it.
  const pad = 0.35;
  return [
    [minLat - pad, minLng - pad],
    [maxLat + pad, maxLng + pad],
  ];
}
