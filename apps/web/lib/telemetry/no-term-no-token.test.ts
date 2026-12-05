import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/lib/consent/analytics-consent";

/**
 * OWNER VERIFICATION (2026-12-05): `utm_term` and invitation / auth tokens
 * never reach analytics on ANY path. One table: the same poisoned input (a
 * typed search query in `utm_term`, an invitation token in every path-like
 * place) is fed through every path that writes or sends analytics, and
 * nothing any path stores or sends may contain the token, the query or the
 * `utm_term` key.
 *
 *   capture      first-touch capture on an invitation landing (device record)
 *   stored       a record stored before these rules, read for any event
 *   submit       the onboarding submit (browser form field) and its server write
 *   repair       the later-visit repair over its HTTP route
 *   signup       recordTelemetryEvent writing signup_completed (the recorder RPC)
 *   event        recordTelemetryEvent writing any other event (direct insert)
 *   server       a server-emitted event carrying the account's own campaign
 *   recorder     the database recorder called directly: SQL regression
 *                C17 (utm_term), C24 (route), C26 (landing_path)
 */

const TOKEN = "Zx81kQSecretInviteTok3n";
const TERM = "my typed secret query";
const TOKEN_PATH = `/lt/invite/${TOKEN}?utm_term=${encodeURIComponent(TERM)}#frag`;
const POISON = {
  utm_source: "google",
  utm_campaign: "welder-w1",
  utm_term: TERM,
  landing_path: TOKEN_PATH,
};

const io = vi.hoisted(() => ({
  rpc: [] as { fn: string; args: Record<string, unknown> }[],
  inserts: [] as Record<string, unknown>[],
  userMetadata: {} as Record<string, unknown>,
  onboardedAt: "" as string,
  createdAt: "" as string,
}));
vi.mock("@/lib/config/request-host", () => ({ readRequestHost: async () => "labourmarket.ai" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "labourmarket.ai" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }),
}));
vi.mock("@/lib/billing/billing-subject", () => ({ resolveBillingSubject: async () => ({ subject: null, role: null }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: "acct-1",
            email: "person@example.test",
            app_metadata: {},
            created_at: io.createdAt,
            user_metadata: io.userMetadata,
          },
        },
        error: null,
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      io.rpc.push({ fn, args });
      return { data: "recorded", error: null };
    },
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        io.inserts.push(row);
        return { error: null };
      },
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { onboarded_at: io.onboardedAt }, error: null }) }),
      }),
    }),
  }),
}));

/** Nothing stored or sent may contain the token, the typed query or the key. */
function expectClean(label: string, value: unknown): void {
  const text = JSON.stringify(value);
  expect(text, `${label}: token`).not.toContain(TOKEN);
  expect(text, `${label}: utm_term value`).not.toContain(TERM);
  expect(text, `${label}: utm_term value (encoded)`).not.toContain(encodeURIComponent(TERM));
  expect(text, `${label}: utm_term key`).not.toContain("utm_term");
}

/** A minimal browser: localStorage, location, referrer; analytics granted. */
function installBrowser(pathAndQuery: string): Map<string, string> {
  const store = new Map<string, string>();
  const url = new URL(`https://labourmarket.ai${pathAndQuery}`);
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal("window", { localStorage, location: { pathname: url.pathname, search: url.search, host: url.host } });
  vi.stubGlobal("document", { referrer: "https://www.google.com/search?q=secret", location: { pathname: url.pathname } });
  store.set(ANALYTICS_CONSENT_KEY, JSON.stringify({ choice: "granted", decidedOn: new Date().toISOString().slice(0, 10) }));
  return store;
}

const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

type Path = { name: string; run: () => Promise<unknown> };

