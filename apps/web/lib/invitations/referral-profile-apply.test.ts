import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSupplyCandidates } from "@/lib/market/match-subject";
import { matchWorkerToNeed, type MatchNeed } from "@/lib/market/match-v1";
import {
  WRITTEN_PROFESSION_KEY,
  declaredContextItems,
  reviewResultOfOutcome,
  splitWrittenProfessions,
  type ReviewDecision,
} from "@/lib/invitations/model";
import { WORK_CARD_PARTIAL_STAMP_AVAILABLE } from "@/lib/worker/work-card-state";
import {
  acceptedTrades,
  applyReferralDecision,
  findDeclaredItem,
  itemNeedsReview,
  resolveDeclaredProfession,
  settledReviewResult,
  type ProfileSnapshot,
  type ReferralProfileDeps,
} from "@/lib/invitations/referral-profile-apply";
import {
  REFERRAL_FEED_PAGE,
  declaredProfessionSuggestions,
  isMissingFunctionError,
  readFeedPage,
  readMyReferralByInvitation,
  readProfileSnapshot,
  readReferralFeed,
  settleReview,
  stampReferralItemApplied,
  toMyReferralContext,
} from "@/lib/invitations/my-referral-context";
import { declaredLanguageCode } from "@/lib/cv/structured-parse";
import { cleanClaimLabel, normalizeClaimLabel } from "@/lib/profile/skill-claim-extractor";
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
    locationCountry: (t.workers[0]?.current_location_country as string | null | undefined) ?? null,
    preferredCountries: (t.workers[0]?.preferred_countries as string[] | null | undefined) ?? [],
    workerUpdatedAt: (t.workers[0]?.updated_at as string | null | undefined) ?? null,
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
    saveWorkCard: async (card) => {
      calls.push(`card:${card.locationCountry ?? "-"}:${(card.preferredCountriesVerbatim ?? []).join(",") || "-"}`);
      // The RPC's concurrency check: the row as read, or nothing is written.
      if (card.expectedUpdatedAt !== t.workers[0].updated_at) return "stale";
      if (card.locationCountry) t.workers[0].current_location_country = card.locationCountry;
      if (card.preferredCountriesVerbatim) t.workers[0].preferred_countries = [...card.preferredCountriesVerbatim];
      t.workers[0].updated_at = `${t.workers[0].updated_at}+1`;
      return "ok";
    },
  };
}

async function decide(
  t: MutableTables,
  key: string,
  decision: ReviewDecision,
  extra: { correction?: string; languageLevel?: string; professionSlug?: string } = {},
) {
  const calls: string[] = [];
  const item = findDeclaredItem(DECLARED, key);
  if (!item) throw new Error(`no item ${key}`);
  const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), {
    item,
    decision,
    correction: extra.correction ?? null,
    languageLevel: extra.languageLevel ?? null,
    professionSlug: extra.professionSlug ?? null,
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

  it("a CORRECTION is the person's own words — never read by the lexicon (decision 0023)", async () => {
    const t = tables();
    expect((await decide(t, "professions:0", "corrected", { correction: "Помощник сварщика" })).calls).toEqual([
      "own:Помощник сварщика",
    ]);
    expect((await decide(t, "professions:0", "corrected", { correction: "Подсобный рабочий у сварщика" })).calls).toEqual([
      "own:Подсобный рабочий у сварщика",
    ]);
    expect(t.worker_professions.every((r) => r.profession_id === null)).toBe(true);
  });

  it("a registry trade the person PICKS for a correction is written as that trade; an unknown pick is ignored", async () => {
    const t = tables();
    expect(
      (await decide(t, "professions:0", "corrected", { correction: "Welder", professionSlug: "welder" })).calls,
    ).toEqual(["profession:welder:primary"]);
    const t2 = tables();
    expect(
      (await decide(t2, "professions:0", "corrected", { correction: "Pipe fitter", professionSlug: "not_a_trade" })).calls,
    ).toEqual(["own:Pipe fitter"]);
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
    const calls: string[] = [];
    const item = { key: "professions:9", group: "professions" as const, label: "Electrician and welder" };
    const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), { item, decision: "accepted" });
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
    locationCountry: null,
    preferredCountries: [],
    workerUpdatedAt: null,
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
    locationCountry: null,
    preferredCountries: [],
    workerUpdatedAt: null,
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
      { "professions:0": { decision: "accepted", correction: null, applied: false }, "professions:1": { decision: "rejected", correction: null, applied: false } },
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

  it("the migration adds the read and the applied stamp only: no table, no worker write, nothing to anon", () => {
    const sql = read("../../supabase/migrations/20261201090000_referral_declared_context_to_profile_v1.sql");
    expect(sql).not.toMatch(/create table/i);
    expect(sql).not.toMatch(/(insert into|delete from)\s+public\./i);
    // The ONE write: `applied_at` on the caller's own acceptance's review entry.
    expect(sql.match(/update\s+public\.\w+/gi)).toEqual(["update public.invitation_acceptances"]);
    expect(sql).toMatch(/set context_review = jsonb_set\(context_review, array\[p_item_key, 'applied_at'\], to_jsonb\(now\(\)\), true\)/);
    expect(sql).toMatch(/and a\.profile_id = uid\s+and a\.decision = 'accepted'\s+and a\.context_review -> p_item_key ->> 'decision' in \('accepted', 'corrected'\)/);
    expect(sql).toMatch(/revoke all on function public\.mark_referral_context_applied_v1\(uuid, text\) from public, anon;/);
    expect(sql).toMatch(/grant execute on function public\.mark_referral_context_applied_v1\(uuid, text\) to authenticated;/);
    expect(sql).not.toMatch(/(create|alter|drop) policy/i);
    expect(sql).toMatch(
      /revoke all on function public\.list_my_referral_context_v1\(uuid, timestamptz, uuid, integer\) from public, anon;/,
    );
    expect(sql).toMatch(
      /grant execute on function public\.list_my_referral_context_v1\(uuid, timestamptz, uuid, integer\) to authenticated;/,
    );
    expect(sql).not.toMatch(/\bto\s+anon\b/i);
  });
});

