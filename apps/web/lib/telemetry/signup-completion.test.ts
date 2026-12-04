import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  SIGNUP_COMPLETION_WINDOW_MS,
  decideSignupCompletion,
} from "./signup-completion";

const T0 = Date.parse("2026-12-01T10:00:00Z");
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

function user(over: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    created_at: iso(0),
    last_sign_in_at: iso(0),
    app_metadata: { provider: "google" },
    ...over,
  };
}

describe("signup_completed is decided from the account's first sign-in", () => {
  it("an e-mail signup confirmed days later completes when the callback says the link was just verified", () => {
    // Registered at T0, opened the link two days later on any device (the
    // token_hash link verifies there): the link's own session is fresh and the
    // callback marks signup=email. Before 2026-12-04 nothing was counted.
    const u = user({ app_metadata: { provider: "email" }, last_sign_in_at: iso(2 * DAY) });
    const now = T0 + 2 * DAY + 3000;
    expect(decideSignupCompletion(u, { onboarded: false, emailConfirmedNow: true, now })?.surface).toBe("email");
    // Without the callback's marker the same visit is not a signup.
    expect(decideSignupCompletion(u, { onboarded: false, now })).toBeNull();
  });

  it("the marker never counts a stale session, nor a social account", () => {
    const stale = user({ app_metadata: { provider: "email" }, last_sign_in_at: iso(2 * DAY) });
    expect(
      decideSignupCompletion(stale, { onboarded: false, emailConfirmedNow: true, now: T0 + 3 * DAY }),
    ).toBeNull();
    const google = user({ last_sign_in_at: iso(2 * DAY) });
    expect(
      decideSignupCompletion(google, { onboarded: false, emailConfirmedNow: true, now: T0 + 2 * DAY }),
    ).toBeNull();
  });

  it("a link opened within minutes counts from the first sign-in alone", () => {
    const u = user({ app_metadata: { provider: "email" }, last_sign_in_at: iso(4 * MIN) });
    expect(decideSignupCompletion(u, { onboarded: false })?.surface).toBe("email");
  });

  it("a brand-new Google identity counts once", () => {
    const u = user({ last_sign_in_at: iso(800) });
    // Only the closed label: nothing account-derived reaches the browser.
    expect(decideSignupCompletion(u, { onboarded: false })).toEqual({ surface: "google" });
  });

  it("a RETURNING Google sign-in of an unfinished onboarding is not counted again", () => {
    const u = user({ last_sign_in_at: iso(3 * DAY) });
    expect(decideSignupCompletion(u, { onboarded: false })).toBeNull();
  });

  it("the window edge is inclusive and nothing past it counts", () => {
    expect(
      decideSignupCompletion(user({ last_sign_in_at: iso(SIGNUP_COMPLETION_WINDOW_MS) }), { onboarded: false }),
    ).not.toBeNull();
    expect(
      decideSignupCompletion(user({ last_sign_in_at: iso(SIGNUP_COMPLETION_WINDOW_MS + 1) }), { onboarded: false }),
    ).toBeNull();
  });

  it("an onboarded account, an unknown provider or unreadable timestamps never count", () => {
    expect(decideSignupCompletion(user(), { onboarded: true })).toBeNull();
    expect(decideSignupCompletion(user({ app_metadata: { provider: "saml" } }), { onboarded: false })).toBeNull();
    expect(decideSignupCompletion(user({ app_metadata: null }), { onboarded: false })).toBeNull();
    expect(decideSignupCompletion(user({ last_sign_in_at: null }), { onboarded: false })).toBeNull();
    expect(decideSignupCompletion(user({ created_at: "not a date" }), { onboarded: false })).toBeNull();
    expect(decideSignupCompletion(null, { onboarded: false })).toBeNull();
  });
});

describe("the onboarding surface emits from the server decision, once", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf-8");

  it("the callback marks a just-verified signup link with a short-lived httpOnly cookie, never the URL", () => {
    const route = read("app/[locale]/auth/callback/route.ts");
    expect(route).toMatch(
      /if \(emailConfirmFlow \|\| verification\?\.type === "signup"\) \{\s*res\.cookies\.set\(SIGNUP_CONFIRMED_COOKIE, SIGNUP_CONFIRMED_VALUE, \{/,
    );
    expect(route).toMatch(/maxAge: SIGNUP_CONFIRMED_MAX_AGE_S,[\s\S]{0,80}httpOnly: true,/);
    expect(route).not.toMatch(/searchParams\.set\(SIGNUP_CONFIRMED/);
  });

  it("the onboarding page decides from that cookie, not from a query parameter", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(
      /emailConfirmedNow:\s*\(await cookies\(\)\)\.get\(SIGNUP_CONFIRMED_COOKIE\)\?\.value === SIGNUP_CONFIRMED_VALUE,/,
    );
    expect(page).not.toMatch(/signup\?: string/);
    expect(page).toContain('<SessionTelemetry surface="onboarding" signupCompletion={signupCompletion} />');
  });

  it("SessionTelemetry emits only with that decision, waits for consent, keeps nothing account-derived", () => {
    const src = read("components/app/session-telemetry.tsx");
    expect(src).toMatch(/consumeSignupPending\(\);\r?\n/);
    expect(src).toMatch(/const signupSurface = surface === "onboarding" \? signupCompletion\?\.surface \?\? null : null;/);
    // Consent given after mount still sends it (the banner sits over onboarding).
    expect(src).toMatch(/return whenAnalyticsConsentGranted\(\(\) => \{[\s\S]{0,120}void trackSignupCompleted\(FUNNEL_EVENTS\.signupCompleted, \{/);
    expect(src.match(/trackSignupCompleted\(/g)).toHaveLength(1);
    expect(src.match(/FUNNEL_EVENTS\.signupCompleted/g)).toHaveLength(1);
    expect(src).not.toMatch(/claimKey|claimSignupCompletion/);
  });

  it("no production funnel counts are written into public source", () => {
    for (const rel of ["lib/telemetry/signup-completion.ts", "components/app/session-telemetry.tsx"]) {
      expect(read(rel), rel).not.toMatch(/\b\d+ accounts\b|\b\d+ rows\b|\b\d+ e-mail signups\b/);
    }
  });
});
