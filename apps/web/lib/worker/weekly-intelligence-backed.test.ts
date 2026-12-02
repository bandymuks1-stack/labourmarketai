import { beforeEach, describe, expect, it, vi } from "vitest";
import { cvSkillTier } from "@/lib/cv-export/skill-tiers";
import { withStandingConfirmation } from "@/lib/evidence/skill-confirmation-standing";
import { isSkillSupportedByWork } from "@/lib/profile/skill-evidence";

/**
 * G-8 (duplication): a skill's "backed" state on the opportunities page and in
 * the weekly digest was re-derived inline (link OR verified OR
 * source === manager_confirmed) instead of read from THE canonical CV tier.
 * The two disagreed on a real row: `source = work_journal` without a link
 * printed as "evidence" on the Living CV but as not backed here. After the
 * fix, every surface answers from `cvSkillTier`.
 */

type Row = {
  id: string;
  skill_id: string;
  verified: boolean;
  source: string | null;
  skills: { slug: string };
};

type Entry = {
  id: string;
  deleted_at: string | null;
  superseded_by: string | null;
  correction_of: string | null;
};
type Link = { journal_entry_id: string; skill_id: string };

const LIVE_E1: Entry = { id: "e1", deleted_at: null, superseded_by: null, correction_of: null };

const state: {
  rows: Row[];
  linked: string[];
  /** Explicit links (entry + skill); when null, `linked` sits on live entry e1. */
  links: Link[] | null;
  entries: Entry[];
  entriesError: boolean;
  captured: ReadonlySet<string> | null | undefined;
} = {
  rows: [],
  linked: [],
  links: null,
  entries: [LIVE_E1],
  entriesError: false,
  captured: undefined,
};

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "gte", "lt", "is", "in", "order", "limit", "range"]) b[m] = () => b;
  const result = () =>
    table === "journal_entries"
      ? state.entriesError
        ? { data: null, error: { code: "boom" } }
        : { data: state.entries, error: null }
      : { data: [], error: null };
  b.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
    Promise.resolve(result()).then(ok, err);
  return b;
}

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ from: (t: string) => builder(t) })) }));
vi.mock("@/lib/data/worker-core", () => ({
  getWorkerCoreRow: vi.fn(async () => ({ id: "w1", profile_id: "p1" })),
  getWorkerSkillRows: vi.fn(async () => state.rows),
}));
vi.mock("@/lib/journal/entry-skill-link-read", () => ({
  readWorkerEntrySkillLinks: vi.fn(async () => ({
    ok: true,
    rows: state.links ?? state.linked.map((skill_id) => ({ journal_entry_id: "e1", skill_id })),
    provenanceByEntry: new Map(),
    truncated: false,
  })),
}));
vi.mock("@/lib/opportunities/recommendations", () => ({
  getWorkerJobRecommendations: vi.fn(async () => ({ kind: "none" })),
}));
vi.mock("@/lib/worker/weekly-intelligence-model", async (orig) => {
  const real = await orig<typeof import("@/lib/worker/weekly-intelligence-model")>();
  return {
    ...real,
    deriveWeeklyPersonalIntelligence: (
      ...args: Parameters<typeof real.deriveWeeklyPersonalIntelligence>
    ) => {
      state.captured = args[2];
      return real.deriveWeeklyPersonalIntelligence(...args);
    },
  };
});

import { getWeeklyPersonalIntelligence } from "@/lib/worker/weekly-intelligence";

const SOURCES = [null, "self_declared", "work_journal", "manager_confirmed"] as const;

function matrix(): { rows: Row[]; linked: string[] } {
  const rows: Row[] = [];
  const linked: string[] = [];
  let i = 0;
  for (const verified of [false, true]) {
    for (const source of SOURCES) {
      for (const link of [false, true]) {
        const id = `s${i++}`;
        rows.push({ id, skill_id: id, verified, source, skills: { slug: `slug-${id}` } });
        if (link) linked.push(id);
      }
    }
  }
  return { rows, linked };
}

async function backedSlugs(): Promise<ReadonlySet<string>> {
  const res = await getWeeklyPersonalIntelligence();
  if (res.kind !== "ready") throw new Error("expected ready");
  if (!state.captured) throw new Error("expected a backed-slug set");
  return state.captured;
}

beforeEach(() => {
  state.rows = [];
  state.linked = [];
  state.links = null;
  state.entries = [LIVE_E1];
  state.entriesError = false;
  state.captured = undefined;
});

