/**
 * Public job board — one SITEMAP SHARD (/jobs-sitemap/{n}.xml).
 *
 * The `.xml` suffix is REQUIRED, not decoration: `middleware.ts` matches
 * `/((?!api|_next|_vercel|.*\..*).*)`, so any path without a dot is treated as
 * a localizable page and rewritten to `/{locale}/...`. `/jobs-sitemap/0` would
 * be redirected to `/lt/jobs-sitemap/0` and 404; `/jobs-sitemap/0.xml` is
 * excluded from the matcher and reaches this handler.
 *
 * Emits up to PUBLIC_VACANCY_SITEMAP_SHARD_SIZE live job URLs. Only ids and
 * publication dates cross this boundary: the SQL function behind it returns
 * exactly `id` and `last_modified` and physically cannot return a title,
 * employer, location, compensation, description or application URL. A sitemap
 * needs a URL and a date; anything more would be a leak with no purpose.
 *
 * ── ONE URL PER JOB, NOT ONE PER LOCALE ────────────────────────────────────
 * `app/sitemap.ts` emits every curated marketing path once per active locale,
 * because those pages ARE translated. A job page is not: the title, occupation
 * and category come from the publisher as `title_raw` and render identically in
 * every locale — only the surrounding chrome is localized. Offering every
 * locale variant is the duplicate-content pattern rather than
 * internationalization.
 *
 * So each job appears ONCE, at JOB_CANONICAL_LOCALE, with no hreflang set, and
 * the job page names the same URL as canonical in every locale (IDX-21). Until
 * 2026-12-23 each ad declared seven alternates and Google held 223,000 job
 * URLs for about 54,000 ads.
 *
 * <lastmod> is the publisher's `published_at` and never an ingestion timestamp
 * — see the migration header for the production measurement behind that.
 */
import {
  SITEMAP_CACHE_CONTROL,
  readCachedSitemapShard,
  type CachedSitemapShard,
} from "@/lib/vacancy-store/public-vacancy-sitemap-cache";
import { JOB_CANONICAL_LOCALE, localizedUrl } from "@/lib/seo/metadata";

// Cached in lib/vacancy-store/public-vacancy-sitemap-cache.ts (one hour per
// shard, misses serialized). The route itself renders per request from that
// cache and is never prerendered at build time, so a build never queries the DB.
export const dynamic = "force-dynamic";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emptySitemap(): Response {
  return xml(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`,
  );
}

function xml(body: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "application/xml",
      "Cache-Control": SITEMAP_CACHE_CONTROL,
    },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ shard: string }> },
): Promise<Response> {
  const { shard: raw } = await params;

  // Only "<non-negative integer>.xml" is a shard. Anything else is a bad URL,
  // and an empty valid sitemap is a safer answer to a crawler than a 500.
  const match = /^(\d{1,4})\.xml$/.exec(raw);
  if (!match) return emptySitemap();
  const shard = Number.parseInt(match[1], 10);

  let page: CachedSitemapShard;
  try {
    page = await readCachedSitemapShard(shard);
  } catch {
    // A statement timeout (or any database failure) is TEMPORARY. A crawler
    // must read it as "come back", never as a broken sitemap (500) nor as
    // "no jobs" (an empty shard invites de-indexing). Never cached.
    return new Response(null, {
      status: 503,
      headers: { "Retry-After": "600", "Cache-Control": "no-store" },
    });
  }
  if (page.status === "not_provisioned" || page.entries.length === 0) {
    return emptySitemap();
  }

  const urls = page.entries
    .map((entry) => {
      const loc = localizedUrl(JOB_CANONICAL_LOCALE, `/jobs/${entry.id}`);
      const lastmod = entry.lastModified
        ? `<lastmod>${esc(new Date(entry.lastModified).toISOString())}</lastmod>`
        : "";
      return `<url><loc>${esc(loc)}</loc>${lastmod}</url>`;
    })
    .join("");

  return xml(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
  );
}