describe("a failed profile write stays retryable (Codex P2 on #3888)", () => {
  const APP = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

  it("the review UI keeps a recorded-but-not-applied line open instead of marking it reviewed", () => {
    const src = read("components/app/referral-context-review.tsx");
    const failedAt = src.indexOf('r.outcome === "recorded" && r.profile === "failed"');
    const settledAt = src.indexOf("setReviews((prev)");
    expect(failedAt).toBeGreaterThan(-1);
    // The failure branch comes first and never reaches the line that marks
    // the item as decided.
    expect(settledAt).toBeGreaterThan(failedAt);
    const failedBranch = src.slice(failedAt, src.indexOf("} else if", failedAt));
    expect(failedBranch).toMatch(/setFailed\("profile"\)/);
    expect(failedBranch).not.toMatch(/setReviews|setCorrecting\(null\)|setLeveling\(null\)/);
  });

  it("after a reload the same line is offered again: a confirmation whose effect is missing is not settled", () => {
    const items = declaredContextItems(DECLARED);
    const review = { "skills:0": { decision: "accepted" as const, correction: null, applied: false } };
    const { settled } = settleReview(items, review, snapshot(tables()));
    expect(settled["skills:0"]).toBeUndefined();
    const item = findDeclaredItem(DECLARED, "skills:0")!;
    expect(itemNeedsReview(item, review["skills:0"], snapshot(tables()))).toBe(true);
  });

  it("a person without a worker row has an EMPTY profile, not an unknown one — the line stays offered", async () => {
    const sb = {
      from(table: string) {
        const rows: Record<string, unknown[]> = { profile_skill_claims: [{ label: "MIG" }] };
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (res: (v: unknown) => unknown) => res({ data: rows[table] ?? [], error: null }),
        };
        return q;
      },
    };
    const snap = await readProfileSnapshot(sb, "p-no-worker");
    expect(snap).not.toBeNull();
    expect(snap!.professionSlugs.size).toBe(0);
    expect(snap!.languages.size).toBe(0);
    expect(snap!.skillClaimKeys.has("mig")).toBe(true);
    const item = findDeclaredItem(DECLARED, "professions:0")!;
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, snap)).toBe(true);
  });
});

