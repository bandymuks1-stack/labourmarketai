/**
 * WORLD STATE — the runtime object, W3.
 *
 * The CONTRACT lives in `lib/product-gate/world-state.ts`
 * (`WORLD_STATE_UX_ARCHITECTURE_V1`, owner text 2026-07-28). That file is the
 * lock: it names the slots, the operator actions and what the AI may never
 * change. This file is the first RUNTIME implementation of that contract — the
 * state the one workspace actually holds while a person uses it.
 *
 * ONE DEFINITION PER CONCEPT. The slot names are IMPORTED from the lock, never
 * restated here: `WORLD_STATE_SLOTS` remains the single definition, and the
 * guard asserts every slot in the lock has a field in this state.
 *
 * WHAT IS WRITTEN. The Context Panel needs selection, so W3 writes
 * `active_entity`, `context_panel` and `conversation_state`. The map joined the
 * state (owner order 2026-12-19): a map request in the conversation writes
 * `map_state` and `active_filters` through the lock's own `update_map`, and the
 * workspace map on screen re-reads in place. The remaining slots are typed,
 * initialised to their empty value and written by nothing — they are the
 * lock's own list, honestly marked below as not-yet-written, and the guard pins
 * that claim so this file cannot quietly grow a half-built filter engine.
 *
 * ONE FIELD IS NOT A SLOT: `revision`. The slots say WHAT the world holds; the
 * revision says that a confirmed write changed it, so every part that reads
 * the world (the map, the Context Panel) reads it again. It carries no fact of
 * its own, only a count.
 *
 * THE RULE THIS FILE EXISTS TO KEEP:
 *   "AI nekeičia puslapių. AI nekeičia maršrutų. AI nekeičia darbo vietos.
 *    AI keičia tik World State."
 * There is therefore no route, no href, no router and no page in this module —
 * structurally, not by convention. The guard checks it.
 *
 * Pure data + a pure reducer. No IO, no React, no network.
 */

import type { MapRequest } from "@/lib/conversation/map-request";
import type { WorldLayer } from "@/lib/market-map/world-model";
import type { EntityType } from "@/lib/product-gate/entity-model";
import { WORLD_STATE_SLOTS } from "@/lib/product-gate/world-state";

// ═══════════════════════════════════════════════════════════════════════════
// Entity reference — how the world addresses a thing
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The address of one thing in the world. `UNIFIED_WORLD_MODEL_V1`: Entity is
 * the only base thing, and the only difference between two things is the
 * Entity Type. So the workspace opens an ENTITY — never a "worker screen", a
 * "company screen" or a "project screen".
 *
 * `type` is the open registry type from the unified model (a new type is
 * registered, never migrated); `id` is that domain's real row id.
 */
export interface EntityRef {
  readonly type: EntityType;
  readonly id: string;
}

export function sameEntity(a: EntityRef | null, b: EntityRef | null): boolean {
  if (a === null || b === null) return a === b;
  return a.type === b.type && a.id === b.id;
}

/** Stable key for React lists / caches. Never parsed back — ids may contain
 *  anything a uuid column allows, so this is one-way on purpose. */
export function entityKey(ref: EntityRef): string {
  return `${ref.type}:${ref.id}`;
}

// ═══════════════════════════════════════════════════════════════════════════
// The state
// ═══════════════════════════════════════════════════════════════════════════

/** What the Context Panel is currently showing. */
export type ContextPanelState =
  /** No entity selected — the panel shows the person's real work context. */
  | { readonly mode: "work_context" }
  /** An entity is selected and its context is being read. */
  | { readonly mode: "entity"; readonly ref: EntityRef };

/**
 * What the conversation asked the map to show: the part of #4129's map
 * request (`lib/conversation/map-request.ts`) the map can be set to — a layer,
 * a place it can frame and a time it offers. Words that were not understood
 * are never part of it: they stay in the conversation, said back.
 */
export type WorldMapFocus = Pick<MapRequest, "layer" | "place" | "time">;

