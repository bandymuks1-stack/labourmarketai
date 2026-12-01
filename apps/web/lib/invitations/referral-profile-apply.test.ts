import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSupplyCandidates } from "@/lib/market/match-subject";
import { matchWorkerToNeed, type MatchNeed } from "@/lib/market/match-v1";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  splitWrittenProfessions,
  type ReviewDecision,
} from "@/lib/invitations/model";
import {
  applyReferralDecision,
  findDeclaredItem,
  planReferralProfileWrite,
  type ReferralProfileDeps,
} from "@/lib/invitations/referral-profile-apply";
import { decisionNeedsReconfirmation, toMyReferralContext } from "@/lib/invitations/my-referral-context";
import { createFakeSupabase, type FakeRow } from "@/lib/test/fake-supabase";

/**
 * NONSTOP REFERRAL P2 — a confirmed declared trade reaches search and
 * matching; a rejected one never does.
 *
 * The writer runs against the same fake tables the canonical retrieval
 * (`buildSupplyCandidates`, which `candidate.search` reaches through
 * `runScoutingCore`) and the canonical match (`matchWorkerToNeed`) then read.
 * The only test scaffolding is the stub's `insert`, which also fills the
 * `professions ( slug )` embed the database join would return.
 */

type MutableTables = Record<string, FakeRow[]>;

const WORKER = "w-nonstop";
const SOURCE = "nonstop";

/** A Nonstop declaration, as `toDeclaredContext` stores it (no personal data). */
const DECLARED = {
  v: 1,
  professions: [
    { id: "site_labourer" },
    { id: "welder" },
    { id: "other", raw: "Pipe insulator" },
    { id: "scaffolder" },
    { id: "unmapped_code" },
  ],
  sectors: ["construction"],
  skills: ["MIG"],
  languages: ["английский"],
  destinations: [],
  freeText: "I can start Monday.\n\nProfession (as written): Drum factory worker\n\nSkill (as written): long text",
};

function tables(): MutableTables {
  return {
    workers: [
      {
        id: WORKER,
        profile_id: "p-nonstop",
        display_name: "Referred worker",
        headline: null,
        availability_status: "available",
        available_from: null,
        current_location_country: "LT",
        preferred_countries: ["LT"],
        salary_min_eur: null,
        preferred_contract_type: null,
        experience_years: 3,
        created_at: "2026-11-01T00:00:00.000Z",
        updated_at: "2026-11-01T00:00:00.000Z",
      },
    ],
    skills: [{ id: "sk-cleanup", slug: "site-cleanup", esco_uri: null }],
    worker_skills: [],
    professions: [
      { id: "pr-general", slug: "general_laborer", is_active: true },
      { id: "pr-welder", slug: "welder", is_active: true },
    ],
    profession_aliases: [
      { source_slug: SOURCE, alias: "site_labourer", profession_id: "pr-general", esco_occupation_id: "esco-bcw", label: null },
      { source_slug: SOURCE, alias: "scaffolder", profession_id: null, esco_occupation_id: "esco-scaf", label: "Scaffolder" },
    ],
    worker_professions: [],
  };
}

function deps(t: MutableTables, calls: { rpc: unknown[]; claims: string[]; promoted: string[] }): ReferralProfileDeps {
  const fake = createFakeSupabase(t);
  return {
    workerId: WORKER,
    client: {
      from(table: string) {
        const reader = fake.client.from(table);
        return {
          select: (cols?: string) => reader.select(cols),
          insert: async (row: FakeRow) => {
            const slug = (t.professions ?? []).find((p) => p.id === row.profession_id)?.slug ?? null;
            const stored = {
              ...row,
              normalized_label: typeof row.label === "string" ? row.label.trim().toLowerCase() : null,
              professions: slug ? { slug } : null,
            };
            (t[table] ??= []).push(stored);
            return { error: null };
          },
        };
      },
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        calls.rpc.push({ fn, args });
        return { data: null, error: null };
      },
    },
    saveSkillClaim: async (label) => {
      calls.claims.push(label);
    },
    promoteSkill: async (label) => {
      calls.promoted.push(label);
    },
  };
}

