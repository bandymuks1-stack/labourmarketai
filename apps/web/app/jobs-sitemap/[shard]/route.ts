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
 * ── ONE URL PER JOB, NOT ONE PER LOCALE ────────────────────────────────────
 * `app/sitemap.ts` emits every curated marketing path once per active locale,
 * because those pages ARE translated. A job page is not: the title, occupation
 * and category come from the publisher as `title_raw` and render identically in
 * all five locales — only the surrounding chrome is localized. Emitting five
 * locale variants of each ad would advertise ~196,000 near-duplicate pages that
 * differ only in boilerplate, which is the duplicate-content pattern rather
 * than internationalization.
 *
 * So each job appears ONCE at the default locale, carrying reciprocal hreflang
 * alternates for every active locale plus x-default. That is precisely what
 * hreflang exists for: it declares the localized variants without asking the
 * crawler to treat each as a separate document.
 *
 * <lastmod> is the publisher's `published_at` and never an ingestion timestamp
 * — see the migration header for the production measurement behind that.
 */
import {
  SITEMAP_CACHE_CONTROL,
  SITEMAP_BUCKET_COUNT,
  readSitemapBucket,
  readCachedSitemapShard,
  type CachedSitemapShard,
} from "@/lib/vacancy-store/public-vacancy-sitemap-cache";
import { localizedUrl, hreflangAlternates } from "@/lib/seo/metadata";
import { defaultLocale } from "@/lib/i18n/config";

// Cached in lib/vacancy-store/public-vacancy-sitemap-cache.ts (one hour per
// shard, misses serialized). The route itself renders per request from that
// cache and is never prerendered at build time, so a build never queries the DB.
export const dynamic = "force-dynamic";

const SITEMAP_MAX_BYTES = 50 * 1024 * 1024;
const XHTML = "http://www.w3.org/1999/xhtml";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emptySitemap(): Response {
  return xml(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="${XHTML}"></urlset>`,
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
  if (page.status === "not_provisioned" || page.entries.length === 0) {
    return emptySitemap();
  }

  const open = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="${XHTML}">`;
  const close = "</urlset>";
  let bytes = Buffer.byteLength(open + close);
  const urls: string[] = [];
  for (const entry of page.entries) {
    const path = `/jobs/${entry.id}`;
    const loc = localizedUrl(defaultLocale, path);
    const links = Object.entries(hreflangAlternates(path))
      .map(
        ([lang, href]) =>
          `<xhtml:link rel="alternate" hreflang="${esc(lang)}" href="${esc(href)}"/>`,
      )
      .join("");
    const lastmod = entry.lastModified
      ? `<lastmod>${esc(new Date(entry.lastModified).toISOString())}</lastmod>`
      : "";
    const element = `<url><loc>${esc(loc)}</loc>${lastmod}${links}</url>`;
    bytes += Buffer.byteLength(element);
    if (bytes > SITEMAP_MAX_BYTES) return unavailable();
    urls.push(element);
  }
  return xml(open + urls.join("") + close);
}
