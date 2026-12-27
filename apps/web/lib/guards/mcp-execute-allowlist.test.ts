import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length", SUPABASE_SERVICE_ROLE_KEY: undefined },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));

import { exposedCapabilities } from "@/lib/capabilities/registry";
import { getConversationAction } from "@/lib/conversation/action-registry";

/**
 * THE BRIDGE RULE (2026-10-13). A conversation-action bridge tool
 * (`lib/capabilities/conversation-action-bridge.ts`) may be single-step ONLY
 * when the web chat itself runs that action without a confirmation card — its
 * registry tier is `reversible_write`. The tier is read from the conversation
 * registry, so an external client can never get a LIGHTER confirmation than
 * the web chat; an important/strong action is always a prepare -> confirm
 * pair. The MCP `instructions` name this rule.
 */
function bridgedReversible(id: string): boolean {
  const action = getConversationAction(id);
  return action?.id === id && action.confirmation === "reversible_write";
}

/**
 * THE WRITE CONTRACT, ENFORCED (lib/capabilities/contract.ts WRITE SEMANTICS):
 * consequential writes are split `draft` -> `confirm`; only `confirm`/`execute`
 * may touch the database. The MCP server's `instructions` tell a client that
 * nothing writes without a draft->confirm step EXCEPT a short, named list of
 * single-step capabilities. This guard makes that list the ONLY way a
 * single-step (`kind: "execute"`) capability can be exposed: a new one fails
 * here until it is added deliberately, and the instructions in
 * `lib/mcp/door.ts` (FULL_INSTRUCTIONS) are updated to name it.
 */
const SINGLE_STEP_ALLOWLIST: readonly string[] = [
  // The session's active-workspace pointer: reversible, one row, a no-op when repeated.
  "context.switch",
  // One unlinked roster person (no account, no governance, no CV).
  "evidence.person.create",
  // Evidence-import STAGING: nothing here becomes a record. Records exist only
  // through the confirmed `evidence.import.commit`.
  "evidence.import.create_session",
  "evidence.import.submit_rows",
  // A spreadsheet the user attached in ChatGPT, read by the one audited reader into the
  // SAME staging session as submit_rows: staging only, no record until commit.
  "evidence.import.stage_file",
  "evidence.import.resolve_row",
  "evidence.import.resolve_label",
  "evidence.import.resolve_time_semantics",
  // DOMAIN ACTIONS (lib/capabilities/domain-action-capabilities.ts, 2026-10-13):
  // reversible changes to the caller's OWN data that the web also makes in one
  // click. Anything that publishes, decides for someone else, sends, deletes
  // or sets legal identity is a draft->confirm pair there, not on this list.
  "organization.description.set",
  "service_offering.create",
  "service_offering.update",
  "marketplace_listing.create",
  "marketplace_listing.update",
  "proposal.create",
  "contract.create",
  "booking.deadline_set",
  "notification.mark_read",
  "notification.mark_all_read",
  "notification.preference_set",
  // OI-195 (owner 2026-12-09, F6 rejected): opens or reuses the in-app thread of
  // ONE offer for its two parties, through the same party-gated opener as the
  // web button. It sends no message; messages stay message.send_draft/confirm.
  "organization_offer.thread_open",
];

describe("every exposed single-step write is on an explicit allowlist", () => {
  const executes = exposedCapabilities()
    .filter((c) => c.kind === "execute")
    .map((c) => c.id)
    .sort();

  it("no exposed `execute` capability is missing from the allowlist", () => {
    const unlisted = executes.filter((id) => !SINGLE_STEP_ALLOWLIST.includes(id) && !bridgedReversible(id));
    expect(
      unlisted,
      "a single-step write is exposed without being reviewed: make it a draft->confirm pair, or add it here AND to the MCP instructions",
    ).toEqual([]);
  });

  it("the allowlist holds no stale entry", () => {
    const stale = SINGLE_STEP_ALLOWLIST.filter((id) => !executes.includes(id));
    expect(stale, "remove entries that are no longer exposed `execute` capabilities").toEqual([]);
  });

  it("every bridged important/strong web action is a prepare -> confirm pair, never single-step", () => {
    const byId = new Map(exposedCapabilities().map((c) => [c.id, c]));
    for (const c of exposedCapabilities()) {
      const action = c.conversationActionId ? getConversationAction(c.conversationActionId) : undefined;
      if (!action || action.confirmation === "reversible_write") continue;
      expect(c.kind, c.id).not.toBe("execute");
      if (c.id === `${action.id}.prepare`) {
        expect(c.kind).toBe("draft");
        expect(byId.get(`${action.id}.confirm`)?.kind).toBe("confirm");
      }
    }
  });

  it("attest and withdraw are NOT single-step: each is a draft/confirm pair", () => {
    const byId = new Map(exposedCapabilities().map((c) => [c.id, c.kind]));
    expect(byId.get("evidence.record.attest_draft")).toBe("draft");
    expect(byId.get("evidence.record.attest_confirm")).toBe("confirm");
    expect(byId.get("evidence.import.withdraw_draft")).toBe("draft");
    expect(byId.get("evidence.import.withdraw_confirm")).toBe("confirm");
  });
});
