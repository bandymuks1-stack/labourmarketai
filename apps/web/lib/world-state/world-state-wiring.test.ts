import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { opensMapAtOnce, readMapRequest, type MapRequest } from "@/lib/conversation/map-request";
import { workspaceMapReadKey } from "./workspace-map-model";
import {
  INITIAL_WORLD_STATE,
  NO_MAP,
  mapRequestAction,
  worldStateReducer,
  type WorldState,
} from "./world-state";

/**
 * World State drives the workspace (owner order 2026-12-19) — the wiring.
 *
 *  1. A map request the conversation reads is written into World State and
 *     the workspace map on screen shows it in place: no navigation.
 *  2. Where no workspace map takes it, the World map page opens on it (#4129).
 *  3. A confirmed write moves World State's revision, and the map and the
 *     Context Panel read again.
 *
 * Vitest runs without a DOM here, so the React wiring is pinned in its
 * source and every decision it makes is exercised through the pure functions
 * it calls.
 */

const WEB = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

const CHAT = "components/app/conversation/chat/conversation-chat.tsx";
const BRIDGE = "components/app/world-state/ai-workspace-bridge.tsx";
const MAP = "components/app/world-state/workspace-map.tsx";
const PANEL = "components/app/world-state/context-panel.tsx";
const PROVIDER = "components/app/world-state/world-state-provider.tsx";
const TODAY = "2026-12-19";

/** The chat's own decision, as its handler writes it (pinned below). */
function chatPushes(request: MapRequest, state: WorldState | null): { pushed: boolean; state: WorldState | null } {
  let next = state;
  const showOnMap = state
    ? (r: MapRequest) => {
        const action = mapRequestAction(state.mapState, r);
        if (!action) return false;
        next = worldStateReducer(state, action);
        return true;
      }
    : null;
  const handle = showOnMap ? { showOnMap } : null;
  const pushed = opensMapAtOnce(request, "typed") && handle?.showOnMap(request) !== true;
  return { pushed, state: next };
}

const withMap = (layers: WorldState["mapState"]["onScreen"]): WorldState =>
  worldStateReducer(INITIAL_WORLD_STATE, { kind: "map_presence", layers });

describe("1. a chat map request updates the workspace map in place", () => {
  it("the handler pushes only when no workspace map took the request", () => {
    const chat = read(CHAT);
    const handler = chat.slice(chat.indexOf("marketMap: () => {"), chat.indexOf("activityCentre: () =>"));
    expect(handler).toMatch(
      /if \(opensMapAtOnce\(asked, source\) && worldRef\.current\?\.showOnMap\(asked\) !== true\) \{\s*router\.push\(href as "\/dashboard"\);\s*\}/,
    );
  });

  it("with the map on screen, the request becomes World State and the map's read key — not a push", () => {
    const state = withMap(["demand", "projects"]);
    const request = readMapRequest("parodyk projektus Vilniuje", TODAY);
    const { pushed, state: next } = chatPushes(request, state);
    expect(pushed).toBe(false);
    expect(next?.mapState.focus).toEqual({ layer: "projects", place: { country: "LT", city: "vilnius" }, time: null });
    expect(next?.activeFilters).toEqual({ objectType: "projects", location: "LT/vilnius" });
    expect(workspaceMapReadKey(next!.mapState.focus, next!.revision)).not.toBe(
      workspaceMapReadKey(state.mapState.focus, state.revision),
    );
  });

  it("the bridge writes World State and nothing else: no router, no link", () => {
    const bridge = read(BRIDGE);
    expect(bridge).toMatch(/const action = mapRequestAction\(mapRef\.current, request\);/);
    expect(bridge).toMatch(/if \(!action\) return false;\s*dispatch\(action\);\s*return true;/);
    expect(bridge).not.toMatch(/useRouter|router\.|redirect\(|<Link\b|href=/);
  });

  it("the map reads under World State's focus and revision, reports itself, and never navigates", () => {
    const map = read(MAP);
    expect(map).toContain("const readKey = workspaceMapReadKey(focus, state.revision);");
    expect(map).toMatch(/\}, \[readKey\]\);/);
    expect(map).toMatch(/focus === null \? loadWorkspaceMap\(\) : loadWorkspaceMap\(focus\)/);
    expect(map).toContain('dispatch({ kind: "map_presence", layers: v.layers });');
    expect(map).toContain('return () => dispatch({ kind: "map_presence", layers: null });');
    // The way back to the map's own view is World State too.
    expect(map).toContain('dispatch({ kind: "update_map", focus: null })');
    expect(map).not.toMatch(/useRouter|router\.|redirect\(|<Link\b/);
  });
});

