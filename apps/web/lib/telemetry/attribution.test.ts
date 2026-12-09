import { afterEach, describe, expect, it, vi } from "vitest";

// These tests pin attribution BEHAVIOUR once a visitor has said yes. The
// consent gate itself (nothing before a yes) is proven in
// lib/consent/analytics-consent.test.ts.
vi.mock("@/lib/consent/analytics-consent", () => ({ hasAnalyticsConsent: () => true }));

import {
  captureFirstTouchAttribution,
  getFirstTouchAttribution,
  getFirstTouchCapturedAt,
  getSignupRepairFirstTouch,
  getStoredFirstTouchRecord,
  signupRepairFirstTouchPayload,
} from "@/lib/telemetry/attribution";

/**
 * First-touch attribution — the BEHAVIOUR the funnel depends on.
 *
 * The campaign → job → registration handoff is only measurable if the same
 * first-touch block rides on every step of a session. Two properties make
 * that safe to do from inside a mount effect on the public job page:
 *
 *   1. reading it NEVER throws — a blocked, full or corrupt localStorage
 *      yields `{}`, so a storage failure cannot suppress a funnel event;
 *   2. the original campaign is never overwritten by a later visit.
 *
 * Run under vitest's `node` environment, so `window` is installed here
 * explicitly rather than inherited from a DOM — which is also what makes the
 * failure modes (a throwing accessor, unparseable JSON) directly expressible.
 */

type Store = {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem?: (k: string) => void;
};

const KEY = "lm.attr.first";

function installWindow(store: Store, search = "", referrer = "") {
  (globalThis as { window?: unknown }).window = {
    localStorage: store,
    location: { search, pathname: "/lt/jobs/abc", host: "labourmarket.test" },
  };
  (globalThis as { document?: unknown }).document = { referrer };
}

function memoryStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

describe("getFirstTouchAttribution never throws — a storage failure is {}", () => {
  it("returns {} when localStorage.getItem throws (blocked / partitioned storage)", () => {
    installWindow({
      getItem: () => {
        throw new Error("SecurityError: storage is blocked");
      },
      setItem: () => {},
    });
    expect(getFirstTouchAttribution()).toEqual({});
  });

  it("returns {} when the stored value is not parseable JSON", () => {
    installWindow(memoryStore({ [KEY]: "{not json" }));
    expect(getFirstTouchAttribution()).toEqual({});
  });

  it("returns {} when the stored value is an array, not an object", () => {
    installWindow(memoryStore({ [KEY]: "[1,2,3]" }));
    expect(getFirstTouchAttribution()).toEqual({});
  });

  it("returns {} on the server (no window at all)", () => {
    expect(getFirstTouchAttribution()).toEqual({});
  });

  it("returns the stored block when one exists", () => {
    installWindow(
      memoryStore({
        [KEY]: JSON.stringify({
          utm_campaign: "welder-wave-1",
          utm_content: "pl",
        }),
      }),
    );
    expect(getFirstTouchAttribution()).toEqual({
      utm_campaign: "welder-wave-1",
      utm_content: "pl",
    });
  });
});

