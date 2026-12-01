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
  itemNeedsReview,
  resolveDeclaredProfession,
  type ProfileSnapshot,
  type ReferralProfileDeps,
} from "@/lib/invitations/referral-profile-apply";
import {
  declaredProfessionSuggestions,
  settleReview,
  toMyReferralContext,
} from "@/lib/invitations/my-referral-context";
import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import { normalizeClaimLabel } from "@/lib/profile/skill-claim-extractor";
import { selfDeclaredProfessionKey } from "@/lib/worker/self-declared-profession";
import { createFakeSupabase, type FakeRow } from "@/lib/test/fake-supabase";
import { detectNeedProfession } from "@/lib/market/need-skills";
import { tradesNamedIn } from "@/lib/invitations/referral-profile-apply";

/**
 * NONSTOP REFERRAL P2 — a confirmed declared trade reaches search and
 * matching as a REGISTRY trade; a rejected one never does.
 *
 * Partner codes and words are read by the existing profession lexicon
 * (`detectNeedProfession` over PROFESSION_HINTS_LT). The writer's deps stand
 * in for THE ONE PROFESSION PATH (`addWorkerDirection` /
 * `setPrimaryProfessionBySlug` / `addOwnProfession`) by putting the row those
 * actions put into the same fake tables the canonical retrieval
 * (`buildSupplyCandidates`, which `candidate.search` runs through
 * `runScoutingCore`) and the canonical match (`matchWorkerToNeed`) then read.
 */

type MutableTables = Record<string, FakeRow[]>;

const WORKER = "w-nonstop";

/** A Nonstop declaration, as `toDeclaredContext` stores it (no personal data). */
const DECLARED = {
  v: 1,
  professions: [
    { id: "site_labourer" },
    { id: "welder" },
    { id: "other", raw: "Pipe insulator" },
    { id: "scaffolder" },
    { id: "other" },
    { id: "other", raw: "Electrician" },
    { id: "other", raw: "Yes" },
    { id: "formwork_carpenter" },
  ],
  sectors: ["construction"],
  skills: ["MIG"],
  languages: ["английский", "No"],
  destinations: [],
  freeText:
    "I can start Monday.\n\nProfession (as written): Drywall installer\n\nProfession (as written): Je suis électricien de bâtiment\n\nSkill (as written): long text",
};

const PROFESSIONS = [
  { id: "pr-general", slug: "general_laborer", is_active: true },
  { id: "pr-welder", slug: "welder", is_active: true },
  { id: "pr-electrician", slug: "electrician", is_active: true },
  { id: "pr-carpenter", slug: "carpenter", is_active: true },
  { id: "pr-drywaller", slug: "drywaller", is_active: true },
];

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
    professions: [...PROFESSIONS],
    worker_professions: [],
    worker_languages: [],
    profile_skill_claims: [],
  };
}

/** The profile as `readProfileSnapshot` reads it, from the fake tables. */
function snapshot(t: MutableTables): ProfileSnapshot {
  const rows = t.worker_professions;
  return {
    professionSlugs: new Set(rows.map((r) => r.professions?.slug).filter(Boolean)),
    ownProfessionKeys: new Set(rows.filter((r) => r.label).map((r) => selfDeclaredProfessionKey(r.label))),
    hasPrimary: rows.some((r) => r.is_primary === true),
    languages: new Set(t.worker_languages.map((r) => r.lang)),
    skillClaimKeys: new Set(t.profile_skill_claims.map((r) => normalizeClaimLabel(r.label))),
  };
}

/** Stand-ins for the one profession path: the rows those actions write. */
function deps(t: MutableTables, calls: string[]): ReferralProfileDeps {
  return {
    addProfessionBySlug: async (slug, primary) => {
      calls.push(`profession:${slug}:${primary ? "primary" : "direction"}`);
      const p = PROFESSIONS.find((x) => x.slug === slug);
      if (!p) return false;
      t.worker_professions.push({ worker_id: WORKER, profession_id: p.id, is_primary: primary, professions: { slug } });
      return true;
    },
    addOwnWords: async (label) => {
      calls.push(`own:${label}`);
      t.worker_professions.push({ worker_id: WORKER, profession_id: null, label, is_primary: false, professions: null });
      return "ok";
    },
    saveSkillClaim: async (label) => {
      calls.push(`claim:${label}`);
      t.profile_skill_claims.push({ label });
    },
    promoteSkill: async (label) => {
      calls.push(`promote:${label}`);
    },
    saveLanguage: async (lang, level) => {
      calls.push(`language:${lang}:${level}`);
      t.worker_languages.push({ worker_id: WORKER, lang, level });
      return true;
    },
  };
}