const PATHS: Path[] = [
  {
    name: "capture: first-touch on an invitation landing",
    run: async () => {
      const store = installBrowser(`/lt/invite/${TOKEN}?utm_source=google&utm_campaign=welder-w1&utm_term=${encodeURIComponent(TERM)}`);
      const { captureFirstTouchAttribution, getFirstTouchAttribution } = await import("./attribution");
      const captured = captureFirstTouchAttribution();
      expect(captured?.utm_source).toBe("google");
      expect(captured?.landing_path).toBe("/lt/invite/[token]");
      return { captured, stored: store.get("lm.attr.first"), sent: getFirstTouchAttribution() };
    },
  },
  {
    name: "stored: a record stored before these rules, read for any event",
    run: async () => {
      const store = installBrowser("/lt/dashboard");
      store.set("lm.attr.first", JSON.stringify({ ...POISON, captured_at: iso(NOW - 60_000) }));
      const { getFirstTouchAttribution, getSignupRepairFirstTouch, getStoredFirstTouchRecord, onboardingFirstTouchPayload } =
        await import("./attribution");
      const sent = getFirstTouchAttribution();
      expect(sent.utm_campaign).toBe("welder-w1");
      return { sent, repair: getSignupRepairFirstTouch(), submit: onboardingFirstTouchPayload(getStoredFirstTouchRecord()) };
    },
  },
  {
    name: "submit: the onboarding submit's form field and its server write",
    run: async () => {
      const { submitOnboardingWithSignupConsent } = await import("./signup-repair-marker");
      const { parseFirstTouchField, recordSignupCompleted } = await import("./signup-completed");
      const form = new FormData();
      await submitOnboardingWithSignupConsent(form, {
        readChoice: () => "granted",
        readFirstTouch: () => ({ ...POISON }),
        markPending: async () => undefined,
        submit: async () => undefined,
      });
      const field = form.get("analytics_first_touch");
      const outcome = await recordSignupCompleted({ email: "person@example.test", app_metadata: {} }, null, "granted", {
        firstTouch: parseFirstTouchField(field),
      });
      expect(outcome).toBe("recorded");
      expect(io.rpc).toHaveLength(1);
      return { field, rpc: io.rpc };
    },
  },
  {
    name: "repair: the later-visit repair over its HTTP route",
    run: async () => {
      const { POST } = await import("@/app/api/telemetry/signup-repair/route");
      const res = await POST(
        new Request("https://labourmarket.ai/api/telemetry/signup-repair", {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", "content-type": "application/json", host: "labourmarket.ai" },
          body: JSON.stringify({ consent: "granted", firstTouch: { ...POISON }, capturedAt: iso(NOW - 2 * 3_600_000) }),
        }),
      );
      expect(res.status).toBe(200);
      expect(io.rpc).toHaveLength(1);
      // The campaign really travelled (so the check below is not vacuous).
      expect(JSON.stringify(io.rpc)).toContain("welder-w1");
      return io.rpc;
    },
  },
  {
    name: "signup: recordTelemetryEvent writing signup_completed",
    run: async () => {
      const { recordTelemetryEvent } = await import("./actions");
      const out = await recordTelemetryEvent({
        sessionId: "server:signup",
        route: `https://labourmarket.ai${TOKEN_PATH}`,
        locale: "en",
        eventName: "signup_completed",
        analyticsConsent: "granted",
        metadata: { ...POISON },
        firstTouchFallback: { ...POISON },
      });
      expect(out).toEqual({ ok: true });
      expect(io.rpc).toHaveLength(1);
      expect(JSON.stringify(io.rpc)).toContain("welder-w1");
      return io.rpc;
    },
  },
  {
    name: "event: recordTelemetryEvent writing any other event",
    run: async () => {
      const { recordTelemetryEvent } = await import("./actions");
      const out = await recordTelemetryEvent({
        sessionId: "s_0123456789abcdef",
        route: TOKEN_PATH,
        locale: "lt",
        eventName: "registration_started",
        metadata: { ...POISON },
      });
      expect(out).toEqual({ ok: true });
      expect(io.inserts).toHaveLength(1);
      expect(io.inserts[0]!.route).toBe("/lt/invite/[token]");
      expect(JSON.stringify(io.inserts)).toContain("welder-w1");
      return io.inserts;
    },
  },
  {
    name: "server: a server-emitted event with the account's own campaign",
    run: async () => {
      const { recordServerFunnelEvent } = await import("./server-funnel");
      const out = await recordServerFunnelEvent("onboarding_completed", {
        source: "onboarding",
        route: `/lt/auth/reset-password/${TOKEN}`,
      });
      expect(out).toEqual({ ok: true });
      expect(io.inserts).toHaveLength(1);
      expect(JSON.stringify(io.inserts)).toContain("welder-w1");
      return io.inserts;
    },
  },
];

describe("utm_term and invitation tokens never reach analytics, on any path (owner verification 2026-12-05)", () => {
  beforeEach(() => {
    io.rpc = [];
    io.inserts = [];
    // The account's own stored campaign is poisoned too (a record copied before the rules).
    io.userMetadata = { ...POISON };
    io.createdAt = iso(NOW - 3 * 3_600_000);
    io.onboardedAt = iso(NOW - 3_600_000);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(PATHS.map((p) => [p.name, p] as const))("%s", async (_name, path) => {
    const out = await path.run();
    expectClean(path.name, out);
    expectClean(`${path.name} (rpc)`, io.rpc);
    expectClean(`${path.name} (inserts)`, io.inserts);
  });

  it("recorder: the database recorder called directly is pinned by SQL regression C17, C24, C26", () => {
    const repo = resolve(__dirname, "..", "..", "..", "..");
    const sql = readFileSync(
      join(repo, "supabase", "tests", "20261204150000_signup_completed_once_per_account_regression.sql"),
      "utf8",
    );
    expect(sql).toContain("PASS C17 metadata rebuilt from the allowlist; junk, nested, server, organization and utm_term keys stripped");
    expect(sql).toContain("PASS C24 route stored as its template: no token, no query string, no fragment");
    expect(sql).toContain("PASS C26 landing_path stored as its template, never the token");
  });
});

describe("redactRouteTokens: any event's route", () => {
  it("keeps ordinary routes exactly; reduces a route that could carry a secret", async () => {
    const { redactRouteTokens } = await import("./signup-completed-canonical");
    for (const keep of ["/lt/dashboard", "/dashboard/profile", "/", "chat", "/lt/jobs/123", "/auth/callback", "/lt/invite"]) {
      expect(redactRouteTokens(keep), keep).toBe(keep);
    }
    expect(redactRouteTokens(TOKEN_PATH)).toBe("/lt/invite/[token]");
    expect(redactRouteTokens(`/lt/auth/reset-password/${TOKEN}`)).toBe("/lt/auth/reset-password/[token]");
    expect(redactRouteTokens("/onboarding?next=%2Finvite%2Ftok")).toBe("/onboarding");
    expect(redactRouteTokens(`https://labourmarket.ai/en/invite/${TOKEN}`)).toBe("/en/invite/[token]");
    expect(redactRouteTokens(`//evil.example/invite/${TOKEN}`)).toBe("/evil.example/invite/[token]");
  });
});