async function decide(t: MutableTables, key: string, decision: ReviewDecision, extra: { correction?: string; languageLevel?: string } = {}) {
  const calls = { rpc: [] as unknown[], claims: [] as string[], promoted: [] as string[] };
  const item = findDeclaredItem(DECLARED, key);
  if (!item) throw new Error(`no item ${key}`);
  const outcome = await applyReferralDecision(deps(t, calls), {
    sourceSlug: SOURCE,
    item,
    decision,
    correction: extra.correction ?? null,
    languageLevel: extra.languageLevel ?? null,
  });
  return { outcome, calls };
}

// A structured need (one skill the worker does not hold) in a country the
// worker does not name, so only the PROFESSION tier can retrieve them.
const LABOURER_NEED: MatchNeed = {
  skillIds: ["site-cleanup"],
  escoSkillUris: [],
  professionSlug: "general_laborer",
  country: "NL",
  city: null,
};

describe("a confirmed declared trade reaches search and matching; a rejected one does not", () => {
  it("CONFIRMED site_labourer → general_laborer: retrieved by the profession tier and matched as profession_match", async () => {
    const t = tables();
    expect((await decide(t, "professions:0", "accepted")).outcome).toBe("written");
    expect(t.worker_professions).toHaveLength(1);
    expect(t.worker_professions[0]).toMatchObject({
      worker_id: WORKER,
      profession_id: "pr-general",
      esco_occupation_id: "esco-bcw",
      is_primary: true,
    });

    const { client } = createFakeSupabase(t);
    const { candidates, retrieval } = await buildSupplyCandidates(client, { need: LABOURER_NEED });
    const found = candidates.find((c) => c.workerId === WORKER);
    expect(retrieval.matchedByDemand).toBe(1);
    expect(found?.professionSlug).toBe("general_laborer");
    const match = matchWorkerToNeed(LABOURER_NEED, found!.subject);
    expect(match.reasons.map((r) => r.code)).toContain("profession_match");
  });

  it("REJECTED: nothing is written, the profession tier does not retrieve the worker, and the match has no profession", async () => {
    const t = tables();
    expect((await decide(t, "professions:0", "rejected")).outcome).toBe("not_written_rejected");
    expect(t.worker_professions).toHaveLength(0);

    const { client } = createFakeSupabase(t);
    const { candidates, retrieval } = await buildSupplyCandidates(client, { need: LABOURER_NEED });
    expect(retrieval.matchedByDemand).toBe(0);
    const found = candidates.find((c) => c.workerId === WORKER);
    expect(found?.professionSlug ?? null).toBeNull();
    if (found) {
      expect(matchWorkerToNeed(LABOURER_NEED, found.subject).reasons.map((r) => r.code)).not.toContain(
        "profession_match",
      );
    }
  });

  it("UNDECIDED: the declaration alone writes nothing (no decision, no call)", () => {
    const t = tables();
    // There is no entry point that writes without a decision: the plan needs one.
    expect(t.worker_professions).toHaveLength(0);
    expect(planReferralProfileWrite({ item: findDeclaredItem(DECLARED, "professions:1")!, decision: "rejected" })).toEqual({
      kind: "none",
      outcome: "not_written_rejected",
    });
  });

  it("a registry code is linked directly; confirming it twice writes one row", async () => {
    const t = tables();
    expect((await decide(t, "professions:1", "accepted")).outcome).toBe("written");
    expect((await decide(t, "professions:1", "accepted")).outcome).toBe("already_in_profile");
    expect(t.worker_professions.filter((r) => r.profession_id === "pr-welder")).toHaveLength(1);
  });

  it("`other` keeps the partner's words; an alias without a registry trade keeps its words AND its ESCO link", async () => {
    const t = tables();
    expect((await decide(t, "professions:2", "accepted")).outcome).toBe("written");
    expect((await decide(t, "professions:3", "accepted")).outcome).toBe("written");
    expect(t.worker_professions).toEqual([
      expect.objectContaining({ label: "Pipe insulator", is_primary: false }),
      expect.objectContaining({ label: "Scaffolder", esco_occupation_id: "esco-scaf", original_language: "en" }),
    ]);
    expect(t.worker_professions.every((r) => r.profession_id === undefined)).toBe(true);
  });

  it("a code nobody can name is never stored as a bare code", async () => {
    const t = tables();
    expect((await decide(t, "professions:4", "accepted")).outcome).toBe("not_written_invalid");
    expect(t.worker_professions).toHaveLength(0);
  });

  it("CORRECTED: the person's own words are stored, not the partner's code", async () => {
    const t = tables();
    expect((await decide(t, "professions:0", "corrected", { correction: "Betonuotojas" })).outcome).toBe("written");
    expect(t.worker_professions).toEqual([expect.objectContaining({ label: "Betonuotojas" })]);
    expect(t.worker_professions[0].profession_id).toBeUndefined();
  });

  it("a `Profession (as written)` line is its own review item and is written when confirmed", async () => {
    const t = tables();
    const key = `${WRITTEN_PROFESSION_KEY}:0`;
    expect(findDeclaredItem(DECLARED, key)?.label).toBe("Drum factory worker");
    expect((await decide(t, key, "accepted")).outcome).toBe("written");
    expect(t.worker_professions).toEqual([expect.objectContaining({ label: "Drum factory worker" })]);
  });

  it("a confirmed skill goes through the canonical claim + catalogue promotion pair", async () => {
    const t = tables();
    const { outcome, calls } = await decide(t, "skills:0", "accepted");
    expect(outcome).toBe("written");
    expect(calls.claims).toEqual(["MIG"]);
    expect(calls.promoted).toEqual(["MIG"]);
    const rejected = await decide(t, "skills:0", "rejected");
    expect(rejected.calls.claims).toEqual([]);
  });

  it("a confirmed language needs the person's level; with it, save_worker_language_v1 gets the code", async () => {
    const t = tables();
    expect((await decide(t, "languages:0", "accepted")).outcome).toBe("not_written_needs_level");
    const { outcome, calls } = await decide(t, "languages:0", "accepted", { languageLevel: "B1" });
    expect(outcome).toBe("written");
    expect(calls.rpc).toEqual([{ fn: "save_worker_language_v1", args: { p_lang: "en", p_level: "B1" } }]);
  });

  it("sectors are recorded answers only — no profile field is written", async () => {
    const t = tables();
    expect((await decide(t, "sectors:0", "accepted")).outcome).toBe("not_written_no_profile_field");
  });
});