describe("weekly intelligence — backed skills come from the canonical tier (G-8)", () => {
  it("agrees with cvSkillTier on every verified × source × link combination", async () => {
    const m = matrix();
    state.rows = m.rows;
    state.linked = m.linked;
    const expected = new Set(
      m.rows
        .filter(
          (r) =>
            cvSkillTier({
              slug: r.skills.slug,
              verified: r.verified,
              source: r.source,
              journalSupported: m.linked.includes(r.skill_id),
            }) !== "declared",
        )
        .map((r) => r.skills.slug),
    );
    expect([...(await backedSlugs())].sort()).toEqual([...expected].sort());
  });

  it("a confirmation whose work was withdrawn does not read as backed", async () => {
    // As getWorkerSkillRows hands it over: the stored flag is judged against
    // the standing read, which no longer holds this skill.
    const [row] = withStandingConfirmation(
      [
        {
          id: "x",
          skill_id: "x",
          verified: true,
          verified_by: "manager",
          source: "manager_confirmed",
          skills: { slug: "tiling" },
        },
      ],
      { ids: new Set<string>(), subjectProfileId: "p1" },
    );
    state.rows = [row as unknown as Row];
    expect((await backedSlugs()).has("tiling")).toBe(false);
    // …and the profile's evidence count says the same.
    expect(isSkillSupportedByWork(row)).toBe(false);
  });

  it("declared stays declared; journal support stays support (decision 0023)", async () => {
    state.rows = [
      { id: "a", skill_id: "a", verified: false, source: "self_declared", skills: { slug: "own-claim" } },
      { id: "b", skill_id: "b", verified: false, source: "self_declared", skills: { slug: "linked" } },
    ];
    state.linked = ["b"];
    const backed = await backedSlugs();
    expect(backed.has("own-claim")).toBe(false);
    expect(backed.has("linked")).toBe(true);
  });
});

describe("weekly intelligence — only links the Living CV counts back a skill", () => {
  // A declared skill: only a journal link can lift it, so the link's entry
  // decides. The Living CV keeps links on live, counted-once entries only
  // (`linksOnCvLiveEntries`); the weekly card used every link row.
  const declared = (id: string): Row => ({
    id,
    skill_id: id,
    verified: false,
    source: "self_declared",
    skills: { slug: `slug-${id}` },
  });

  it("a link on a superseded entry does not back the skill", async () => {
    state.rows = [declared("a")];
    state.entries = [
      { id: "old", deleted_at: null, superseded_by: "new", correction_of: null },
      { id: "new", deleted_at: null, superseded_by: null, correction_of: null },
    ];
    // The person removed the skill in the correction: the link stays on "old".
    state.links = [{ journal_entry_id: "old", skill_id: "a" }];
    expect((await backedSlugs()).has("slug-a")).toBe(false);
  });

  it("a link on a deleted entry does not back the skill", async () => {
    state.rows = [declared("a")];
    state.entries = [{ id: "gone", deleted_at: "2026-11-01T00:00:00Z", superseded_by: null, correction_of: null }];
    state.links = [{ journal_entry_id: "gone", skill_id: "a" }];
    expect((await backedSlugs()).has("slug-a")).toBe(false);
  });

  it("a confirmed original replaced by its live correction backs nothing; the correction does", async () => {
    state.rows = [declared("a"), declared("b")];
    state.entries = [
      { id: "orig", deleted_at: null, superseded_by: null, correction_of: null },
      { id: "fix", deleted_at: null, superseded_by: null, correction_of: "orig" },
    ];
    state.links = [
      { journal_entry_id: "orig", skill_id: "a" },
      { journal_entry_id: "fix", skill_id: "b" },
    ];
    const backed = await backedSlugs();
    expect(backed.has("slug-a")).toBe(false);
    expect(backed.has("slug-b")).toBe(true);
  });

  it("an unreadable entry list makes the signal unavailable, never a guess", async () => {
    state.rows = [declared("a")];
    state.linked = ["a"];
    state.entriesError = true;
    const res = await getWeeklyPersonalIntelligence();
    expect(res.kind).toBe("ready");
    expect(state.captured).toBeNull();
  });
});

describe("profile skill evidence — same canonical tier (G-8)", () => {
  it("isSkillSupportedByWork agrees with cvSkillTier on every combination", () => {
    for (const verified of [false, true, undefined]) {
      for (const source of SOURCES) {
        for (const journalSupported of [false, true, undefined]) {
          expect(isSkillSupportedByWork({ verified, source, journalSupported })).toBe(
            cvSkillTier({ slug: "", verified, source, journalSupported }) !== "declared",
          );
        }
      }
    }
  });
});
