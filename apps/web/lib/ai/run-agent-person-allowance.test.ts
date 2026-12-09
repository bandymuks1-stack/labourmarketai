/**
 * OI-197: the per-person AI allowance in the runner core. A live meter that
 * says no refuses a VENDOR run before dispatch, named as a block so its cost
 * row lands as `rejected`; an absent meter (dark today) changes nothing.
 */
import { describe, expect, it } from "vitest";
import { resolveAiRuntimeConfig } from "./runtime/config-core";
import { runAiAgentCore } from "./run-agent";
import { matchingExplanationEntry } from "./registry/agents/matching-explanation";

const MOCK = resolveAiRuntimeConfig({
  mode: "mock", provider: undefined, apiKey: undefined, model: undefined,
  timeoutMs: undefined, maxRetries: undefined, maxOutputTokens: undefined,
  dailyRunBudget: 10,
});

const input = { workerSkills: ["tiling"], companyNeed: "Two tilers for a renovation in Vilnius." };

describe("runner core — per-person AI allowance (OI-197)", () => {
  it("allowed: false refuses before dispatch as budget_exceeded / person_monthly_allowance", async () => {
    const out = await runAiAgentCore(matchingExplanationEntry, input, MOCK, {
      locale: "en",
      personAiAllowance: { allowed: false },
    });
    expect(out.status).toBe("needs_review");
    if (out.status !== "needs_review") return;
    expect(out.reason).toBe("budget_exceeded");
    expect(out.routing?.blocked).toBe("person_monthly_allowance");
  });

  it("allowed: true and absent are the same run as before", async () => {
    const a = await runAiAgentCore(matchingExplanationEntry, input, MOCK, { locale: "en", personAiAllowance: { allowed: true } });
    const b = await runAiAgentCore(matchingExplanationEntry, input, MOCK, { locale: "en" });
    expect(a.status).toBe(b.status);
    expect(a.routing?.blocked ?? null).not.toBe("person_monthly_allowance");
  });
});