describe("a long confirmed skill is recognised once stored (Codex P2 on #3888)", () => {
  const LONG = "Welding of thin-walled stainless pipelines in food production lines and breweries";
  const declared = { v: 1, professions: [], sectors: [], skills: [LONG], languages: [], destinations: [] };

  it("the presence check uses the writer's own cleaning: 80 characters, whitespace collapsed", async () => {
    expect(LONG.length).toBeGreaterThan(80);
    const t = tables();
    const item = findDeclaredItem(declared, "skills:0")!;
    expect(item).not.toBeNull();
    const calls: string[] = [];
    // The real writer stores `cleanClaimLabel(label)`.
    const writer: ReferralProfileDeps = {
      ...deps(t, calls),
      saveSkillClaim: async (label) => {
        calls.push(`claim:${label}`);
        t.profile_skill_claims.push({ label: cleanClaimLabel(label) });
      },
    };
    const outcome = await applyReferralDecision(writer, snapshot(t), { item, decision: "accepted" });
    expect(outcome).toBe("written");
    expect(t.profile_skill_claims[0].label).toHaveLength(80);
    expect(itemNeedsReview(item, { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
    // Confirming again settles it and never writes twice.
    expect(await applyReferralDecision(writer, snapshot(t), { item, decision: "accepted" })).toBe("already_in_profile");
  });

  it("there is ONE cleaning rule: the writer imports it, no local copy", () => {
    const APP = join(__dirname, "..", "..");
    const writer = readFileSync(join(APP, "lib/profile/profile-skill-claims.ts"), "utf8");
    expect(writer).toMatch(/\.map\(cleanClaimLabel\)/);
    expect(writer).not.toMatch(/MAX_LABEL_LEN|function cleanLabel/);
  });
});

describe("the feed is paged; a decision is applied from its own invitation (Codex P2 on #3888)", () => {
  type Args = Record<string, unknown> | undefined;
  function fakeRpc(pages: unknown[]) {
    const calls: Args[] = [];
    let i = 0;
    return {
      calls,
      sb: {
        rpc: async (name: string, args?: Record<string, unknown>) => {
          expect(name).toBe("list_my_referral_context_v1");
          calls.push(args);
          return { data: pages[i++] ?? { items: [], next: null }, error: null };
        },
      },
    };
  }
  const row = (id: string) => ({
    invitation_id: id,
    external_source_slug: "nonstop",
    state: "accepted",
    declared_context: DECLARED,
    context_review: {},
  });

  it("reads every page with the keyset cursor the RPC returns", async () => {
    const { sb, calls } = fakeRpc([
      { items: [row("i-3"), row("i-2")], next: { before: "2026-11-02T00:00:00+00:00", before_id: "i-2" } },
      { items: [row("i-1")], next: null },
    ]);
    const rows = await readReferralFeed(sb);
    expect(rows).toHaveLength(3);
    expect(calls).toEqual([
      { p_limit: REFERRAL_FEED_PAGE, p_include_revived: true },
      {
        p_limit: REFERRAL_FEED_PAGE,
        p_before: "2026-11-02T00:00:00+00:00",
        p_before_id: "i-2",
        p_include_revived: true,
      },
    ]);
  });

  it("a read error is unavailable, never a partial feed", async () => {
    const sb = { rpc: async () => ({ data: null, error: { code: "XX000" } }) };
    expect(await readReferralFeed(sb)).toBeNull();
    expect(await readMyReferralByInvitation(sb, "i-1")).toBeNull();
    expect(readFeedPage({ items: "x", next: { before: 1 } })).toEqual({ items: [], next: null });
  });

  it("applying a decision asks for that invitation only", async () => {
    const { sb, calls } = fakeRpc([{ items: [row("i-old")], next: null }]);
    const found = await readMyReferralByInvitation(sb, "i-old");
    expect(calls).toEqual([{ p_invitation_id: "i-old", p_include_revived: true }]);
    expect(found !== "missing" && found?.row?.invitationId).toBe("i-old");
    const { sb: none } = fakeRpc([{ items: [], next: null }]);
    expect(await readMyReferralByInvitation(none, "i-x")).toEqual({ row: null });
  });

  it("the action applies from the invitation-specific lookup, not the feed", () => {
    const APP = join(__dirname, "..", "..");
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    const body = actions.slice(actions.indexOf("async function applyRecordedReferralDecision"));
    expect(body).toMatch(/readMyReferralByInvitation\(supabase, input\.invitationId\)/);
    expect(body).not.toMatch(/rpc\("list_my_referral_context_v1"/);
  });

  it("the SQL has no fixed cap: keyset pages, and an invitation filter in BOTH branches", () => {
    const APP = join(__dirname, "..", "..");
    const sql = readFileSync(
      join(APP, "../../supabase/migrations/20261201090000_referral_declared_context_to_profile_v1.sql"),
      "utf8",
    );
    expect(sql).not.toMatch(/limit 20\b/);
    expect(sql).toMatch(/limit v_limit \+ 1/);
    expect(sql).toMatch(/least\(greatest\(coalesce\(p_limit, 20\), 1\), 50\)/);
    expect(sql).toMatch(/\(f\.ord, f\.inv_id\) < \(p_before, p_before_id\)/);
    expect(sql.match(/and \(p_invitation_id is null or i\.id = p_invitation_id\)/g)?.length).toBe(2);
    // The caller's own identity still bounds both branches.
    expect(sql).toMatch(/where a\.profile_id = uid/);
    expect(sql).toMatch(/public\.session_email_verified_v1\(\)/);
  });
});

describe("a corrected or confirmed trade writes only what the person saw (reviewer P2 on #3888)", () => {
  it("a confirm names its registry trades before it is made; own words name none", () => {
    expect(acceptedTrades({ key: "professions:0", group: "professions", label: "Welder assistant" })).toEqual(
      tradesNamedIn("Welder assistant"),
    );
    expect(acceptedTrades(findDeclaredItem(DECLARED, "professions:0")!)).toEqual(["general_laborer"]);
    expect(acceptedTrades(findDeclaredItem(DECLARED, "professions:2")!)).toEqual([]);
    expect(acceptedTrades(findDeclaredItem(DECLARED, "skills:0")!)).toEqual([]);
    const ctx = toMyReferralContext({
      invitation_id: "i-1",
      external_source_slug: "nonstop",
      state: "accepted",
      declared_context: DECLARED,
      context_review: {},
    })!;
    expect(ctx.acceptTrades["professions:0"]).toEqual(["general_laborer"]);
    expect(ctx.acceptTrades["professions:2"]).toBeUndefined();
  });

  it("the row shows them, and a correction offers registry trades only as chips the person picks", () => {
    const APP = join(__dirname, "..", "..");
    const src = readFileSync(join(APP, "components/app/referral-context-review.tsx"), "utf8");
    expect(src).toMatch(/data-testid="referral-accept-trades"/);
    expect(src).toMatch(/decide\(item, "corrected", p\.label, undefined, p\.slug\)/);
    expect(src).toMatch(/decide\(item, "corrected", correction\.trim\(\)\)/);
    for (const page of ["components/app/referral-reviews.tsx", "app/[locale]/invite/[token]/page.tsx"]) {
      expect(readFileSync(join(APP, page), "utf8")).toMatch(/acceptTrades=\{/);
    }
  });

  it("onboarding suggests a corrected line as the person's words, not a lexicon guess", () => {
    const ctx = toMyReferralContext({
      invitation_id: "i-1",
      external_source_slug: "nonstop",
      state: "accepted",
      declared_context: DECLARED,
      context_review: { "professions:1": { decision: "corrected", correction: "Помощник сварщика" } },
    })!;
    const s = declaredProfessionSuggestions(ctx);
    expect(s).toContainEqual({ slug: null, label: "Помощник сварщика" });
    expect(s).not.toContainEqual({ slug: "welder", label: null });
  });
});

describe("an APPLIED confirmation is not offered again (reviewer P2 on #3888)", () => {
  const item = findDeclaredItem(DECLARED, "professions:0")!;
  const empty = snapshot(tables());

  it("applied + later removed from the profile: settled, not re-offered", () => {
    expect(itemNeedsReview(item, { decision: "accepted", correction: null, applied: true }, empty)).toBe(false);
  });
  it("never applied and missing from the profile: offered again; never applied but present: settled", () => {
    expect(itemNeedsReview(item, { decision: "accepted", correction: null, applied: false }, empty)).toBe(true);
    const held = { ...empty, professionSlugs: new Set(["general_laborer"]) };
    expect(itemNeedsReview(item, { decision: "accepted", correction: null, applied: false }, held)).toBe(false);
  });
  it("applied_at is read from the stored review entry", () => {
    const ctx = toMyReferralContext(
      {
        invitation_id: "i-1",
        external_source_slug: "nonstop",
        state: "accepted",
        declared_context: DECLARED,
        context_review: { "professions:0": { decision: "accepted", applied_at: "2026-12-01T10:00:00Z" } },
      },
      empty,
    )!;
    expect(ctx.reviews["professions:0"].applied).toBe(true);
    expect(ctx.settled["professions:0"]?.decision).toBe("accepted");
  });
  it("the action stamps applied only after a write or an already-held effect", () => {
    const APP = join(__dirname, "..", "..");
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    const body = actions.slice(actions.indexOf("export async function reviewReferralContextAction"));
    const applyAt = body.indexOf("applyRecordedReferralDecision(supabase");
    const stampAt = body.indexOf("stampReferralItemApplied(supabase");
    expect(stampAt).toBeGreaterThan(applyAt);
    expect(body.slice(applyAt, stampAt)).toMatch(/if \(profile === "written" \|\| profile === "already_in_profile"\)/);
  });
});

describe("a failed applied stamp is retried once at once (review P3 on #3888, owner variant 1)", () => {
  type Answer = { data?: unknown; error?: { code?: string } | null } | "throw";
  function stub(answers: Answer[]) {
    const calls: Array<{ fn: string; args: unknown }> = [];
    return {
      calls,
      sb: {
        rpc: async (fn: string, args: unknown) => {
          calls.push({ fn, args });
          const a = answers.shift() ?? { data: { outcome: "applied" }, error: null };
          if (a === "throw") throw new Error("network");
          return { data: a.data ?? null, error: a.error ?? null };
        },
      },
    };
  }
  const ARGS = { p_invitation_id: "i-1", p_item_key: "professions:0" };

  it("a stamp that lands first time is written once", async () => {
    const { sb, calls } = stub([{ data: { outcome: "applied" } }]);
    expect(await stampReferralItemApplied(sb, "i-1", "professions:0")).toBe("stamped");
    expect(calls).toEqual([{ fn: "mark_referral_context_applied_v1", args: ARGS }]);
  });

  it("an error, or a thrown call, is retried once and the retry lands", async () => {
    for (const first of [{ error: { code: "57014" } }, "throw" as const]) {
      const { sb, calls } = stub([first, { data: { outcome: "applied" } }]);
      expect(await stampReferralItemApplied(sb, "i-1", "professions:0")).toBe("stamped");
      expect(calls).toHaveLength(2);
      expect(calls[1]).toEqual({ fn: "mark_referral_context_applied_v1", args: ARGS });
    }
  });

  it("two failures stop after the one retry (never a loop)", async () => {
    const { sb, calls } = stub([{ error: { code: "57014" } }, { error: { code: "57014" } }, { data: { outcome: "applied" } }]);
    expect(await stampReferralItemApplied(sb, "i-1", "professions:0")).toBe("failed");
    expect(calls).toHaveLength(2);
  });

  it("the function's own answer is final; a missing function is not retried", async () => {
    const refused = stub([{ data: { outcome: "not_found" } }]);
    expect(await stampReferralItemApplied(refused.sb, "i-1", "professions:0")).toBe("refused");
    expect(refused.calls).toHaveLength(1);
    const missing = stub([{ error: { code: "PGRST202" } }]);
    expect(await stampReferralItemApplied(missing.sb, "i-1", "professions:0")).toBe("missing");
    expect(missing.calls).toHaveLength(1);
  });

  it("why it matters: without the stamp a correction made by picking a trade reads as missing", () => {
    // the picked trade is in the profile, the person's words are not a trade
    // the lexicon names: unstamped, the line is offered again; stamped, it is not
    const item = findDeclaredItem(DECLARED, "professions:0")!;
    const held = { ...snapshot(tables()), professionSlugs: new Set(["welder"]) };
    const review = { decision: "corrected" as const, correction: "zzz qqq", applied: false };
    expect(itemNeedsReview(item, review, held)).toBe(true);
    expect(itemNeedsReview(item, { ...review, applied: true }, held)).toBe(false);
  });
});

describe("code deployed before the migration (reviewer P2 on #3888)", () => {
  it("a missing function is told apart from a read error", async () => {
    expect(isMissingFunctionError({ code: "PGRST202" })).toBe(true);
    expect(isMissingFunctionError({ code: "42883" })).toBe(true);
    expect(isMissingFunctionError({ code: "XX000" })).toBe(false);
    const sb = { rpc: async () => ({ data: null, error: { code: "PGRST202" } }) };
    expect(await readMyReferralByInvitation(sb, "i-1")).toBe("missing");
  });
  it("the action answers needs-migration, and the UI shows it as recorded, not as a profile error", () => {
    const APP = join(__dirname, "..", "..");
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    expect(actions).toMatch(/if \(listed === "missing"\) return "not_written_needs_migration";/);
    const ui = readFileSync(join(APP, "components/app/referral-context-review.tsx"), "utf8");
    // Only "failed" keeps the line open with the profile error.
    expect(ui).toMatch(/r\.outcome === "recorded" && r\.profile === "failed"/);
    expect(ui).not.toMatch(/not_written_needs_migration/);
  });
  it("/invite judges settled against the profile only when the referral read exists", () => {
    const APP = join(__dirname, "..", "..");
    const page = readFileSync(join(APP, "app/[locale]/invite/[token]/page.tsx"), "utf8");
    expect(page).toMatch(/const profileSnapshot = referralRead\.status === "ok" \? snapshotRead : null;/);
  });
});

describe("owner decisions 2026-12-02: countries, residence, years and work status", () => {
  const OWNER = {
    v: 1,
    professions: [],
    sectors: [],
    skills: [],
    yearsClaimed: 8,
    languages: ["Turkish"],
    residenceCountry: "TR",
    city: "Istanbul",
    workStatus: "TEMPORARY_PROTECTION",
    destinations: ["DE", "NL"],
  };
  const item = (key: string) => findDeclaredItem(OWNER, key)!;
  // The work-card logic as it runs once the RED migration 20261202160000 is
  // applied; the switched-off state has its own test below.
  const apply = (
    t: MutableTables,
    key: string,
    decision: ReviewDecision,
    extra: { correction?: string; languageLevel?: string; workCardWritable?: boolean } = {},
  ) => {
    const calls: string[] = [];
    return applyReferralDecision(deps(t, calls), snapshot(t), {
      item: item(key),
      decision,
      correction: extra.correction ?? null,
      languageLevel: extra.languageLevel ?? null,
      workCardWritable: extra.workCardWritable ?? true,
    }).then((outcome) => ({ outcome, calls }));
  };
  const noCountry = () => {
    const t = tables();
    t.workers[0].current_location_country = null;
    return t;
  };

  it("the review shows years, residence (country + city) and work status as lines of their own", () => {
    const items = declaredContextItems(OWNER);
    expect(items.map((i) => i.key)).toEqual([
      "experience:0",
      "languages:0",
      "residence:0",
      "work_status:0",
      "destinations:0",
      "destinations:1",
    ]);
    expect(item("experience:0").label).toBe("8");
    expect(item("residence:0")).toMatchObject({ group: "residence", code: "TR", city: "Istanbul" });
    expect(item("work_status:0")).toMatchObject({ group: "work_status", code: "TEMPORARY_PROTECTION" });
    // UNKNOWN states nothing about the person: no line.
    expect(declaredContextItems({ ...OWNER, workStatus: "UNKNOWN" }).some((i) => i.group === "work_status")).toBe(false);
  });

  it("a confirmed country to work in is ADDED to workers.preferred_countries through the work card writer", async () => {
    const t = tables();
    const { outcome, calls } = await apply(t, "destinations:0", "accepted");
    expect(outcome).toBe("written");
    expect(calls).toEqual(["card:-:LT,DE"]);
    expect(t.workers[0].preferred_countries).toEqual(["LT", "DE"]);
    expect(itemNeedsReview(item("destinations:0"), { decision: "accepted", correction: null }, snapshot(t), true)).toBe(false);
    // A rejected one writes nothing.
    const r = await apply(t, "destinations:1", "rejected");
    expect(r).toEqual({ outcome: "not_written_rejected", calls: [] });
  });

  it("a country already in the list is not written again; a full list is never overwritten", async () => {
    const t = tables();
    t.workers[0].preferred_countries = ["DE"];
    expect(await apply(t, "destinations:0", "accepted")).toEqual({ outcome: "already_in_profile", calls: [] });
    const full = tables();
    full.workers[0].preferred_countries = ["LT", "LV", "EE", "PL", "SE", "NO", "DK", "FI", "FR", "BE", "AT", "CH"];
    expect(await apply(full, "destinations:0", "accepted")).toEqual({ outcome: "not_written_profile_kept", calls: [] });
    // Kept by the profile: settled, not asked again.
    expect(itemNeedsReview(item("destinations:0"), { decision: "accepted", correction: null }, snapshot(full), true)).toBe(false);
  });

  it("a confirmed residence country fills an EMPTY workers.current_location_country; the city has no field", async () => {
    const t = noCountry();
    const { outcome, calls } = await apply(t, "residence:0", "accepted");
    expect(outcome).toBe("written");
    expect(calls).toEqual(["card:TR:-"]);
    expect(t.workers[0].current_location_country).toBe("TR");
  });

  it("a residence country the profile already holds is NEVER overwritten", async () => {
    const t = tables(); // the profile says LT
    const { outcome, calls } = await apply(t, "residence:0", "accepted");
    expect(outcome).toBe("not_written_profile_kept");
    expect(calls).toEqual([]);
    expect(t.workers[0].current_location_country).toBe("LT");
    // Neither waiting nor re-offered: the profile's own value stands.
    expect(itemNeedsReview(item("residence:0"), undefined, snapshot(t), true)).toBe(false);
    expect(itemNeedsReview(item("residence:0"), { decision: "accepted", correction: null }, snapshot(t), true)).toBe(false);
  });

  it("a corrected residence is read like the partner's field: its country is written", async () => {
    const t = noCountry();
    const { outcome, calls } = await apply(t, "residence:0", "corrected", { correction: "Vilnius, Lithuania" });
    expect(outcome).toBe("written");
    expect(calls).toEqual(["card:LT:-"]);
  });

  it("years of experience and work status are recorded only — nothing is written (decision 0025)", async () => {
    const t = tables();
    expect(await apply(t, "experience:0", "accepted")).toEqual({ outcome: "not_written_no_profile_field", calls: [] });
    expect(await apply(t, "experience:0", "corrected", { correction: "6" })).toEqual({
      outcome: "not_written_no_profile_field",
      calls: [],
    });
    expect(await apply(t, "work_status:0", "accepted")).toEqual({ outcome: "not_written_no_profile_field", calls: [] });
    // Undecided they wait; decided they are settled.
    expect(itemNeedsReview(item("experience:0"), undefined, snapshot(t))).toBe(true);
    expect(itemNeedsReview(item("experience:0"), { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
    expect(itemNeedsReview(item("work_status:0"), { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
  });

  it("experience_years is written by nothing on this path", () => {
    const APP = join(__dirname, "..", "..");
    for (const f of ["lib/invitations/referral-profile-apply.ts", "lib/invitations/actions.ts"]) {
      const code = readFileSync(join(APP, f), "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      expect(code, f).not.toMatch(/experience_years|experienceYears/);
    }
  });

  it("a real language the database does not admit yet is recorded, not written, and offered again later", async () => {
    expect(declaredLanguageCode("Turkish")).toBe("tr");
    expect(declaredLanguageCode("Türkçe")).toBe("tr");
    expect(declaredLanguageCode("Romanian")).toBe("ro");
    expect(declaredLanguageCode("No")).toBeNull();
    expect(declaredLanguageCode("Other")).toBeNull();
    const t = tables();
    const { outcome, calls } = await apply(t, "languages:0", "accepted", { languageLevel: "B1" });
    expect(outcome).toBe("not_written_needs_migration");
    expect(calls).toEqual([]);
    expect(itemNeedsReview(item("languages:0"), { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
  });

  it("the action writes residence and countries through the work card's one writer", () => {
    const APP = join(__dirname, "..", "..");
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    expect(actions).toMatch(/saveWorkCard: async \(card\) => \{\s*const r = await saveWorkerCardCore\(/);
    // A partial confirmation, checked against the row as read (owner, #3903).
    expect(actions).toMatch(/stampConfirmed: false,\s*expectedUpdatedAt: card\.expectedUpdatedAt,/);
    // A changed card is read again once, never forced.
    expect(actions).toMatch(/if \(outcome !== "not_written_profile_changed"\) return outcome;[\s\S]*?readProfileSnapshot\(supabase, profileId\)/);
    expect(actions).not.toMatch(/rpc\("save_worker_card"/);
  });
});

describe("owner decisions on #3903: the card, kept countries, concurrency, per-line result", () => {
  const OWNER = {
    v: 1,
    professions: [],
    sectors: [],
    skills: [],
    yearsClaimed: 8,
    languages: [],
    residenceCountry: "TR",
    destinations: ["DE"],
  };
  const item = (key: string) => findDeclaredItem(OWNER, key)!;

  it("until the card's partial save exists, residence and destinations are recorded and NOT written", async () => {
    expect(WORK_CARD_PARTIAL_STAMP_AVAILABLE).toBe(false);
    for (const key of ["destinations:0", "residence:0"]) {
      const t = tables();
      t.workers[0].current_location_country = null;
      const calls: string[] = [];
      const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), { item: item(key), decision: "accepted" });
      expect(outcome, key).toBe("not_written_needs_migration");
      expect(calls, key).toEqual([]);
      // Settled until then; offered again once the switch is on.
      expect(itemNeedsReview(item(key), { decision: "accepted", correction: null }, snapshot(t))).toBe(false);
      expect(itemNeedsReview(item(key), { decision: "accepted", correction: null }, snapshot(t), true)).toBe(true);
      expect(settledReviewResult(item(key), { decision: "accepted", correction: null }, snapshot(t))).toBe("pending");
    }
  });

  it("every stored country is kept exactly as stored, also one that no longer resolves", async () => {
    const t = tables();
    t.workers[0].preferred_countries = ["lt", "Atlantis"];
    const calls: string[] = [];
    const outcome = await applyReferralDecision(deps(t, calls), snapshot(t), {
      item: item("destinations:0"),
      decision: "accepted",
      workCardWritable: true,
    });
    expect(outcome).toBe("written");
    expect(t.workers[0].preferred_countries).toEqual(["lt", "Atlantis", "DE"]);
    // A stored lower-case code is the same country, not a new one.
    const held = tables();
    held.workers[0].preferred_countries = ["de"];
    const again = await applyReferralDecision(deps(held, []), snapshot(held), {
      item: item("destinations:0"),
      decision: "accepted",
      workCardWritable: true,
    });
    expect(again).toBe("already_in_profile");
  });

  it("a card changed since it was read is not written; the outcome says so", async () => {
    const t = tables();
    const snap = snapshot(t);
    t.workers[0].updated_at = "changed-elsewhere";
    const calls: string[] = [];
    const outcome = await applyReferralDecision(deps(t, calls), snap, {
      item: item("destinations:0"),
      decision: "accepted",
      workCardWritable: true,
    });
    expect(outcome).toBe("not_written_profile_changed");
    expect(t.workers[0].preferred_countries).toEqual(["LT"]);
    // Read again, the same decision is written.
    const fresh = await applyReferralDecision(deps(t, calls), snapshot(t), {
      item: item("destinations:0"),
      decision: "accepted",
      workCardWritable: true,
    });
    expect(fresh).toBe("written");
  });

  it("the core refuses a partial or checked save until the migration is applied, and maps the RPC's 40001", () => {
    const core = readFileSync(join(__dirname, "..", "worker", "work-card-core.ts"), "utf8");
    expect(core).toMatch(/if \(\(partial \|\| expected !== null\) && !WORK_CARD_PARTIAL_STAMP_AVAILABLE\) \{\s*return \{ ok: false, code: "needs_migration" \};/);
    expect(core).toMatch(/\.\.\.\(partial \? \{ p_stamp_confirmed: false \} : \{\}\)/);
    expect(core).toMatch(/if \(error\.code === WORK_CARD_CHANGED_CODE\) return \{ ok: false, code: "stale" \};/);
  });

  it("each confirmed line says what it did to the profile", () => {
    expect(reviewResultOfOutcome("written")).toBe("added");
    expect(reviewResultOfOutcome("already_in_profile")).toBe("already");
    expect(reviewResultOfOutcome("not_written_profile_kept")).toBe("kept");
    expect(reviewResultOfOutcome("not_written_needs_migration")).toBe("pending");
    expect(reviewResultOfOutcome("not_written_no_profile_field")).toBe("not_added");
    expect(reviewResultOfOutcome("failed")).toBeNull();
    const t = tables();
    expect(settledReviewResult(item("experience:0"), { decision: "accepted", correction: null }, snapshot(t))).toBe("not_added");
    expect(settledReviewResult(item("residence:0"), { decision: "accepted", correction: null }, snapshot(t), true)).toBe("kept");
    expect(settledReviewResult(item("destinations:0"), { decision: "accepted", correction: null, applied: true }, snapshot(t), true)).toBe("added");
    expect(settledReviewResult(item("destinations:0"), { decision: "rejected", correction: null }, snapshot(t), true)).toBeNull();
    const ui = readFileSync(join(__dirname, "..", "..", "components/app/referral-context-review.tsx"), "utf8");
    expect(ui).toContain('data-testid="referral-item-result"');
    expect(ui).toMatch(/r\.profile === "not_written_profile_changed"[\s\S]*?setFailed\("changed"\)/);
  });

  it("declared years stay a declared fact: never Living CV experience", () => {
    const APP = join(__dirname, "..", "..");
    for (const f of [
      "lib/journal/professional-experience.ts",
      "lib/journal/professional-experience-read.ts",
      "lib/journal/experience-figures.ts",
      "lib/cv-export/verified-cv.ts",
    ]) {
      expect(readFileSync(join(APP, f), "utf8"), f).not.toMatch(/yearsClaimed|declared_context|context_review/);
    }
    const en = JSON.parse(readFileSync(join(APP, "messages/en.json"), "utf8"));
    expect(en.network.referralReview.groups.experience).toMatch(/^Declared/);
  });
});
