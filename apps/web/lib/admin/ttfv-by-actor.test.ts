import { describe, expect, it } from "vitest";

import {
  actorFromMetadata,
  getTimeToFirstValueByActor,
  isTtfvStartRow,
  summariseTtfv,
  type TtfvRow,
} from "./ttfv-by-actor";

const t = (min: number) => new Date(Date.UTC(2026, 8, 3, 8, min)).toISOString();
const row = (event_name: string, profile_id: string | null, min: number, metadata: Record<string, unknown> | null = null): TtfvRow => ({
  event_name,
  profile_id,
  created_at: t(min),
  metadata,
});

describe("time to first real value, per actor (pure)", () => {
  it("resolves the actor from the first-run intent, most specific first, then from role_context", () => {
    expect(actorFromMetadata({ intent: "work" })).toBe("worker");
    expect(actorFromMetadata({ intent: "work,student" })).toBe("student");
    expect(actorFromMetadata({ intent: "hire,agency" })).toBe("agency");
    expect(actorFromMetadata({ intent: "hire,education" })).toBe("education");
    expect(actorFromMetadata({ intent: "hire" })).toBe("employer");
    expect(actorFromMetadata({ role_context: "worker" })).toBe("worker");
    expect(actorFromMetadata({ role_context: "company" })).toBe("employer");
    expect(actorFromMetadata({ role_context: "agency" })).toBe("agency");
    expect(actorFromMetadata({})).toBeNull();
    expect(actorFromMetadata(null)).toBeNull();
  });

  it("keys by profile, measures start → first action → first result, and buckets by actor", () => {
    const rows: TtfvRow[] = [
      // worker: signup at 0, journal at 10, match preview at 25
      row("signup_completed", "w1", 0),
      row("role_selected", "w1", 1, { role_context: "worker", intent: "work" }),
      row("journal_entry_saved", "w1", 10),
      row("match_preview_generated", "w1", 25),
      // employer: onboarding at 5, demand at 35, nothing else
      row("onboarding_completed", "e1", 5, { role_context: "company" }),
      row("demand_saved", "e1", 35),
      // student: signup, no action yet
      row("signup_completed", "s1", 0),
      row("role_selected", "s1", 0, { intent: "student" }),
      // an action BEFORE the start is not counted (returning user's old event)
      row("journal_entry_saved", "w2", 0),
      row("signup_completed", "w2", 3),
      row("role_selected", "w2", 3, { intent: "work" }),
      // preview host rows and anonymous rows are excluded
      row("signup_completed", "p1", 0, { preview_host: true }),
      row("signup_completed", null, 0),
    ];
    const s = summariseTtfv(rows);
    expect(s.available).toBe(true);
    expect(s.excludedPreview).toBe(2);
    expect(s.usersWithStart).toBe(4);
    const by = Object.fromEntries(s.byActor.map((b) => [b.actor, b]));
    expect(by.worker).toEqual({
      actor: "worker", users: 2, reachedAction: 1, reachedSystemResult: 1, reachedHumanResult: 0,
      medianToActionMs: 10 * 60_000, medianToSystemResultMs: 25 * 60_000, medianToHumanResultMs: null,
    });
    expect(by.employer).toEqual({
      actor: "employer", users: 1, reachedAction: 1, reachedSystemResult: 0, reachedHumanResult: 0,
      medianToActionMs: 30 * 60_000, medianToSystemResultMs: null, medianToHumanResultMs: null,
    });
    expect(by.student).toEqual({
      actor: "student", users: 1, reachedAction: 0, reachedSystemResult: 0, reachedHumanResult: 0,
      medianToActionMs: null, medianToSystemResultMs: null, medianToHumanResultMs: null,
    });
    expect(s.byActor.map((b) => b.actor)).toEqual(["worker", "employer", "student"]);
  });

  it("system and human results are measured separately — the fast system preview never hides the slow human reply", () => {
    const rows: TtfvRow[] = [
      row("signup_completed", "e1", 0),
      row("role_selected", "e1", 0, { intent: "hire" }),
      row("demand_saved", "e1", 5),
      row("match_preview_generated", "e1", 6, { candidate_count: 3 }), // system, minutes
      row("contact_disclosed", "e1", 300), // human, hours
      // worker: an EMPTY board view is not value; a board with fits is
      row("signup_completed", "w1", 0),
      row("role_selected", "w1", 0, { intent: "work" }),
      row("marketplace_or_opportunities_viewed", "w1", 2, { candidate_count: 0 }),
      row("marketplace_or_opportunities_viewed", "w1", 4, { candidate_count: 2 }),
      row("booking_accepted", "w1", 600),
      // the dedicated event carries its kind on `step`
      row("signup_completed", "a1", 0),
      row("role_selected", "a1", 0, { intent: "agency" }),
      row("first_real_result", "a1", 7, { step: "system" }),
      row("first_real_result", "a1", 90, { step: "human" }),
    ];
    const by = Object.fromEntries(summariseTtfv(rows).byActor.map((b) => [b.actor, b]));
    expect(by.employer.medianToSystemResultMs).toBe(6 * 60_000);
    expect(by.employer.medianToHumanResultMs).toBe(300 * 60_000);
    expect(by.worker.medianToSystemResultMs).toBe(4 * 60_000);
    expect(by.worker.medianToHumanResultMs).toBe(600 * 60_000);
    expect(by.agency.reachedSystemResult).toBe(1);
    expect(by.agency.medianToSystemResultMs).toBe(7 * 60_000);
    expect(by.agency.medianToHumanResultMs).toBe(90 * 60_000);
  });

  it("an intent-bearing row wins the bucket even when a newer coarse row is read first (production order is newest-first)", () => {
    const rows: TtfvRow[] = [
      // newest first, as the query returns them
      row("onboarding_completed", "s1", 3, { role_context: "worker" }),
      row("role_selected", "s1", 1, { role_context: "worker", intent: "student" }),
      row("signup_completed", "s1", 0),
      row("onboarding_completed", "i1", 3, { role_context: "company" }),
      row("role_selected", "i1", 1, { role_context: "company", intent: "education" }),
      row("signup_completed", "i1", 0),
    ];
    expect(summariseTtfv(rows).byActor.map((b) => b.actor)).toEqual(["student", "education"]);
  });

  it("a user with no actor signal lands in `unknown`, never in a guessed bucket", () => {
    const s = summariseTtfv([row("signup_completed", "u1", 0), row("journal_entry_saved", "u1", 2)]);
    expect(s.byActor).toEqual([
      {
        actor: "unknown", users: 1, reachedAction: 1, reachedSystemResult: 0, reachedHumanResult: 0,
        medianToActionMs: 2 * 60_000, medianToSystemResultMs: null, medianToHumanResultMs: null,
      },
    ]);
  });

  it("starts at arrival: the server-recorded signup_completed (at completion) is never the start", () => {
    // 2026-12-04: signup_completed moved from arrival (browser) to onboarding
    // completion (server, session server:signup). The start stays at arrival.
    const server = { ...row("signup_completed", "n1", 10), session_id: "server:signup" };
    expect(isTtfvStartRow(server)).toBe(false);
    expect(isTtfvStartRow({ ...row("signup_completed", "o1", 0), session_id: "s_abc" })).toBe(true);
    expect(isTtfvStartRow(row("onboarding_started", "n1", 0))).toBe(true);
    const s = summariseTtfv([
      row("onboarding_started", "n1", 0),
      row("onboarding_completed", "n1", 10, { role_context: "worker" }),
      server,
      row("journal_entry_saved", "n1", 15),
    ]);
    expect(s.byActor[0].medianToActionMs).toBe(15 * 60_000);
    // Only the server row and no arrival event: the completion events cannot
    // pull the start later than onboarding_completed, the start of last resort.
    const late = summariseTtfv([server, row("journal_entry_saved", "n1", 15)]);
    expect(late.usersWithStart).toBe(0);
  });
});

