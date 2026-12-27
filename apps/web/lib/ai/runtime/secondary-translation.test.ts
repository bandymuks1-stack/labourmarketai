/**
 * Multi-provider translation — the secondary walk (owner order 2026-10-01).
 *
 * `translate_message` tries the dedicated machine-translation engines in order
 * BEFORE the LLM chain; one engine's 429/timeout/outage must advance to the
 * next and never break the thread; an engine the data-egress gate refuses is
 * never called; the original text is the final answer (the caller degrades, it
 * never receives a thrown error). The fallback hook is the injected
 * `secondaries` list — a controlled test seam, never an env flag.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { dispatchAiCompletion, SECONDARY_TRANSLATION_PROVIDERS, type SecondaryTranslationProvider } from "./run-core";
import { resolveAiRuntimeConfig } from "./config-core";
import { resolveTaskRoute } from "./task-routing";
import type { AiCompletionProvider, AiCompletionRequest, AiCompletionResult } from "./types";
import { libretranslateCompletionProvider } from "./providers/libretranslate";
import { cloudflareCompletionProvider } from "./providers/cloudflare";
import { MT_PIECE_MAX, splitForTranslation } from "./providers/mt-envelope";
import { taskEgressPossible } from "./egress-precheck";
import { isEgressRefusal, runAiAgentCore } from "../run-agent";
import { vacancyTranslationEntry } from "../registry/agents/vacancy-translation";
import { getPromptEntry } from "../registry/registry";
import { buildUsageCostEventRow } from "@/lib/usage/usage-cost-store";
import { ProviderCooldown } from "./provider-cooldown";
import type { AiProviderState } from "./provider-chain";

const cfg = resolveAiRuntimeConfig({
  mode: "live",
  provider: "local",
  apiKey: undefined,
  model: undefined,
  timeoutMs: "2000",
  maxRetries: undefined,
  maxOutputTokens: undefined,
  dailyRunBudget: undefined,
  localBaseUrl: "http://127.0.0.1:9/v1",
  localModel: "none",
});

const request = (over: Partial<AiCompletionRequest> = {}): AiCompletionRequest => ({
  agentKey: "translation_copy",
  promptVersion: "v1",
  system: "translate",
  input: { canonicalMessage: "Labas rytas", locale: "en" },
  locale: "en",
  preferredProvider: "deepl",
  sourceLanguage: "lt",
  ...over,
});

const ctx = (secondaries: readonly SecondaryTranslationProvider[]) => ({
  decision: resolveTaskRoute("translate_message", { attempt: 1 }),
  states: [{ id: "local", health: "ready" as const }],
  secondaries,
});

const stub = (
  id: string,
  result: AiCompletionResult,
  profile: SecondaryTranslationProvider["profile"] = () => ({ id, locality: "local", costClass: "free_local" }),
) => {
  const complete = vi.fn(async () => result);
  const adapter = { kind: id, complete } as unknown as AiCompletionProvider;
  return { secondary: { id, adapter, profile, tasks: ["translate_message"], model: `${id}-m`, configured: () => true, serves: () => true } satisfies SecondaryTranslationProvider, complete };
};

const ok = (provider: string): AiCompletionResult => ({
  status: "ok",
  provider: provider as "deepl",
  model: `${provider}-m`,
  raw: { data: { localized_copy: "Good morning" } },
});
const fail429: AiCompletionResult = { status: "error", code: "provider_error", message: "http 429 quota" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("secondary walk order and fallback", () => {
  it("the shipped order is self-hosted first, then the free allocation, then the paid specialist", () => {
    // 2026-10-25 (owner: free suitable options first; DeepL is the specialist,
    // used only when allowed and when nothing free could serve).
    expect(SECONDARY_TRANSLATION_PROVIDERS.map((s) => s.id)).toEqual(["libretranslate", "cloudflare", "deepl"]);
  });

  it("a 429 on the first engine advances to the next; the second one answers", async () => {
    const a = stub("a", fail429);
    const b = stub("b", ok("b"));
    const r = await dispatchAiCompletion(request(), cfg, ctx([a.secondary, b.secondary]));
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.provider).toBe("b");
    expect(a.complete).toHaveBeenCalledTimes(1);
    expect(b.complete).toHaveBeenCalledTimes(1);
  });

  it("an engine that throws never breaks the walk", async () => {
    const boom = { id: "boom", adapter: { kind: "boom", complete: async () => { throw new Error("x"); } } as unknown as AiCompletionProvider, tasks: ["translate_message"] as const, model: "boom-m", configured: () => true, serves: () => true, profile: () => ({ id: "boom", locality: "local" as const, costClass: "free_local" }) };
    const b = stub("b", ok("b"));
    const r = await dispatchAiCompletion(request(), cfg, ctx([boom, b.secondary]));
    expect(r.status === "ok" && r.provider).toBe("b");
  });

  it("every engine failing falls through to the chain and the caller still gets a plain result, never a throw", async () => {
    const a = stub("a", fail429);
    const b = stub("b", { status: "disabled", reason: "mode_disabled" });
    const r = await dispatchAiCompletion(request(), cfg, ctx([a.secondary, b.secondary]));
    expect(a.complete).toHaveBeenCalledTimes(1);
    expect(b.complete).toHaveBeenCalledTimes(1);
    // The chain (unreachable local here) answered with a typed non-ok result:
    // the read side then shows the ORIGINAL.
    expect(r.status).not.toBe("ok");
  });

  it("an external free-tier engine is refused by the egress gate and never called", async () => {
    const cloud = stub("cloud", ok("cloud"), () => ({ id: "cloud", locality: "cloud", costClass: "free_tier" }));
    const r = await dispatchAiCompletion(request(), cfg, ctx([cloud.secondary]));
    expect(cloud.complete).not.toHaveBeenCalled();
    expect(r.status === "ok" && r.provider).not.toBe("cloud");
  });

  it("a task with no dedicated-engine preference skips the walk", async () => {
    const a = stub("a", ok("a"));
    await dispatchAiCompletion(request({ preferredProvider: undefined }), cfg, ctx([a.secondary]));
    expect(a.complete).not.toHaveBeenCalled();
  });
});

describe("LibreTranslate adapter", () => {
  it("is inert until enabled and configured", async () => {
    expect((await libretranslateCompletionProvider.complete(request(), cfg)).status).toBe("disabled");
    vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
    expect((await libretranslateCompletionProvider.complete(request(), cfg)).status).toBe("disabled");
  });

  it("translates, wrapping the text in the honest envelope", async () => {
    vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
    vi.stubEnv("LIBRETRANSLATE_URL", "http://translate.internal:5000/");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ translatedText: "Good morning" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await libretranslateCompletionProvider.complete(request(), cfg);
    expect(r.status).toBe("ok");
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent).toMatchObject({ q: "Labas rytas", source: "lt", target: "en", format: "text" });
    if (r.status === "ok") {
      const raw = r.raw as { data: { localized_copy: string; plain_language_version: unknown } };
      expect(raw.data.localized_copy).toBe("Good morning");
      expect(raw.data.plain_language_version).toBeNull();
    }
  });

  it("declines a language it does not serve instead of sending the text", async () => {
    vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
    vi.stubEnv("LIBRETRANSLATE_URL", "http://translate.internal:5000");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await libretranslateCompletionProvider.complete(request({ sourceLanguage: "ka" }), cfg);
    expect(r).toMatchObject({ status: "error", code: "unsupported" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is `local` for the egress gate only when declared self-hosted", async () => {
    const { libretranslateEgressProfile } = await import("./providers/libretranslate");
    expect(libretranslateEgressProfile().locality).toBe("cloud");
    vi.stubEnv("AI_LIBRETRANSLATE_SELF_HOSTED", "true");
    expect(libretranslateEgressProfile().locality).toBe("local");
  });
});

describe("Cloudflare adapter", () => {
  it("is inert until enabled and keyed; needs the source language", async () => {
    expect((await cloudflareCompletionProvider.complete(request(), cfg)).status).toBe("disabled");
    vi.stubEnv("AI_CLOUDFLARE_ENABLED", "true");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "tok");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await cloudflareCompletionProvider.complete(request({ sourceLanguage: undefined }), cfg);
    expect(r).toMatchObject({ status: "error", code: "unsupported" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("translates with the free m2m100 model", async () => {
    vi.stubEnv("AI_CLOUDFLARE_ENABLED", "true");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "tok");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, result: { translated_text: "Good morning" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await cloudflareCompletionProvider.complete(request(), cfg);
    expect(r.status === "ok" && r.model).toBe("@cf/meta/m2m100-1.2b");
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent).toEqual({ text: "Labas rytas", source_lang: "lt", target_lang: "en" });
  });
});

/**
 * Rows 5.5 and 8.3 (owner order 2026-12-23): a self-hosted LibreTranslate is a
 * route of its own. The checks below run the SHIPPED engine list with
 * Cloudflare as the ready chain provider: it holds no grant for either
 * translation task, so before this change nothing was ever asked.
 */
