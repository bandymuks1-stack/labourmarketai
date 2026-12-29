import "server-only";

import { unstable_cache } from "next/cache";
import { anonClient } from "@/lib/supabase/anon";
import {
  PUBLIC_VACANCY_SITEMAP_SHARD_SIZE,
  SITEMAP_BUCKET_COUNT,
  listPublicVacancySitemapAfter,
  listPublicVacancySitemapEntries,
  readSitemapActiveVacancyCount,
  sitemapBucket,
  type PublicVacancySitemapEntry,
} from "@/lib/vacancy-store/public-vacancy-preview";

/** Cookie-less reads share a serial queue and retry a statement timeout once. */
const QUERY_CANCELED = "57014";
const TTL_SECONDS = 3600;
let queue: Promise<unknown> = Promise.resolve();
/** Run `fn` after every miss already queued has settled (one at a time). */
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** One retry on a statement timeout; any other error is thrown as is. */
export async function withTimeoutRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== QUERY_CANCELED) throw e;
    return fn();
  }
}

export type CachedSitemapShard =
  | { readonly status: "ok"; readonly entries: readonly PublicVacancySitemapEntry[] }
  | { readonly status: "not_provisioned" };

export const readCachedSitemapShard = unstable_cache(
  (shard: number): Promise<CachedSitemapShard> =>
    serialized(() =>
      withTimeoutRetry(async () => {
        const page = await listPublicVacancySitemapEntries({ shard }, anonClient());
        if (page.status !== "ok") throw new Error("Legacy sitemap reader unavailable");
        return { status: "ok" as const, entries: page.entries };
      }),
    ),
  ["jobs-sitemap-shard-v2"],
  { revalidate: TTL_SECONDS, tags: ["jobs-sitemap"] },
);

export const SITEMAP_MAX_URLS = 50_000;
export { SITEMAP_BUCKET_COUNT };

export const readCachedSitemapShards = unstable_cache(
  (): Promise<string[]> => serialized(async () => {
    const client = anonClient();
    const directory = await withTimeoutRetry(() => listPublicVacancySitemapAfter(-1, null, client));
    if (directory.status === "ok") return directory.entries.map(({ id }) => `u64-${sitemapBucket(id)}`);

    const count = await withTimeoutRetry(() => readSitemapActiveVacancyCount(client));
    if (count === null) throw new Error("Sitemap directory and fallback count unavailable");
    const shards = Math.ceil(count / PUBLIC_VACANCY_SITEMAP_SHARD_SIZE);
    // The existing numeric route accepts four decimal digits.
    if (shards > 10_000) throw new Error("Invalid legacy sitemap count");
    return Array.from({ length: shards }, (_, i) => String(i));
  }),
  ["jobs-sitemap-u64-index-v2"],
  { revalidate: TTL_SECONDS, tags: ["jobs-sitemap"] },
);

// Cache each bounded PostgREST page. A complete bucket can exceed Next's
// cache entry size, and a later page can fail without invalidating earlier pages.
const readCachedBucketPage = unstable_cache(
  (shard: number, afterId: string | null) => serialized(() => withTimeoutRetry(async () => {
    const page = await listPublicVacancySitemapAfter(shard, afterId, anonClient());
    if (page.status !== "ok") throw new Error("Sitemap bucket reader unavailable");
    return page.entries;
  })),
  ["jobs-sitemap-u64-page-v1"],
  { revalidate: TTL_SECONDS, tags: ["jobs-sitemap"] },
);

export async function readSitemapBucket(shard: number): Promise<readonly PublicVacancySitemapEntry[]> {
  if (!Number.isInteger(shard) || shard < 0 || shard >= SITEMAP_BUCKET_COUNT) throw new Error("Invalid sitemap bucket");
  const entries: PublicVacancySitemapEntry[] = [];
  let afterId: string | null = null;
  for (;;) {
    const page = await readCachedBucketPage(shard, afterId);
    if (entries.length + page.length > SITEMAP_MAX_URLS) throw new Error("Sitemap URL limit exceeded");
    entries.push(...page);
    if (page.length < PUBLIC_VACANCY_SITEMAP_SHARD_SIZE) return entries;
    afterId = page[page.length - 1].id;
  }
}

/** Shared and edge caches may keep a sitemap an hour and serve it stale for a
 *  day while refreshing — a crawler never waits on the database. */
export const SITEMAP_CACHE_CONTROL = `public, max-age=${TTL_SECONDS}, s-maxage=${TTL_SECONDS}, stale-while-revalidate=86400`;
