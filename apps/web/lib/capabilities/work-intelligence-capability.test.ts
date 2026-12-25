import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  deriveWorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkPeriodKey,
} from "@/lib/journal/work-intelligence";
import type { CapabilityCaller } from "./contract";

/**
 * `journal.work_intelligence.get` (issue #1689, lane B) — the section's own
 * figures for an authorized assistant, over the ONE reader.
 *
 * NEGATIVE CONTROL. On the pre-change tree the capability does not exist:
 * `runCapability("journal.work_intelligence.get", …)` answers
 * `unknown_capability` and every test below fails on that.
 */

vi.mock("@/lib/env", () => ({
  env: {
    CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length",
    SUPABASE_SERVICE_ROLE_KEY: undefined,
  },
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));

// The reader has its own suites (paging, coverage, RLS scope); here it is a
// spy over the REAL model, so what is asserted is the capability's mapping:
// which reader call it makes, which fields it exposes and which it withholds.
const loadMock = vi.fn();
vi.mock("@/lib/journal/work-intelligence-read", () => ({
  loadWorkIntelligence: (...a: unknown[]) => loadMock(...a),
}));

const { exposedCapabilities, runCapability } = await import("./registry");

beforeEach(() => {
  loadMock.mockReset();
});

type TableScript = Record<string, { data: unknown; error: { message: string } | null }>;

function caller(script: TableScript): CapabilityCaller {
  return {
    userId: "00000000-0000-4000-8000-0000000000aa",
    transport: "bearer",
    locale: "lt",
    supabase: {
      from(table: string) {
        const outcome = script[table] ?? { data: null, error: { message: `unscripted ${table}` } };
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => outcome,
          then: (resolve: (v: unknown) => unknown) => resolve(outcome),
        };
        return chain;
      },
    } as unknown as CapabilityCaller["supabase"],
  };
}

const WORKER = { workers: { data: { id: "worker-1" }, error: null } };
const TODAY = "2026-09-11";

