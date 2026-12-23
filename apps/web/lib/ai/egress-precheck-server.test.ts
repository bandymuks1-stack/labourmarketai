import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config/request-host", () => ({ readRequestHost: async () => null }));

/**
 * The server boundary the chat and the job page ask before they offer a
 * translation (rows 5.5 and 8.3). `lib/env` is read at import, so every case
 * loads the module fresh under its own settings.
 */
async function servable(settings: Record<string, string>) {
  vi.resetModules();
  const off = ["AI_LOCAL_ENABLED", "AI_CLOUDFLARE_ENABLED", "AI_DEEPL_ENABLED", "AI_GEMINI_ENABLED"];
  for (const name of off) vi.stubEnv(name, "false");
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  const { aiTaskServableNow } = await import("./egress-precheck-server");
  return [await aiTaskServableNow("translate_message"), await aiTaskServableNow("translate_vacancy")];
}

const LIVE = {
  AI_PROVIDER_MODE: "live",
  AI_PROVIDER: "cloudflare",
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_API_TOKEN: "tok",
};
const ENGINE = {
  AI_LIBRETRANSLATE_ENABLED: "true",
  AI_LIBRETRANSLATE_SELF_HOSTED: "true",
  LIBRETRANSLATE_URL: "http://translate.internal:5000",
};

afterEach(() => vi.unstubAllEnvs());

describe("aiTaskServableNow and the self-hosted translation engine", () => {
  it("yes for both translation tasks once the engine is set up and the runtime is live", async () => {
    expect(await servable({ ...LIVE, ...ENGINE })).toEqual([true, true]);
  });

  it("no without the engine, and no for an engine nobody declared self-hosted", async () => {
    expect(await servable(LIVE)).toEqual([false, false]);
    expect(await servable({ ...LIVE, ...ENGINE, AI_LIBRETRANSLATE_SELF_HOSTED: "false" })).toEqual([false, false]);
  });

  it("no for a language the engine does not have, and while it rests after a timeout", async () => {
    await servable({ ...LIVE, ...ENGINE });
    const { aiTaskServableNow } = await import("./egress-precheck-server");
    const { sharedProviderCooldown } = await import("./runtime/provider-cooldown");
    expect(await aiTaskServableNow("translate_message", { source: "LT", target: "en" })).toBe(true);
    expect(await aiTaskServableNow("translate_message", { source: null, target: "en" })).toBe(true);
    expect(await aiTaskServableNow("translate_message", { source: "lt", target: "ka" })).toBe(false);
    expect(await aiTaskServableNow("translate_vacancy", { source: "fi", target: "lt" })).toBe(false);

    sharedProviderCooldown.noteFailure("engine:libretranslate:translate_message", "TIMEOUT", undefined, Date.now());
    expect(await aiTaskServableNow("translate_message")).toBe(false);
    expect(await aiTaskServableNow("translate_message", undefined, { evenIfResting: true })).toBe(true);
    expect(await aiTaskServableNow("translate_vacancy")).toBe(true);
  });

  it("no while the runtime is off: the dispatcher would never reach the engine", async () => {
    expect(await servable({ ...LIVE, ...ENGINE, AI_PROVIDER_MODE: "disabled" })).toEqual([false, false]);
  });
});
