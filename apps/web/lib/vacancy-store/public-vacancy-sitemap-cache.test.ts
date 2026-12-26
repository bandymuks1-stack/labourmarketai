import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/anon", () => ({ anonClient: () => ({ rpc }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => { throw new Error("Unexpected cookie client"); } }));

import { GET as getIndex } from "@/app/jobs-sitemap.xml/route";
import { GET as getShard } from "@/app/jobs-sitemap/[shard]/route";
import * as metadata from "@/lib/seo/metadata";
import {
  SITEMAP_CACHE_CONTROL,
  serialized,
  readSitemapBucket,
  SITEMAP_MAX_URLS,
  withTimeoutRetry,
} from "./public-vacancy-sitemap-cache";

describe("serialized — cache misses run one at a time", () => {
  it("never runs two queued jobs concurrently, and keeps going after a failure", async () => {
    let running = 0;
    let peak = 0;
    const job = (fail: boolean) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (fail) throw new Error("x");
      return "ok";
    };
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => serialized(job(i === 3))),
    );
    expect(peak).toBe(1);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(9);
  });
});

describe("withTimeoutRetry", () => {
  it("retries once on 57014", async () => {
    let n = 0;
    const r = await withTimeoutRetry(async () => {
      if (n++ === 0) throw { code: "57014" };
      return 42;
    });
    expect(r).toBe(42);
    expect(n).toBe(2);
  });
  it("does not retry other errors", async () => {
    let n = 0;
    await expect(
      withTimeoutRetry(async () => {
        n++;
        throw { code: "42501" };
      }),
    ).rejects.toEqual({ code: "42501" });
    expect(n).toBe(1);
  });
});

const seek = "list_public_vacancy_sitemap_after_v1";
const offset = "list_public_vacancy_sitemap_v1";
const count = "count_public_vacancies_v1";
const missing = { code: "PGRST202" };
const published = "2026-01-02T03:04:05.123456+00:00";
function id(bucket: number, row: number): string {
  const high = (bucket << 2).toString(16).padStart(2, "0");
  return `${high}000000-0000-4000-8000-${row.toString(16).padStart(12, "0")}`;
}
const row = (bucket: number, n: number) => ({ id: id(bucket, n), last_modified: published });
function serve(data: unknown) { return { data, error: null }; }
function fail(error: unknown) { return { data: null, error }; }
function shard(name: string) {
  return getShard(new Request(`https://labourmarket.ai/jobs-sitemap/${name}`), { params: Promise.resolve({ shard: name }) });
}
const locations = (xml: string) => Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
async function unavailable(response: Response) {
  expect(response.status).toBe(503);
  expect(response.headers.get("Retry-After")).toBe("600");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.text()).toBe("");
}
beforeEach(() => { rpc.mockReset(); });