async function decide(
  t: MutableTables,
  key: string,
  decision: ReviewDecision,
  extra: { correction?: string; languageLevel?: string } = {},
) {
  const calls: string[] = [];
  const item = findDeclaredItem(DECLARED, key);
  if (!item) throw new Error(`no item ${key}`);
  const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), {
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
  it("CONFIRMED site_labourer → general_laborer (lexicon): retrieved by the profession tier and matched as profession_match", async () => {
    const t = tables();
    const { outcome, calls } = await decide(t, "professions:0", "accepted");
    expect(outcome).toBe("written");
    expect(calls).toEqual(["profession:general_laborer:primary"]);

    const { client } = createFakeSupabase(t);
    const { candidates, retrieval } = await buildSupplyCandidates(client, { need: LABOURER_NEED });
    const found = candidates.find((c) => c.workerId === WORKER);
    expect(retrieval.matchedByDemand).toBe(1);
    expect(found?.professionSlug).toBe("general_laborer");
    expect(matchWorkerToNeed(LABOURER_NEED, found!.subject).reasons.map((r) => r.code)).toContain("profession_match");
  });

  it("REJECTED: nothing is written, the profession tier does not retrieve the worker, and the match has no profession", async () => {
    const t = tables();
    const { outcome, calls } = await decide(t, "professions:0", "rejected");
    expect(outcome).toBe("not_written_rejected");
    expect(calls).toEqual([]);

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

  it("a second trade is a direction, never a second primary; confirming twice writes once", async () => {
    const t = tables();
    await decide(t, "professions:0", "accepted");
    expect((await decide(t, "professions:1", "accepted")).calls).toEqual(["profession:welder:direction"]);
    expect((await decide(t, "professions:1", "accepted")).outcome).toBe("already_in_profile");
    expect(t.worker_professions.filter((r) => r.is_primary)).toHaveLength(1);
  });

  it("words the lexicon can name become the REGISTRY trade, not free text", async () => {
    const t = tables();
    expect((await decide(t, "professions:5", "accepted")).calls).toEqual(["profession:electrician:primary"]);
    expect((await decide(t, `${WRITTEN_PROFESSION_KEY}:0`, "accepted")).calls).toEqual([
      "profession:drywaller:direction",
    ]);
    // A French sentence naming the trade is read too — and is already held.
    expect((await decide(t, `${WRITTEN_PROFESSION_KEY}:1`, "accepted")).outcome).toBe("already_in_profile");
    expect((await decide(t, "professions:7", "accepted")).calls).toEqual(["profession:carpenter:direction"]);
    expect(t.worker_professions.every((r) => r.profession_id)).toBe(true);
  });

  it("a CORRECTION is read by the lexicon as well (\"Сварщик…\" → welder)", async () => {
    const t = tables();
    expect((await decide(t, "professions:0", "corrected", { correction: "Сварщик MIG/MAG" })).calls).toEqual([
      "profession:welder:primary",
    ]);
  });

  it("only words the lexicon cannot name stay the person's words (unclassified)", async () => {
    const t = tables();
    expect((await decide(t, "professions:2", "accepted")).calls).toEqual(["own:Pipe insulator"]);
  });

  it("a code with no registry trade keeps its words, unclassified; `other` alone and \"Yes\" are never stored", async () => {
    const t = tables();
    expect((await decide(t, "professions:3", "accepted")).calls).toEqual(["own:Scaffolder"]);
    t.worker_professions.length = 0;
    expect((await decide(t, "professions:4", "accepted")).outcome).toBe("not_written_invalid");
    expect((await decide(t, "professions:6", "accepted")).outcome).toBe("not_written_invalid");
    expect(t.worker_professions).toHaveLength(0);
  });

  it("a confirmed skill goes through the canonical claim + catalogue promotion pair; a rejected one does not", async () => {
    const t = tables();
    expect((await decide(t, "skills:0", "accepted")).calls).toEqual(["claim:MIG", "promote:MIG"]);
    expect((await decide(t, "skills:0", "rejected")).calls).toEqual([]);
  });

  it("a confirmed language needs the person's level; \"No\" is an answer, not Norwegian", async () => {
    const t = tables();
    expect((await decide(t, "languages:0", "accepted")).outcome).toBe("not_written_needs_level");
    expect((await decide(t, "languages:0", "accepted", { languageLevel: "B1" })).calls).toEqual(["language:en:B1"]);
    expect((await decide(t, "languages:1", "accepted", { languageLevel: "B1" })).outcome).toBe(
      "not_written_unknown_language",
    );
    expect(declaredLanguageCode("ru")).toBe("ru");
    expect(declaredLanguageCode("No")).toBeNull();
  });

  it("sectors are recorded answers only", async () => {
    expect((await decide(tables(), "sectors:0", "accepted")).outcome).toBe("not_written_no_profile_field");
  });
});

describe("the lexicon reads every Nonstop code", () => {
  it.each([
    ["site_labourer", "general_laborer"],
    ["groundworker", "general_laborer"],
    ["excavator_operator", "heavy_equipment_operator"],
    ["formwork_carpenter", "carpenter"],
    ["timber_frame_carpenter", "carpenter"],
    ["reinforcement_worker", "rebar_worker"],
    ["industrial_worker", "production_worker"],
  ])("%s → %s", (code, slug) => {
    expect(resolveDeclaredProfession(code, code)).toEqual({ slugs: [slug] });
  });

  it.each([
    ["scaffolder", "Scaffolder"],
    ["installer", "Installer"],
    ["finishing_worker", "Finishing worker"],
  ])("%s has no registry trade: kept as words, never a guess", (code, label) => {
    expect(resolveDeclaredProfession(code, code)).toEqual({ label });
  });
});

describe("the declared-trade needles never leak into the shared lexicon", () => {
  // PROFESSION_HINTS_LT also reads vacancy titles and prose: none of these
  // may become a trade there (review of #3888).
  it.each([
    "tekstiler",
    "ventiler",
    "hjemmetekstiler",
    "reptil",
    "Carpenter i Gislaved söker Account Manager",
    "Underhållstekniker till Carpenter",
    "Nous allons collaborer et élaborer le projet",
  ])("shared lexicon: %s names no trade from the new needles", (text) => {
    expect(["tiler", "carpenter", "general_laborer"]).not.toContain(detectNeedProfession(text));
  });

  it("the declared-trade reader does not read French verbs as a labourer, nor textile words as a tiler", () => {
    expect(tradesNamedIn("J'aime collaborer et élaborer")).toEqual([]);
    expect(tradesNamedIn("tekstiler")).toEqual([]);
    expect(tradesNamedIn("site labourer")).toEqual(["general_laborer"]);
  });
});

describe("a line naming several trades is not narrowed to one", () => {
  it("clauses: \"Warehouse worker and delivery driver\"-style lists name every trade", () => {
    expect(tradesNamedIn("Electrician, welder and plumber")).toEqual(["electrician", "welder", "plumber"]);
  });
  it("words: a space-separated list of trades is read word by word", () => {
    expect(tradesNamedIn("Плотник арматурщик бетонщик")).toEqual(["carpenter", "rebar_worker", "concrete_worker"]);
  });
  it("a confirmed list writes each trade once; the first becomes the primary only when none exists", async () => {
    const t = tables();
    const { outcome, calls } = await decide(t, "professions:0", "corrected", { correction: "Electrician and welder" });
    expect(outcome).toBe("written");
    expect(calls).toEqual(["profession:electrician:primary", "profession:welder:direction"]);
  });
});

describe("a canonical code keeps the trades its wording adds (Codex P2 on #3888)", () => {
  const item = { key: "professions:0", group: "professions" as const, label: "Carpenter and welder", code: "carpenter" };
  const empty: ProfileSnapshot = {
    professionSlugs: new Set(),
    ownProfessionKeys: new Set(),
    hasPrimary: false,
    languages: new Set(),
    skillClaimKeys: new Set(),
  };

  it("resolves the code AND the raw wording", () => {
    expect(resolveDeclaredProfession("carpenter", "Carpenter and welder")).toEqual({ slugs: ["carpenter", "welder"] });
  });

  it("confirming writes both trades; the line is done only when both are in the profile", async () => {
    const t = tables();
    const calls: string[] = [];
    const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), { item, decision: "accepted" });
    expect(outcome).toBe("written");
    expect(calls).toEqual(["profession:carpenter:primary", "profession:welder:direction"]);
    const onlyCarpenter = { ...empty, professionSlugs: new Set(["carpenter"]) };
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, onlyCarpenter)).toBe(true);
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
  });
});

