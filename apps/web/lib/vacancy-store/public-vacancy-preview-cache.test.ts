import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The anonymous job preview is shared across requests for 30 seconds
 * (DB load, 2026-12-02): crawlers render the job pages often (measured in
 * production; evidence in the private record). These tests drive the real
 * reader and count the RPCs that reach the database.
 */
const state = vi.hoisted(() => ({
  calls: [] as string[],
  rows: [] as unknown,
  signals: [] as AbortSignal[],
  error: null as { code: string } | null,
  /** The first N reads never answer. */
  hang: 0,
}));

// The shared read goes through the cookie-less anon client, never a caller's
// session client: the server client must not be touched at all.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    throw new Error("the shared preview read must not use a caller's session client");
  },
}));
vi.mock("@/lib/supabase/anon", () => ({
  anonClient: () => ({
    rpc: (name: string, params: { p_id: string }) => ({
      abortSignal: async (signal: AbortSignal) => {
        state.calls.push(`${name}:${params.p_id}`);
        state.signals.push(signal);
        if (state.hang > 0) {
          state.hang -= 1;
          return new Promise<never>(() => {});
        }
        await new Promise((r) => setTimeout(r, 5));
        return { data: state.rows, error: state.error };
      },
    }),
  }),
}));

import { __resetPublicVacancyCache, getPublicVacancyPreview } from "./public-vacancy-preview";

const ID = "11111111-1111-4111-8111-111111111111";
const ROW = {
  id: ID,
  profession_slug: "welder",
  occupation_raw: "Svetsare",
  employment_form: null,
  working_time: null,
  positions: 1,
  compensation_currency: null,
  compensation_min: null,
  compensation_max: null,
  source_language: "sv",
  attribution_code: "vacancySources.attribution.arbetsformedlingen",
  published_at: "2026-09-01T00:00:00Z",
};

beforeEach(() => {
  __resetPublicVacancyCache();
  state.calls = [];
  state.signals = [];
  state.rows = [ROW];
  state.error = null;
  state.hang = 0;
  vi.useRealTimers();
});