describe("the declaration's items and the person's own read", () => {
  it("free-text trade lines become items; the rest of the text stays as written", () => {
    const keys = declaredContextItems(DECLARED).map((i) => i.key);
    expect(keys).toContain(`${WRITTEN_PROFESSION_KEY}:0`);
    const split = splitWrittenProfessions(DECLARED.freeText);
    expect(split.professions).toEqual(["Drum factory worker"]);
    expect(split.rest).toBe("I can start Monday.\n\nSkill (as written): long text");
    // A prose paragraph is not a trade name.
    expect(splitWrittenProfessions(`Profession (as written): ${"x".repeat(250)}`).professions).toEqual([]);
  });

  it("an accepted referral counts its undecided lines; a pending one counts none", () => {
    const accepted = toMyReferralContext({
      invitation_id: "i-1",
      external_source_slug: SOURCE,
      state: "accepted",
      declared_context: DECLARED,
      context_review: {
        "professions:0": { decision: "accepted", at: "2026-12-02T10:00:00Z" },
        "professions:1": { decision: "rejected", at: "2026-11-20T10:00:00Z" },
      },
    });
    expect(accepted?.undecided).toBe(declaredContextItems(DECLARED).length - 2);
    expect(accepted?.freeText).not.toContain("Profession (as written)");
    const pending = toMyReferralContext({
      invitation_id: "i-2",
      external_source_slug: SOURCE,
      state: "pending",
      declared_context: DECLARED,
      context_review: null,
    });
    expect(pending?.undecided).toBe(0);
  });
});

