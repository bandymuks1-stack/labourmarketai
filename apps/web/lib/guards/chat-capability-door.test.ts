import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE CHAT'S CAPABILITY DOORS stay doors (owner order 2026-12-19: "The AI
 * chat = a real control interface that performs actions within the user's
 * rights and confirmations").
 *
 * A door reaches an EXISTING action — a capability draft → confirm pair or
 * the ONE conversation dispatcher — and nothing changes until the person
 * presses the confirmation card. These source checks keep it that way: the
 * server half exports its two actions and nothing else, never writes, never
 * mints or verifies a token of its own, and the chat confirms only from the
 * card's button, on the thread's existing confirmation card.
 */

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const ACTIONS = "lib/conversation/capability-door-actions.ts";
const DOORS = "lib/conversation/capability-doors.ts";
const CHAT = "components/app/conversation/chat/conversation-chat.tsx";

/** The code between two markers of one source. */
function between(src: string, from: string, to: string): string {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error(`markers not found: ${from} … ${to}`);
  return src.slice(a, b);
}

describe("the server half is two actions over existing paths", () => {
  const src = read(ACTIONS);

  it("exports exactly the prepare and the confirm", () => {
    const exported = [...src.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class)\s+(\w+)/gm)].map((m) => m[1]);
    expect(exported.sort()).toEqual(["confirmCapabilityDoorAction", "prepareCapabilityDoorAction"]);
    expect(src).toMatch(/^"use server";/);
    expect(src).toContain('import "server-only";');
  });

  it.each([ACTIONS, DOORS])("%s never writes, mints, verifies or records a receipt", (file) => {
    const code = read(file);
    expect(code).not.toMatch(/\.from\s*\(/);
    expect(code).not.toMatch(/\.rpc\s*\(/);
    expect(code).not.toMatch(/mintCapabilityConfirmation|issueConfirmationToken|verifyConfirmationToken|verifyCapabilityConfirmation/);
    expect(code).not.toMatch(/recordExternalReceipt|spendConfirmation/);
    expect(code).not.toMatch(/\bagent\b/i);
  });

  it("runs only what a reviewed row names, after the workspace and space checks", () => {
    const open = between(src, "async function openDoor(", "async function run(");
    const at = (needle: string) => {
      const i = open.indexOf(needle);
      expect(i, needle).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at("doorRow(doorId)")).toBeLessThan(at("isStaleWorkspaceContext("));
    expect(at("isStaleWorkspaceContext(")).toBeLessThan(at('row.space === "organization"'));
    expect(at('row.space === "organization"')).toBeLessThan(at("rowIsReviewed(row)"));
    // the capability kinds a door may reach
    expect(src).not.toMatch(/"execute"/);
  });

  it("a confirm-tier dispatcher action never runs without its token", () => {
    expect(src).toMatch(/path\.tier === "confirm" && !token\) return \{ kind: "refused", doorId, refusal: \{ code: "expired" \} \}/);
  });
});

describe("the chat confirms only from the card's button", () => {
  const chat = read(CHAT);

  it("the thread's confirmation card is wired to the door", () => {
    expect(chat).toContain("onConfirm: confirmDoorCard,");
    expect(chat).toContain("onCancel: cancelDoorCard,");
  });

  it("the confirm action is called once, from the press, after the card's entry is spent", () => {
    expect(chat.match(/confirmCapabilityDoorAction\(/g)).toHaveLength(1);
    const press = between(chat, "const confirmDoorCard = useCallback(", "const cancelDoorCard = useCallback(");
    const spent = press.indexOf("doorCardsRef.current.delete(messageId)");
    const sent = press.indexOf("confirmCapabilityDoorAction(");
    expect(spent).toBeGreaterThanOrEqual(0);
    expect(sent).toBeGreaterThan(spent);
  });

  it("the card is shown, never persisted: a token does not outlive the screen", () => {
    const open = between(chat, "const startCapabilityDoor = useCallback(", "const confirmDoorCard = useCallback(");
    expect(open).toContain('kind: "confirmation"');
    expect(open).not.toContain("persistTurn(");
    expect(open).not.toContain("confirmCapabilityDoorAction(");
  });

  it("the router's door has its handler", () => {
    expect(chat).toMatch(/capabilityDoor: \(\) => \{/);
  });
});

describe("no second surface", () => {
  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) out.push(...walk(p));
      else out.push(p);
    }
    return out;
  }

  it("no card, route or executor of its own", () => {
    const files = [...walk(join(ROOT, "components")), ...walk(join(ROOT, "app")), ...walk(join(ROOT, "lib", "conversation"))].map((f) =>
      f.replace(/\\/g, "/"),
    );
    expect(files.filter((f) => /capability-door/.test(f) && /(-card\.tsx|\/route\.ts|-executors\.ts|\/page\.tsx)$/.test(f))).toEqual([]);
    expect(files.filter((f) => /\/components\/.*capability-door/.test(f))).toEqual([]);
  });
});
