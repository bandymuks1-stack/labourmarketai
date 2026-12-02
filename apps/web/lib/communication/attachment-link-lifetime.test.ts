import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { conversationAttachmentDisposition, conversationAttachmentHref } from "./attachment-model";

/**
 * A chat attachment is served ONLY by the app's own door, which decides access
 * on every request. A storage URL — signed or authenticated — is cached by
 * Supabase's CDN and kept being served to a participant after their removal
 * (production walk 46509628944; owner condition for #3878: a removed
 * participant loses access).
 */

type Row = { id: string; storage_path: string; mime_type: string; file_name: string } | null;
let identityOk = true;
let row: Row = null;
let rowError: { code?: string } | null = null;
let download: { data: Blob | null; error: unknown } = { data: null, error: null };
const downloads: string[] = [];

vi.mock("@/lib/api/api-identity", () => ({
  resolveApiIdentity: async () =>
    identityOk
      ? {
          ok: true,
          identity: {
            userId: "u",
            transport: "cookie",
            supabase: {
              from: () => ({
                select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: rowError }) }) }),
              }),
              storage: {
                from: () => ({
                  download: async (path: string) => {
                    downloads.push(path);
                    return download;
                  },
                }),
              },
            },
          },
        }
      : { ok: false, reason: "no-credentials" },
  refusalStatus: () => 401,
}));

import { GET } from "../../app/api/communication/attachments/[attachmentId]/route";

const ID = "a0000000-0000-4000-8000-000000000001";
const call = (id = ID) =>
  GET(new Request(`https://x/api/communication/attachments/${id}`), { params: Promise.resolve({ attachmentId: id }) });

beforeEach(() => {
  identityOk = true;
  row = { id: ID, storage_path: `c/u/${ID}/photo.png`, mime_type: "image/png", file_name: "photo.png" };
  rowError = null;
  download = { data: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), error: null };
  downloads.length = 0;
});

describe("the chat attachment door", () => {
  it("serves the bytes to a reader the attachment row admits, never cached", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("location")).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(downloads).toEqual([`c/u/${ID}/photo.png`]);
  });

  it("REMOVED or never a participant: the row does not answer under RLS, so 404 and no bytes are read", async () => {
    row = null;
    const res = await call();
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(downloads).toEqual([]);
  });

  it("no session: refused before any read", async () => {
    identityOk = false;
    const res = await call();
    expect(res.status).toBe(401);
    expect(downloads).toEqual([]);
  });

  it("a malformed id is the same 404 (no existence oracle)", async () => {
    const res = await call("not-a-uuid");
    expect(res.status).toBe(404);
    expect(downloads).toEqual([]);
  });

  it("a type outside the allowlist is never served", async () => {
    row = { ...row!, mime_type: "text/html" };
    expect((await call()).status).toBe(404);
    expect(downloads).toEqual([]);
  });

  it("a storage failure is a 404, not a leak of the error", async () => {
    download = { data: null, error: { message: "boom" } };
    expect((await call()).status).toBe(404);
  });

  it("images open inline; other files download, with the original name", () => {
    expect(conversationAttachmentDisposition("image/png", "a b.png")).toBe(
      `inline; filename="a_b.png"; filename*=UTF-8''a%20b.png`,
    );
    expect(conversationAttachmentDisposition("application/pdf", "Sutartis.pdf")).toMatch(/^attachment; /);
  });
});

describe("the thread page never receives a storage URL", () => {
  it("the reader links the door and mints no link", () => {
    const src = readFileSync(join(__dirname, "attachments.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(src).toMatch(/href: conversationAttachmentHref\(row\.id\)/);
    expect(src).not.toMatch(/createSignedUrls?\(|getPublicUrl|\.storage\b/);
    expect(conversationAttachmentHref(ID)).toBe(`/api/communication/attachments/${ID}`);
  });

  it("the thread page renders the door link, not a storage link", () => {
    const page = readFileSync(
      join(__dirname, "..", "..", "app", "[locale]", "dashboard", "communication", "[conversationId]", "page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/href=\{a\.href\}/);
    expect(page).toMatch(/src=\{a\.href\}/);
    expect(page).not.toMatch(/signedUrl/);
  });
});