/** slot: map_state — the map's own state, as World State holds it. */
export interface WorldMapState {
  /**
   * The layers the workspace map on screen draws, as its own reads returned
   * them; `null` = no workspace map is on screen. Written by the map itself as
   * it mounts, reads and unmounts — so the conversation can tell whether a
   * request is shown in place or opens the World map page.
   */
  readonly onScreen: readonly WorldLayer[] | null;
  /** What the conversation asked the map to show; `null` = the map's own view. */
  readonly focus: WorldMapFocus | null;
}

export const NO_MAP: WorldMapState = { onScreen: null, focus: null };

/**
 * The world as this session currently sees it.
 *
 * Every slot in the lock's `WORLD_STATE_SLOTS` maps onto one field here, and
 * one field (`revision`) is the clock the slots are read against. Fields
 * nothing writes are typed empty and documented as such — an empty value here
 * means "not written yet", never "measured as nothing".
 */
export interface WorldState {
  /** slot: active_avatar — whose world this is. Written by the auth context,
   *  carried so a later phase does not have to re-plumb it. */
  readonly activeAvatarId: string | null;
  /** slot: active_entity — the ONE entity the workspace is focused on. */
  readonly activeEntity: EntityRef | null;
  /** slot: selected_entities — multi-selection (comparison). */
  readonly selectedEntities: readonly EntityRef[];
  /** slot: active_filters — the dimensions the world is narrowed by. Written by
   *  `update_map` in the same transition as the map's focus (`objectType`,
   *  `location`, `time`), so the two can never disagree. The search's own
   *  dimensions still live on the conversation's goal for its turn. */
  readonly activeFilters: Readonly<Record<string, string>>;
  /** slot: ai_goal — STILL NOT WRITTEN after W4: each utterance is classified
   *  and executed on its own; no goal is carried between turns. */
  readonly aiGoal: string | null;
  /** slot: context_panel — what the panel shows right now. */
  readonly contextPanel: ContextPanelState;
  /** slot: map_state — whether a workspace map is on screen, and what the
   *  conversation asked it to show. */
  readonly mapState: WorldMapState;
  /** slot: conversation_state — the panel and the conversation agree on which
   *  entity the dialogue is about. */
  readonly conversationState: { readonly aboutEntity: EntityRef | null };
  /** slot: active_actions — the actions currently offered for the selection.
   *  Ids only; the panel resolves them to real controls. */
  readonly activeActions: readonly string[];
  /** NOT A SLOT — how many confirmed writes changed the world in this session.
   *  Every part that reads the world reads it again when it moves. */
  readonly revision: number;
}

export const INITIAL_WORLD_STATE: WorldState = {
  activeAvatarId: null,
  activeEntity: null,
  selectedEntities: [],
  activeFilters: {},
  aiGoal: null,
  contextPanel: { mode: "work_context" },
  mapState: NO_MAP,
  conversationState: { aboutEntity: null },
  activeActions: [],
  revision: 0,
};

/**
 * Which state field carries which slot of the lock. Exported so the guard can
 * assert COVERAGE against `WORLD_STATE_SLOTS` — if the owner adds a slot to the
 * lock, this map (and therefore this state) must grow with it, and CI says so.
 */
export const SLOT_FIELDS: Readonly<Record<(typeof WORLD_STATE_SLOTS)[number], keyof WorldState>> = {
  active_avatar: "activeAvatarId",
  active_entity: "activeEntity",
  selected_entities: "selectedEntities",
  active_filters: "activeFilters",
  ai_goal: "aiGoal",
  context_panel: "contextPanel",
  map_state: "mapState",
  conversation_state: "conversationState",
  active_actions: "activeActions",
};

/**
 * The slots production code genuinely writes. The rest are declared, empty and
 * honest. `active_filters` and `map_state` joined when the conversation began
 * to drive the workspace map (owner order 2026-12-19): the chat dispatches
 * `update_map`, the map dispatches `map_presence`.
 *
 * `active_actions` is deliberately NOT here. The reducer clears it when the
 * selection changes, but nothing ever sets it: the Context Panel renders the
 * actions the resolver returned in its payload. That is one source of truth,
 * not two — and the slot stays unwritten rather than becoming a second copy of
 * the same fact that could disagree with the payload.
 */