describe("capture is idempotent — the ORIGINAL campaign wins", () => {
  it("does not overwrite an existing first touch with a later one", () => {
    const store = memoryStore({
      [KEY]: JSON.stringify({ utm_campaign: "first", utm_content: "pl" }),
    });
    installWindow(store, "?utm_campaign=second&utm_content=ru");
    expect(captureFirstTouchAttribution()).toEqual({
      utm_campaign: "first",
      utm_content: "pl",
    });
    expect(JSON.parse(store.map.get(KEY)!)).toMatchObject({
      utm_campaign: "first",
    });
  });

  it("stores nothing for an untagged organic landing (no utm, no referrer)", () => {
    const store = memoryStore();
    installWindow(store, "");
    expect(captureFirstTouchAttribution()).toBeNull();
    expect(store.map.has(KEY)).toBe(false);
    expect(getFirstTouchAttribution()).toEqual({});
  });

  it("a write failure is survivable — the block is still returned to the caller", () => {
    installWindow(
      {
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
      "?utm_campaign=welder-wave-1&utm_content=uk",
    );
    expect(captureFirstTouchAttribution()).toMatchObject({
      utm_campaign: "welder-wave-1",
      utm_content: "uk",
    });
  });
});

describe("the merge contract the emitting surfaces rely on", () => {
  it("explicit metadata wins over a stored first-touch value of the same key", () => {
    installWindow(
      memoryStore({
        [KEY]: JSON.stringify({ utm_campaign: "stored", landing_path: "/lt" }),
      }),
    );
    // This is the exact spread order every emitting surface uses:
    // attribution UNDER the caller's own keys.
    const merged = {
      ...getFirstTouchAttribution(),
      landing_path: "/explicit",
    };
    expect(merged.landing_path).toBe("/explicit");
    expect(merged.utm_campaign).toBe("stored");
  });
});

describe("the capture time rides beside the campaign, never in it (Codex P2)", () => {
  it("a new capture stores captured_at; conversion metadata never carries it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
    try {
      const store = memoryStore();
      installWindow(store, "?utm_source=fb&utm_campaign=w1");
      expect(captureFirstTouchAttribution()).toEqual({
        utm_source: "fb",
        utm_campaign: "w1",
        landing_path: "/lt/jobs/abc",
      });
      expect(JSON.parse(store.map.get(KEY)!).captured_at).toBe("2026-12-01T10:00:00.000Z");
      expect(getFirstTouchAttribution()).not.toHaveProperty("captured_at");
      expect(captureFirstTouchAttribution()).not.toHaveProperty("captured_at");
      expect(getFirstTouchCapturedAt()).toBe("2026-12-01T10:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a record stored before capture times existed, or a broken one, has none", () => {
    installWindow(memoryStore({ [KEY]: JSON.stringify({ utm_campaign: "old" }) }));
    expect(getFirstTouchCapturedAt()).toBeNull();
    installWindow(memoryStore({ [KEY]: JSON.stringify({ utm_campaign: "x", captured_at: "not a date" }) }));
    expect(getFirstTouchCapturedAt()).toBeNull();
    installWindow(memoryStore());
    expect(getFirstTouchCapturedAt()).toBeNull();
  });
});

describe("the repair's first-touch payload is validated on the device before it is sent (Codex P2 round 12)", () => {
  const AT = "2026-12-01T10:00:00.000Z";
  it("a legacy record without captured_at sends nothing at all", () => {
    const legacy = { utm_campaign: "w1", landing_path: "/lt/invite/Zx81kQ_tok3n" };
    expect(signupRepairFirstTouchPayload(legacy)).toEqual({ firstTouch: null, capturedAt: null });
    expect(signupRepairFirstTouchPayload({ ...legacy, captured_at: "not a date" })).toEqual({ firstTouch: null, capturedAt: null });
    expect(signupRepairFirstTouchPayload({ ...legacy, captured_at: 12 })).toEqual({ firstTouch: null, capturedAt: null });
    expect(signupRepairFirstTouchPayload(null)).toEqual({ firstTouch: null, capturedAt: null });
    installWindow(memoryStore({ [KEY]: JSON.stringify(legacy) }));
    expect(getSignupRepairFirstTouch()).toEqual({ firstTouch: null, capturedAt: null });
  });
  it("a record with captured_at is templated and allowlisted: no token, no extra key", () => {
    const stored = {
      utm_source: "fb",
      utm_campaign: "w1",
      referrer_host: "m.facebook.com",
      landing_path: "/lt/invite/Zx81kQ_tok3n?ref=mail",
      email: "someone@example.test",
      utm_term: 42,
      captured_at: AT,
    };
    const out = signupRepairFirstTouchPayload(stored);
    expect(out).toEqual({
      firstTouch: { utm_source: "fb", utm_campaign: "w1", referrer_host: "m.facebook.com", landing_path: "/lt/invite/[token]" },
      capturedAt: AT,
    });
    expect(JSON.stringify(out)).not.toMatch(/tok3n|someone|captured_at/);
    installWindow(memoryStore({ [KEY]: JSON.stringify(stored) }));
    expect(getSignupRepairFirstTouch()).toEqual(out);
  });
  it("a record with only unknown keys sends nothing", () => {
    expect(signupRepairFirstTouchPayload({ email: "x@y.z", captured_at: AT })).toEqual({ firstTouch: null, capturedAt: null });
  });
});

describe("a legacy record is cleaned IN STORAGE, not only in the copy read (Codex P3, 2026-12-05)", () => {
  const AT = "2026-12-01T10:00:00.000Z";
  function removableStore(initial: Record<string, string>) {
    const map = new Map(Object.entries(initial));
    return {
      map,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
  }
  const legacy = {
    utm_source: "google",
    utm_campaign: "w1",
    utm_term: "my own typed search",
    landing_path: "/lt/invite/Zx81kQ_tok3n",
    captured_at: AT,
  };
  for (const [label, read] of [
    ["getFirstTouchAttribution", () => getFirstTouchAttribution()],
    ["captureFirstTouchAttribution", () => captureFirstTouchAttribution()],
    ["getSignupRepairFirstTouch", () => getSignupRepairFirstTouch()],
    ["getStoredFirstTouchRecord", () => getStoredFirstTouchRecord()],
  ] as const) {
    it(`${label}: the stored record loses utm_term and the token; capture time and campaign stay`, () => {
      const store = removableStore({ [KEY]: JSON.stringify(legacy) });
      installWindow(store);
      read();
      const kept = store.map.get(KEY)!;
      expect(kept).not.toMatch(/utm_term|typed search|tok3n/);
      expect(JSON.parse(kept)).toEqual({
        utm_source: "google",
        utm_campaign: "w1",
        landing_path: "/lt/invite/[token]",
        captured_at: AT,
      });
    });
  }
  it("a record left with no campaign and no referrer is removed", () => {
    const store = removableStore({ [KEY]: JSON.stringify({ utm_term: "typed", landing_path: "/lt", captured_at: AT }) });
    installWindow(store);
    expect(getFirstTouchAttribution()).toEqual({});
    expect(store.map.has(KEY)).toBe(false);
  });
  it("a clean record is never rewritten", () => {
    const clean = JSON.stringify({ utm_source: "fb", landing_path: "/lt/jobs/abc", captured_at: AT });
    const store = removableStore({ [KEY]: clean });
    const setItem = vi.fn(store.setItem);
    installWindow({ ...store, setItem });
    expect(getFirstTouchAttribution()).toEqual({ utm_source: "fb", landing_path: "/lt/jobs/abc" });
    expect(setItem).not.toHaveBeenCalled();
    expect(store.map.get(KEY)).toBe(clean);
  });
  it("a storage that refuses the write still returns the cleaned record", () => {
    const store = {
      getItem: () => JSON.stringify(legacy),
      setItem: () => {
        throw new Error("blocked");
      },
    };
    installWindow(store);
    expect(getFirstTouchAttribution()).toEqual({ utm_source: "google", utm_campaign: "w1", landing_path: "/lt/invite/[token]" });
  });
});
