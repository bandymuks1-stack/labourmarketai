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
    email_confirmed_at: iso(0),
    last_sign_in_at: iso(0),
    app_metadata: { provider: "google" },
    ...over,
  };
}

describe("signup_completed is decided from the account's first sign-in", () => {
  it("an e-mail signup confirmed later (another device) completes at the confirmation sign-in", () => {
    // Registered at T0, opened the link two days later: the link's own
    // session is the first sign-in. Before 2026-12-04 nothing was counted
    // (the check-email branch never marked the signup).
    const u = user({
      app_metadata: { provider: "email" },
      email_confirmed_at: iso(2 * DAY),
      last_sign_in_at: iso(2 * DAY + 1000),
    });
    expect(decideSignupCompletion(u, { onboarded: false })?.surface).toBe("email");
  });

  it("confirmed on a phone, password sign-in on the laptop minutes later still counts", () => {
    const u = user({
      app_metadata: { provider: "email" },
      email_confirmed_at: iso(DAY),
      last_sign_in_at: iso(DAY + 7 * MIN),
    });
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

  it("the onboarding page passes the server decision to its SessionTelemetry", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(/decideSignupCompletion\(user, \{ onboarded: Boolean\(profile\?\.onboarded_at\) \}\)/);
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
