import { describe, expect, it } from "vitest";

import {
  EMAIL_CONFIRM_FLOW,
  buildEmailConfirmRedirectTo,
  classifyAuthRedirectError,
  classifyExchangeFailure,
  isEmailConfirmFlow,
  parseEmailVerification,
  parseRedirectToHint,
  parseRedirectToFlow,
  isMailboxConfirmationType,
  confirmFormFields,
  isVerifyRateLimited,
} from "./email-confirm";

const ORIGIN = "https://labourmarket.ai";
const LOCALES = ["lt", "en", "ru", "nl", "de", "pl", "sv"] as const;

describe("parseEmailVerification", () => {
  it("accepts a token_hash + allowed type", () => {
    const p = new URLSearchParams(
      "token_hash=8ce3b52e51545a2706f2a2d2dd344797ddb53112f9caa9fd418f404d&type=signup",
    );
    expect(parseEmailVerification(p)).toEqual({
      tokenHash: "8ce3b52e51545a2706f2a2d2dd344797ddb53112f9caa9fd418f404d",
      type: "signup",
    });
  });

  it("returns null without a token_hash, without a type, or with an unknown type", () => {
    expect(parseEmailVerification(new URLSearchParams("type=signup"))).toBeNull();
    expect(
      parseEmailVerification(new URLSearchParams("token_hash=abcdefghijklmnop")),
    ).toBeNull();
    expect(
      parseEmailVerification(
        new URLSearchParams("token_hash=abcdefghijklmnop&type=sms"),
      ),
    ).toBeNull();
  });

  it("rejects a malformed token_hash (too short, control chars, url junk)", () => {
    for (const bad of ["short", "abc def ghi jkl mno", "a/b?c=d&e=f#ghijklmnop", "x".repeat(300)]) {
      expect(
        parseEmailVerification(
          new URLSearchParams({ token_hash: bad, type: "signup" }),
        ),
        bad,
      ).toBeNull();
    }
  });
});

describe("buildEmailConfirmRedirectTo / isEmailConfirmFlow", () => {
  it("always carries the flow marker so a token_hash template can append with &", () => {
    const url = buildEmailConfirmRedirectTo(ORIGIN, "lt", null);
    expect(url).toBe(`${ORIGIN}/lt/auth/callback?flow=${EMAIL_CONFIRM_FLOW}`);
    expect(isEmailConfirmFlow(new URL(url).searchParams)).toBe(true);
  });

  it("carries next only when the caller had a real destination", () => {
    const next = "/lt/oauth/consent?authorization_id=abc";
    const url = new URL(buildEmailConfirmRedirectTo(ORIGIN + "/", "en", next));
    expect(url.pathname).toBe("/en/auth/callback");
    expect(url.searchParams.get("next")).toBe(next);
    expect(url.searchParams.get("flow")).toBe(EMAIL_CONFIRM_FLOW);
  });

  it("is not the email flow for a Google return", () => {
    expect(isEmailConfirmFlow(new URLSearchParams("code=abc&next=%2Flt"))).toBe(false);
  });
});

describe("parseRedirectToHint", () => {
  it("lifts locale + next from a same-origin RedirectTo", () => {
    const rt = `${ORIGIN}/en/auth/callback?flow=email_confirm&next=%2Fen%2Fdashboard%2Fjournal`;
    expect(parseRedirectToHint(rt, ORIGIN, LOCALES)).toEqual({
      locale: "en",
      next: "/en/dashboard/journal",
    });
  });

  it("ignores a foreign origin entirely (no open-redirect hint)", () => {
    expect(
      parseRedirectToHint("https://evil.example/lt/auth/callback?next=%2Fx", ORIGIN, LOCALES),
    ).toEqual({ locale: null, next: null });
  });

  it("ignores garbage and an unknown locale", () => {
    expect(parseRedirectToHint("not a url", ORIGIN, LOCALES)).toEqual({ locale: null, next: null });
    expect(parseRedirectToHint(`${ORIGIN}/xx/auth/callback`, ORIGIN, LOCALES)).toEqual({
      locale: null,
      next: null,
    });
    expect(parseRedirectToHint(null, ORIGIN, LOCALES)).toEqual({ locale: null, next: null });
  });
});

describe("classifyAuthRedirectError", () => {
  it("an expired / used e-mail link is link_expired even though GoTrue says access_denied", () => {
    expect(
      classifyAuthRedirectError({ error: "access_denied", errorCode: "otp_expired" }),
    ).toBe("link_expired");
  });

  it("a plain access_denied is the person cancelling at the provider", () => {
    expect(classifyAuthRedirectError({ error: "access_denied", errorCode: null })).toBe(
      "cancelled",
    );
  });

  it("anything else is a provider error", () => {
    expect(classifyAuthRedirectError({ error: "server_error", errorCode: null })).toBe(
      "provider_error",
    );
    expect(
      classifyAuthRedirectError({ error: "invalid_request", errorCode: "bad_oauth_state" }),
    ).toBe("provider_error");
  });
});

describe("classifyExchangeFailure", () => {
  it("verifier missing on the e-mail flow → confirmed_sign_in (another device opened the link)", () => {
    expect(
      classifyExchangeFailure({ name: "AuthPKCECodeVerifierMissingError" }, true),
    ).toBe("confirmed_sign_in");
    expect(
      classifyExchangeFailure(
        { message: "invalid request: both auth code and code verifier should be non-empty" },
        true,
      ),
    ).toBe("confirmed_sign_in");
  });

  it("the same failure outside the e-mail flow stays a generic exchange failure", () => {
    expect(
      classifyExchangeFailure({ name: "AuthPKCECodeVerifierMissingError" }, false),
    ).toBe("exchange_failed");
  });

  it("a different failure on the e-mail flow is still an exchange failure", () => {
    expect(classifyExchangeFailure({ code: "invalid_grant", message: "expired" }, true)).toBe(
      "exchange_failed",
    );
    expect(classifyExchangeFailure(null, true)).toBe("exchange_failed");
  });
});

