"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";

import {
  INITIAL_WORLD_STATE,
  worldStateReducer,
  type EntityRef,
  type WorldState,
  type WorldStateAction,
} from "@/lib/world-state/world-state";

/**
 * WORLD STATE, mounted (W3).
 *
 * The three parts of the workspace — conversation, panel and (from W6) map —
 * share ONE state. This provider is where that state lives while a person is
 * using the product.
 *
 * It holds the reducer and nothing else: no fetching, no routing, no storage.
 * The reducer is pure and lives in `lib/world-state/world-state.ts`, so "the AI
 * may never change the page" is enforced by the alphabet of actions rather than
 * by review — there is no action that could navigate.
 */

type WorldStateContextValue = {
  readonly state: WorldState;
  /**
   * The full transition surface.
   *
   * The map plugs in HERE, as W6 reserved: the conversation dispatches
   * `update_map` (through the AI bridge), the map reports `map_presence` and
   * re-reads on `state.mapState.focus` and `state.revision`, and the
   * workspace's confirm controls dispatch `record_change` once their write
   * answered ok (`useRecordWorldChange`). Two writes do not: accepting an
   * invitation in the panel keeps that row's outcome on screen, which a
   * re-read would remove, and contacting an employer leaves for the thread it
   * opened. No new context and no new store.
   */
  readonly dispatch: (action: WorldStateAction) => void;
  /** Convenience: the two transitions every caller needs TODAY. */
  readonly openEntity: (ref: EntityRef) => void;
  readonly closeEntity: () => void;
};

const WorldStateContext = createContext<WorldStateContextValue | null>(null);

export function WorldStateProvider({
  children,
  avatarId = null,
}: {
  children: ReactNode;
  /** Whose world this is, when the auth context already knows. */
  avatarId?: string | null;
}) {
  const [state, dispatch] = useReducer(worldStateReducer, {
    ...INITIAL_WORLD_STATE,
    activeAvatarId: avatarId,
  });

  const openEntity = useCallback(
    (ref: EntityRef) => dispatch({ kind: "open_object", ref }),
    [],
  );
  const closeEntity = useCallback(() => dispatch({ kind: "close_object" }), []);

  const value = useMemo(
    () => ({ state, dispatch, openEntity, closeEntity }),
    [state, openEntity, closeEntity],
  );

  return <WorldStateContext.Provider value={value}>{children}</WorldStateContext.Provider>;
}

/**
 * The world, or `null` outside the workspace.
 *
 * Optional on purpose: a component that renders both inside the workspace and
 * in an isolated preview must degrade to "no selection possible" rather than
 * crash. A missing provider is never treated as an empty world.
 */
export function useWorldStateOptional(): WorldStateContextValue | null {
  return useContext(WorldStateContext);
}

export function useWorldState(): WorldStateContextValue {
  const ctx = useContext(WorldStateContext);
  if (!ctx) {
    throw new Error("useWorldState must be used inside <WorldStateProvider>");
  }
  return ctx;
}

/**
 * Say that a confirmed write changed the world. Called by the workspace's
 * confirm controls right after their write answered ok: World State moves its
 * `revision`, and the map and the Context Panel read again. Outside the
 * workspace there is no world to tell, and it does nothing.
 */
export function useRecordWorldChange(): () => void {
  const dispatch = useContext(WorldStateContext)?.dispatch;
  return useCallback(() => dispatch?.({ kind: "record_change" }), [dispatch]);
}
