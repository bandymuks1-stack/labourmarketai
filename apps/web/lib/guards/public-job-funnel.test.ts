import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activeLocales } from "@/lib/i18n/config";
import { buildPageMetadata, JOB_CANONICAL_LOCALE } from "@/lib/seo/metadata";
import { GET as getJobSitemap } from "@/app/jobs-sitemap/[shard]/route";
import { readCachedSitemapShard, readSitemapBucket } from "@/lib/vacancy-store/public-vacancy-sitemap-cache";

vi.mock("@/lib/vacancy-store/public-vacancy-sitemap-cache", () => ({
  SITEMAP_CACHE_CONTROL: "public",
  SITEMAP_BUCKET_COUNT: 64,
  readCachedSitemapShard: vi.fn(),
  readSitemapBucket: vi.fn(),
}));

/**
 * PUBLIC JOB FUNNEL GUARD.
 *
 * The public job board was made discoverable, and then dead-ended: the detail
 * page was AUTH-BLIND, so a visitor who clicked "Create a free account",
 * registered, and was returned to the same URL saw the identical "create an
 * account" card. This guard locks the funnel closed-loop AND the two properties
 * that make the unlock safe.
 */
const APP_ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP_ROOT, rel), "utf8");

const PAGE = "app/[locale]/(marketing)/jobs/[id]/page.tsx";

describe("the public job page unlocks for a member", () => {
  const page = read(PAGE);

  it("consults the session", () => {
    expect(page).toContain("auth.getUser()");
  });

  /**
   * `getUser()` validates the token against the auth server — a network round
   * trip — so calling it unconditionally would put one Supabase auth request
   * behind every crawler hit, for callers who provably have no session.
   * `middleware.ts` already refuses to do that; this asserts the server
   * component follows the same rule. It is a fast path, not an authorisation
   * decision: the unlock is still decided by getUser() and then by RLS.
   */
  it("skips the auth round trip when no session cookie is present", () => {
    expect(page).toContain("hasSessionCookie");
    expect(page).toMatch(/await hasSessionCookie\(\)\)\s*\n?\s*\?\s*\(await supabase\.auth\.getUser\(\)\)/);
  });

  it("reads the member projection only when a user exists", () => {
    // The ternary is the contract: no session → no member read at all.
    expect(page).toMatch(/const member = user\s*\n?\s*\?\s*await getPublicVacancyById/);
  });

  it("offers a real next action instead of a second signup prompt", () => {
    expect(page).toContain('href="/dashboard/opportunities"');
    expect(page).toContain('href="/dashboard/profile"');
  });

  it("still offers signup/login to anonymous visitors, with the return path", () => {
    expect(page).toContain("/auth/signup?next=");
    expect(page).toContain("/auth/login?next=");
  });
});

describe("cache isolation — a session-dependent page must never be shared", () => {
  const page = read(PAGE);

  /**
   * THE ONE THAT MATTERS. This page renders different CONTENT per caller. A
   * shared cache entry could replay a member's employer / location / apply URL
   * to an anonymous visitor — the exact leak the projection design prevents at
   * the database layer. `revalidate` and this page are mutually exclusive.
   */
  it("is force-dynamic", () => {
    expect(page).toMatch(/export const dynamic = "force-dynamic"/);
  });

  it("carries no revalidate window", () => {
    // Anchored to line start: the header comment explains why `revalidate` was
    // removed, and a substring match would fire on that explanation instead of
    // on a real re-introduction.
    expect(page).not.toMatch(/^export const revalidate/m);
  });
});