describe("2. the World map page still opens where no workspace map takes the request", () => {
  const request = readMapRequest("parodyk projektus Vilniuje", TODAY);

  it("no workspace map mounted (the bridge answers, or there is no bridge)", () => {
    expect(mapRequestAction(NO_MAP, request)).toBeNull();
    expect(chatPushes(request, INITIAL_WORLD_STATE).pushed).toBe(true);
    expect(chatPushes(request, null).pushed).toBe(true);
  });

  it("a map whose reads have not answered, or failed", () => {
    expect(chatPushes(request, withMap([])).pushed).toBe(true);
  });

  it("a layer the workspace map does not draw", () => {
    // People and the person's own work are the World map page's layers.
    for (const layer of ["supply", "work"] as const) {
      const other: MapRequest = { ...request, layer };
      expect(opensMapAtOnce(other, "typed")).toBe(true);
      expect(chatPushes(other, withMap(["demand", "projects"])).pushed).toBe(true);
    }
    // A viewer whose projects could not be read has no projects layer here.
    expect(chatPushes(request, withMap(["demand"])).pushed).toBe(true);
  });

  it("a request not read in full is never taken or pushed — the chip offers it (#4129)", () => {
    const narnia = readMapRequest("show projects in Narnia", TODAY);
    const { pushed, state } = chatPushes(narnia, withMap(["demand", "projects"]));
    expect(pushed).toBe(false);
    expect(state?.mapState.focus).toBeNull();
  });
});

describe("3. a confirmed write bumps the revision and the workspace reads again", () => {
  it("the provider gives every write control one way to say it", () => {
    const provider = read(PROVIDER);
    expect(provider).toMatch(
      /export function useRecordWorldChange\(\): \(\) => void \{[\s\S]*?dispatch\?\.\(\{ kind: "record_change" \}\)/,
    );
  });

  it("every confirm path in the workspace records the change after the write answered ok", () => {
    const paths: ReadonlyArray<readonly [string, RegExp]> = [
      [
        "components/app/conversation/inline-action-form.tsx",
        /setPhase\(\{ kind: "done" \}\);\s*onDone\?\.\(res\);[\s\S]{0,120}recordWorldChange\(\);/,
      ],
      [
        "components/app/conversation/worker-booking-action.tsx",
        /acknowledgedClashes: data\?\.acknowledgedClashes \?\? null,\s*\}\);\s*recordWorldChange\(\);/,
      ],
      [
        "components/app/conversation/worker-invitation-action.tsx",
        /setPhase\(\{ kind: "done", outcome: "accepted" \}\);\s*recordWorldChange\(\);/,
      ],
      [
        "components/app/conversation/worker-worklog-flow.tsx",
        /FUNNEL_EVENTS\.journalEntrySaved[\s\S]{0,200}recordWorldChange\(\);/,
      ],
      ["components/app/workspace/candidates-result.tsx", /setDone\(true\);\s*onDone\(\);\s*recordWorldChange\(\);/],
      ["components/app/workspace/engagements-result.tsx", /onDone\(\);\s*recordWorldChange\(\);\s*return;/],
      ["components/app/worker-interest-button.tsx", /if \(r\.kind === "ok"\) \{\s*setStatus\(r\.status\);\s*recordWorldChange\(\);/],
    ];
    for (const [file, pattern] of paths) {
      const src = read(file);
      expect(src, `${file} does not use the hook`).toContain("const recordWorldChange = useRecordWorldChange();");
      expect(src, `${file} does not record the change after ok`).toMatch(pattern);
    }
    // The conversation's own writes: every dispatch result passes through
    // `answeredStaleContext` first, and that is where the change is recorded.
    const chat = read(CHAT);
    const stale = chat.slice(chat.indexOf("const answeredStaleContext = useCallback("));
    expect(stale.slice(0, 400)).toMatch(/if \(res\.ok\) worldRef\.current\?\.recordChange\(\);/);
    const dispatches = chat.match(/dispatchWorkerAction\(/g) ?? [];
    const answered = chat.match(/if \(answeredStaleContext\(res\)\) return;/g) ?? [];
    expect(answered.length).toBe(dispatches.length);
  });

  it("the revision is a new read for the map and the Context Panel", () => {
    const once = worldStateReducer(INITIAL_WORLD_STATE, { kind: "record_change" });
    expect(once.revision).toBe(INITIAL_WORLD_STATE.revision + 1);
    expect(workspaceMapReadKey(once.mapState.focus, once.revision)).not.toBe(
      workspaceMapReadKey(INITIAL_WORLD_STATE.mapState.focus, INITIAL_WORLD_STATE.revision),
    );
    const panel = read(PANEL);
    expect(panel).toContain("const revision = state.revision;");
    expect(panel).toMatch(/\}, \[selectionKey, revision\]\);/);
    // A re-read keeps what is on screen until it answers: no loading flash.
    expect(panel).toMatch(/if \(!reread\) \{\s*setLoading\(true\);\s*setUnavailable\(null\);\s*\}/);
  });
});
