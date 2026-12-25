import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The anonymous job preview is shared across requests for 30 seconds
 * (DB load, 2026-12-02): crawlers render the job pages often (measured in
 * production; evidence in the private record). These tests drive the real
 * reader and count the RPCs that reach the database.
 */
const state = vi.hoisted(() => ({
  calls: [] as string[],
  rows: [] as Record<string, unknown>[],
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
    rpc: async (name: string, params: { p_id: string }) => {
      state.calls.push(`${name}:${params.p_id}`);
      if (state.hang > 0) {
        state.hang -= 1;
        return new Promise<never>(() => {});
      }
      await new Promise((r) => setTimeout(r, 5));
      return { data: state.rows, error: state.error };
    },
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
    await getPublicVacancyPreview(ID);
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
    it("releases every waiter to a direct read, and a later visitor never joins it", async () => {
      vi.useFakeTimers();
      state.hang = 1;
      const waiting = Promise.all(Array.from({ length: 3 }, () => getPublicVacancyPreview(ID)));
      await vi.advanceTimersByTimeAsync(3_999);
      expect(state.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);
      for (const p of await waiting) expect(p).toMatchObject({ id: ID });
      expect(state.calls).toHaveLength(4);
      const later = getPublicVacancyPreview(ID);
      await vi.advanceTimersByTimeAsync(10);
      expect(await later).toMatchObject({ id: ID });
      expect(state.calls).toHaveLength(5);
    });

    it("a failed read is reported, not repeated", async () => {
      state.error = { code: "XX000" };
      await expect(getPublicVacancyPreview(ID)).rejects.toMatchObject({ code: "XX000" });
      expect(state.calls).toHaveLength(1);
    });
  });

  describe("one entry per ad, whatever the spelling of its id", () => {
    const LOWER = "abcdef12-3456-4abc-8def-0123456789ab";
    const UPPER = LOWER.toUpperCase();
    const MIXED = "AbCdEf12-3456-4AbC-8dEf-0123456789aB";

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
