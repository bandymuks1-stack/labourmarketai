import { describe, expect, it, vi } from "vitest";

import {
  CAMPAIGN_VALUE_MAX_BYTES,
  USER_METADATA_FIRST_TOUCH_KEYS,
  USER_METADATA_FIRST_TOUCH_VALUE_MAX,
  boundCampaignRecord,
  capCampaignValue,
  firstTouchFromUserMetadata,
} from "./first-touch-user-metadata";
import { isRetryableSignupCompletedFailure } from "./signup-completed";
import { submitOnboardingWithSignupConsent } from "./signup-repair-marker";

/**
 * A MULTIBYTE CAMPAIGN NEVER SETTLES A REGISTRATION AS FINAL (Codex P2,
 * 2026-12-05). 120 characters of 4-byte text per campaign value took the
 * metadata over its 2048-byte cap: the request failed before the database
 * could drop the campaign, and the failure was read as final. Now every
 * campaign value is capped by BYTES on both sides (the database keeps 120
 * characters and a 2048-byte row), a signup row still over the cap goes
 * without its campaign, and a size failure is retryable, never final.
 */

const io = vi.hoisted(() => ({
  userMetadata: {} as Record<string, unknown>,
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
}));
vi.mock("@/lib/config/request-host", () => ({ readRequestHost: async () => "labourmarket.ai" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "acct-1", email: "a@example.test", user_metadata: io.userMetadata } } }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      io.rpcCalls.push({ fn, args });
      return { data: "recorded", error: null };
    },
    from: () => ({ insert: async () => ({ error: null }) }),
  }),
}));

const EMOJI = "\u{1F600}"; // 4 bytes in UTF-8, 2 UTF-16 units, 1 character
const bytes = (s: string) => new TextEncoder().encode(s).length;
const huge = EMOJI.repeat(120);

describe("capCampaignValue: the database's 120 characters AND a byte cap", () => {
  it("cuts multibyte text by bytes on a character boundary", () => {
    const out = capCampaignValue(huge);
    expect(bytes(out)).toBeLessThanOrEqual(CAMPAIGN_VALUE_MAX_BYTES);
    expect(out).toBe(EMOJI.repeat(CAMPAIGN_VALUE_MAX_BYTES / 4));
    // No half surrogate pair.
    expect(out.length % 2).toBe(0);
  });
  it("keeps ASCII up to 120 characters, as the database does", () => {
    expect(capCampaignValue("a".repeat(500))).toBe("a".repeat(USER_METADATA_FIRST_TOUCH_VALUE_MAX));
    expect(capCampaignValue("welder-w1")).toBe("welder-w1");
  });
  it("six capped values fit the 2048-byte row with their names", () => {
    const record = Object.fromEntries(USER_METADATA_FIRST_TOUCH_KEYS.map((k) => [k, huge]));
    const bounded = firstTouchFromUserMetadata(record);
    expect(Object.keys(bounded)).toHaveLength(6);
    expect(bytes(JSON.stringify(bounded))).toBeLessThan(2048 - 200);
    expect(boundCampaignRecord({ utm_campaign: huge, n: 3, email: "a@b.test", __proto__x: "y" })).toEqual({ utm_campaign: capCampaignValue(huge) });
  });
});

describe("the browser bounds the campaign before the onboarding submit", () => {
  it("sends byte-capped values (a record stored before the cap)", async () => {
    const submit = vi.fn(async () => undefined);
    const form = new FormData();
    await submitOnboardingWithSignupConsent(form, {
      readChoice: () => "granted",
      readFirstTouch: () => ({
        ...Object.fromEntries(USER_METADATA_FIRST_TOUCH_KEYS.map((k) => [k, huge])),
        captured_at: "2026-12-01T10:00:00.000Z",
      }),
      markPending: async () => undefined,
      submit,
    });
    const sent = JSON.parse(String(form.get("analytics_first_touch"))) as Record<string, string>;
    for (const v of Object.values(sent)) expect(bytes(v)).toBeLessThanOrEqual(CAMPAIGN_VALUE_MAX_BYTES);
    expect(String(form.get("analytics_first_touch")).length).toBeLessThanOrEqual(2048);
  });
});

describe("the server: a multibyte campaign reaches the recorder, never a final size failure", () => {
  it("records signup_completed with an over-long multibyte account campaign", async () => {
    io.rpcCalls = [];
    io.userMetadata = Object.fromEntries(USER_METADATA_FIRST_TOUCH_KEYS.map((k) => [k, huge]));
    const { recordTelemetryEvent } = await import("./actions");
    const out = await recordTelemetryEvent({
      sessionId: "server:signup",
      route: "/onboarding",
      locale: "en",
      eventName: "signup_completed",
      analyticsConsent: "granted",
      metadata: Object.fromEntries(USER_METADATA_FIRST_TOUCH_KEYS.map((k) => [k, huge])),
    });
    expect(out).toEqual({ ok: true });
    expect(io.rpcCalls).toHaveLength(1);
    const meta = io.rpcCalls[0]!.args.p_metadata as Record<string, unknown>;
    expect(bytes(JSON.stringify(meta))).toBeLessThanOrEqual(2048);
    // landing_path travels as its route template (a leading "/" may be added).
    for (const k of USER_METADATA_FIRST_TOUCH_KEYS.filter((key) => key !== "landing_path")) {
      if (typeof meta[k] === "string") expect(bytes(meta[k] as string), k).toBeLessThanOrEqual(CAMPAIGN_VALUE_MAX_BYTES);
    }
  });
  it("a size failure is retryable (pending), never final", () => {
    expect(isRetryableSignupCompletedFailure({ ok: false, code: "metadata_too_large", message: "x" })).toBe(true);
    expect(isRetryableSignupCompletedFailure({ ok: false, code: "metadata_invalid", message: "x" })).toBe(false);
  });
});
