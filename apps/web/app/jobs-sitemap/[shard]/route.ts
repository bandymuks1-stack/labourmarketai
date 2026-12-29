/**
 * Public job board — one SITEMAP SHARD (/jobs-sitemap/{n}.xml).
 *
 * The `.xml` suffix is REQUIRED, not decoration: `middleware.ts` matches
 * `/((?!api|_next|_vercel|.*\..*).*)`, so any path without a dot is treated as
 * a localizable page and rewritten to `/{locale}/...`. `/jobs-sitemap/0` would
 * be redirected to `/lt/jobs-sitemap/0` and 404; `/jobs-sitemap/0.xml` is
 * excluded from the matcher and reaches this handler.
 *
 * Lists the live job URLs assigned to this shard. Only ids and
 * publication dates cross this boundary: the SQL function behind it returns
 * exactly `id` and `last_modified` and physically cannot return a title,
 * employer, location, compensation, description or application URL. A sitemap
 * needs a URL and a date; anything more would be a leak with no purpose.
 *
 * Each imported vacancy has one sitemap URL. Translated interface text and
 * profession labels are available on every localized job page; each page
 * names the same English URL as its canonical (IDX-21).
 *
 * <lastmod> is the publisher's publication date.
 */
import {
  SITEMAP_CACHE_CONTROL,
  SITEMAP_BUCKET_COUNT,
  readSitemapBucket,
  readCachedSitemapShard,
  type CachedSitemapShard,
} from "@/lib/vacancy-store/public-vacancy-sitemap-cache";
import { JOB_CANONICAL_LOCALE, localizedUrl } from "@/lib/seo/metadata";

// Cached in lib/vacancy-store/public-vacancy-sitemap-cache.ts (one hour per
// shard, misses serialized). The route itself renders per request from that
// cache and is never prerendered at build time, so a build never queries the DB.
export const dynamic = "force-dynamic";

const SITEMAP_MAX_BYTES = 50 * 1024 * 1024;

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

function unavailable(): Response {
  return new Response(null, { status: 503, headers: { "Retry-After": "600", "Cache-Control": "no-store" } });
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

  let page: CachedSitemapShard;
  try {
    if (raw.startsWith("u64-")) {
      const match = /^u64-(0|[1-9]\d?)\.xml$/.exec(raw);
      if (!match || Number(match[1]) >= SITEMAP_BUCKET_COUNT) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      page = { status: "ok", entries: await readSitemapBucket(Number(match[1])) };
    } else {
      const match = /^(\d{1,4})\.xml$/.exec(raw);
      if (!match) return emptySitemap();
      page = await readCachedSitemapShard(Number(match[1]));
    }
  } catch {
    return unavailable();
  }
  if (page.status === "not_provisioned") return unavailable();
  if (page.entries.length === 0) {
    return emptySitemap();
  }

  const open = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`;
  const close = "</urlset>";
  let bytes = Buffer.byteLength(open + close);
  const urls: string[] = [];
  for (const entry of page.entries) {
    const path = `/jobs/${entry.id}`;
    const loc = localizedUrl(JOB_CANONICAL_LOCALE, path);
    const lastmod = entry.lastModified
      ? `<lastmod>${esc(new Date(entry.lastModified).toISOString())}</lastmod>`
      : "";
    const element = `<url><loc>${esc(loc)}</loc>${lastmod}</url>`;
    bytes += Buffer.byteLength(element);
    if (bytes > SITEMAP_MAX_BYTES) return unavailable();
    urls.push(element);
  }
  return xml(open + urls.join("") + close);
}