describe("a skill answer that is not a skill is never stored", () => {
  it("a confirmed \"Yes\" as a skill writes nothing", async () => {
    const t = tables();
    const { outcome, calls } = await decide(t, "skills:0", "corrected", { correction: "Yes" });
    expect(outcome).toBe("not_written_invalid");
    expect(calls).toEqual([]);
  });
});

describe("done is read from the profile, not from a clock", () => {
  const empty: ProfileSnapshot = {
    professionSlugs: new Set(),
    ownProfessionKeys: new Set(),
    hasPrimary: false,
    languages: new Set(),
    skillClaimKeys: new Set(),
  };
  const item = findDeclaredItem(DECLARED, "professions:0")!;

  it("a confirmation whose effect is MISSING is asked again (recorded before P2, or the write failed)", () => {
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, empty)).toBe(true);
  });
  it("a confirmation whose effect is present is settled; a rejection is settled", () => {
    const held = { ...empty, professionSlugs: new Set(["general_laborer"]) };
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, held)).toBe(false);
    expect(itemNeedsReview(item, { decision: "rejected", correction: null }, empty)).toBe(false);
  });
  it("an undecided line already in the profile (added in onboarding) does not wait on the person", () => {
    const held = { ...empty, professionSlugs: new Set(["general_laborer"]) };
    expect(itemNeedsReview(item, undefined, held)).toBe(false);
    expect(itemNeedsReview(item, undefined, empty)).toBe(true);
  });
  it("the same settle rule drives the count and the decisions shown", () => {
    const items = declaredContextItems(DECLARED);
    const { settled, undecided } = settleReview(
      items,
      { "professions:0": { decision: "accepted", correction: null }, "professions:1": { decision: "rejected", correction: null } },
      empty,
    );
    expect(settled["professions:0"]).toBeUndefined();
    expect(settled["professions:1"]?.decision).toBe("rejected");
    expect(undecided).toBe(items.length - 1);
  });
});