describe("classifyMissingCode — a callback reached with nothing to verify", () => {
  it("on the e-mail confirmation return it is a re-sent link: sign in, not a fault", async () => {
    const { classifyMissingCode } = await import("./email-confirm");
    expect(classifyMissingCode(true)).toBe("confirm_link_opened");
  });
  it("anywhere else it stays a failed sign-in", async () => {
    const { classifyMissingCode } = await import("./email-confirm");
    expect(classifyMissingCode(false)).toBe("missing_code");
  });
});

describe("parseRedirectToFlow (token_hash template rt)", () => {
  it("lifts a known flow marker from a same-origin rt", () => {
    expect(parseRedirectToFlow(`${ORIGIN}/en/auth/callback?flow=verify_email&next=%2Fen%2Fx`, ORIGIN)).toBe("verify_email");
    expect(parseRedirectToFlow(`${ORIGIN}/lt/auth/callback?flow=email_confirm`, ORIGIN)).toBe("email_confirm");
  });
  it("ignores a foreign origin, an unknown marker, no marker and junk", () => {
    expect(parseRedirectToFlow("https://evil.example/en/auth/callback?flow=verify_email", ORIGIN)).toBeNull();
    expect(parseRedirectToFlow(`${ORIGIN}/en/auth/callback?flow=admin`, ORIGIN)).toBeNull();
    expect(parseRedirectToFlow(`${ORIGIN}/en/auth/reset-password`, ORIGIN)).toBeNull();
    expect(parseRedirectToFlow("not a url", ORIGIN)).toBeNull();
    expect(parseRedirectToFlow(null, ORIGIN)).toBeNull();
  });
});

describe("isMailboxConfirmationType — which verified links confirm an address", () => {
  it("signup and email do; every other type and no type do not", () => {
    expect(isMailboxConfirmationType("signup")).toBe(true);
    expect(isMailboxConfirmationType("email")).toBe(true);
    for (const t of ["recovery", "magiclink", "invite", "email_change"] as const) {
      expect(isMailboxConfirmationType(t)).toBe(false);
    }
    expect(isMailboxConfirmationType(null)).toBe(false);
    expect(isMailboxConfirmationType(undefined)).toBe(false);
  });
});

describe("confirmFormFields (the /auth/confirm page: GET spends nothing, the button POSTs)", () => {
  const H = "8ce3b52e51545a2706f2a2d2dd344797ddb53112f9caa9fd418f404d";

  it("carries the mailed query unchanged, repeated keys included", () => {
    const rt = `${ORIGIN}/en/auth/callback?flow=verify_email`;
    expect(confirmFormFields({ token_hash: H, type: "magiclink", rt, next: ["/en/a", "/en/b"] })).toEqual([
      ["token_hash", H],
      ["type", "magiclink"],
      ["rt", rt],
      ["next", "/en/a"],
      ["next", "/en/b"],
    ]);
  });

  it("no form for a query that is not a well-formed token_hash link", () => {
    expect(confirmFormFields({})).toBeNull();
    expect(confirmFormFields({ token_hash: H })).toBeNull();
    expect(confirmFormFields({ token_hash: "short", type: "signup" })).toBeNull();
    expect(confirmFormFields({ token_hash: H, type: "sms" })).toBeNull();
    expect(confirmFormFields({ code: "x" })).toBeNull();
  });

  it("never carries a query value named like the page's own csrf field", () => {
    expect(confirmFormFields({ token_hash: H, type: "signup", csrf: "a".repeat(64) })).toEqual([
      ["token_hash", H],
      ["type", "signup"],
    ]);
  });

  it("bounded: an oversized value or too many fields renders no form", () => {
    expect(confirmFormFields({ token_hash: H, type: "signup", rt: "x".repeat(2049) })).toBeNull();
    const many: Record<string, string> = { token_hash: H, type: "signup" };
    for (let i = 0; i < 11; i++) many[`k${i}`] = "v";
    expect(confirmFormFields(many)).toBeNull();
  });
});

describe("isVerifyRateLimited (a 429 from verifyOtp is not a dead link)", () => {
  it("HTTP 429 or GoTrue's over_request_rate_limit code", () => {
    expect(isVerifyRateLimited({ status: 429 })).toBe(true);
    expect(isVerifyRateLimited({ code: "over_request_rate_limit", status: 400 })).toBe(true);
  });
  it("an expired, invalid or missing error is not a rate limit", () => {
    expect(isVerifyRateLimited({ status: 403, code: "otp_expired" })).toBe(false);
    expect(isVerifyRateLimited({ status: 400, code: "validation_failed" })).toBe(false);
    expect(isVerifyRateLimited(null)).toBe(false);
    expect(isVerifyRateLimited(undefined)).toBe(false);
  });
});

describe("confirmFormFields drops the page's own notice", () => {
  const H = "8ce3b52e51545a2706f2a2d2dd344797ddb53112f9caa9fd418f404d";
  it("?error=rate_limited is never carried into the POST", () => {
    expect(confirmFormFields({ token_hash: H, type: "recovery", error: "rate_limited" })).toEqual([
      ["token_hash", H],
      ["type", "recovery"],
    ]);
  });
});
