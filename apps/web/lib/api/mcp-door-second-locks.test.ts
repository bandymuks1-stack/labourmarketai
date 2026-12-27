import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * THE MCP DOOR'S SECOND LOCKS (`lib/mcp/door.ts`), each on its own.
 *
 * The first lock is the list: the protocol layer refuses a name the caller is
 * not shown. While it holds, the second lock is never reached, so the other
 * door tests pass without it. Here the first lock is OPEN on purpose: the real
 * protocol layer is told that every tool is listed, and the read profile's
 * filter lets everything through. Only the lock inside the door is left, and
 * each test fails if that lock is removed.
 */

type Auth =
  | { ok: true; identity: { userId: string; transport: "bearer"; supabase: unknown } }
  | { ok: false; reason: "no-credentials" };
const SIGNED_IN: Auth = { ok: true, identity: { userId: "u-1", transport: "bearer", supabase: {} } };
let auth: Auth = SIGNED_IN;

vi.mock("@/lib/api/api-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/api-identity")>()),
  resolveApiIdentity: vi.fn(async () => auth),
}));
vi.mock("@/lib/supabase/anon", () => ({ anonClient: () => ({}) }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  requireSupabaseClientEnv: () => ({ url: "http://x", anonKey: "k" }),
}));

const ran: string[] = [];
vi.mock("@/lib/capabilities/registry", () => {
  const cap = (id: string, kind: "read" | "confirm") => ({
    id,
    kind,
    title: id,
    description: id,
    exposed: true,
    inputSchema: z.object({}),
    annotations: { readOnlyHint: kind === "read", destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });
  const caps = [cap("jobs.search", "read"), cap("demand.list", "read"), cap("demand.create_confirm", "confirm")];
  return {
    exposedCapabilities: () => caps,
    runCapability: vi.fn(async (id: string) => {
      ran.push(id);
      return { ok: true, data: {} };
    }),
  };
});
vi.mock("@/lib/capabilities/external-receipt", () => ({ recordExternalReceipt: async () => ({ state: "not_applicable" }) }));
vi.mock("@/lib/capabilities/presentation", () => ({ summarizeCapabilityResult: vi.fn(async () => null) }));

// FIRST LOCK OPEN: the read profile lists every capability.
vi.mock("@/lib/mcp/toolset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mcp/toolset")>();
  return {
    ...actual,
    profileCapabilities: ((caps, profile) =>
      profile === "read" ? caps : actual.profileCapabilities(caps, profile)) as typeof actual.profileCapabilities,
  };
});
// FIRST LOCK OPEN: the protocol layer takes every name for a listed one.
vi.mock("@/lib/mcp/protocol", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mcp/protocol")>();
  const every = ["jobs_search", "demand_list", "demand_create_confirm"].map((name) => ({
    name,
    title: name,
    description: name,
    inputSchema: { type: "object" },
  }));
  return {
    ...actual,
    handleMcpMessage: ((message, deps) =>
      actual.handleMcpMessage(message, { ...deps, tools: every as unknown as typeof deps.tools })) as typeof actual.handleMcpMessage,
  };
});

import { POST as chatgptPost } from "@/app/api/mcp/chatgpt/route";
import { POST as readPost } from "@/app/api/mcp/read/route";

async function call(post: (r: Request) => Promise<Response>, name: string) {
  const res = await post(
    new Request("https://labourmarket.ai/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }),
    }),
  );
  return ((await res.json()) as { result: { isError: boolean; structuredContent: { code?: string } } }).result;
}

beforeEach(() => {
  ran.length = 0;
  auth = SIGNED_IN;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("the door's own locks, with the tool list open", () => {
  it("the read profile refuses a descriptor that is not a read, and runs nothing", async () => {
    const refused = await call(readPost, "demand_create_confirm");
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent.code).toBe("read_only_profile");
    expect(ran).toEqual([]);
    // CONTROL: the same open list still runs a read.
    expect((await call(readPost, "demand_list")).isError).toBe(false);
    expect(ran).toEqual(["demand.list"]);
  });

  it("a signed-out call finds its descriptor only on the signed-out list, and runs nothing else", async () => {
    auth = { ok: false, reason: "no-credentials" };
    for (const name of ["demand_list", "demand_create_confirm"]) {
      const refused = await call(chatgptPost, name);
      expect(refused.isError, name).toBe(true);
      expect(refused.structuredContent.code, name).toBe("sign_in_required");
    }
    expect(ran).toEqual([]);
    // CONTROL: the public tool runs, and signed in the same open list runs the other.
    expect((await call(chatgptPost, "jobs_search")).isError).toBe(false);
    auth = SIGNED_IN;
    expect((await call(chatgptPost, "demand_list")).isError).toBe(false);
    expect(ran).toEqual(["jobs.search", "demand.list"]);
  });
});
