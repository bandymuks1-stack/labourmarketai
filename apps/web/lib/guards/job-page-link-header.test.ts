import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

/**
 * One indexable URL per imported ad (IDX-21), at the HTTP level: next-intl adds
 * a `Link` header naming every locale as hreflang, which would contradict the
 * single canonical the job page declares. The stub sends the header as the
 * library does (read from production on 2026-12-23): the library itself does
 * not load under vitest.
 */
vi.mock("next-intl/middleware", () => ({
  default: () => (request: NextRequest) => {
    const response = NextResponse.next();
    response.headers.set("Link", `<${request.url}>; rel="alternate"; hreflang="lt"`);
    return response;
  },
}));
vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key",
  },
}));

import { middleware } from "@/middleware";
import { activeLocales } from "@/lib/i18n/config";

const linkOf = async (path: string) =>
  (await middleware(new NextRequest(`https://labourmarket.ai${path}`))).headers.get("link") ?? "";

describe("hreflang in the Link header", () => {
  it.each(activeLocales)("%s: absent on a job page, kept on the board and other pages", async (locale) => {
    expect(await linkOf(`/${locale}/jobs/8d5b0c32-0000-4000-8000-000000000000`)).not.toContain("hreflang");
    for (const path of [`/${locale}/jobs`, `/${locale}/for-companies`]) {
      expect(await linkOf(path)).toContain("hreflang");
    }
  });
});
