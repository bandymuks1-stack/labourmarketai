import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ held: false as boolean | null, rpc: vi.fn(async () => ({ error: null })) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: state.rpc }) }));
vi.mock("@/lib/documents/document-centre", () => ({ ownDocumentHeld: async () => state.held }));

import { upsertWorkerDocumentAction } from "./document-actions";

const form = (extra: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ document_type_slug: "id_document", country: "NL", status: "ready", locale: "lt", ...extra })) fd.set(k, v);
  return fd;
};

describe("adding a document never replaces one already held", () => {
  beforeEach(() => state.rpc.mockClear());

  it("a new document with a held type and country is refused and named", async () => {
    state.held = true;
    expect(await upsertWorkerDocumentAction(null, form({ new_only: "1" }))).toEqual({
      ok: false, code: "held", typeSlug: "id_document", country: "NL",
    });
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("an unread answer refuses too; a free key saves; editing the held one saves", async () => {
    state.held = null;
    expect(await upsertWorkerDocumentAction(null, form({ new_only: "1" }))).toEqual({ ok: false, code: "error" });
    expect(state.rpc).not.toHaveBeenCalled();
    state.held = false;
    expect(await upsertWorkerDocumentAction(null, form({ new_only: "1" }))).toEqual({ ok: true });
    state.held = true;
    expect(await upsertWorkerDocumentAction(null, form())).toEqual({ ok: true });
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });
});