describe("the anonymous surface is unchanged by the unlock", () => {
  const page = read(PAGE);

  it("metadata is built from the anonymous projection for every caller", () => {
    const meta = page.slice(
      page.indexOf("export async function generateMetadata"),
      page.indexOf("type L = Record"),
    );
    expect(meta).toContain("getPublicVacancyPreview");
    // A member-only reader inside <head> would publish the employer into a
    // shared, scraped, link-previewed surface.
    expect(meta).not.toContain("getPublicVacancyById");
    expect(meta).not.toContain("auth.getUser");
  });

  it("the head names the one URL per ad that the jobs sitemap lists (IDX-21)", () => {
    const meta = page.slice(
      page.indexOf("export async function generateMetadata"),
      page.indexOf("type L = Record"),
    );
    expect(meta).toContain("buildPageMetadata({");
    expect(meta).toContain("path: `/jobs/${id}`");
    expect(meta).toContain("canonicalLocale: JOB_CANONICAL_LOCALE");
  });

  it.each(["0.xml", "u64-0.xml"])("%s lists each job once, with its canonical URL and publication date", async (shard) => {
    const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
    const published = "2026-03-14T08:30:00.000Z";
    const entries = ids.map((id, i) => ({ id, lastModified: i === 0 ? published : null }));
    if (shard === "0.xml") {
      vi.mocked(readCachedSitemapShard).mockResolvedValueOnce({ status: "ok", entries });
    } else {
      vi.mocked(readSitemapBucket).mockResolvedValueOnce(entries);
    }
    const response = await getJobSitemap(new Request("https://labourmarket.ai/jobs-sitemap/" + shard), {
      params: Promise.resolve({ shard }),
    });
    expect(response.status).toBe(200);
    const xml = await response.text();
    const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (match) => match[1]);
    expect(urls).toEqual(ids.map((id) => "https://labourmarket.ai/en/jobs/" + id));
    expect(xml.match(/<lastmod>[^<]+<\/lastmod>/g)).toEqual(["<lastmod>" + published + "</lastmod>"]);
    expect(xml).not.toContain("hreflang");
    expect(xml).not.toContain("xmlns:xhtml");
  });

  it("every locale of a job page has the same canonical and no hreflang; other pages keep theirs", () => {
    for (const locale of activeLocales) {
      const job = buildPageMetadata({ locale, path: "/jobs/x", canonicalLocale: JOB_CANONICAL_LOCALE });
      expect(job.alternates?.canonical).toBe("https://labourmarket.ai/en/jobs/x");
      expect(job.alternates?.languages).toBeUndefined();
      expect(job.robots).toEqual({ index: true, follow: true });
      const board = buildPageMetadata({ locale, path: "/jobs" });
      expect(board.alternates?.canonical).toBe(`https://labourmarket.ai/${locale}/jobs`);
      expect(Object.keys(board.alternates?.languages ?? {})).toHaveLength(activeLocales.length + 1);
    }
  });

  it("the member reader is never called at module or metadata scope", () => {
    const beforeComponent = page.slice(0, page.indexOf("export default async function"));
    const calls = beforeComponent.match(/getPublicVacancyById\(/g) ?? [];
    expect(calls, "member reader called outside the component").toHaveLength(0);
  });

  it("the outbound application link cannot leak the referrer or opener", () => {
    expect(page).toMatch(/rel="noopener noreferrer nofollow"/);
  });
});

describe("the member read is authorised by the database, not the component", () => {
  const reader = read("lib/vacancy-store/vacancy-read.ts");
  const body = reader.slice(reader.indexOf("export async function getPublicVacancyById"));

  it("uses the caller's own client — no SECURITY DEFINER, no service role", () => {
    const fn = body.slice(0, body.indexOf("\n}"));
    expect(fn).not.toMatch(/service_role|SERVICE_ROLE|rpc\(/);
  });

  it("applies the same liveness rule as the anonymous projection", () => {
    const fn = body.slice(0, body.indexOf("\n}"));
    expect(fn).toContain('.eq("is_active", true)');
    expect(fn).toContain("expires_at.is.null,expires_at.gt.");
  });
});

describe("no raw English leaks into a declared locale", () => {
  const page = read(PAGE);
  const blocks = [...page.matchAll(/const (\w+): L = \{([\s\S]*?)\};/g)];

  it("finds the locale string blocks", () => {
    expect(blocks.length).toBeGreaterThan(10);
  });

  for (const [, name, body] of blocks) {
    it(`${name} is translated in every active locale`, () => {
      const values = Object.fromEntries(
        [...body.matchAll(/(\w+):\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1], m[2]]),
      );
      const english = values.en?.trim();
      expect(english, `${name}.en missing`).toBeTruthy();
      for (const locale of activeLocales) {
        if (locale === "en") continue;
        const translated = values[locale]?.trim();
        expect(translated, `${name}.${locale} missing`).toBeTruthy();
        expect(translated, `${name}.${locale} matches the English copy`).not.toBe(english);
      }
    });
  }
});