describe("existing workers: nothing is applied for them; an earlier confirmation is asked again", () => {
  it("a trade confirmed BEFORE P2 (recorded, never written) is offered again; a rejection stands", () => {
    const ctx = toMyReferralContext({
      invitation_id: "i-3",
      external_source_slug: SOURCE,
      state: "accepted",
      declared_context: DECLARED,
      context_review: {
        "professions:0": { decision: "accepted", at: "2026-11-10T09:00:00Z" },
        "professions:1": { decision: "rejected", at: "2026-11-10T09:00:00Z" },
        "sectors:0": { decision: "accepted", at: "2026-11-10T09:00:00Z" },
      },
    });
    expect(ctx?.reviews["professions:0"]).toBeUndefined();
    expect(ctx?.reviews["professions:1"]?.decision).toBe("rejected");
    expect(ctx?.reviews["sectors:0"]?.decision).toBe("accepted");
    expect(decisionNeedsReconfirmation("professions:0", "accepted", "2026-12-01T08:00:00Z")).toBe(false);
    expect(decisionNeedsReconfirmation("skills:0", "corrected", undefined)).toBe(true);
  });
});

describe("wiring — one action records first, then writes; candidate.search reads the same retrieval", () => {
  const APP = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

  it("the review action records the decision BEFORE any profile write, and never writes for a rejection", () => {
    const actions = read("lib/invitations/actions.ts");
    const body = actions.slice(actions.indexOf("export async function reviewReferralContextAction"));
    const rpcAt = body.indexOf('rpc("review_referral_context_v1"');
    const applyAt = body.indexOf("applyRecordedReferralDecision(supabase");
    expect(rpcAt).toBeGreaterThan(-1);
    expect(applyAt).toBeGreaterThan(rpcAt);
    expect(body.slice(rpcAt, applyAt)).toMatch(/if \(outcome !== "recorded" \|\| input\.decision === "rejected"\)/);
    // The item comes from the stored declaration, not from the browser.
    expect(body).toMatch(/findDeclaredItem\(row\.declared, input\.itemKey\)/);
  });

  it("candidate.search runs runScoutingCore, which retrieves through buildSupplyCandidates", () => {
    expect(read("lib/capabilities/marketplace-capabilities.ts")).toMatch(/runScoutingCore\(caller, employer, parsed\.requestId\)/);
    expect(read("lib/scouting/scouting.ts")).toMatch(/await buildSupplyCandidates\(supabase, \{/);
  });

  it("the alias migration only points into the registry and writes no worker table", () => {
    const sql = read("../../supabase/migrations/20261201090000_referral_declared_context_to_profile_v1.sql");
    expect(sql).toMatch(/references public\.professions\(id\)/);
    expect(sql).not.toMatch(/(insert into|update|delete from)\s+public\.worker_(professions|skills|languages)\b/i);
    expect(sql).toMatch(/revoke all on function public\.list_my_referral_context_v1\(\) from public, anon;/);
    expect(sql).not.toMatch(/\bto\s+anon\b/i);
  });
});

describe("the next sign-in: the home's waiting region names the open review", () => {
  it("undecided lines become ONE waiting item that opens the review on the profile; none when nothing waits", async () => {
    const { deriveTodayDoors, REFERRAL_REVIEW_HREF } = await import("@/lib/today/today-model");
    const base = { offers: 0, invitations: 0, unread: { count: 0, onlyId: null } };
    expect(deriveTodayDoors({ ...base, referralReview: 3 })).toEqual([
      { kind: "referral", count: 3, href: REFERRAL_REVIEW_HREF },
    ]);
    expect(REFERRAL_REVIEW_HREF).toBe("/dashboard/profile#referral-review");
    expect(deriveTodayDoors({ ...base, referralReview: 0 })).toEqual([]);
    expect(deriveTodayDoors({ ...base, referralReview: null })).toEqual([]);
  });
});
