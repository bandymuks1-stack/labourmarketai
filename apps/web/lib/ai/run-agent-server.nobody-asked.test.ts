import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A live run that ended without asking any provider is written down as a route
 * and never as money: no cost row, so it cannot move the monthly cap or an
 * organization's daily cap. A run whose engine WAS asked and failed keeps its
 * row, with no cost and the engine's own model.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config/request-host", () => ({ readRequestHost: vi.fn(async () => null) }));
vi.mock("@/lib/telemetry/analytics-attribution", () => ({
  resolveAnalyticsAttribution: vi.fn(async () => ({ organizationId: null })),
}));
vi.mock("./runtime/config", async () => {
  const core = await import("./runtime/config-core");
  return {
    getAiRuntimeConfig: () =>
      core.resolveAiRuntimeConfig({
        mode: "live", provider: "cloudflare", apiKey: "tok", model: undefined, timeoutMs: undefined,
        maxRetries: undefined, maxOutputTokens: undefined, dailyRunBudget: 10,
      }),
    getAiProviderStates: () => [{ id: "cloudflare", health: "ready" }],
  };
});
vi.mock("./runtime/audit-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./runtime/audit-store")>()),
  persistAiRunAudit: vi.fn(async () => true),
  countAiRunsTodayBestEffort: vi.fn(async () => 0),
}));
vi.mock("@/lib/usage/usage-cost-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/usage-cost-store")>()),
  persistUsageCostEvent: vi.fn(async () => true),
}));

import { runAiAgent } from "./run-agent-server";
import { persistAiRunAudit } from "./runtime/audit-store";
import { buildUsageCostEventRow, persistUsageCostEvent } from "@/lib/usage/usage-cost-store";

const translate = (language: string) =>
  runAiAgent(
    "translation_copy",
    { canonicalMessage: "text", locale: "en", context: "work message" },
    { locale: "en", language },
  );

describe("the cost ledger holds only providers that were asked", () => {
  beforeEach(() => {
    vi.mocked(persistAiRunAudit).mockClear();
    vi.mocked(persistUsageCostEvent).mockClear();
    vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
    vi.stubEnv("AI_LIBRETRANSLATE_SELF_HOSTED", "true");
    vi.stubEnv("LIBRETRANSLATE_URL", "http://translate.internal:5000");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("a language no engine has: a route row, no cost row", async () => {
    await translate("ka");
    expect(vi.mocked(persistAiRunAudit).mock.calls[0]![1]).toMatchObject({ disposition: "vendorless_route" });
    expect(persistUsageCostEvent).not.toHaveBeenCalled();
  });

  it("an engine that was asked and failed: its row, without a cost", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    await translate("lt");
    expect(vi.mocked(persistAiRunAudit).mock.calls[0]![1]).toMatchObject({ disposition: "vendor_run" });
    const row = buildUsageCostEventRow(vi.mocked(persistUsageCostEvent).mock.calls[0]![0]);
    expect(row).toMatchObject({ provider: "libretranslate", resource: "libretranslate-argos", cost: {} });
  });
});
