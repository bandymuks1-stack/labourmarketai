/** Public sitemap index. The .xml shard suffix bypasses locale middleware. */
import { MARKETING_ORIGIN } from "@/lib/domain/canonical";
import {
  SITEMAP_CACHE_CONTROL,
  readCachedSitemapShards,
} from "@/lib/vacancy-store/public-vacancy-sitemap-cache";

export const dynamic = "force-dynamic";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(): Promise<Response> {
  let shards: readonly string[];
  try {
    shards = await readCachedSitemapShards();
  } catch {
    // A failed directory or legacy count must never publish an empty index.
    return new Response(null, {
      status: 503,
      headers: { "Retry-After": "600", "Cache-Control": "no-store" },
    });
  }

  const sitemaps = shards.map((shard) => {
    const loc = `${MARKETING_ORIGIN}/jobs-sitemap/${shard}.xml`;
    return `<sitemap><loc>${esc(loc)}</loc></sitemap>`;
  }).join("");

  const body = `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemaps}</sitemapindex>`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml",
      "Cache-Control": SITEMAP_CACHE_CONTROL,
    },
  });
}
