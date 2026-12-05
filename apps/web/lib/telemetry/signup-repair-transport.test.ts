import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { signupRepairFirstTouchPayload } from "./attribution";
import {
  SIGNUP_REPAIR_ENDPOINT,
  askSignupRepairOverHttp,
  isRegistrationRoute,
  submitOnboardingWithSignupConsent,
} from "./signup-repair-marker";

/**
 * Codex round 15 (head b864ddbe8):
 *   P2 the later-visit repair must never compete with the registration's own
 *      form action: never mounted on onboarding / auth pages, and sent over a
 *      plain fetch to a route handler, not a Server Action;
 *   P2 the onboarding submit validates its first-touch record like the repair
 *      (template, capture time) before the form field is built;
 *   P3 neither payload sends `utm_term`.
 */

const WEB = resolve(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

const repairMock = vi.hoisted(() => ({ calls: [] as unknown[][] }));
const authMock = vi.hoisted(() => ({ user: { id: "u-1" } as { id: string } | null, calls: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => {
        authMock.calls += 1;
        return { data: { user: authMock.user }, error: null };
      },
    },
  }),
}));
vi.mock("@/lib/telemetry/signup-completed-actions", () => ({
  repairSignupCompleted: async (...args: unknown[]) => {
    repairMock.calls.push(args);
    return { result: "done", account: "a".repeat(24) };
  },
}));

