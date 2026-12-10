import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: null as unknown,
  row: null as unknown,
  download: vi.fn(),
  insert: vi.fn(),
}));
vi.mock("@/lib/api/api-identity", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/api-identity")>()),
  resolveApiIdentity: async () => h.auth,
}));

import { GET } from "@/app/api/buyer/attachments/[attachmentId]/route";

const ID = "11111111-1111-4111-8111-111111111111";
const open = (id = ID) =>
  GET(new Request(`https://x.test/api/buyer/attachments/${id}`), { params: Promise.resolve({ attachmentId: id }) });

beforeEach(() => {
  h.download.mockReset().mockResolvedValue({ data: new Blob(["bytes"]), error: null });
  h.insert.mockReset().mockResolvedValue({ error: null });
  h.row = { profile_id: "me", storage_path: "owner/request/file/plan.pdf", mime_type: "application/pdf", file_name: "plan.pdf" };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: h.row, error: null }), insert: h.insert };
  h.auth = {
    ok: true,
    identity: { userId: "me", supabase: { from: () => query, storage: { from: () => ({ download: h.download }) } } },
  };
});

describe("the buyer-request file door", () => {
  it("streams the caller's file, uncached", async () => {
    const res = await open();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("bytes");
    expect(h.download).toHaveBeenCalledWith("owner/request/file/plan.pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it.each([
    ["a row RLS does not return", () => { h.row = null; }, ID],
    ["a type the bucket never accepted", () => { h.row = { storage_path: "p", mime_type: "text/html", file_name: "x" }; }, ID],
    ["a malformed id", () => {}, "not-a-uuid"],
  ])("%s answers 404 and reads no bytes", async (_name, arrange, id) => {
    arrange();
    expect((await open(id)).status).toBe(404);
    expect(h.download).not.toHaveBeenCalled();
  });

  it("the person's own file is not logged; an admin opening another's is, or is refused", async () => {
    await open();
    expect(h.insert).not.toHaveBeenCalled();
    h.row = { ...(h.row as object), profile_id: "buyer" };
    expect((await open()).status).toBe(200);
    expect(h.insert).toHaveBeenCalledWith({
      actor_id: "me",
      action: "admin_open_request_attachment",
      entity: "customer_request_attachments",
      entity_id: ID,
    });
    h.insert.mockResolvedValue({ error: { code: "42501" } });
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect((await open()).status).toBe(503);
  });

  it("no session is refused before any read", async () => {
    h.auth = { ok: false, reason: "invalid-bearer" };
    expect((await open()).status).toBe(401);
    expect(h.download).not.toHaveBeenCalled();
  });
});
