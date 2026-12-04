/**
 * The sensitivity facts the Gemini activation gate rests on.
 *
 * `docs/human-gates/gemini-provider-activation-gate.md` tells the owner that a
 * grant capped at `LOW_RISK_PROJECT_DATA` unlocks a first real provider run,
 * because the person-describing call sites all carry `PERSONAL` data. A gate
 * document is only as good as the facts under it, and those facts live in two
 * tables that a later edit could move without anyone re-reading the gate.
 *
 * HISTORY OF THIS FILE'S OWN HONESTY. It was written when the product had two
 * `runAiAgent` call sites and said so. By 2026-08-30 the product had SIX call
 * sites across FIVE agent keys — three carrying a person, one carrying a
 * business's own project data, one PUBLIC — and this guard still certified the
 * original two. A guard whose wired list is maintained by hand rots exactly
 * like a comment, so the list is now DERIVED: the scan below collects every
 * `runAiAgent("<key>"` literal in product code, and the map of pinned
 * classifications must cover precisely that set. A new wired surface is a red
 * test until someone classifies it here, on the record.
 *
 * What stays pinned by hand is the CLASSIFICATION — the thing the gate quotes
 * and the thing a quiet edit could walk past an egress ceiling. If this goes
 * red, the gate document is out of date. Re-read it before shipping the change
 * that made it red — particularly if the change moved a task DOWN a class,
 * which is the one edit that would quietly send a person's data to a provider
 * whose grant was issued on the strength of this file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

import {
  AGENT_TASK_TYPES,
  TASK_POLICIES,
  taskTypeForAgent,
} from "@/lib/ai/runtime/task-routing";
import {
  TASK_SENSITIVITY,
  carriesPersonalData,
  sensitivityForTask,
  type AiDataSensitivity,
} from "@/lib/ai/runtime/data-sensitivity";
import { AI_EGRESS_GRANTS, MAX_GRANTABLE_FOR_FREE_TIER } from "@/lib/ai/runtime/data-egress";
import type { AiAgentKey } from "@/lib/ai/registry/types";
import { vacancyTranslationInputSchema } from "@/lib/ai/registry/agents/vacancy-translation";
import { countryReadinessInputSchema } from "@/lib/ai/registry/agents/country-readiness";

/**
 * Every agent key the product invokes today, with the sensitivity class this
 * repo asserts for it. Call sites (all through `runAiAgent`):
 *
 *   worker_profile        lib/profile/cv-ai-structuring-actions.ts
 *                         lib/staffing/worker-intake-actions.ts
 *   work_journal          lib/journal/journal-ai-suggestions-actions.ts
 *   matching_explanation  lib/staffing/match-preview-actions.ts
 *   company_need          lib/staffing/company-need-actions.ts
 *   market_explanation    lib/market/market-explanation-actions.ts
 *   country_readiness     lib/country-readiness/readiness-reading-actions.ts
 */
const WIRED_AGENT_SENSITIVITY = {
  worker_profile: "PERSONAL",
  work_journal: "PERSONAL",
  matching_explanation: "PERSONAL",
  // An employer's own future work — scope, headcount, timeframe. No person.
  company_need: "LOW_RISK_PROJECT_DATA",
  // Wired 2026-10-25 (owner decision, registry row 10.11): the plain-language
  // reading of the sourced country matrix
  // (lib/country-readiness/readiness-reading-actions.ts). The payload is
  // matrix rows only — no person — but it KEEPS the LOW_RISK class its task
  // always had: moving it to PUBLIC would let it leave for an ungranted
  // external provider, which is an egress widening and an owner act.
  country_readiness: "LOW_RISK_PROJECT_DATA",
  // Aggregate counts of published job ads — the ONE PUBLIC surface.
  market_explanation: "PUBLIC",
  // ONE typed chat sentence the deterministic router could not read —
  // unbounded human text. The only surface with an egress grant (owner
  // approval 2026-09-05), scoped to its task; see llm-proposal.test.ts.
  conversation_intent: "SENSITIVE_FREE_TEXT",
  // A work message another person wrote — unbounded human text, private to
  // the conversation's participants. Wired 2026-09-17 for the viewer-language
  // read; leaves the platform ONLY under an owner egress grant for
  // `translate_message` (none recorded yet), so today the runtime refuses and
  // the original is shown.
  translation_copy: "SENSITIVE_FREE_TEXT",
  // A published job advertisement rendered in the reader's locale (wired
  // 2026-09-22, lib/vacancy-store/vacancy-translation-read.ts). Proposed as
  // PUBLIC and OVERRULED by the owner in review — "public source content does
  // not automatically authorize unrestricted third-party AI transmission" —
  // so it is unbounded third-party prose, grant-gated like every other
  // free-text task. No grant names it today; the runtime refuses and the
  // reader shows the publisher's own words.
  vacancy_translation: "SENSITIVE_FREE_TEXT",
} as const satisfies Partial<Record<AiAgentKey, AiDataSensitivity>>;

