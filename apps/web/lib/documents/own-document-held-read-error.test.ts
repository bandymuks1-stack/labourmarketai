import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ worker: { data: null, error: null } as { data: { id: string } | null; error: unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => state.worker }) }) }),
  }),
}));

import { ownDocumentHeld } from "@/lib/documents/document-centre";

describe("ownDocumentHeld", () => {
  it("a failed read of the person's worker row is unknown, not 'not held'", async () => {
    state.worker = { data: null, error: { code: "57014" } };
    expect(await ownDocumentHeld("a1", "DE")).toBeNull();
  });
  it("no worker row holds nothing", async () => {
    state.worker = { data: null, error: null };
    expect(await ownDocumentHeld("a1", "DE")).toBe(false);
  });
});