describe("the read excludes the server signup rows IN THE QUERY; a capped read covers the newest 8,000 events (Codex P2)", () => {
  type Call = [string, ...unknown[]];
  /** A PostgREST-shaped fake: records every filter; each page answers `page(n)`. */
  function fakeSupabase(page: (n: number, want: number) => unknown[]) {
    const queries: Call[][] = [];
    let n = 0;
    const client = {
      from(table: string) {
        const calls: Call[] = [["from", table]];
        queries.push(calls);
        let want = 1000;
        const q: Record<string, unknown> = {};
        for (const m of ["select", "in", "not", "lte", "or", "order"]) {
          q[m] = (...args: unknown[]) => {
            calls.push([m, ...args]);
            return q;
          };
        }
        q.limit = (k: number) => {
          want = k;
          calls.push(["limit", k]);
          return q;
        };
        q.then = (ok: (v: unknown) => void) => ok({ data: page(n++, want), error: null });
        return q;
      },
    };
    return { client, queries };
  }
  const startRow = (i: number) => ({
    id: `id-${String(i).padStart(6, "0")}`,
    event_name: "onboarding_started",
    profile_id: `p-${i}`,
    created_at: new Date(Date.UTC(2026, 11, 1) - i * 1000).toISOString(),
    metadata: null,
    session_id: "s",
  });

  it("filters session_id NOT LIKE server:signup* on every page", async () => {
    const { client, queries } = fakeSupabase((n) => (n === 0 ? [startRow(1)] : []));
    const out = await getTimeToFirstValueByActor(client as never);
    expect(out.available).toBe(true);
    expect(queries.length).toBeGreaterThan(0);
    for (const calls of queries) {
      expect(calls).toContainEqual(["not", "session_id", "like", "server:signup*"]);
      expect(calls).toContainEqual(["not", "profile_id", "is", null]);
    }
  });

  it("a read that fills the 8,000-row cap is the report over the newest 8,000 events, still available (Codex P2 round 21)", async () => {
    let pages = 0;
    const { client, queries } = fakeSupabase((n, want) => {
      pages = n + 1;
      return Array.from({ length: want }, (_, i) => startRow(n * 1000 + i));
    });
    const out = await getTimeToFirstValueByActor(client as never);
    expect(out.available).toBe(true);
    // Exactly the newest 8,000 rows were read (8 pages of 1,000), no more.
    expect(pages).toBe(8);
    expect(out.usersWithStart).toBe(8000);
    for (const calls of queries) {
      expect(calls).toContainEqual(["not", "session_id", "like", "server:signup*"]);
    }
  });

  it("only a failed read is unavailable", async () => {
    const client = {
      from() {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "in", "not", "lte", "or", "order", "limit"]) q[m] = () => q;
        q.then = (ok: (v: unknown) => void) => ok({ data: null, error: { message: "boom" } });
        return q;
      },
    };
    const out = await getTimeToFirstValueByActor(client as never);
    expect(out).toEqual({ available: false, byActor: [], usersWithStart: 0, excludedPreview: 0 });
  });

  it("a read below the cap is a number", async () => {
    const { client } = fakeSupabase((n) => (n === 0 ? Array.from({ length: 10 }, (_, i) => startRow(i)) : []));
    const out = await getTimeToFirstValueByActor(client as never);
    expect(out.available).toBe(true);
    expect(out.usersWithStart).toBe(10);
  });
});