const cloudflareCfg = resolveAiRuntimeConfig({
  mode: "live",
  provider: "cloudflare",
  apiKey: "tok",
  model: undefined,
  timeoutMs: undefined,
  maxRetries: undefined,
  maxOutputTokens: undefined,
  dailyRunBudget: undefined,
});
const cloudflareReady = [{ id: "cloudflare", health: "ready" as const }];
const shippedCtx = (task: "translate_message" | "translate_vacancy" = "translate_message") => ({
  decision: resolveTaskRoute(task, { attempt: 1, provider: "cloudflare" }),
  states: cloudflareReady,
});
const selfHosted = () => {
  vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
  vi.stubEnv("AI_LIBRETRANSLATE_SELF_HOSTED", "true");
  vi.stubEnv("LIBRETRANSLATE_URL", "http://translate.internal:5000");
};
/** An engine that upper-cases, and drops any contact token it is handed. */
const engineFetch = () => {
  const sent: { q: string; source: string; target: string }[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as (typeof sent)[number];
    sent.push(body);
    return new Response(
      JSON.stringify({ translatedText: body.q.replace(/\[\[\d+\]\]/g, "").toUpperCase() }),
      { status: 200 },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, sent };
};
const possible = (task: Parameters<typeof taskEgressPossible>[0]) =>
  taskEgressPossible(task, cloudflareReady, undefined, SECONDARY_TRANSLATION_PROVIDERS);

describe("only a self-hosted LibreTranslate is configured", () => {
  it("the availability check counts it, for the two translation tasks and no other", () => {
    expect(possible("translate_message")).toBe(false);
    selfHosted();
    expect(possible("translate_message")).toBe(true);
    expect(possible("translate_vacancy")).toBe(true);
    expect(possible("explain_match")).toBe(false);
    // Not passed (the runtime is not live) = not counted.
    expect(taskEgressPossible("translate_message", cloudflareReady)).toBe(false);
  });

  it("the chain path asks it although no chain provider may take the message", async () => {
    selfHosted();
    const { sent } = engineFetch();
    const r = await dispatchAiCompletion(request(), cloudflareCfg, shippedCtx());
    expect(r).toMatchObject({ status: "ok", provider: "libretranslate" });
    expect(sent.map((b) => b.q)).toEqual(["Labas rytas"]);
  });

  it("its outage is reported as its own failure, never as a privacy refusal", async () => {
    selfHosted();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    const r = await dispatchAiCompletion(request(), cloudflareCfg, shippedCtx());
    expect(r).toMatchObject({ status: "error", code: "provider_error", provider: "libretranslate" });
    expect(isEgressRefusal(r)).toBe(false);
  });

  it("a blocked route runs nothing", async () => {
    selfHosted();
    const { fetchMock } = engineFetch();
    const base = shippedCtx();
    const r = await dispatchAiCompletion(request(), cloudflareCfg, {
      ...base,
      decision: { ...base.decision, blocked: "cost_ceiling" },
    });
    expect(r.status).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("an external engine without a grant stays refused", () => {
  it.each(["translate_message", "translate_vacancy"] as const)("%s", async (task) => {
    vi.stubEnv("AI_LIBRETRANSLATE_ENABLED", "true");
    vi.stubEnv("LIBRETRANSLATE_URL", "https://translate.example.com"); // not declared self-hosted
    vi.stubEnv("AI_CLOUDFLARE_ENABLED", "true");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "tok");
    vi.stubEnv("AI_DEEPL_ENABLED", "true");
    vi.stubEnv("DEEPL_API_KEY", "key");
    vi.stubEnv("AI_PAID_PROVIDERS_ALLOWED", "true");
    const { fetchMock } = engineFetch();
    expect(possible(task)).toBe(false);
    const agentKey = task === "translate_message" ? "translation_copy" : "vacancy_translation";
    const r = await dispatchAiCompletion(request({ agentKey }), cloudflareCfg, shippedCtx(task));
    expect(isEgressRefusal(r)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("LibreTranslate renders one advertisement", () => {
  const run = (title: string, description?: string) =>
    runAiAgentCore(
      vacancyTranslationEntry,
      { sourceLocale: "sv", targetLocale: "lt", items: [{ id: "v0", title, ...(description ? { description } : {}) }] },
      cloudflareCfg,
      { locale: "lt", language: "sv", maxOutputTokens: 6000, providerStates: cloudflareReady },
    );
  const itemsOf = (out: Awaited<ReturnType<typeof run>>) =>
    out.status === "suggestion"
      ? (out.value as { data: { items: { id: string; title: string; description: string | null }[] } }).data.items
      : null;

  it("a 12,000-character body: in pieces, whole, with every contact token and line break kept", async () => {
    selfHosted();
    const { sent } = engineFetch();
    const line = "Vi söker en svetsare till vår verkstad i Malmö, lön 35 000 SEK per månad. ";
    const head = "Ring [[0]] eller skriv till [[1]].\n\n- Start 2027-02-01\n";
    const body = (head + line.repeat(200)).slice(0, 12_000).trimEnd();
    const items = itemsOf(await run("Svetsare", body));
    expect(items).toEqual([{ id: "v0", title: "SVETSARE", description: body.toUpperCase() }]);
    expect(sent.length).toBeGreaterThan(5);
    for (const { q, source, target } of sent) {
      expect(q.length).toBeLessThanOrEqual(MT_PIECE_MAX);
      expect(q).not.toContain("[[");
      expect([source, target]).toEqual(["sv", "lt"]);
    }
  });

  it("a title alone comes back with a null description", async () => {
    selfHosted();
    engineFetch();
    expect(itemsOf(await run("Svetsare"))).toEqual([{ id: "v0", title: "SVETSARE", description: null }]);
  });

  it("one failed piece fails the advertisement: never half a rendering", async () => {
    selfHosted();
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () =>
      ++calls < 3
        ? new Response(JSON.stringify({ translatedText: "x" }), { status: 200 })
        : new Response("down", { status: 500 }),
    ));
    const out = await run("Svetsare", "Vi söker en svetsare. ".repeat(300).trim());
    expect(out).toMatchObject({ status: "needs_review", reason: "provider_error" });
    expect(out.routing?.providerAdapter).toBe("libretranslate");
  });

  it("the pieces joined are the text, and no cut falls inside a number", () => {
    const text = "lön 35 000 kr ".repeat(300);
    const pieces = splitForTranslation(text, 100);
    expect(pieces.join("")).toBe(text);
    for (const p of pieces) expect(p.trim()).not.toMatch(/^000|35$/);
    const unbroken = "å".repeat(250) + "😀".repeat(100);
    expect(splitForTranslation(unbroken, 101).join("")).toBe(unbroken);
  });
});

/** The whole agent run a chat message makes, with the shipped engine list. */
const live = (provider: string) =>
  resolveAiRuntimeConfig({
    mode: "live", provider, apiKey: "key", model: undefined, timeoutMs: undefined, maxRetries: undefined,
    maxOutputTokens: undefined, dailyRunBudget: undefined, localBaseUrl: "http://127.0.0.1:9/v1", localModel: "llama",
  });
const runMessage = (
  over: { provider?: string; source?: string; target?: string; states?: readonly AiProviderState[]; cooldown?: ProviderCooldown } = {},
) =>
  runAiAgentCore(
    getPromptEntry("translation_copy"),
    { canonicalMessage: "Labas rytas", locale: over.target ?? "en", context: "work message" },
    live(over.provider ?? "cloudflare"),
    {
      locale: "en",
      language: over.source ?? "lt",
      maxOutputTokens: 600,
      providerStates: over.states ?? [{ id: over.provider ?? "cloudflare", health: "ready" }],
      providerCooldown: over.cooldown,
    },
  );
const timeoutError = () => Object.assign(new Error("The operation timed out"), { name: "TimeoutError" });
const hangingFetch = () => {
  const fetchMock = vi.fn(async () => { throw timeoutError(); });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("a failed run names and prices only the provider that was asked", () => {
  it.each(["cloudflare", "mistral", "anthropic"])("LibreTranslate 503 with %s configured: no cost, no chain model", async (provider) => {
    selfHosted();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    vi.stubEnv("AI_PAID_PROVIDERS_ALLOWED", "true");
    const out = await runMessage({ provider });
    expect(out).toMatchObject({ status: "needs_review", reason: "provider_error" });
    expect(out.routing).toMatchObject({
      providerAdapter: "libretranslate", modelId: "libretranslate-argos", estimatedCostUsd: null, actualCostUsd: null,
    });
    const row = buildUsageCostEventRow(out.routing!);
    expect(row).toMatchObject({ provider: "libretranslate", resource: "libretranslate-argos", status: "error", cost: {} });
  });

  it("a chain provider that fails is recorded with its own model, not the first provider's", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
    vi.stubEnv("AI_LOCAL_ENABLED", "true");
    const out = await runMessage({
      provider: "cloudflare",
      states: [{ id: "cloudflare", health: "ready" }, { id: "local", health: "ready" }],
    });
    expect(out.routing).toMatchObject({ providerAdapter: "local", estimatedCostUsd: 0, modelId: "llama" });
  });

  it("a run cut off by its time limit names the provider that was being asked", async () => {
    vi.useFakeTimers();
    try {
      const pending = runAiAgentCore(
        getPromptEntry("translation_copy"),
        { canonicalMessage: "Labas rytas", locale: "en", context: "work message" },
        live("anthropic"),
        {
          locale: "en", language: "lt", providerStates: [{ id: "local", health: "ready" }],
          dispatchOverride: (_req, _cfg, chain) => {
            chain!.onAsk!({ provider: "local", model: "llama" });
            return new Promise(() => undefined);
          },
        },
      );
      await vi.runAllTimersAsync();
      expect((await pending).routing).toMatchObject({ providerAdapter: "local", modelId: "llama", estimatedCostUsd: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a privacy refusal carries no estimate and no model either", async () => {
    const out = await runMessage();
    expect(out.routing).toMatchObject({ blocked: "egress_refused", estimatedCostUsd: null, modelId: null, providerAdapter: "none" });
  });
});

describe("a language the engine does not have", () => {
  it.each([["lt", "ka"], ["ka", "en"]])("%s into %s: the check says no, and a run would not call it a privacy refusal", async (source, target) => {
    selfHosted();
    const { fetchMock } = engineFetch();
    const check = (languages: { source: string; target: string }) =>
      taskEgressPossible("translate_message", cloudflareReady, undefined, SECONDARY_TRANSLATION_PROVIDERS, languages);
    expect(check({ source: "lt", target: "en" })).toBe(true);
    expect(check({ source, target })).toBe(false);
    const out = await runMessage({ source, target });
    expect(out).toMatchObject({ status: "needs_review", reason: "unsupported" });
    expect(out.status === "needs_review" && out.detail).toContain("language not served");
    expect(out.routing).toMatchObject({ blocked: null, estimatedCostUsd: null, modelId: null, providerAdapter: "none" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Norwegian is served under either code", () => {
    selfHosted();
    for (const source of ["no", "nb"]) {
      expect(taskEgressPossible("translate_vacancy", cloudflareReady, undefined, SECONDARY_TRANSLATION_PROVIDERS, { source, target: "lt" })).toBe(true);
    }
  });
});

describe("an engine that times out", () => {
  it("is asked once in a run, not twice", async () => {
    selfHosted();
    const fetchMock = hangingFetch();
    const out = await runMessage();
    expect(out).toMatchObject({ status: "needs_review", reason: "timeout" });
    expect(out.routing).toMatchObject({ providerAdapter: "libretranslate", modelId: "libretranslate-argos", fallbackReason: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the retry after a slow chain provider does not ask the engine again", async () => {
    selfHosted();
    vi.stubEnv("AI_LOCAL_ENABLED", "true");
    const slow = stub("a", { status: "error", code: "timeout", message: "timed out" });
    const seen: number[] = [];
    const out = await runAiAgentCore(
      getPromptEntry("translation_copy"),
      { canonicalMessage: "Labas rytas", locale: "en", context: "work message" },
      live("local"),
      {
        locale: "en", language: "lt", providerStates: [{ id: "local", health: "ready" }],
        dispatchOverride: async (req, c, chain) => {
          await dispatchAiCompletion(req, c, { ...chain!, secondaries: chain!.secondaries ?? [slow.secondary] });
          seen.push(slow.complete.mock.calls.length);
          return { status: "error", code: "timeout", message: "timed out", provider: "local", model: "llama" };
        },
      },
    );
    expect(seen).toEqual([1, 1]);
    expect(out.routing?.fallbackReason).toBe("latency_timeout");
  });

  it("rests: the next message does not wait for it, and is no run of anybody's", async () => {
    selfHosted();
    const fetchMock = hangingFetch();
    const cooldown = new ProviderCooldown();
    // Four messages of one page wait together: one timeout, thirty seconds.
    await Promise.all([1, 2, 3, 4].map(() => runMessage({ cooldown })));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const rest = cooldown.activeFor("engine:libretranslate:translate_message", Date.now());
    expect(rest!.until - Date.now()).toBeLessThanOrEqual(30_000);
    const out = await runMessage({ cooldown });
    expect(out).toMatchObject({ status: "needs_review", reason: "timeout" });
    expect(out.routing).toMatchObject({ blocked: null, modelId: null, estimatedCostUsd: null });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    // Advertisements are counted apart, and the chain's own entry is untouched.
    expect(cooldown.activeFor("engine:libretranslate:translate_vacancy", Date.now())).toBeNull();
    expect(cooldown.activeFor("libretranslate", Date.now())).toBeNull();
  });

  it("is asked again after the rest, and an answer ends it", async () => {
    selfHosted();
    const cooldown = new ProviderCooldown();
    cooldown.noteFailure("engine:libretranslate:translate_message", "TIMEOUT", undefined, Date.now() - 31_000);
    engineFetch();
    expect((await runMessage({ cooldown })).status).toBe("suggestion");
    cooldown.noteFailure("engine:libretranslate:translate_message", "TIMEOUT", undefined, Date.now());
    expect(cooldown.activeFor("engine:libretranslate:translate_message", Date.now() + 29_000)).not.toBeNull();
    expect(cooldown.activeFor("engine:libretranslate:translate_message", Date.now() + 31_000)).toBeNull();
  });

  it("two slow engines together stay inside the run's time, so the failure keeps its name", async () => {
    const given: number[] = [];
    const slow = (id: string) => {
      const s = stub(id, { status: "error", code: "timeout", message: "timed out" });
      s.complete.mockImplementation((async (_r: AiCompletionRequest, c: { timeoutMs: number }) => {
        given.push(c.timeoutMs);
        await new Promise((r) => setTimeout(r, 30));
        return { status: "error", code: "timeout", message: "timed out" };
      }) as never);
      return s.secondary;
    };
    await dispatchAiCompletion(request(), { ...cloudflareCfg, timeoutMs: 1000 }, { ...shippedCtx(), secondaries: [slow("a"), slow("b")] });
    expect(given[0]).toBeLessThanOrEqual(900);
    expect(given[1]).toBeLessThanOrEqual(given[0] - 25);
  });
});