// ── The wired list is derived from source, not maintained by hand ──────────

const APP_ROOT = join(__dirname, "..", "..");

function walk(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, acc);
    else if (/\.tsx?$/.test(abs)) acc.push(abs);
  }
  return acc;
}
const rel = (abs: string) => abs.slice(APP_ROOT.length + 1).replace(/\\/g, "/");
const isTest = (r: string) => /\.test\.tsx?$/.test(r) || r.startsWith("lib/guards/");

/** Agent-key string literals passed to `runAiAgent(` in one source. The `\s*`
 *  matters: two call sites put the key on its own line. `runAiAgentCore` does
 *  not match (the `\(` must follow immediately). */
function wiredKeysIn(src: string): string[] {
  return [...src.matchAll(/\brunAiAgent(?:<[^>]*>)?\(\s*"([a-z_]+)"/g)].map(
    (m) => m[1],
  );
}

function collectWiredKeys(): string[] {
  const keys = new Set<string>();
  for (const dir of ["lib", "app", "components"]) {
    for (const abs of walk(join(APP_ROOT, dir))) {
      const r = rel(abs);
      if (isTest(r)) continue;
      for (const k of wiredKeysIn(readFileSync(abs, "utf8"))) keys.add(k);
    }
  }
  return [...keys].sort();
}

describe("the wired set and its classification stay in lockstep", () => {
  it("the pinned map covers exactly the agent keys product code invokes", () => {
    expect(collectWiredKeys()).toEqual(Object.keys(WIRED_AGENT_SENSITIVITY).sort());
  });

  it.each(Object.entries(WIRED_AGENT_SENSITIVITY))(
    "%s carries %s",
    (agent, expected) => {
      const sensitivity = sensitivityForTask(taskTypeForAgent(agent as AiAgentKey));
      expect(sensitivity).toBe(expected);
    },
  );

  it("six wired surfaces carry unbounded or personal text; five stay refused, the granted ones only for their own tasks", () => {
    // This is the sentence the gate makes to the owner, expressed as a check:
    // the surfaces that read a person are refused by a free-tier ceiling —
    // and by any ungranted provider — by exactly the rule that refused them
    // before the PUBLIC task arrived.
    const personal = Object.entries(WIRED_AGENT_SENSITIVITY)
      .filter(([, s]) => carriesPersonalData(s))
      .map(([agent]) => agent)
      .sort();
    // translation_copy joined on 2026-09-17 (a work message another person
    // wrote) — refused by every provider until an owner grant names its task.
    // vacancy_translation joined on 2026-09-22 by OWNER DECISION, after being
    // proposed as PUBLIC: an advertisement's body is unbounded prose this
    // platform did not author, and a public source is not an authorization.
    expect(personal).toEqual([
      "conversation_intent",
      "matching_explanation",
      "translation_copy",
      "vacancy_translation",
      "work_journal",
      "worker_profile",
    ]);
    for (const agent of personal) {
      const sensitivity = sensitivityForTask(taskTypeForAgent(agent as AiAgentKey));
      expect(sensitivity).not.toBe(MAX_GRANTABLE_FOR_FREE_TIER);
      expect(sensitivity).not.toBe("PUBLIC");
    }
  });

  it("the wired-key detector is real (a guard that cannot fail is not a guard)", () => {
    expect(
      wiredKeysIn('await runAiAgent("worker_profile", input, { locale });'),
    ).toEqual(["worker_profile"]);
    // key on its own line — the market-explanation / match-preview shape
    expect(wiredKeysIn('runAiAgent(\n      "market_explanation",\n')).toEqual([
      "market_explanation",
    ]);
    expect(wiredKeysIn('runAiAgent<Foo>("company_need", x, o)')).toEqual([
      "company_need",
    ]);
    // the pure core entrypoint is NOT a wiring site
    expect(wiredKeysIn('runAiAgentCore("worker_profile", entry)')).toEqual([]);
  });
});

describe("the classes the gate names have not moved", () => {
  it("exactly two task types sit at LOW_RISK_PROJECT_DATA among LLM tasks", () => {
    // `detect_capacity_gap` / `detect_skill_gap` are also LOW_RISK but are
    // computed deterministically and never reach a provider, so the gate
    // counts the two that could.
    const grantable = Object.entries(TASK_SENSITIVITY)
      .filter(([task, s]) => s === "LOW_RISK_PROJECT_DATA" && !task.startsWith("detect_"))
      .map(([task]) => task)
      .sort();
    expect(grantable).toEqual([
      "derive_workforce_requirements",
      "structure_future_work",
    ]);
  });

  it("the PUBLIC set is an allowlist of one, and the gate document says so", () => {
    // SUPERSEDES "no task is PUBLIC — the reason a grant is needed at all".
    //
    // That was true for the whole life of this file until 2026-08-24 and was
    // the load-bearing fact under the Gemini gate: with no PUBLIC task, an
    // ungranted external provider could receive nothing, so a grant row was
    // the only unblock. `explain_market_demand` changes the conclusion without
    // changing the rule — it is PUBLIC, so it needs no grant, and every other
    // task stays exactly as refused as it was.
    //
    // Kept as an ALLOWLIST rather than a count: the risk this guard exists to
    // catch is a SECOND task being quietly relabelled, and a count would go
    // green on a swap.
    const publicTasks = Object.entries(TASK_SENSITIVITY)
      .filter(([, s]) => s === "PUBLIC")
      .map(([task]) => task)
      .sort();
    // `translate_vacancy` was proposed for this set on 2026-09-22 and the
    // owner refused it: a public SOURCE is not an authorization to transmit.
    // The set is still one.
    expect(publicTasks).toEqual(["explain_market_demand"]);
  });

  it("the vacancy-translation task is grant-gated and admits ONLY the ad text and the two locales", () => {
    // The gate first: no grant names this task, so an external provider may
    // receive PUBLIC only and this task is not PUBLIC.
    expect(sensitivityForTask("translate_vacancy")).toBe("SENSITIVE_FREE_TEXT");
    expect(
      AI_EGRESS_GRANTS.some((g) => (g.tasks ?? []).includes("translate_vacancy")),
      "no owner grant may name translate_vacancy without an owner decision recorded in data-egress.ts",
    ).toBe(false);
    const policy = TASK_POLICIES.translate_vacancy;
    expect([...policy.allowedFields].sort()).toEqual(
      ["source_locale", "target_locale", "vacancy_description", "vacancy_title"].sort(),
    );
    // Everything that would tie the text to a party is stated as prohibited,
    // not merely absent.
    for (const must of [
      "employer_name",
      "employer_external_org_id",
      "application_url",
      "worker_profile",
      "profile_id",
      "worker_id",
      "match_result",
      "exact_coordinates",
    ]) {
      expect(policy.prohibitedFields, must).toContain(must);
    }
    // No escalation and a low ceiling: a board cannot silently run up a bill.
    expect(policy.escalationConditions).toEqual([]);
    expect(policy.preferredTier).toBe("low_cost");
    expect(policy.fallbackTier).toBe("low_cost");
    expect(policy.maxEstimatedCostUsd).toBeLessThanOrEqual(0.03);
    // The input schema is strict: a caller cannot widen the payload.
    const widened = vacancyTranslationInputSchema.safeParse({
      sourceLocale: "sv",
      targetLocale: "lt",
      items: [{ id: "v0", title: "Svetsare", employerName: "X AB" }],
    });
    expect(widened.success).toBe(false);
  });

  it("the PUBLIC task's own policy admits nothing that describes a person", () => {
    // The classification is derived from the fields a policy admits, so this
    // is where the claim is actually checkable. Field NAMES only — no payload
    // is constructed here, and none needs to be.
    const policy = TASK_POLICIES.explain_market_demand;
    const personShaped = [
      "cv",
      "bio",
      "name",
      "email",
      "phone",
      "address",
      "profile",
      "journal",
      "document",
      "employer_name",
      "description",
      "title",
      "url",
      "coordinates",
    ];
    for (const field of policy.allowedFields) {
      for (const marker of personShaped) {
        expect(
          field.includes(marker),
          `explain_market_demand admits "${field}", which looks like "${marker}"`,
        ).toBe(false);
      }
    }
    // And the prohibitions are stated rather than merely implied by absence.
    for (const must of ["full_cv", "journal_entry_text", "employer_name"]) {
      expect(policy.prohibitedFields, must).toContain(must);
    }
  });

  it("the agent keys for those two tasks have the mapping the gate quotes", () => {
    expect(AGENT_TASK_TYPES.company_need).toBe("structure_future_work");
    expect(AGENT_TASK_TYPES.country_readiness).toBe(
      "derive_workforce_requirements",
    );
    // document_assistant also mapped here until it was RETIRED on 2026-10-25
    // (owner decision, registry row 10.11): its whole output is
    // lib/conversation/documents-gap.ts. It must not come back unmapped-but-
    // registered or mapped-but-unregistered.
    expect(Object.keys(AGENT_TASK_TYPES)).not.toContain("document_assistant");
  });

  it("the country reading admits matrix rows only — no person, no free text", () => {
    // The input schema is strict, so these are refused before any provider.
    const base = {
      country: "NL",
      scope: "worker_posted",
      sourceRecords: [
        {
          ref: "a1_certificate",
          level: "required",
          risk: "high",
          grade: "official",
          source: "Your Europe",
          statement: "An A1 document.",
        },
      ],
    };
    expect(countryReadinessInputSchema.safeParse(base).success).toBe(true);
    for (const widened of [
      { ...base, workerDocumentStatus: ["passport: ready"] },
      { ...base, role: "electrician from Vilnius" },
      { ...base, profileId: "p-1" },
      { ...base, sourceRecords: [{ ...base.sourceRecords[0], workerName: "X" }] },
    ]) {
      expect(countryReadinessInputSchema.safeParse(widened).success).toBe(false);
    }
    // Owner decision 2026-12-04: ONE grant names its task — Cloudflare, up to
    // LOW_RISK_PROJECT_DATA — premised on this payload being non-personal
    // matrix rows. Everything the grant opens is pinned in
    // ai-data-egress.test.ts; here the premise is pinned.
    const rows = AI_EGRESS_GRANTS.filter((g) =>
      (g.tasks ?? []).includes("derive_workforce_requirements"),
    );
    expect(rows.map((g) => [g.provider, g.maxSensitivity])).toEqual([
      ["cloudflare", "LOW_RISK_PROJECT_DATA"],
    ]);
  });

  it("the country reading grant cannot widen sideways: country_readiness is the ONLY agent on its task", () => {
    // The egress gate scopes a grant by TASK, and the runtime derives the task
    // from the agent key. So the grant covers exactly the agents mapped to
    // `derive_workforce_requirements`. A second agent mapped here (project
    // scope, a person's documents, ...) would inherit the Cloudflare grant
    // without an owner decision — the owner refused that ("Neleidžiu šio
    // leidimo automatiškai išplėsti kitoms AI užduotims"). Map it to its own
    // task, or bring a new owner decision and scope the grant narrower.
    const agents = (Object.keys(AGENT_TASK_TYPES) as AiAgentKey[]).filter(
      (a) => AGENT_TASK_TYPES[a] === "derive_workforce_requirements",
    );
    expect(agents).toEqual(["country_readiness"]);
    // And that agent has exactly ONE call site in all product code, labelled
    // as the matrix: a second `runAiAgent("country_readiness"` anywhere (with
    // another payload) would ride the same grant.
    const callSites: string[] = [];
    // A product file that names the task itself may only be a runtime
    // definition (lib/ai/runtime) or the planning zone's routing AUDIT, which
    // resolves a route and sends nothing.
    const namesTask: string[] = [];
    for (const dir of ["lib", "app", "components"]) {
      for (const abs of walk(join(APP_ROOT, dir))) {
        const r = rel(abs);
        if (isTest(r)) continue;
        const text = readFileSync(abs, "utf8");
        for (const k of wiredKeysIn(text)) if (k === "country_readiness") callSites.push(r);
        if (!r.startsWith("lib/ai/runtime/") && /"derive_workforce_requirements"/.test(text)) {
          namesTask.push(r);
        }
      }
    }
    expect(callSites).toEqual(["lib/country-readiness/readiness-reading-actions.ts"]);
    expect(namesTask).toEqual(["lib/workforce/planning-zone-view.ts"]);
    const planning = readFileSync(join(APP_ROOT, "lib/workforce/planning-zone-view.ts"), "utf8");
    expect(wiredKeysIn(planning)).toEqual([]);
    expect(
      [...planning.matchAll(/"derive_workforce_requirements"/g)].length,
    ).toBe([...planning.matchAll(/resolveTaskRoute\("derive_workforce_requirements"/g)].length);
    const src = readFileSync(
      join(APP_ROOT, "lib/country-readiness/readiness-reading-actions.ts"),
      "utf8",
    );
    expect(src).toMatch(/runAiAgent\(\s*"country_readiness"/);
    expect(src).toMatch(/inputSource:\s*"country_readiness_matrix"/);
    expect(src).not.toMatch(/profileId:/);
  });
});