function entry(id: string, day: string, hours: number, linked: string[], ctx: string | null, approved = false): WorkIntelligenceEntry {
  return {
    entryId: id,
    createdAt: `${day}T18:00:00.000Z`,
    originalText: id,
    metrics: [
      { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
      { metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours", source: "worker_input" },
      { metric_slug: "work_direction", value_text: "tiler", value_numeric: null, unit_slug: null },
    ],
    engagementContextId: ctx,
    reviewResult: approved ? "approved" : "submitted",
    linkedSkillIds: linked,
  };
}

function model(focus: WorkPeriodKey = "all", truncated = true) {
  return deriveWorkIntelligence({
    todayIso: TODAY,
    focus,
    coverage: { entriesRead: 3, truncated },
    skills: [{ skillId: "s-tiling", slug: "tiling", verified: true, source: "manager_confirmed" }],
    organizationRecords: [
      { id: "o1", workDate: "2026-09-10", hours: 8, source: "import", status: "recorded", organizationId: "org-1", journalEntryId: null },
    ],
    entries: [
      entry("a", "2026-09-10", 6, ["s-tiling"], "ctx-1", true),
      entry("b", "2026-09-03", 4, ["s-tiling"], "ctx-2"),
      entry("c", "2026-08-01", 8, [], null),
    ],
  });
}

describe("journal.work_intelligence.get", () => {
  it("is an exposed, read-only capability with the section's own period input", () => {
    const c = exposedCapabilities().find((x) => x.id === "journal.work_intelligence.get")!;
    expect(c).toBeTruthy();
    expect(c.kind).toBe("read");
    expect(c.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(c.inputSchema.safeParse({}).success).toBe(true);
    expect(c.inputSchema.safeParse({ period: "week" }).success).toBe(true);
    expect(c.inputSchema.safeParse({ period: "yesterday" }).success).toBe(false);
    expect(c.inputSchema.safeParse({ range: "x" }).success).toBe(false);
  });

  it("returns the model's periods, skills, activities and coverage through the ONE reader, scoped to the caller's own worker", async () => {
    loadMock.mockImplementation(async (_c: unknown, _w: string, opts: { focus: WorkPeriodKey }) => model(opts.focus));
    const r = await runCapability("journal.work_intelligence.get", caller(WORKER), {});
    expect(loadMock).toHaveBeenCalledTimes(1);
    expect(loadMock.mock.calls[0]![1]).toBe("worker-1");
    expect(loadMock.mock.calls[0]![2]).toEqual({ focus: "all" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const data = r.data as {
      workerId: string;
      scope: string;
      periods: { key: string; hours: number; confirmedHours: number; entries: number; daysWorked: number; startIso: string | null; endIso: string }[];
      skills: Record<string, unknown>[];
      activities: Record<string, unknown>[];
      coverage: Record<string, unknown>;
    };
    expect(data.workerId).toBe("worker-1");
    expect(data.scope).toBe("all");
    expect(data.periods.map((p) => p.key)).toEqual(["today", "week", "month", "year", "all"]);
    expect(data.periods.find((p) => p.key === "all")).toEqual({
      key: "all",
      startIso: null,
      endIso: TODAY,
      hours: 18,
      confirmedHours: 6,
      dayUnits: 0,
      entries: 3,
      daysWorked: 3,
    });
    expect(data.skills).toEqual([
      {
        slug: "tiling",
        attributedHours: 10,
        confirmedHours: 6,
        sharedHours: 0,
        share: 1,
        entries: 2,
        days: 2,
        contexts: 2,
        firstWorkedDay: "2026-09-03",
        lastWorkedDay: "2026-09-10",
        trend: "new",
        tier: "manager_confirmed",
        linkProvenance: { recognized: 0, manual: 0, confirmed: 0, unrecorded: 2 },
      },
    ]);
    // trend "up": 10 h in the last 30 days against the unlinked 8 h in the 30 before
    // the read stopped short, so the kind of work states no division
    expect(data.activities).toEqual([
      { key: "tiler", hours: 18, confirmedHours: 6, division: null, share: 1, entries: 3, lastWorkedDay: "2026-09-10", trend: "up" },
    ]);
    // a capped read is said, never a total posing as complete
    expect(data.coverage).toEqual({ entriesRead: 3, truncated: true, linksTruncated: false });
  });

  it("a kind of work states its division from the whole history only (decision 0035)", async () => {
    loadMock.mockImplementation(async (_c: unknown, _w: string, opts: { focus: WorkPeriodKey }) => model(opts.focus, false));
    const whole = await runCapability("journal.work_intelligence.get", caller(WORKER), {});
    expect(whole.ok).toBe(true);
    if (!whole.ok) return;
    // 6 of the 18 h were approved by another party: below the first step
    expect((whole.data as { activities: Record<string, unknown>[] }).activities).toEqual([
      {
        key: "tiler",
        hours: 18,
        confirmedHours: 6,
        division: { step: null, nextStep: 100, hoursToNextStep: 94 },
        share: 1,
        entries: 3,
        lastWorkedDay: "2026-09-10",
        trend: "up",
      },
    ]);
    // a window is not a history
    const week = await runCapability("journal.work_intelligence.get", caller(WORKER), { period: "week" });
    expect(week.ok).toBe(true);
    if (!week.ok) return;
    expect((week.data as { activities: { division: unknown }[] }).activities.map((a) => a.division)).toEqual([null]);
  });

  it("`period` scopes the skill and activity sections and `scope` names it", async () => {
    loadMock.mockImplementation(async (_c: unknown, _w: string, opts: { focus: WorkPeriodKey }) => model(opts.focus));
    const r = await runCapability("journal.work_intelligence.get", caller(WORKER), { period: "week" });
    expect(loadMock.mock.calls[0]![2]).toEqual({ focus: "week" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const data = r.data as { scope: string; skills: { attributedHours: number }[]; activities: { hours: number }[] };
    expect(data.scope).toBe("week");
    // within 7 days only entry "a": 6 h
    expect(data.skills[0]!.attributedHours).toBe(6);
    expect(data.activities[0]!.hours).toBe(6);
  });

  it("exposes nothing that is another party's record: no organization ledger, no context ids, no checks, no skill ids", async () => {
    loadMock.mockImplementation(async () => model());
    const r = await runCapability("journal.work_intelligence.get", caller(WORKER), {});
    expect(r.ok).toBe(true);
    const json = JSON.stringify(r.ok ? r.data : null);
    for (const forbidden of ["organizationRecords", "contextIds", "engagementContextId", "checks", "skillId", "org-1", "ctx-1"]) {
      expect(json, forbidden).not.toContain(forbidden);
    }
  });

  it("no worker profile is an honest no_worker_profile; a failed worker read is unavailable", async () => {
    expect(
      await runCapability("journal.work_intelligence.get", caller({ workers: { data: null, error: null } }), {}),
    ).toMatchObject({ ok: false, code: "no_worker_profile" });
    expect(
      await runCapability("journal.work_intelligence.get", caller({ workers: { data: null, error: { message: "boom" } } }), {}),
    ).toMatchObject({ ok: false, code: "unavailable" });
    expect(loadMock).not.toHaveBeenCalled();
  });

  it("an unreadable model is 'unavailable', never an empty model that reads as no work (SEP-7)", async () => {
    loadMock.mockResolvedValue(null);
    const r = await runCapability("journal.work_intelligence.get", caller(WORKER), {});
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("an invalid period is refused at the schema, before any read", async () => {
    loadMock.mockReset();
    const r = await runCapability("journal.work_intelligence.get", caller(WORKER), { period: "decade" });
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    expect(loadMock).not.toHaveBeenCalled();
  });
});

describe("living_cv.skills.get — the Living CV chip's figures, same reader (P0-B parity)", () => {
  // NEGATIVE CONTROL: on the pre-change tree the capability returned only
  // the worker_skills rows (id, slug, verified, source) — no hours at all, so
  // an assistant could not say what the web Living CV says about a skill.
  const SKILL_ROWS = {
    worker_skills: {
      data: [
        { id: "ws-1", skill_id: "s-tiling", verified: false, verified_by: null, source: "work_journal", verified_at: null, confidence_bin: null, skills: { slug: "tiling" } },
        { id: "ws-2", skill_id: "s-plaster", verified: false, verified_by: null, source: "work_journal", verified_at: null, confidence_bin: null, skills: { slug: "plastering" } },
        { id: "ws-3", skill_id: "s-paint", verified: false, verified_by: null, source: "self_declared", verified_at: null, confidence_bin: null, skills: { slug: "painting" } },
      ],
      error: null,
    },
  };

  function sharedModel() {
    // one 8 h session linked to TWO skills: 8 h of work, 0 h attributable to
    // either, 8 h of unattributed involvement for each — never 16.
    return deriveWorkIntelligence({
      todayIso: TODAY,
      focus: "all",
      skills: [
        { skillId: "s-tiling", slug: "tiling", verified: false, source: "work_journal" },
        { skillId: "s-plaster", slug: "plastering", verified: false, source: "work_journal" },
        { skillId: "s-paint", slug: "painting", verified: false, source: "self_declared" },
      ],
      entries: [entry("a", "2026-09-10", 8, ["s-tiling", "s-plaster"], null)],
    });
  }

  it("every skill carries the journal's own figures: attributed, unattributed involvement apart, never summed", async () => {
    loadMock.mockImplementation(async () => sharedModel());
    const r = await runCapability("living_cv.skills.get", caller({ ...WORKER, ...SKILL_ROWS }), {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const data = r.data as { practiceStatus: string; skills: { slug: string; practice: Record<string, unknown> | null }[] };
    expect(data.practiceStatus).toBe("known");
    const bySlug = Object.fromEntries(data.skills.map((s) => [s.slug, s.practice]));
    expect(bySlug.tiling).toMatchObject({ attributedHours: 0, involvedUnattributedHours: 8, entries: 1, tier: "work_journal" });
    expect(bySlug.plastering).toMatchObject({ attributedHours: 0, involvedUnattributedHours: 8, entries: 1 });
    // a declared skill with nothing recorded: zero, read from a readable journal
    expect(bySlug.painting).toMatchObject({ attributedHours: 0, involvedUnattributedHours: 0, entries: 0 });
    // the person's total is the model's, once: 8 h, never 16
    expect(sharedModel().periods.find((p) => p.key === "all")!.hours).toBe(8);
  });

  it("an unreadable journal is practiceStatus 'unavailable' with practice null — never zero hours (SEP-7)", async () => {
    loadMock.mockResolvedValue(null);
    const r = await runCapability("living_cv.skills.get", caller({ ...WORKER, ...SKILL_ROWS }), {});
    expect(r).toMatchObject({ ok: true, data: { practiceStatus: "unavailable" } });
    if (!r.ok) return;
    for (const s of (r.data as { skills: { practice: unknown }[] }).skills) expect(s.practice).toBeNull();
  });
});
