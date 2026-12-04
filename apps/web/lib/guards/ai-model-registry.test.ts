import { describe, expect, it } from "vitest";

import {
  MODEL_REGISTRY,
  MODEL_REGISTRY_VERSION,
  isSelectable,
  modelsForProvider,
  registryEntryForModel,
  registryProviders,
} from "@/lib/ai/runtime/model-registry";
import { AI_MODEL_CANDIDATES } from "@/lib/ai/runtime/model-candidates";
import {
  MODEL_PRICING_USD_PER_MTOK,
  pricingForModel,
} from "@/lib/ai/runtime/model-pricing";
import {
  AI_EGRESS_GRANTS,
  egressPermitted,
} from "@/lib/ai/runtime/data-egress";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * MODEL REGISTRY (owner requirement 2026-08-19: global provider-neutrality).
 *
 * The runtime's routing POLICY was already provider-neutral — cost-class
 * ordering, a privacy veto ahead of cost, one-tier escalation. What blocked a
 * new provider was model KNOWLEDGE: ids lived in one literal, prices in
 * another that did not know about it, and provider identity in two separate
 * closed unions. Adding a sixth provider meant four hand edits and there was
 * nowhere to record capability, context, quality, latency, free-tier status,
 * where a price came from or when it took effect.
 *
 * These pins keep the registry the single source, and — since #1197 made
 * prices load-bearing for real spend — keep an unsourced price from ever
 * becoming an enforcement input.
 */
