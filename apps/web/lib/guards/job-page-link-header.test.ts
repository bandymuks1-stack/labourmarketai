import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// Model next-intl's alternate Link header in middleware responses.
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

const requestPage = (path: string) => middleware(new NextRequest(`https://labourmarket.ai${path}`));

describe("hreflang in the Link header", () => {
  it.each(activeLocales)("%s: public job links stay in the reader's locale", async (locale) => {
    const job = await requestPage(`/${locale}/jobs/8d5b0c32-0000-4000-8000-000000000000?from=board`);
    expect(job.status).toBe(200);
    expect(job.headers.get("location")).toBeNull();
    expect(job.headers.get("link")).toBeNull();
    for (const path of [`/${locale}/jobs`, `/${locale}/for-companies`]) {
      const page = await requestPage(path);
      expect(page.status).toBe(200);
      expect(page.headers.get("link")).toContain("hreflang");
    }
  });
});
