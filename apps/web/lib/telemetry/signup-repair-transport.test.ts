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

  it("only the dashboard layout turns the repair on; the onboarding page and auth pages never do", () => {
    expect(read("app", "[locale]", "dashboard", "layout.tsx")).toContain("<SessionTelemetry signupRepair />");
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
    expect(repairMock.calls).toEqual([["granted", { utm_campaign: "w1" }, "x"]]);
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
  it("a record without a valid capture time sends no campaign at all", async () => {
    expect(await submitWith({ utm_campaign: "w1", landing_path: "/lt/invite/Zx81kQ_tok3n" })).toBeNull();
    expect(await submitWith({ utm_campaign: "w1", captured_at: "not a date" })).toBeNull();
    expect(await submitWith(null)).toBeNull();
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