describe("the repair is never mounted or run on a registration / onboarding / auth page", () => {
  it("isRegistrationRoute: onboarding, auth, invite and oauth paths, with or without a locale", () => {
    for (const p of [
      "/onboarding",
      "/lt/onboarding",
      "/en/onboarding?step=2",
      "/lt/auth/signup",
      "/auth/callback",
      "/de/invite/Zx81kQ_tok3n",
      "/lt/oauth/consent",
    ]) {
      expect(isRegistrationRoute(p), p).toBe(true);
    }
    for (const p of ["/lt/dashboard", "/dashboard/profile", "/en/dashboard/start", "/", "", null, undefined]) {
      expect(isRegistrationRoute(p), String(p)).toBe(false);
    }
  });

  it("every signed-in product layout turns the repair on (Codex P2, round 23), not only the dashboard", () => {
    // The signed-in trees are the middleware's REQUIRES_AUTH list; each one
    // that is not a registration route mounts the repair in its layout.
    const middleware = read("middleware.ts");
    const list = middleware.match(/const REQUIRES_AUTH = \[([^\]]*)\]/)?.[1] ?? "";
    const trees = [...list.matchAll(/"\/([a-z-]+)"/g)].map((m) => m[1]!);
    expect(trees).toEqual(expect.arrayContaining(["dashboard", "cv", "onboarding"]));
    const product = trees.filter((t) => !isRegistrationRoute(`/${t}`));
    expect(product).toEqual(expect.arrayContaining(["dashboard", "cv"]));
    for (const tree of product) {
      expect(read("app", "[locale]", tree, "layout.tsx"), `${tree}/layout.tsx`).toContain("<SessionTelemetry signupRepair />");
    }
  });

  it("the onboarding page and auth pages never turn the repair on", () => {
    const onboarding = read("app", "[locale]", "onboarding", "page.tsx");
    expect(onboarding).toContain("<SessionTelemetry />");
    expect(onboarding).not.toMatch(/<SessionTelemetry[^>]*signupRepair/);
    for (const rel of [
      ["app", "[locale]", "auth", "signup", "page.tsx"],
      ["components", "app", "onboarding-wizard.tsx"],
      ["components", "app", "signup-form.tsx"],
      ["components", "app", "login-form.tsx"],
    ]) {
      expect(read(...rel), rel.join("/")).not.toMatch(/signupRepair|askSignupRepairOverHttp|repairSignupCompleted/);
    }
  });

  it("SessionTelemetry runs the repair only with the prop, never on a registration path, never as a Server Action", () => {
    const beacon = read("components", "app", "session-telemetry.tsx");
    expect(beacon).toContain("export function SessionTelemetry({ signupRepair = false }");
    expect(beacon).toContain("if (signupRepair) runSignupRepair();");
    expect(beacon).toContain('if (typeof window === "undefined" || !signupRepair) return;');
    const run = beacon.slice(beacon.indexOf("function runSignupRepair(): void {"));
    expect(run.indexOf("if (isRegistrationRoute(window.location.pathname)) return;")).toBeGreaterThan(0);
    expect(run.indexOf("if (isRegistrationRoute(window.location.pathname)) return;")).toBeLessThan(
      run.indexOf("repairSignupForThisDevice()"),
    );
    expect(beacon).not.toMatch(/signup-completed-actions|repairSignupCompleted\(/);
    expect(beacon).toContain("askSignupRepairOverHttp(");
  });

  it("the repair module is not a Server Action; the route handler is its only door", () => {
    const repair = read("lib", "telemetry", "signup-completed-actions.ts");
    expect(repair).not.toMatch(/^\s*["']use server["']/m);
    const route = read("app", "api", "telemetry", "signup-repair", "route.ts");
    expect(route).not.toMatch(/["']use server["']/);
    expect(route.indexOf("isSameOriginRequest(request)")).toBeLessThan(route.indexOf("repairSignupCompleted("));
    expect(route.indexOf("rateLimit(")).toBeLessThan(route.indexOf("repairSignupCompleted("));
  });
});

describe("askSignupRepairOverHttp: a plain fetch with a closed answer", () => {
  it("POSTs JSON to the route handler and passes the answer through", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ result: "done", account: "b".repeat(24) }), { status: 200 }));
    const answer = await askSignupRepairOverHttp(
      { consent: "granted", firstTouch: { utm_campaign: "w1" }, capturedAt: "2026-12-01T10:00:00.000Z" },
      fetchImpl as unknown as typeof fetch,
    );
    expect(answer).toEqual({ result: "done", account: "b".repeat(24) });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(SIGNUP_REPAIR_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({
      consent: "granted",
      firstTouch: { utm_campaign: "w1" },
      capturedAt: "2026-12-01T10:00:00.000Z",
    });
  });
  it("retry_later (inside the grace after onboarding) passes through with its account", async () => {
    const later = vi.fn(async () => new Response(JSON.stringify({ result: "retry_later", account: "c".repeat(24) }), { status: 200 }));
    await expect(askSignupRepairOverHttp({ consent: "granted", firstTouch: null, capturedAt: null }, later as unknown as typeof fetch)).resolves.toEqual({
      result: "retry_later",
      account: "c".repeat(24),
    });
  });
  it("a refused or odd answer is retry with no account (never a settled marker)", async () => {
    const refused = vi.fn(async () => new Response("{}", { status: 429 }));
    await expect(askSignupRepairOverHttp({ consent: "granted", firstTouch: null, capturedAt: null }, refused as unknown as typeof fetch)).resolves.toEqual({
      result: "retry",
      account: null,
    });
    const odd = vi.fn(async () => new Response(JSON.stringify({ result: "yes", account: 7 }), { status: 200 }));
    await expect(askSignupRepairOverHttp({ consent: "granted", firstTouch: null, capturedAt: null }, odd as unknown as typeof fetch)).resolves.toEqual({
      result: "retry",
      account: null,
    });
  });
});