describe("the registry is the single source for model facts", () => {
  it("is versioned, so a stored routing decision stays re-readable", () => {
    expect(MODEL_REGISTRY_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("carries every field the owner requirement names", () => {
    for (const e of MODEL_REGISTRY) {
      const where = `${e.provider}/${e.model}`;
      expect(typeof e.provider, where).toBe("string");
      expect(typeof e.model, where).toBe("string");
      expect(Array.isArray(e.capabilities), where).toBe(true);
      expect(Array.isArray(e.dataRestrictions), where).toBe(true);
      expect(typeof e.freeTier, where).toBe("boolean");
      expect(typeof e.enabled, where).toBe("boolean");
      // Nullable-but-present: measured or sourced facts, never invented.
      for (const k of [
        "qualityScore",
        "inputUsdPerMTok",
        "outputUsdPerMTok",
        "contextTokens",
        "maxOutputTokens",
        "latencyP50Ms",
        "effectiveFrom",
        "pricingSource",
      ] as const) {
        expect(e, `${where}.${k}`).toHaveProperty(k);
      }
    }
  });

  it("has no duplicate model ids — one home per model", () => {
    const ids = MODEL_REGISTRY.map((e) => e.model);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has at most one model per (provider, alias)", () => {
    const seen = new Set<string>();
    for (const e of MODEL_REGISTRY) {
      if (!e.alias) continue;
      const key = `${e.provider}:${e.alias}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });
});

describe("an unsourced price can never authorise spend", () => {
  it("enabled requires BOTH prices, a source and an effective date", () => {
    for (const e of MODEL_REGISTRY) {
      if (!e.enabled) continue;
      const where = `${e.provider}/${e.model}`;
      expect(e.inputUsdPerMTok, where).not.toBeNull();
      expect(e.outputUsdPerMTok, where).not.toBeNull();
      expect(e.pricingSource, where).not.toBeNull();
      expect(e.effectiveFrom, where).not.toBeNull();
      expect(isSelectable(e), where).toBe(true);
    }
  });

  it("effectiveFrom is a real ISO date where present", () => {
    for (const e of MODEL_REGISTRY) {
      if (e.effectiveFrom === null) continue;
      expect(e.effectiveFrom, e.model).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("a quality score, where present, comes from a 0..1 measurement", () => {
    for (const e of MODEL_REGISTRY) {
      if (e.qualityScore === null) continue;
      expect(e.qualityScore, e.model).toBeGreaterThanOrEqual(0);
      expect(e.qualityScore, e.model).toBeLessThanOrEqual(1);
    }
  });

  it("an unpriced model is ABSENT from the derived price table", () => {
    for (const e of MODEL_REGISTRY) {
      if (e.inputUsdPerMTok !== null) continue;
      expect(pricingForModel(e.model), e.model).toBeNull();
    }
  });

  it("ONLY a fully selectable model exports a price", () => {
    // The hole this closes: filtering the price table on "has two numbers"
    // alone meant a half-finished entry — prices typed in during staged
    // enablement, `enabled` still false or `pricingSource` still empty —
    // would publish its price. A published price is exactly what stops
    // `cost_unpriced` from firing, so an incomplete edit could authorise paid
    // API use. Selectability is one predicate; it must not be half-applied.
    for (const e of MODEL_REGISTRY) {
      if (isSelectable(e)) continue;
      expect(pricingForModel(e.model), `${e.provider}/${e.model}`).toBeNull();
    }
  });

  it("prices with no source never reach the table, even priced and disabled", () => {
    // Direct simulation of the staged-enablement mistake.
    const halfFinished = {
      provider: "example",
      transport: "openai-compatible" as const,
      model: "example-model-1",
      alias: "sonnet" as const,
      capabilities: [],
      qualityScore: null,
      inputUsdPerMTok: 3,
      outputUsdPerMTok: 15,
      freeTier: false,
      contextTokens: null,
      maxOutputTokens: null,
      latencyP50Ms: null,
      dataRestrictions: [],
      effectiveFrom: null,
      pricingSource: null,
      enabled: true,
    };
    expect(isSelectable(halfFinished)).toBe(false);
  });
});

describe("a verified price is not permission to run", () => {
  // Gemini's prices were read first-hand from the vendor's pricing page on
  // 2026-08-24 and recorded in the registry. That closed ONE of the reasons the
  // provider could not run, and these pins exist so it is not mistaken for
  // having closed the others. The remaining blocker is a DATA-TRANSFER
  // decision (`data-egress.ts`, grant table empty by owner decision), which no
  // pricing edit is entitled to touch.
  const gemini = MODEL_REGISTRY.filter((e) => e.provider === "gemini");

  it("every gemini model carries a first-hand source and a date", () => {
    expect(gemini.length).toBeGreaterThan(0);
    for (const e of gemini) {
      expect(e.inputUsdPerMTok, e.model).not.toBeNull();
      expect(e.outputUsdPerMTok, e.model).not.toBeNull();
      expect(e.pricingSource, e.model).toContain("ai.google.dev");
      // The 2.5-series rows keep their original date; the replacement lite
      // model is dated the day its price was read.
      expect(["2026-08-24", "2026-08-28"], e.model).toContain(e.effectiveFrom);
    }
  });

  it("EXACTLY ONE gemini model is enabled — the cheapest, and no other", () => {
    // #1265 priced all three and enabled none, because pricing is not
    // permission and the remaining blocker was a data-transfer decision.
    // 2026-08-24: that decision is answered for ONE task classed PUBLIC, which
    // needs no egress grant. That model serves the `haiku` alias and therefore
    // the `low_cost` tier the task prefers.
    //
    // 2026-08-28: the id CHANGED, and the reason is the point. The first real
    // production call returned 404 NOT_FOUND — `gemini-2.5-flash-lite` "is no
    // longer available to new users. Please update your code to use
    // models/gemini-3.5-flash-lite". The vendor named its own replacement, so
    // the enabled entry follows it. What is pinned here is unchanged: exactly
    // ONE, and it is the cheapest.
    //
    // `flash` and `pro` stay disabled and this pins that they do. The public
    // task cannot escalate (`escalationConditions: []`), so they would be
    // unreachable models wearing a live enablement flag — and the next, more
    // sensitive task to want them would find the enablement already done and
    // looking reviewed.
    const enabled = gemini.filter((e) => e.enabled).map((e) => e.model);
    expect(enabled).toEqual(["gemini-3.5-flash-lite"]);

    for (const e of gemini) {
      const shouldRun = e.model === "gemini-3.5-flash-lite";
      expect(isSelectable(e), e.model).toBe(shouldRun);
      if (shouldRun) {
        expect(pricingForModel(e.model), e.model).not.toBeNull();
      } else {
        expect(pricingForModel(e.model), e.model).toBeNull();
      }
    }
  });

  it("enabling it did NOT open the egress gate", () => {
    // The load-bearing separation, asserted where someone flipping the next
    // `enabled` flag will read it: a selectable model is still refused every
    // payload above PUBLIC, because selectability and permission are different
    // decisions owned by different files.
    // 2026-09-05: the ONE grant that exists is TASK-SCOPED to the conversation
    // intent proposer; for every other task (and for a call that names none)
    // Gemini is exactly as refused as it was with an empty table.
    // 2026-09-17 (RED-2): a second task-scoped row, `translate_message`.
    // Both rows name a task, so a call that names none is still refused.
    // 2026-11-22 (owner decision): a third row, Cloudflare, the intent task only.
    // 2026-12-04 (owner decision): a fourth row, Cloudflare, the country requirements reading only.
    expect(AI_EGRESS_GRANTS).toHaveLength(4);
    expect(AI_EGRESS_GRANTS[0].tasks).toEqual(["propose_conversation_intent"]);
    expect(AI_EGRESS_GRANTS[1].tasks).toEqual(["translate_message"]);
    expect(AI_EGRESS_GRANTS[2]).toMatchObject({ provider: "cloudflare", tasks: ["propose_conversation_intent"] });
    expect(AI_EGRESS_GRANTS[3]).toMatchObject({ provider: "cloudflare", tasks: ["derive_workforce_requirements"], maxSensitivity: "LOW_RISK_PROJECT_DATA" });
    const geminiProfile = { id: "gemini", locality: "cloud" as const, costClass: "paid" };
    expect(egressPermitted(geminiProfile, "PUBLIC").permitted).toBe(true);
    expect(egressPermitted(geminiProfile, "LOW_RISK_PROJECT_DATA").permitted).toBe(false);
    expect(egressPermitted(geminiProfile, "PERSONAL").permitted).toBe(false);
    expect(egressPermitted(geminiProfile, "SENSITIVE_FREE_TEXT").permitted).toBe(false);
  });

  it("the recorded price is the metered rate, never the free allowance", () => {
    // A €0 here would be the one error a ceiling cannot absorb: the key can be
    // moved onto billing by an owner action that changes nothing in this repo,
    // and the ceiling would then be judged against a price that had quietly
    // stopped being true.
    for (const e of gemini) {
      expect(e.inputUsdPerMTok, e.model).toBeGreaterThan(0);
      expect(e.outputUsdPerMTok, e.model).toBeGreaterThan(0);
    }
  });

  it("gemini-2.5-pro is priced at its LONG-prompt tier", () => {
    // The vendor charges $1.25/$10.00 up to a 200k-token prompt and
    // $2.50/$15.00 above it. One price per model means it must be the higher
    // one, or every long prompt is judged against a ceiling it cannot exceed.
    const pro = registryEntryForModel("gemini-2.5-pro");
    expect(pro).not.toBeNull();
    expect(pro?.inputUsdPerMTok).toBe(2.5);
    expect(pro?.outputUsdPerMTok).toBe(15);
  });

  it("the free-tier training term is recorded as CURRENT, not historical", () => {
    for (const e of gemini) {
      expect(e.freeTier, e.model).toBe(true);
      expect(e.dataRestrictions.join(" "), e.model).toContain("2026-08-24");
    }
  });
});

describe("the derived tables did not change any shipped value", () => {
  it("model ids are byte-identical to the pre-registry literals", () => {
    expect(AI_MODEL_CANDIDATES.anthropic).toEqual({
      fable: "claude-fable-5",
      opus: "claude-opus-4-8",
      sonnet: "claude-sonnet-4-6",
      haiku: "claude-haiku-4-5",
    });
    expect(AI_MODEL_CANDIDATES.openai).toEqual({
      opus: "gpt-5",
      sonnet: "gpt-5-mini",
      haiku: "gpt-5-nano",
    });
    // `haiku` is the ONE id in this file that is no longer the pre-registry
    // literal, and it is deliberate: Google retired `gemini-2.5-flash-lite`
    // for new keys and named `gemini-3.5-flash-lite` as its replacement (see
    // the enablement test above). The other two are untouched — a retired id
    // nobody can reach cannot be verified by reaching it, and guessing a
    // replacement for a DISABLED model would put an unverified value into the
    // one table whose job is to hold verified ones.
    expect(AI_MODEL_CANDIDATES.gemini).toEqual({
      opus: "gemini-2.5-pro",
      sonnet: "gemini-2.5-flash",
      haiku: "gemini-3.5-flash-lite",
    });
    expect(AI_MODEL_CANDIDATES.xai).toEqual({
      opus: "grok-4",
      sonnet: "grok-3",
      haiku: "grok-3-mini",
    });
  });

  it("prices are byte-identical to the pre-registry table", () => {
    expect(MODEL_PRICING_USD_PER_MTOK.haiku).toEqual({
      inputUsdPerMTok: 1,
      outputUsdPerMTok: 5,
    });
    expect(MODEL_PRICING_USD_PER_MTOK.sonnet).toEqual({
      inputUsdPerMTok: 3,
      outputUsdPerMTok: 15,
    });
    expect(MODEL_PRICING_USD_PER_MTOK.opus).toEqual({
      inputUsdPerMTok: 5,
      outputUsdPerMTok: 25,
    });
    expect(MODEL_PRICING_USD_PER_MTOK["claude-opus-4-8"]).toEqual(
      MODEL_PRICING_USD_PER_MTOK.opus,
    );
  });

  it("an alias key never resolves to a non-default provider's price", () => {
    // `modelIdForAlias` defaults to anthropic, so the alias keys must too.
    for (const alias of ["haiku", "sonnet", "opus"] as const) {
      const viaAlias = MODEL_PRICING_USD_PER_MTOK[alias];
      const anthropicModel = modelsForProvider("anthropic")[alias];
      expect(viaAlias).toEqual(MODEL_PRICING_USD_PER_MTOK[anthropicModel]);
    }
  });
});

describe("the registry projection is open to any provider", () => {
  it("EVERY registry provider appears in the candidates projection", () => {
    // Regression: the projection hand-listed the original four providers, so a
    // newly registered fifth (Qwen) was registered but invisible downstream.
    for (const p of registryProviders()) {
      expect(Object.keys(AI_MODEL_CANDIDATES), p).toContain(p);
    }
    expect(Object.keys(AI_MODEL_CANDIDATES)).toContain("qwen");
  });
});

describe("a new provider is registry data — dispatch is a separate migration", () => {
  it("providers are derived from the registry, not a hand-kept union", () => {
    const providers = registryProviders();
    expect(providers).toContain("anthropic");
    expect(providers).toContain("openai");
    // The registry surface is open: a provider absent from every original
    // closed union is present here without a type edit.
    expect(providers).toContain("qwen");
  });

  it("keeps stating what still needs work outside the registry", () => {
    // Scope pin. The first pass overclaimed ("a new provider is data, not a
    // type change") while the dispatch surface was still closed. Dispatch is
    // open now, but a new provider still needs a profile, an observation and —
    // if metered — owner-reviewed prices. The note must survive so the next
    // reader inherits the real remaining work rather than a fresh overclaim.
    const src = readFileSync(
      join(__dirname, "..", "ai", "runtime", "model-candidates.ts"),
      "utf8",
    );
    expect(src).toContain("AI_PROVIDER_PROFILES");
    expect(src).toContain("owner-reviewed prices");
    expect(src).toContain("overclaimed");
  });

  it("Qwen is registered as a real candidate", () => {
    const qwen = MODEL_REGISTRY.filter((e) => e.provider === "qwen");
    expect(qwen.length).toBeGreaterThanOrEqual(3);
    // Bound to the same tier ladder as every other provider — that is what
    // makes it selectable by the existing router rather than a special case.
    expect(qwen.map((e) => e.alias).sort()).toEqual(["haiku", "opus", "sonnet"]);
  });

  it("Qwen is NOT selectable — its prices are unverified, not invented", () => {
    // The primary source is unreachable from this environment, so no figure
    // was written. Registered, disabled, and honest about why.
    for (const e of MODEL_REGISTRY.filter((x) => x.provider === "qwen")) {
      expect(e.enabled, e.model).toBe(false);
      expect(e.inputUsdPerMTok, e.model).toBeNull();
      expect(e.pricingSource, e.model).toBeNull();
      expect(isSelectable(e), e.model).toBe(false);
    }
  });

  it("every provider with a working adapter is registered", () => {
    // If an adapter can dispatch to it, the registry must know about it —
    // otherwise cost control has a blind spot.
    for (const p of ["anthropic", "openai", "gemini", "xai"]) {
      expect(registryProviders(), p).toContain(p);
    }
  });

  it("lookup by concrete model id works for a registered model", () => {
    expect(registryEntryForModel("claude-opus-4-8")?.provider).toBe("anthropic");
    expect(registryEntryForModel("qwen-max")?.provider).toBe("qwen");
    expect(registryEntryForModel("no-such-model")).toBeNull();
  });
});