describe("the declaration's items, the person's read, onboarding suggestions", () => {
  it("free-text trade lines become items; the rest of the text stays as written", () => {
    expect(declaredContextItems(DECLARED).map((i) => i.key)).toContain(`${WRITTEN_PROFESSION_KEY}:1`);
    const split = splitWrittenProfessions(DECLARED.freeText);
    expect(split.professions).toEqual(["Drywall installer", "Je suis électricien de bâtiment"]);
    expect(split.rest).toBe("I can start Monday.\n\nSkill (as written): long text");
    expect(splitWrittenProfessions(`Profession (as written): ${"x".repeat(250)}`).professions).toEqual([]);
  });

  it("a pending referral counts nothing to review", () => {
    const pending = toMyReferralContext({
      invitation_id: "i-2",
      external_source_slug: "nonstop",
      state: "pending",
      declared_context: DECLARED,
      context_review: null,
    });
    expect(pending?.undecided).toBe(0);
  });

  it("onboarding suggestions: registry trades by the lexicon, words only when unnamed, no junk, no rejected", () => {
    const ctx = toMyReferralContext({
      invitation_id: "i-1",
      external_source_slug: "nonstop",
      state: "accepted",
      declared_context: DECLARED,
      context_review: { "professions:1": { decision: "rejected" } },
    })!;
    expect(declaredProfessionSuggestions(ctx)).toEqual([
      { slug: "general_laborer", label: null },
      { slug: null, label: "Pipe insulator" },
      { slug: null, label: "Scaffolder" },
      { slug: "electrician", label: null },
      { slug: "carpenter", label: null },
      { slug: "drywaller", label: null },
    ]);
  });
});

describe("the next sign-in: the home's waiting region names the open review", () => {
  it("lines to act on become ONE waiting item that opens the review on the profile; none when nothing waits", async () => {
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

describe("wiring — one action records first, then writes through the one profession path", () => {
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
    expect(body).toMatch(/findDeclaredItem\(row\.declared, input\.itemKey\)/);
    // The one profession path — never a direct table write.
    expect(body).toMatch(/setPrimaryProfessionBySlug\(slug\)/);
    expect(body).toMatch(/addWorkerDirection\(id\)/);
    expect(body).toMatch(/addOwnProfession\(fd\)/);
    expect(body).not.toMatch(/from\("worker_professions"\)\s*\.insert/);
    expect(read("lib/invitations/referral-profile-apply.ts")).not.toMatch(/worker_professions/);
  });

  it("candidate.search runs runScoutingCore, which retrieves through buildSupplyCandidates", () => {
    expect(read("lib/capabilities/marketplace-capabilities.ts")).toMatch(/runScoutingCore\(caller, employer, parsed\.requestId\)/);
    expect(read("lib/scouting/scouting.ts")).toMatch(/await buildSupplyCandidates\(supabase, \{/);
  });

  it("the migration adds only the read RPC: no table, no worker write, nothing to anon", () => {
    const sql = read("../../supabase/migrations/20261201090000_referral_declared_context_to_profile_v1.sql");
    expect(sql).not.toMatch(/create table/i);
    expect(sql).not.toMatch(/(insert into|update|delete from)\s+public\./i);
    expect(sql).toMatch(/revoke all on function public\.list_my_referral_context_v1\(\) from public, anon;/);
    expect(sql).not.toMatch(/\bto\s+anon\b/i);
  });
});
