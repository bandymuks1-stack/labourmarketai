import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The scheduled refresh through its real route, importer and writer; only the
 * official API and the database client are stubbed.
 */
const db = vi.hoisted(() => ({
  inserted: [] as Record<string, unknown>[],
  closed: [] as Record<string, unknown>[],
  insertError: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: async ([row]: Record<string, unknown>[]) => {
        if (db.insertError) return { error: db.insertError };
        db.inserted.push(row);
        return { error: null };
      },
      update: (values: Record<string, unknown>) => {
        db.closed.push(values);
        const chain = { eq: () => chain, lt: () => chain, is: async () => ({ error: null }) };
        return chain;
      },
    }),
  }),
}));

import { GET } from "@/app/api/cron/eurostat-import/route";
import {
  EUROSTAT_DATASETS,
  EUROSTAT_IMPORT_BOUNDS,
} from "@/lib/intelligence/eurostat-source-v1";

const SECRET = "s".repeat(40);
const call = (secret: string | null = SECRET) =>
  GET(
    new Request("http://127.0.0.1/api/cron/eurostat-import", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }),
  );

/** The official JSON-stat shape for one dataset and one geography, one period. */
function answer(url: string): Response {
  const params = new URL(url).searchParams;
  const dataset = EUROSTAT_DATASETS.find((d) => url.includes(`/${d.code}?`))!;
  const period = dataset.frequency === "monthly" ? "2026-05" : "2026-Q1";
  const codes: [string, string][] = [
    ...Object.keys(dataset.pinnedDimensions).map((d): [string, string] => [d, params.get(d)!]),
    ["geo", params.get("geo")!],
    ["time", period],
  ];
  return new Response(
    JSON.stringify({
      class: "dataset",
      label: dataset.officialTitle,
      updated: new Date(Date.now() - 86_400_000).toISOString(),
      id: codes.map(([d]) => d),
      size: codes.map(() => 1),
      dimension: Object.fromEntries(
        codes.map(([d, c]) => [d, { category: { index: { [c]: 0 }, label: { [c]: c } } }]),
      ),
      value: { 0: 6.1 },
    }),
    { headers: { "content-type": "application/json" } },
  );
}

const api = vi.fn(async (url: string) => answer(url));

beforeEach(() => {
  db.inserted = [];
  db.closed = [];
  db.insertError = null;
  api.mockClear();
  vi.stubGlobal("fetch", api);
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("EUROSTAT_SOURCE_ENABLED", "on");
  vi.stubEnv("EUROSTAT_KILL_SWITCH", "");
  // The spacing itself is measured in eurostat-importer.test.ts.
  const realSetTimeout = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (fn: () => void, ms?: number) =>
    realSetTimeout(fn, ms === EUROSTAT_IMPORT_BOUNDS.minRequestSpacingMs ? 0 : ms));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/cron/eurostat-import", () => {
  it("refuses a caller without the machine secret and touches nothing", async () => {
    expect((await call(null)).status).toBe(401);
    expect((await call("wrong")).status).toBe(401);
    expect(api).not.toHaveBeenCalled();
    expect(db.inserted).toEqual([]);
  });

  it("stays inert while the source is off or the kill switch is engaged", async () => {
    vi.stubEnv("EUROSTAT_SOURCE_ENABLED", "");
    let res = await call();
    expect([res.status, await res.json()]).toEqual([503, { ok: false, reason: "source_disabled" }]);
    vi.stubEnv("EUROSTAT_SOURCE_ENABLED", "on");
    vi.stubEnv("EUROSTAT_KILL_SWITCH", "on");
    res = await call();
    expect([res.status, await res.json()]).toEqual([503, { ok: false, reason: "kill_switch_engaged" }]);
    expect(api).not.toHaveBeenCalled();
    expect(db.inserted).toEqual([]);
  });

  it("makes one request per dataset for the shown geography and stores every figure", async () => {
    const res = await call();
    expect(await res.json()).toEqual({ ok: true, inserted: 4, duplicates: 0, failed: [] });
    expect(res.status).toBe(200);
    expect(api).toHaveBeenCalledTimes(EUROSTAT_IMPORT_BOUNDS.maxRequestsPerSession);
    for (const [url] of api.mock.calls) {
      const params = new URL(url).searchParams;
      expect(params.getAll("geo")).toEqual(["EU27_2020"]);
      expect(params.get("lastTimePeriod")).toBe("12");
    }
    expect(db.inserted.map((r) => r.metric_key)).toEqual(EUROSTAT_DATASETS.map((d) => d.metricKey));
    expect(db.closed.map((c) => c.valid_to)).toEqual(db.inserted.map((r) => r.valid_from));
  });

  it("names a dataset that brought nothing, keeps the rest, and is not a success", async () => {
    api.mockImplementation(async (url: string) =>
      url.includes("/une_rt_m?") ? new Response("gone", { status: 404 }) : answer(url));
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, inserted: 3, duplicates: 0, failed: ["une_rt_m:http_error"] });
    api.mockImplementation(async (url: string) => answer(url));
  });

  it("a refused database write is a failure, not a quiet success", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.insertError = { code: "42501", message: "denied" };
    const res = await call();
    expect([res.status, await res.json()]).toEqual([503, { ok: false, reason: "unavailable" }]);
    expect(log).toHaveBeenCalledWith("[cron/eurostat-import]", "eurostat_write_failed:42501");
  });
});

describe("the VPS cron bundle", () => {
  const vps = (name: string) => readFileSync(join(__dirname, "../../../../ops/vps", name), "utf8");

  it("schedules the refresh weekly, and the runner and the installer know it", () => {
    const lines = vps("labourmarket.cron").split("\n").filter((l) => /^[^#].* eurostat-import$/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\d+ \d+ \* \* [0-6] root sh \/root\/lm-prod\/bin\/lm-cron\.sh eurostat-import$/);
    expect(vps("lm-cron.sh")).toMatch(/^case "\$1" in [^)]*\|eurostat-import\)/m);
    for (const list of ["ALL", "ROUTES"]) {
      expect(vps("lm-cron-install.sh")).toMatch(new RegExp(`^${list}="[^"]* eurostat-import"$`, "m"));
    }
  });
});

it("the page states the publication date without claiming that the figures never refresh", () => {
  for (const locale of ["da", "de", "en", "lt", "nl", "pl", "sv", "uk"]) {
    const messages = JSON.parse(readFileSync(join(__dirname, `../../messages/${locale}.json`), "utf8"));
    expect(messages.intelligence.eurostat.asOf, locale).toMatch(/\{date\}\.$/);
  }
});
