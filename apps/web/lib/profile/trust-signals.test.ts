import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A count we could not read is not a person with nothing.
 *
 * THE DEFECT. Every count in `getOwnTrustSignals` fell back to 0 — `count ?? 0`
 * for the two aggregates, and `entryIds.length` (0 on failure) for the third.
 * A timeout therefore told a person with twelve manager confirmations that they
 * had none, and the profile then offered them the how-to-get-started hint. This
 * block is where someone sees what their work has added up to, so it is the
 * worst place in the product to be confidently wrong about them.
 *
 * `null` now means UNREAD. `0` keeps its ordinary meaning: checked, and there
 * is none yet — a distinction the tests below assert in BOTH directions,
 * because a fix that marked everything unknown would be just as dishonest.
 */

type Result = { data?: unknown; count?: number | null; error: unknown };

const tables = new Map<string, Result>();

const ok = (r: Omit<Result, "error">): Result => ({ ...r, error: null });
const fails = (): Result => ({
  data: null,
  count: null,
  error: { code: "57014", message: "timeout" },
});

function builderFor(table: string) {
  const result = tables.get(table) ?? ok({ data: [], count: 0 });
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    limit: () => chain,
    // the journal read is PAGED (ordered, then .range per page)
    order: () => chain,
    range: () => Promise.resolve(result),
    // The journal read applies the shared live-entry rule, which chains two
    // `.is()` calls. This double is about the UNREAD-vs-ZERO semantics below,
    // so it just has to stay chainable; that the reader really asks for live
    // rows is asserted against a RECORDING client in
    // lib/guards/journal-live-entry-rule.test.ts.
    is: () => chain,
    then: (resolve: (r: Result) => unknown) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ from: (t: string) => builderFor(t) })),
}));

import { getOwnTrustSignals } from "@/lib/profile/trust-signals";

const SUBJECT = "profile-of-the-person";
const approved = (by: string) => ({
  confirmation_scope: { decision: "approved" },
  created_at: "2026-09-01T10:00:00Z",
  confirmer_id: by,
});
const rejected = (by: string) => ({
  confirmation_scope: { decision: "rejected" },
  created_at: "2026-09-01T10:00:00Z",
  confirmer_id: by,
});

/** worker_skills rows with the stored flag (the read filters verified=true). */
const recordedSkills = (ids: string[], by = "manager-1") =>
  ok({ data: ids.map((skill_id) => ({ skill_id, verified_by: by })) });
const links = (...ids: string[]) => ids.map((skill_id) => ({ skill_id }));

beforeEach(() => {
  tables.clear();
  tables.set("worker_skills", recordedSkills(["s1", "s2", "s3", "s4"]));
  tables.set("workers", ok({ data: [{ profile_id: SUBJECT }] }));
  tables.set(
    "journal_entries",
    ok({
      data: [
        {
          id: "e1",
          journal_entry_confirmations: [approved("manager-1")],
          journal_entry_skills: links("s1", "s2", "s3", "s4"),
        },
        { id: "e2", journal_entry_confirmations: [] },
      ],
    }),
  );
});

describe("counts that were read are reported as they are", () => {
  it("returns the real numbers when every read succeeds", async () => {
    expect(await getOwnTrustSignals("w1")).toEqual({
      verifiedSkills: 4,
      managerConfirmations: 1,
      journalEntries: 2,
    });
  });

  it("a genuine zero stays 0 — checked, and there is none yet", async () => {
    tables.set("worker_skills", ok({ data: [] }));
    tables.set("journal_entries", ok({ data: [] }));
    const s = await getOwnTrustSignals("w1");
    expect(s).toEqual({
      verifiedSkills: 0,
      managerConfirmations: 0,
      journalEntries: 0,
    });
    // The distinction only means something if 0 is still reachable.
    expect(s.journalEntries).not.toBeNull();
  });
});

describe("ONE definition of confirmed (F1/F2, counter-canonical)", () => {
  it("counts ENTRIES, once, with an independent approval - not decision rows", async () => {
    tables.set(
      "journal_entries",
      ok({
        data: [
          // approved twice by two managers: still ONE confirmed entry (was 2 rows)
          { id: "a", journal_entry_confirmations: [approved("m1"), approved("m2")] },
          // rejected: reviewed, NOT confirmed (was counted as a confirmation)
          { id: "b", journal_entry_confirmations: [rejected("m1")] },
          // the person approved their own entry: NOT confirmed (was counted)
          { id: "c", journal_entry_confirmations: [approved(SUBJECT)] },
          // a CONFIRMED original that was corrected and resubmitted: the
          // correction replaces it, and carries no confirmation of its own
          { id: "orig", journal_entry_confirmations: [approved("m1")] },
          { id: "fix", correction_of: "orig", journal_entry_confirmations: [] },
        ],
      }),
    );
    const s = await getOwnTrustSignals("w1");
    // pre-fix: 5 entries, 5 decision rows ("confirmations")
    expect(s.journalEntries).toBe(4);
    expect(s.managerConfirmations).toBe(1);
  });
});

describe("decision 0018: a client acceptance is not a confirmed entry", () => {
  it("trust-signals confirmations (profile, CV, reports hub) ignore client_accept rows", async () => {
    const clientAccept = {
      confirmation_scope: { action: "client_accept", decision: "approved", authority: { basis: "counterparty" } },
      created_at: "2026-09-12T10:00:00Z",
      confirmer_id: "client-user",
    };
    tables.set(
      "journal_entries",
      ok({
        data: [
          { id: "a", journal_entry_confirmations: [clientAccept] },
          { id: "b", journal_entry_confirmations: [approved("m1"), clientAccept] },
        ],
      }),
    );
    const s = await getOwnTrustSignals("w1");
    expect(s.journalEntries).toBe(2);
    expect(s.managerConfirmations).toBe(1); // only the employer approval
  });
});