export const SLOTS_WRITTEN_IN_PRODUCTION = [
  "active_avatar",
  "active_entity",
  "active_filters",
  "context_panel",
  "map_state",
  "conversation_state",
] as const;

/**
 * The dimensions a map focus writes into `active_filters` — the lock's own
 * names where it has one (`objectType`, `location`); `time` is added as data,
 * the way the lock says a new dimension is added.
 */
export const MAP_FOCUS_DIMENSIONS = ["objectType", "location", "time"] as const;

/** The focus as filter dimensions. A part the focus does not state is absent. */
export function focusDimensions(focus: WorldMapFocus | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!focus) return out;
  if (focus.layer) out.objectType = focus.layer;
  if (focus.place) {
    out.location = focus.place.city ? `${focus.place.country}/${focus.place.city}` : focus.place.country;
  }
  if (focus.time && focus.time !== "any") out.time = focus.time;
  return out;
}

/** `null` for a focus that asks for nothing: the map's own view. */
export function normalizeMapFocus(focus: WorldMapFocus | null): WorldMapFocus | null {
  if (!focus) return null;
  const time = focus.time === "any" ? null : focus.time;
  if (focus.layer === null && focus.place === null && time === null) return null;
  return { layer: focus.layer, place: focus.place, time };
}

function sameFocus(a: WorldMapFocus | null, b: WorldMapFocus | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.layer === b.layer &&
    a.time === b.time &&
    (a.place?.country ?? null) === (b.place?.country ?? null) &&
    (a.place?.city ?? null) === (b.place?.city ?? null)
  );
}