describe("the route handler", () => {
  const post = (body: string, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
    new Request("http://localhost/api/telemetry/signup-repair", { method: "POST", body, headers });

  it("same-origin JSON reaches the repair with the three fields only", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    const res = await POST(post(JSON.stringify({ consent: "granted", firstTouch: { utm_campaign: "w1" }, capturedAt: "x", extra: 1 })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "done", account: "a".repeat(24) });
    expect(repairMock.calls.map((c) => c.slice(0, 3))).toEqual([["granted", { utm_campaign: "w1" }, "x"]]);
    // The route's own authenticated session is handed on: the auth server
    // is asked once per request.
    expect((repairMock.calls[0]![3] as { user: { id: string } }).user.id).toBe("u-1");
  });
  it("a cross-site, oversized or malformed request never reaches the repair", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    expect((await POST(post("{}", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await POST(post("x".repeat(5000)))).status).toBe(413);
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post("[1]"))).status).toBe(400);
    expect(repairMock.calls).toHaveLength(0);
  });

  /** A body whose reads are counted: proves what the route never touched. */
  const countedStream = (chunks: Uint8Array[]) => {
    const seen = { pulls: 0 };
    let i = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        seen.pulls += 1;
        if (i < chunks.length) controller.enqueue(chunks[i++]!);
        else controller.close();
      },
    }, { highWaterMark: 0 });
    return { stream, seen };
  };
  const streamed = (stream: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/telemetry/signup-repair", {
      method: "POST",
      body: stream,
      headers: { "sec-fetch-site": "same-origin", ...headers },
      duplex: "half",
    } as RequestInit & { duplex: "half" });

  it("checks the session BEFORE reading the body: no session = 401, nothing read (Codex P2, round 16)", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    authMock.user = null;
    try {
      const { stream, seen } = countedStream([new TextEncoder().encode('{"consent":"granted"}')]);
      const res = await POST(streamed(stream));
      expect(res.status).toBe(401);
      expect(seen.pulls).toBe(0);
      expect(repairMock.calls).toHaveLength(0);
    } finally {
      authMock.user = { id: "u-1" };
    }
    const route = read("app", "api", "telemetry", "signup-repair", "route.ts");
    const code = route.slice(route.indexOf("export async function POST"));
    expect(code.indexOf("auth.getUser()")).toBeGreaterThan(0);
    expect(code.indexOf("auth.getUser()")).toBeLessThan(code.indexOf("readBodyCapped(request"));
    expect(code.indexOf('request.headers.get("content-length")')).toBeLessThan(code.indexOf("readBodyCapped(request"));
    expect(route).not.toMatch(/request\.(text|json|arrayBuffer|formData)\(/);
  });

  it("a declared Content-Length over 4096 is refused before a byte is read", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    const { stream, seen } = countedStream([new TextEncoder().encode('{"consent":"granted"}')]);
    const res = await POST(streamed(stream, { "content-length": "4097" }));
    expect(res.status).toBe(413);
    expect(seen.pulls).toBe(0);
    expect(repairMock.calls).toHaveLength(0);
  });

  it("counts BYTES, not UTF-16 units: 2100 two-byte characters (4200 bytes) are over the cap", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    const text = JSON.stringify({ consent: "granted", capturedAt: "ą".repeat(2100) });
    expect(text.length).toBeLessThan(4096 + 40);
    const bytes = new TextEncoder().encode(text);
    expect(bytes.byteLength).toBeGreaterThan(4096);
    const { stream } = countedStream([bytes]);
    expect((await POST(streamed(stream))).status).toBe(413);
    expect(repairMock.calls).toHaveLength(0);
  });

  it("a body without a declared length is read only up to the cap, then the stream is cancelled", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    const chunk = new Uint8Array(1024).fill(0x20);
    const { stream, seen } = countedStream(Array.from({ length: 64 }, () => chunk));
    expect((await POST(streamed(stream))).status).toBe(413);
    // 5 chunks pass the 4096-byte cap; the other 59 are never pulled.
    expect(seen.pulls).toBeLessThanOrEqual(6);
    expect(repairMock.calls).toHaveLength(0);
  });

  it("a valid multi-byte body under the cap still reaches the repair", async () => {
    const { POST } = await import("@/app/api/telemetry/signup-repair/route");
    repairMock.calls.length = 0;
    const body = JSON.stringify({ consent: "granted", firstTouch: { utm_campaign: "žiema" }, capturedAt: "x" });
    const { stream } = countedStream([new TextEncoder().encode(body)]);
    expect((await POST(streamed(stream))).status).toBe(200);
    expect(repairMock.calls.map((c) => c.slice(0, 3))).toEqual([["granted", { utm_campaign: "žiema" }, "x"]]);
  });
});