describe("counts that failed are null, and only those", () => {
  it("a failed skills read does not say the person has no verified skills", async () => {
    tables.set("worker_skills", fails());
    const s = await getOwnTrustSignals("w1");
    expect(s.verifiedSkills).toBeNull();
    // The others were read and must keep their real values.
    expect(s.managerConfirmations).toBe(1);
    expect(s.journalEntries).toBe(2);
  });

  it("a failed entries read makes confirmations unknown too, because they are counted BY entry", async () => {
    tables.set("journal_entries", fails());
    const s = await getOwnTrustSignals("w1");
    expect(s.journalEntries).toBeNull();
    expect(s.managerConfirmations).toBeNull();
    // Confirmed skills are judged by the SAME entries: unread, never the raw
    // stored flag (which used to report 4 here whatever happened since).
    expect(s.verifiedSkills).toBeNull();
  });

  it("an unreadable subject makes the confirmed figure unknown, never a number that counts self-approvals", async () => {
    tables.set("workers", fails());
    const s = await getOwnTrustSignals("w1");
    expect(s.managerConfirmations).toBeNull();
    expect(s.journalEntries).toBe(2);
  });
});

describe("the surface refuses to coach someone on numbers it could not read", () => {
  const BLOCK = readFileSync(
    join(process.cwd(), "components/app/trust-block.tsx"),
    "utf8",
  );

  it("the growth hint requires every count to have been CHECKED and zero", () => {
    expect(BLOCK).toContain("const allZero = !anyUnread && counts.every((c) => c === 0)");
    expect(BLOCK).toMatch(/const anyUnread = counts\.some\(\(c\) => c === null\)/);
  });

  it("an unread count renders as an em dash, never as 0", () => {
    expect(BLOCK).toMatch(/value === null \? \(\s*<span aria-hidden>—<\/span>/);
  });

  it("the unread state offers 'read again', not the zero hint and not a sentence", () => {
    expect(BLOCK).toContain('testid="trust-unread-retry"');
    expect(BLOCK).toMatch(/anyUnread \? \(\s*<HomeRetry/);
    expect(BLOCK).not.toContain("unreadHint");
  });

  it("the explaining sentence is gone from every catalogue", () => {
    for (const locale of ["en", "lt", "de", "nl", "ru", "pl", "sv", "da", "et", "lv", "no", "uk"]) {
      const messages = JSON.parse(
        readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"),
      ) as { trust?: Record<string, string> };
      expect(messages.trust?.unreadHint, `${locale}: trust.unreadHint`).toBeUndefined();
    }
  });
});

describe("a skill confirmation counts only while the confirmed work stands", () => {
  it("a LATER rejection of the confirming entry withdraws it (latest decision wins)", async () => {
    tables.set("worker_skills", recordedSkills(["s1"]));
    tables.set(
      "journal_entries",
      ok({
        data: [
          {
            id: "e1",
            journal_entry_confirmations: [
              approved("m1"),
              { ...rejected("m2"), created_at: "2026-09-02T10:00:00Z" },
            ],
            journal_entry_skills: links("s1"),
          },
        ],
      }),
    );
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(0);
  });

  it("a correction replaces the confirmed original (counted once) and carries no approval of its own", async () => {
    tables.set("worker_skills", recordedSkills(["s1"]));
    tables.set(
      "journal_entries",
      ok({
        data: [
          { id: "orig", journal_entry_confirmations: [approved("m1")], journal_entry_skills: links("s1") },
          { id: "fix", correction_of: "orig", journal_entry_confirmations: [], journal_entry_skills: links("s1") },
        ],
      }),
    );
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(0);
  });

  it("a deleted confirming entry (absent from the live read) withdraws it", async () => {
    tables.set("worker_skills", recordedSkills(["s1"]));
    tables.set("journal_entries", ok({ data: [{ id: "other", journal_entry_confirmations: [] }] }));
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(0);
  });

  it("the person's own confirmation of their own skill never counts", async () => {
    tables.set("worker_skills", recordedSkills(["s1"], SUBJECT));
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(0);
  });

  it("a client acceptance never stands in for the employer confirmation (decision 0018)", async () => {
    tables.set("worker_skills", recordedSkills(["s1"]));
    tables.set(
      "journal_entries",
      ok({
        data: [
          {
            id: "e1",
            journal_entry_confirmations: [
              {
                confirmation_scope: { action: "client_accept", decision: "approved", authority: { basis: "counterparty" } },
                created_at: "2026-09-12T10:00:00Z",
                confirmer_id: "client-user",
              },
            ],
            journal_entry_skills: links("s1"),
          },
        ],
      }),
    );
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(0);
  });

  it("re-approval after a rejection restores it; a later approved entry showing the skill keeps it", async () => {
    tables.set("worker_skills", recordedSkills(["s1", "s2"]));
    tables.set(
      "journal_entries",
      ok({
        data: [
          {
            id: "e1",
            journal_entry_confirmations: [
              approved("m1"),
              { ...rejected("m1"), created_at: "2026-09-02T10:00:00Z" },
              { ...approved("m1"), created_at: "2026-09-03T10:00:00Z" },
            ],
            journal_entry_skills: links("s1"),
          },
          { id: "e2", journal_entry_confirmations: [approved("m2")], journal_entry_skills: links("s2") },
        ],
      }),
    );
    expect((await getOwnTrustSignals("w1")).verifiedSkills).toBe(2);
  });
});
