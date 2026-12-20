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
    expect(next?.mapState.focus).toEqual({
      layer: "projects",
      place: { country: "LT", city: "vilnius" },
      placeName: "Vilnius",
      time: null,
    });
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
    // It claims its layers only while a map is drawn, and only where it stays
    // beside the conversation's answer.
    expect(map).toContain(
      'dispatch({ kind: "map_presence", layers: takesRequests && mapReady && view ? view.layers : [] });',
    );
    expect(map).toContain('return () => dispatch({ kind: "map_presence", layers: null });');
    // The way back to the map's own view is World State too.
    expect(map).toContain('dispatch({ kind: "update_map", focus: null })');
    expect(map).not.toMatch(/useRouter|router\.|redirect\(|<Link\b/);
  });

  it("a focus the map cannot show — not held in full, or a read that failed — returns World State to its own view", () => {
    const map = read(MAP);
    expect(map).toMatch(/if \(focus !== null && v\.focus === null\) dispatch\(\{ kind: "update_map", focus: null \}\);/);
    const failed = map.slice(map.indexOf(".catch(() => {"), map.indexOf("return () => {\n      cancelled = true;"));
    expect(failed).toMatch(/setView\(null\);\s*setFailed\(true\);\s*if \(focus !== null\) dispatch\(\{ kind: "update_map", focus: null \}\);/);
  });

  it("the same request asked again is framed again; a re-read after a write keeps the viewport", () => {
    const map = read(MAP);
    expect(map).toContain("const key = `${workspaceMapFocusKey(view.focus)}@${asked}`;");
    expect(map).toMatch(/\}, \[view, mapReady, asked, readKey\]\);/);
    const first = worldStateReducer(withMap(["demand", "projects"]), {
      kind: "update_map",
      focus: { layer: "projects", place: { country: "LT", city: "vilnius" }, time: null },
    });
    const again = chatPushes(readMapRequest("parodyk projektus Vilniuje", TODAY), first);
    expect(again.pushed).toBe(false);
    expect(again.state?.mapState.asked).toBe(first.mapState.asked + 1);
    // The read key is the same — no second read, only a new frame.
    expect(workspaceMapReadKey(again.state!.mapState.focus, again.state!.revision)).toBe(
      workspaceMapReadKey(first.mapState.focus, first.revision),
    );
    expect(worldStateReducer(first, { kind: "record_change" }).mapState.asked).toBe(first.mapState.asked);
  });

  it("a new selection the focus leaves out returns the map to its own view; a fly waits for a drawn entity", () => {
    const map = read(MAP);
    const selection = map.slice(map.indexOf("// ── selection → map"), map.indexOf("/** The city in the words"));
    expect(selection).toMatch(/if \(hit\) \{\s*\/\/[^\n]*\n\s*flownRef\.current = activeKey;/);
    expect(selection).toMatch(/if \(newSelection && view\.focus !== null\) dispatch\(\{ kind: "update_map", focus: null \}\);/);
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

  it("a map in a phone's sheet, which yields to the answer", () => {
    // The panel lets only the static desktop column take requests.
    const panel = read(PANEL);
    expect(panel).toMatch(/<WorkspaceMap\s+className=\{[^}]+\}\s+(?:\/\/[^\n]*\n\s*)*takesRequests=\{wideScreen\}\s*\/>/);
    expect(read(MAP)).toMatch(/takesRequests = false,/);
  });

  it("a layer the workspace map does not draw", () => {
    // People and the person's own work are the World map page's layers.
    for (const layer of ["supply", "work"] as const) {
      const other: MapRequest = { ...request, layer };
      expect(opensMapAtOnce(other, "typed")).toBe(true);
      expect(chatPushes(other, withMap(["demand", "projects"])).pushed).toBe(true);
    }
    // A viewer whose projects could not be read in full has no projects
    // layer here.
    expect(chatPushes(request, withMap(["demand"])).pushed).toBe(true);
    // No layer named: every layer of the workspace map must be held in full.
    const anywhere = readMapRequest("parodyk Vilniuje", TODAY);
    expect(anywhere.layer).toBeNull();
    expect(chatPushes(anywhere, withMap(["projects"])).pushed).toBe(true);
    expect(chatPushes(anywhere, withMap(["demand", "projects"])).pushed).toBe(false);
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

  it("the workspace's confirm paths record the change after the write answered ok", () => {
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
      [
        "components/app/conversation/leave-request-action.tsx",
        /if \(res\.ok\) \{\s*setPhase\(\{ kind: "done", verified: res\.verified \}\);[\s\S]{0,200}recordWorldChange\(\);/,
      ],
      [
        "components/app/conversation/chat/document-file-embed.tsx",
        /if \(res\.notice === "uploaded"\) \{\s*setDone\(true\);\s*onUploaded\(\);\s*recordWorldChange\(\);/,
      ],
      ["components/app/workspace/project-result.tsx", /onDone\(\);\s*recordWorldChange\(\);\s*return;/],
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
    // …and its own saves of a stated profession and a stated skill.
    const profession = chat.slice(chat.indexOf("saveStatedProfessionAction("));
    expect(profession.slice(0, 500)).toMatch(/return;\s*\}\s*worldRef\.current\?\.recordChange\(\);/);
    const skill = chat.slice(chat.indexOf("saveStatedSkillAction(phrase)"));
    expect(skill.slice(0, 400)).toMatch(/return;\s*\}\s*worldRef\.current\?\.recordChange\(\);/);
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