describe("the sitemap index", () => {
  it("uses a single directory request and lists only its stable buckets", async () => {
    rpc.mockResolvedValue(serve([row(0, 3), row(19, 2), row(63, 1)]));
    const result = await getIndex();
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe(SITEMAP_CACHE_CONTROL);
    expect(locations(await result.text())).toEqual([0, 19, 63].map((n) => `https://labourmarket.ai/jobs-sitemap/u64-${n}.xml`));
    expect(rpc.mock.calls).toEqual([[seek, { p_shard: -1, p_after_id: null, p_limit: 64 }]]);
  });

  it("uses all six high bits, including the last UUID of one bucket and the first of the next", async () => {
    rpc.mockResolvedValue(serve([
      { id: "03ffffff-ffff-ffff-ffff-ffffffffffff", last_modified: published }, row(1, 0),
    ]));
    expect(locations(await (await getIndex()).text()).map((url) => new URL(url).pathname))
      .toEqual(["/jobs-sitemap/u64-0.xml", "/jobs-sitemap/u64-1.xml"]);
  });

  it("omits empty buckets without consulting the legacy count", async () => {
    rpc.mockResolvedValue(serve([]));
    const result = await getIndex();
    expect(result.status).toBe(200);
    expect(locations(await result.text())).toEqual([]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([missing, { code: "42883", message: "function public.list_public_vacancy_sitemap_after_v1(integer, uuid, integer) does not exist" }])(
    "only an absent RPC selects the numeric index", async (error) => {
      rpc.mockResolvedValueOnce(fail(error)).mockResolvedValueOnce(serve([{ active_vacancies: 1001 }]));
      expect(locations(await (await getIndex()).text()).map((url) => new URL(url).pathname))
        .toEqual(["/jobs-sitemap/0.xml", "/jobs-sitemap/1.xml"]);
      expect(rpc.mock.calls.map(([name]) => name)).toEqual([seek, count]);
    },
  );

  it.each([
    null, [], {}, [null], [{}], [{ active_vacancies: 1 }, { active_vacancies: 2 }],
    ...[null, "", " ", "01", "-1", "3.1", "1e3", "100x", false, {}, -1, 0.1, NaN, Infinity, "9007199254740992"]
      .map((active_vacancies) => [{ active_vacancies }]),
  ].map((data) => ({ data })))("refuses a malformed successful count response", async ({ data }) => {
    rpc.mockResolvedValueOnce(fail(missing)).mockResolvedValueOnce(serve(data));
    await unavailable(await getIndex());
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([seek, count]);
  });

  it.each(["0", 0, "1001"])("accepts a single, exact legacy count %s", async (active_vacancies) => {
    rpc.mockResolvedValueOnce(fail(missing)).mockResolvedValueOnce(serve([{ active_vacancies }]));
    const result = await getIndex();
    expect(result.status).toBe(200);
    expect(locations(await result.text())).toHaveLength(Number(active_vacancies) === 0 ? 0 : 2);
  });

  it.each([
    { code: "42883", message: "function public.count_public_vacancies_v1() does not exist" },
    { code: "PGRST202", message: "Could not find the function public.count_public_vacancies_v1 without parameters in the schema cache" },
  ])("recognizes an explicitly missing outer legacy count", async (error) => {
    rpc.mockResolvedValueOnce(fail(missing)).mockResolvedValueOnce(fail(error));
    const result = await getIndex();
    expect(result.status).toBe(200);
    expect(locations(await result.text())).toEqual([]);
  });

  it.each([
    { code: "42883", message: "function public.internal_helper() does not exist" },
    { code: "42883", message: "function other.count_public_vacancies_v1() does not exist" },
    { code: "42883" }, { code: "PGRST202", message: "Could not find the function public.some_other_rpc without parameters in the schema cache" },
  ])("returns 503 for internal or ambiguous fallback count failures", async (error) => {
    rpc.mockResolvedValueOnce(fail(missing)).mockResolvedValueOnce(fail(error));
    await unavailable(await getIndex());
  });

  it("reports a failed fallback count", async () => {
    rpc.mockResolvedValueOnce(fail(missing)).mockResolvedValueOnce(fail({ code: "42501" }));
    await unavailable(await getIndex());
  });

  it.each([
    null, {}, [row(3, 0), row(3, 1)], [row(2, 0), row(1, 0)],
    Array.from({ length: 65 }, (_, i) => row(i % 64, i)),
  ].map((data) => ({ data })))("fails on malformed or duplicate directory rows without using OFFSET", async ({ data }) => {
    rpc.mockResolvedValue(serve(data));
    await unavailable(await getIndex());
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([{ code: "42501" }, { code: "42883", message: "function internal_helper() does not exist" }])(
    "reports a database failure without switching URL families", async (error) => {
      rpc.mockResolvedValue(fail(error));
      await unavailable(await getIndex());
      expect(rpc).toHaveBeenCalledTimes(1);
    },
  );
});

describe("the sitemap shard", () => {
  it("serves old numeric URLs by OFFSET without querying the directory", async () => {
    rpc.mockResolvedValue(serve([row(7, 9)]));
    const result = await shard("003.xml");
    expect(result.status).toBe(200);
    expect(locations(await result.text())[0]).toContain(`/jobs/${id(7, 9)}`);
    expect(rpc.mock.calls).toEqual([[offset, { p_limit: 1000, p_offset: 3000 }]]);
  });

  it("returns empty legacy XML only when the requested legacy RPC is absent", async () => {
    rpc.mockResolvedValueOnce(fail({ code: "42883", message: "function public.list_public_vacancy_sitemap_v1(integer, integer) does not exist" }));
    const result = await shard("0.xml");
    expect(result.status).toBe(200);
    expect(locations(await result.text())).toEqual([]);
  });

  it.each([
    fail({ code: "42883", message: "function public.internal_helper() does not exist" }),
    fail({ code: "42883" }), serve(null), serve([{}]), serve([row(0, 0), row(0, 0)]),
    serve([{ id: id(0, 2), last_modified: "invalid" }]),
  ])("returns 503 for broken legacy RPC dependencies and invalid rows", async (reply) => {
    rpc.mockResolvedValue(reply);
    await unavailable(await shard("0.xml"));
  });

  it("rejects oversized legacy pages before rendering", async () => {
    rpc.mockResolvedValue(serve(Array.from({ length: 1001 }, (_, n) => row(0, n))));
    await unavailable(await shard("0.xml"));
  });

  it("returns an empty XML bucket only after a successful empty read", async () => {
    rpc.mockResolvedValue(serve([]));
    const result = await shard("u64-0.xml");
    expect(result.status).toBe(200);
    expect(await result.text()).toMatch(/<urlset[^>]*><\/urlset>/);
  });

  it.each(["u64-64.xml", "u64--1.xml", "u64-01.xml", "u64-0", "u64-09x.xml"])(
    "rejects invalid bucket URL %s before querying", async (name) => {
      expect((await shard(name)).status).toBe(404);
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("continues by exclusive UUID when the boundary row disappears; dates never move the cursor", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => row(11, i));
    const next = { ...row(11, 1000), last_modified: "2020-03-04T00:00:00Z" };
    rpc.mockResolvedValueOnce(serve(first)).mockImplementationOnce(async (_name, args) => {
      // The boundary row is now gone. An ID in an adjacent bucket cannot move this cutoff.
      expect(args).toEqual({ p_shard: 11, p_after_id: first[999].id, p_limit: 1000 });
      return serve([next]);
    });
    const result = await shard("u64-11.xml");
    expect(result.status).toBe(200);
    const xml = await result.text();
    expect(locations(xml).map((url) => url.split("/").pop())).toEqual([...first, next].map((r) => r.id));
    expect(xml).toContain("<lastmod>2020-03-04T00:00:00.000Z</lastmod>");
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([seek, seek]);
  });

  it.each([missing, { code: "42501" }])("fails closed if the RPC disappears or fails on a later page", async (error) => {
    rpc.mockResolvedValueOnce(serve(Array.from({ length: 1000 }, (_, i) => row(2, i)))).mockResolvedValueOnce(fail(error));
    await unavailable(await shard("u64-2.xml"));
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([seek, seek]);
  });

  it("does not turn a rolled-back bucket into an empty or numeric sitemap", async () => {
    rpc.mockResolvedValue(fail(missing));
    await unavailable(await shard("u64-2.xml"));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { rows: null }, { rows: [null] }, { rows: [row(3, 1)] }, { rows: [row(2, 1), row(2, 1)] },
    { rows: [row(2, 5), row(2, 1)] }, { rows: [{ id: "invalid", last_modified: published }] },
    { rows: [{ id: id(2, 1) }] }, { rows: [{ id: id(2, 1), last_modified: null }] },
    { rows: [{ id: id(2, 1), last_modified: "bad" }] }, { rows: Array.from({ length: 1001 }, (_, i) => row(2, i)) },
  ])("rejects malformed, unordered and oversize RPC pages", async ({ rows }) => {
    rpc.mockResolvedValue(serve(rows));
    await unavailable(await shard("u64-2.xml"));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("refuses a second page that repeats the exclusive cursor", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => row(5, i));
    rpc.mockResolvedValueOnce(serve(first)).mockResolvedValueOnce(serve([first[999]]));
    await unavailable(await shard("u64-5.xml"));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("retries only the page that timed out", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => row(4, i));
    rpc.mockResolvedValueOnce(serve(first)).mockResolvedValueOnce(fail({ code: "57014" })).mockResolvedValueOnce(serve([]));
    expect((await shard("u64-4.xml")).status).toBe(200);
    expect(rpc.mock.calls.map(([, args]) => args.p_after_id)).toEqual([null, first[999].id, first[999].id]);
  });

  it.each([SITEMAP_MAX_URLS, SITEMAP_MAX_URLS + 1])("probes the next page at the URL limit (%i rows)", async (total) => {
    let n = 0;
    rpc.mockImplementation(async () => {
      const length = Math.min(1000, total - n);
      return serve(Array.from({ length }, () => row(0, n++)));
    });
    if (total === SITEMAP_MAX_URLS) {
      const entries = await readSitemapBucket(0);
      expect(entries).toHaveLength(SITEMAP_MAX_URLS);
      expect(entries.at(-1)?.id).toBe(id(0, SITEMAP_MAX_URLS - 1));
    } else {
      await unavailable(await shard("u64-0.xml"));
    }
    expect(n).toBe(total);
    expect(rpc).toHaveBeenCalledTimes(51);
  });

  it("refuses oversized UTF-8 XML even when its URL count is small", async () => {
    const url = "https://example.test/" + "ė".repeat(512 * 1024);
    const localized = vi.spyOn(metadata, "localizedUrl").mockReturnValue(url);
    try {
      rpc.mockResolvedValue(serve(Array.from({ length: 51 }, (_, n) => row(1, n))));
      await unavailable(await shard("u64-1.xml"));
    } finally {
      localized.mockRestore();
    }
  });
});
