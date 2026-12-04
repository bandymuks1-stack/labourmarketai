import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  SIGNUP_COMPLETION_WINDOW_MS,
  decideSignupCompletion,
  signupClaimKey,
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
    expect(decideSignupCompletion(u, { onboarded: false })).toEqual({
      surface: "google",
      claimKey: signupClaimKey(u.id),
    });
  });

  it("a RETURNING Google sign-in of an unfinished onboarding is not counted again", () => {
    // Production: 18 accounts carried 2-4 signup_completed rows from this.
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

  it("the claim key is opaque: bounded hex, never the id", () => {
    const k = signupClaimKey("00000000-0000-4000-8000-000000000001");
    expect(k).toMatch(/^[0-9a-f]{16}$/);
    expect(k).not.toContain("0000-4000");
    expect(signupClaimKey("a")).not.toBe(signupClaimKey("b"));
  });
});

describe("the onboarding surface emits from the server decision, once per account", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf-8");

  it("the callback marks a just-verified signup link on the onboarding redirect only", () => {
    const route = read("app/[locale]/auth/callback/route.ts");
    expect(route).toMatch(
      /if \(emailConfirmFlow \|\| verification\?\.type === "signup"\) \{\n\s*onboarding\.searchParams\.set\(SIGNUP_CONFIRMED_PARAM, SIGNUP_CONFIRMED_VALUE\);/,
    );
  });

  it("the onboarding page passes the server decision to its SessionTelemetry", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(/decideSignupCompletion\(user, \{\s*onboarded: Boolean\(profile\?\.onboarded_at\),\s*emailConfirmedNow: signup === SIGNUP_CONFIRMED_VALUE,/);
    expect(page).toContain('<SessionTelemetry surface="onboarding" signupCompletion={signupCompletion} />');
  });

  it("SessionTelemetry emits only with that decision and a fresh per-account claim; the marker no longer decides", () => {
    const src = read("components/app/session-telemetry.tsx");
    expect(src).toMatch(/consumeSignupPending\(\);\n/);
    expect(src).toMatch(/const signupSurface = surface === "onboarding" \? signupCompletion\?\.surface \?\? null : null;/);
    expect(src).toMatch(/const claimKey = signupCompletion\?\.claimKey \?\? "";/);
    expect(src).toMatch(/signupSurface && surface === "onboarding" && claimSignupCompletion\(claimKey\)/);
    expect(src.match(/FUNNEL_EVENTS\.signupCompleted/g)).toHaveLength(1);
  });
});
