import { describe, expect, it } from "vitest";

import { createTraversalMark, currentHistoryEntry } from "./history-traversal";

const BASE = "https://example.test/lt";

describe("currentHistoryEntry", () => {
  it("names the entry by URL and, where the Navigation API exists, its key", () => {
    expect(currentHistoryEntry({ location: { href: `${BASE}/a` } })).toEqual({ href: `${BASE}/a` });
    expect(currentHistoryEntry({ location: { href: `${BASE}/a` }, navigation: { currentEntry: null } }))
      .toEqual({ href: `${BASE}/a` });
    expect(currentHistoryEntry({ location: { href: `${BASE}/a` }, navigation: { currentEntry: { key: "k1" } } }))
      .toEqual({ href: `${BASE}/a`, key: "k1" });
  });
});

describe("a traversal mark is valid only for the entry Back went to", () => {
  it("a Back that mounts no rail does not make a later ordinary visit a Back", () => {
    const mark = createTraversalMark();
    // Back lands on a page without a grouped rail; nothing reads the mark.
    mark.note({ href: `${BASE}/dashboard/journal` });
    // Later an ordinary visit mounts a grouped rail.
    expect(mark.reached({ href: `${BASE}/dashboard?category=work&group=2` })).toBe(false);
    // The stale mark is gone, also for its own URL.
    expect(mark.reached({ href: `${BASE}/dashboard/journal` })).toBe(false);
  });

  it("a later push to the same URL is another entry where the browser tells entries apart", () => {
    const mark = createTraversalMark();
    mark.note({ href: `${BASE}/dashboard?category=work`, key: "back-target" });
    expect(mark.reached({ href: `${BASE}/dashboard?category=work`, key: "pushed" })).toBe(false);
  });

  it("a replaceState on the same entry (router state, a consumed opener) keeps it", () => {
    const mark = createTraversalMark();
    mark.note({ href: `${BASE}/dashboard?category=work&group=2`, key: "entry" });
    expect(mark.reached({ href: `${BASE}/dashboard?category=work&group=2`, key: "entry" })).toBe(true);
    // Without the Navigation API the URL alone identifies the entry.
    const plain = createTraversalMark();
    plain.note({ href: `${BASE}/dashboard?category=work&group=2` });
    expect(plain.reached({ href: `${BASE}/dashboard?category=work&group=2` })).toBe(true);
  });

  it("a group change by replaceState (another URL) is not a Back", () => {
    const mark = createTraversalMark();
    mark.note({ href: `${BASE}/dashboard?category=work` });
    expect(mark.reached({ href: `${BASE}/dashboard?category=work&group=2` })).toBe(false);
  });
});

describe("Back from one grouped-rail page to another", () => {
  it("the unmounting rail's popstate does not hide the mark from the returning rail", () => {
    const mark = createTraversalMark();
    const leaving = { href: `${BASE}/dashboard?category=workers&group=2`, key: "workers" };
    const returning = { href: `${BASE}/dashboard?category=work&group=2`, key: "work" };
    // The leaving rail was mounted for its own entry (no traversal then).
    expect(mark.reached(leaving)).toBe(false);
    // popstate: the module listener notes the entry Back went to. The leaving
    // rail's own popstate handler only re-checks its focus; it reads nothing.
    mark.note(returning);
    // The router unmounts the leaving rail and mounts the returning one, which
    // may share the page with another rail that mounts first.
    expect(mark.reached(returning)).toBe(true);
    expect(mark.reached(returning)).toBe(true);
    // Focus returned to the opener: the traversal is answered.
    mark.clear();
    expect(mark.reached(returning)).toBe(false);
  });
});