function sameLayers(a: readonly WorldLayer[] | null, b: readonly WorldLayer[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((layer, i) => layer === b[i]);
}

// ═══════════════════════════════════════════════════════════════════════════
// The operator actions — exactly the lock's AI_OPERATOR_ACTIONS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * What may happen to the world. These are the lock's `AI_OPERATOR_ACTIONS`
 * expressed as a reducer alphabet: the AI (W4), a click in the conversation
 * (W3) and the map (W6) all reach the world through THIS set and nothing else.
 * Three are not operator actions but facts the workspace reports: whose world
 * it is (`set_avatar`), whether a map is on screen (`map_presence`) and that a
 * confirmed write changed the world (`record_change`).
 * There is deliberately no `navigate`, no `open_page` and no `set_route`.
 */
export type WorldStateAction =
  /** The workspace learned whose world this is. */
  | { readonly kind: "set_avatar"; readonly avatarId: string | null }
  /** open_object — focus one entity; the panel follows. */
  | { readonly kind: "open_object"; readonly ref: EntityRef }
  /** close_object — drop the focus; the panel returns to the work context. */
  | { readonly kind: "close_object" }
  /**
   * change_world_state — write one filter dimension.
   *
   * Not dispatched by production: the search's dimensions live on the
   * conversation's goal (`lib/conversation/conversation-goal.ts`), and the map's
   * reach `active_filters` through `update_map` below. Kept and tested as the
   * lock's general transition.
   */
  | { readonly kind: "change_world_state"; readonly dimension: string; readonly value: string | null }
  /**
   * update_map — the map shows what the conversation asked for (#4129's map
   * request: layer, place, time). One transition writes `map_state` and the
   * same focus as `active_filters` dimensions. `null` returns the map to its
   * own view. The map on screen re-reads in place; nothing navigates.
   */
  | { readonly kind: "update_map"; readonly focus: WorldMapFocus | null }
  /**
   * The workspace map reports itself: the layers it draws once its reads
   * answered, `[]` while it has none, `null` as it leaves the screen. Not an
   * operator action — the map stating a fact about itself, like `set_avatar`.
   */
  | { readonly kind: "map_presence"; readonly layers: readonly WorldLayer[] | null }
  /**
   * A confirmed write changed the world (the one dispatcher answered ok). Not
   * an operator action: it moves `revision`, and every part that reads the
   * world reads it again.
   */
  | { readonly kind: "record_change" }
  /** show_information — the actions currently available for the selection. */
  | { readonly kind: "show_information"; readonly actions: readonly string[] }
  /** return_to_conversation — the selection stays, the panel yields focus. */
  | { readonly kind: "return_to_conversation" };

/**
 * The one transition function. Pure, total, and side-effect free: given the
 * same state and action it always yields the same state, which is what makes
 * "the AI may never change the page" a testable property rather than a promise.
 */
export function worldStateReducer(state: WorldState, action: WorldStateAction): WorldState {
  switch (action.kind) {
    case "set_avatar":
      if (state.activeAvatarId === action.avatarId) return state;
      return { ...state, activeAvatarId: action.avatarId };

    case "open_object": {
      if (sameEntity(state.activeEntity, action.ref)) return state;
      return {
        ...state,
        activeEntity: action.ref,
        contextPanel: { mode: "entity", ref: action.ref },
        // The conversation is now ABOUT this entity — "Tolimesnis pokalbis
        // vyksta apie pasirinktą objektą." One selection, one subject.
        conversationState: { aboutEntity: action.ref },
        // Stale actions belong to the previous entity; the resolver supplies
        // the new ones. Carrying them over would offer an action for a thing
        // the user is no longer looking at.
        activeActions: [],
      };
    }

    case "close_object":
      if (state.activeEntity === null && state.contextPanel.mode === "work_context") {
        return state;
      }
      return {
        ...state,
        activeEntity: null,
        contextPanel: { mode: "work_context" },
        conversationState: { aboutEntity: null },
        activeActions: [],
      };

    case "change_world_state": {
      const next = { ...state.activeFilters };
      if (action.value === null) delete next[action.dimension];
      else next[action.dimension] = action.value;
      return { ...state, activeFilters: next };
    }

    case "update_map": {
      const focus = normalizeMapFocus(action.focus);
      if (sameFocus(state.mapState.focus, focus)) return state;
      // The map's dimensions are replaced whole: a later request is the
      // person's correction, and a part it does not state is not kept from an
      // earlier one (the World map page opens on exactly what was read, too).
      const filters: Record<string, string> = { ...state.activeFilters };
      for (const dimension of MAP_FOCUS_DIMENSIONS) delete filters[dimension];
      return {
        ...state,
        activeFilters: { ...filters, ...focusDimensions(focus) },
        mapState: { ...state.mapState, focus },
      };
    }

    case "map_presence":
      if (sameLayers(state.mapState.onScreen, action.layers)) return state;
      return {
        ...state,
        mapState: { ...state.mapState, onScreen: action.layers === null ? null : [...action.layers] },
      };

    case "record_change":
      return { ...state, revision: state.revision + 1 };

    case "show_information":
      return { ...state, activeActions: [...action.actions] };

    case "return_to_conversation":
      // The selection is NOT dropped: the conversation continues about the
      // same entity. Only the panel's claim on attention ends.
      return state;
  }
}

/** True when the panel should render an entity rather than the work context. */
export function panelShowsEntity(state: WorldState): boolean {
  return state.contextPanel.mode === "entity";
}

/**
 * Does the workspace map on screen take this focus in place? Only when a map
 * is on screen and it draws the layer asked for (no layer = whatever it
 * draws). Otherwise the conversation opens the World map page on the request,
 * as it did before (#4129).
 */
export function mapTakesFocus(map: WorldMapState, focus: WorldMapFocus | null): boolean {
  if (map.onScreen === null || map.onScreen.length === 0) return false;
  const layer = focus?.layer ?? null;
  return layer === null || map.onScreen.includes(layer);
}

/** The focus a map request asks for: what was read, never what was said back. */
export function mapFocusOf(request: MapRequest): WorldMapFocus | null {
  return normalizeMapFocus({ layer: request.layer, place: request.place, time: request.time });
}

/**
 * What a map request from the conversation does to the world: `update_map`
 * when the workspace map on screen takes it in place, `null` when it does not
 * — the conversation then opens the World map page on it, as before.
 */
export function mapRequestAction(map: WorldMapState, request: MapRequest): WorldStateAction | null {
  const focus = mapFocusOf(request);
  return mapTakesFocus(map, focus) ? { kind: "update_map", focus } : null;
}
