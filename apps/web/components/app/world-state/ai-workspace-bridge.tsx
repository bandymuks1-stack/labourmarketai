"use client";

import { useEffect, useRef, type MutableRefObject } from "react";

import { useWorldState } from "./world-state-provider";
import type { MapRequest } from "@/lib/conversation/map-request";
import { mapRequestAction, type EntityRef } from "@/lib/world-state/world-state";

/**
 * The AI's hand on World State (W4).
 *
 * The conversation's send handler has to be able to say "open this entity" —
 * that is the whole point of the AI-first workspace: the assistant changes
 * World State instead of navigating. But the handler is defined in the chat
 * component, which renders the World State provider as part of its own tree, so
 * it sits ABOVE the context and cannot call the hook.
 *
 * This is the adapter for exactly that: it mounts INSIDE the provider, reads
 * the context the normal way, and publishes the transitions the AI is allowed
 * to make into a ref the handler already holds. It renders nothing.
 *
 * DELIBERATELY NARROW. It exposes four transitions and nothing else — not
 * `dispatch`, not the state:
 *   - `openEntity` / `closeEntity` — open_object, close_object;
 *   - `showOnMap` — update_map, only when a workspace map is drawn beside the
 *     conversation and holds in full what was asked (`mapTakesFocus`); it
 *     answers `false` otherwise, and the conversation opens the World map page
 *     as before (#4129);
 *   - `recordChange` — a confirmed write changed the world.
 * `AI_MAY_NEVER_CHANGE` is easier to keep when the page and the route were
 * never reachable from here in the first place.
 */
export type AiWorldStateHandle = {
  readonly openEntity: (ref: EntityRef) => void;
  readonly closeEntity: () => void;
  readonly showOnMap: (request: MapRequest) => boolean;
  readonly recordChange: () => void;
};

export function AiWorkspaceBridge({
  bind,
}: {
  bind: MutableRefObject<AiWorldStateHandle | null>;
}) {
  const { state, dispatch, openEntity, closeEntity } = useWorldState();
  /** The map as last rendered: the request is decided against what is on screen. */
  const mapRef = useRef(state.mapState);
  mapRef.current = state.mapState;

  useEffect(() => {
    bind.current = {
      openEntity,
      closeEntity,
      showOnMap: (request) => {
        const action = mapRequestAction(mapRef.current, request);
        if (!action) return false;
        dispatch(action);
        return true;
      },
      recordChange: () => dispatch({ kind: "record_change" }),
    };
    return () => {
      bind.current = null;
    };
  }, [bind, dispatch, openEntity, closeEntity]);

  return null;
}