describe("the onboarding submit validates its first-touch like the repair (Codex P2, round 15)", () => {
  const submitWith = async (stored: Record<string, unknown> | null) => {
    const submit = vi.fn(async () => undefined);
    const form = new FormData();
    await submitOnboardingWithSignupConsent(form, {
      readChoice: () => "granted",
      readFirstTouch: () => stored,
      markPending: async () => undefined,
      submit,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    const raw = form.get("analytics_first_touch");
    return raw === null ? null : (JSON.parse(String(raw)) as Record<string, string>);
  };
  const AT = "2026-12-01T10:00:00.000Z";

  it("a raw invitation landing path is sent as its template, never with its token", async () => {
    const sent = await submitWith({ utm_campaign: "w1", landing_path: "/lt/invite/Zx81kQ_tok3n?ref=mail", captured_at: AT });
    expect(sent).toEqual({ utm_campaign: "w1", landing_path: "/lt/invite/[token]" });
    expect(JSON.stringify(sent)).not.toMatch(/tok3n|captured_at/);
  });
  it("a legacy record without a capture time is sent, templated and allowlisted (Codex P2, 2026-12-05)", async () => {
    // The completion's own request: the campaign plainly came first, so the
    // capture time is not needed here (only the later-visit repair needs it).
    const legacy = await submitWith({
      utm_campaign: "w1",
      utm_term: "my own search words",
      email: "x@y.z",
      landing_path: "/lt/invite/Zx81kQ_tok3n?ref=mail",
    });
    expect(legacy).toEqual({ utm_campaign: "w1", landing_path: "/lt/invite/[token]" });
    expect(JSON.stringify(legacy)).not.toMatch(/tok3n|search words|x@y|captured_at/);
    expect(await submitWith({ utm_campaign: "w1", captured_at: "not a date" })).toEqual({ utm_campaign: "w1" });
    // The later-visit repair still refuses the same legacy record.
    expect(signupRepairFirstTouchPayload({ utm_campaign: "w1" })).toEqual({ firstTouch: null, capturedAt: null });
  });
  it("nothing to send: no record, or no allowlisted key", async () => {
    expect(await submitWith(null)).toBeNull();
    expect(await submitWith({ utm_term: "q", email: "x@y.z" })).toBeNull();
  });
  it("utm_term and unknown keys never leave the device", async () => {
    const sent = await submitWith({ utm_source: "g", utm_term: "my own search words", email: "x@y.z", captured_at: AT });
    expect(sent).toEqual({ utm_source: "g" });
  });
});

describe("the repair payload drops utm_term (Codex P3, round 15)", () => {
  it("only the six recorder keys survive", () => {
    const out = signupRepairFirstTouchPayload({
      utm_source: "g",
      utm_medium: "cpc",
      utm_campaign: "w1",
      utm_content: "a",
      utm_term: "my own search words",
      referrer_host: "google.com",
      landing_path: "/lt",
      captured_at: "2026-12-01T10:00:00.000Z",
    });
    expect(Object.keys(out.firstTouch ?? {}).sort()).toEqual(
      ["landing_path", "referrer_host", "utm_campaign", "utm_content", "utm_medium", "utm_source"].sort(),
    );
    expect(JSON.stringify(out)).not.toContain("search words");
    const termOnly = signupRepairFirstTouchPayload({ utm_term: "q", captured_at: "2026-12-01T10:00:00.000Z" });
    expect(termOnly).toEqual({ firstTouch: null, capturedAt: null });
  });
});