describe("the anonymous preview is shared across requests", () => {
  it("a second render of the same job within the window asks the database once", async () => {
    const a = await getPublicVacancyPreview(ID);
    const b = await getPublicVacancyPreview(ID);
    expect(state.calls).toEqual([`get_public_vacancy_preview_v1:${ID}`]);
    expect(b).toEqual(a);
  });

  it("simultaneous renders of the same job become one query", async () => {
    await Promise.all(Array.from({ length: 8 }, () => getPublicVacancyPreview(ID)));
    expect(state.calls).toHaveLength(1);
  });

  it("asks again once the window has passed, so a closed ad leaves the page", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    await getPublicVacancyPreview(ID);
    vi.setSystemTime(new Date("2026-12-02T12:00:30Z"));
    state.rows = [];
    expect(await getPublicVacancyPreview(ID)).toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it("never keeps 'not found' or 'not provisioned', so a new ad shows at once", async () => {
    state.rows = [];
    expect(await getPublicVacancyPreview(ID)).toBeNull();
    state.rows = [ROW];
    expect(await getPublicVacancyPreview(ID)).not.toBeNull();
    state.error = { code: "PGRST202" };
    __resetPublicVacancyCache();
    await expect(getPublicVacancyPreview(ID)).rejects.toThrow("Vacancy preview unavailable");
    state.error = null;
    expect(await getPublicVacancyPreview(ID)).not.toBeNull();
    expect(state.calls).toHaveLength(4);
  });

  it("an ad far from its own expiry is shared for the window", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    state.rows = [{ ...ROW, expires_at: "2026-12-02T12:30:00Z" }];
    await getPublicVacancyPreview(ID);
    await getPublicVacancyPreview(ID);
    expect(state.calls).toHaveLength(1);
    // Far from expiry the window applies; the expiry itself is never exposed.
    expect(JSON.stringify(await getPublicVacancyPreview(ID))).not.toMatch(/expires/i);
  });

  it("does not cache an ad that expires inside the window, so it leaves the page on time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    state.rows = [{ ...ROW, expires_at: "2026-12-02T12:00:20Z" }];
    expect(await getPublicVacancyPreview(ID)).not.toBeNull();
    vi.setSystemTime(new Date("2026-12-02T12:00:21Z"));
    state.rows = [];
    expect(await getPublicVacancyPreview(ID)).toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it("does not trust an unreadable expiry", async () => {
    state.rows = [{ ...ROW, expires_at: "not a date" }];
    await getPublicVacancyPreview(ID);
    await getPublicVacancyPreview(ID);
    expect(state.calls).toHaveLength(2);
  });

  it.each([
    ["NAV", "vacancySources.attribution.nav"],
    ["an unlabelled source", null],
    ["a source nobody reviewed", "vacancySources.attribution.other"],
  ])("never keeps an ad from %s: once removed it is gone on the next render", async (_name, code) => {
    state.rows = [{ ...ROW, attribution_code: code }];
    expect(await getPublicVacancyPreview(ID)).not.toBeNull();
    state.rows = [];
    expect(await getPublicVacancyPreview(ID)).toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it("simultaneous renders of a NAV ad still share one query", async () => {
    state.rows = [{ ...ROW, attribution_code: "vacancySources.attribution.nav" }];
    await Promise.all(Array.from({ length: 8 }, () => getPublicVacancyPreview(ID)));
    expect(state.calls).toHaveLength(1);
  });

  describe("a hung shared read", () => {
    it("shares one bounded retry with current waiters and visitors arriving during recovery", async () => {
      vi.useFakeTimers();
      state.hang = 1;
      const waiting = Promise.all(Array.from({ length: 3 }, () => getPublicVacancyPreview(ID)));
      await vi.advanceTimersByTimeAsync(3_999);
      expect(state.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(state.signals.map((s) => s.aborted)).toEqual([true, false]);
      const joining = getPublicVacancyPreview(ID);
      await vi.advanceTimersByTimeAsync(5);
      for (const p of [...await waiting, await joining]) expect(p).toMatchObject({ id: ID });
      expect(state.calls).toHaveLength(2);
      const later = getPublicVacancyPreview(ID);
      await vi.advanceTimersByTimeAsync(5);
      expect(await later).toMatchObject({ id: ID });
      expect(state.calls).toHaveLength(3);
    });

    it("aborts both stalled attempts, releases all waiters and allows the next read", async () => {
      vi.useFakeTimers();
      state.hang = 2;
      const waiting = Promise.allSettled(Array.from({ length: 3 }, () => getPublicVacancyPreview(ID)));
      await vi.advanceTimersByTimeAsync(8_000);
      for (const outcome of await waiting) {
        expect(outcome).toMatchObject({
          status: "rejected",
          reason: { message: "public-vacancy-preview-timeout" },
        });
      }
      expect(state.signals.map((s) => s.aborted)).toEqual([true, true]);
      const later = getPublicVacancyPreview(ID);
      await vi.advanceTimersByTimeAsync(5);
      expect(await later).toMatchObject({ id: ID });
      expect(state.calls).toHaveLength(3);
    });

    it("also reports the missing preview RPC after the bounded retry", async () => {
      vi.useFakeTimers();
      state.hang = 1;
      state.error = { code: "42883" };
      const unavailable = expect(getPublicVacancyPreview(ID)).rejects.toThrow("Vacancy preview unavailable");
      await vi.advanceTimersByTimeAsync(4_005);
      await unavailable;
      expect(state.calls).toHaveLength(2);
    });

    it("a failed read is reported, not repeated", async () => {
      state.error = { code: "XX000" };
      await expect(getPublicVacancyPreview(ID)).rejects.toMatchObject({ code: "XX000" });
      expect(state.calls).toHaveLength(1);
    });
  });

  it.each([{ response: null }, { response: {} }, { response: [null] }, { response: [{}] }])(
    "rejects malformed detail response $response", async ({ response }) => {
      state.rows = response;
      await expect(getPublicVacancyPreview(ID)).rejects.toThrow("Invalid vacancy preview response");
    },
  );

  it.each([
    { label: "duplicate rows", requested: ID, rows: [ROW, ROW] },
    { label: "a different UUID", requested: ID, rows: [{ ...ROW, id: "22222222-2222-4222-8222-222222222222" }] },
    { label: "a matching non-UUID", requested: "invalid", rows: [{ ...ROW, id: "invalid" }] },
  ])("rejects $label without caching the result", async ({ requested, rows }) => {
    state.rows = rows;
    await expect(getPublicVacancyPreview(requested)).rejects.toThrow("Invalid vacancy preview response");
    state.rows = [];
    expect(await getPublicVacancyPreview(requested)).toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it("only treats an invalid UUID error as missing for a malformed URL id", async () => {
    state.error = { code: "22P02" };
    expect(await getPublicVacancyPreview("not-a-uuid")).toBeNull();
    await expect(getPublicVacancyPreview(ID)).rejects.toMatchObject({ code: "22P02" });
  });

  describe("one entry per ad, whatever the spelling of its id", () => {
    const LOWER = "abcdef12-3456-4abc-8def-0123456789ab";
    const UPPER = LOWER.toUpperCase();
    const MIXED = "AbCdEf12-3456-4AbC-8dEf-0123456789aB";

    it("accepts a returned UUID whose case differs from the requested spelling", async () => {
      state.rows = [{ ...ROW, id: UPPER }];
      expect(await getPublicVacancyPreview(LOWER)).toMatchObject({ id: UPPER });
    });

    it.each([
      "abcdef1234564abc8def0123456789ab",
      "{abcdef12-3456-4abc-8def-0123456789ab}",
      "{ABCDEF1234564ABC8DEF0123456789AB}",
      "abcd-ef12-3456-4abc-8def-0123-4567-89ab",
      "{AbCd-Ef123456-4AbC8dEf0123-456789aB}",
    ])("maps PostgreSQL UUID spelling %s to the returned canonical identity", async (requested) => {
      state.rows = [{ ...ROW, id: LOWER }];
      expect(await getPublicVacancyPreview(requested)).toMatchObject({ id: LOWER });
      expect(await getPublicVacancyPreview(LOWER)).toMatchObject({ id: LOWER });
      expect(state.calls).toEqual([`get_public_vacancy_preview_v1:${LOWER}`]);
    });

    it.each([
      "{abcdef1234564abc8def0123456789ab",
      "abcdef1234564abc8def0123456789ab}",
      "abc-def1234564abc8def0123456789ab",
      "abcd--ef1234564abc8def0123456789ab",
      "abcdef1234564abc8def0123456789ab-",
    ])("rejects a row for malformed spelling %s", async (requested) => {
      state.rows = [{ ...ROW, id: LOWER }];
      await expect(getPublicVacancyPreview(requested)).rejects.toThrow("Invalid vacancy preview response");
      expect(state.calls).toEqual([`get_public_vacancy_preview_v1:${requested}`]);
    });

    it("upper- and lower-case forms of the same id share one entry", async () => {
      state.rows = [{ ...ROW, id: LOWER }];
      const a = await getPublicVacancyPreview(UPPER);
      const b = await getPublicVacancyPreview(LOWER);
      const c = await getPublicVacancyPreview(MIXED);
      expect(b).toEqual(a);
      expect(c).toEqual(a);
      // One RPC, asked with the lower-case key.
      expect(state.calls).toEqual([`get_public_vacancy_preview_v1:${LOWER}`]);
    });

    it("simultaneous renders of different spellings become one query", async () => {
      state.rows = [{ ...ROW, id: LOWER }];
      await Promise.all([UPPER, LOWER, MIXED, UPPER].map((id) => getPublicVacancyPreview(id)));
      expect(state.calls).toEqual([`get_public_vacancy_preview_v1:${LOWER}`]);
    });

    it("a value that is not a UUID is passed through unchanged and never kept", async () => {
      state.rows = [];
      expect(await getPublicVacancyPreview("NOT-A-UUID")).toBeNull();
      expect(await getPublicVacancyPreview("NOT-A-UUID")).toBeNull();
      expect(state.calls).toEqual([
        "get_public_vacancy_preview_v1:NOT-A-UUID",
        "get_public_vacancy_preview_v1:NOT-A-UUID",
      ]);
    });
  });

  it("keeps only the anonymous projection: no title, employer or place", async () => {
    const preview = await getPublicVacancyPreview(ID);
    expect(preview && preview !== "not_provisioned" ? preview.title : "x").toBeNull();
    expect(JSON.stringify(preview)).not.toMatch(/employer|apply|location|city/i);
  });
});
