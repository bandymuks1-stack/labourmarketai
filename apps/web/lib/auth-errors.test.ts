import { describe, expect, it } from "vitest";
import { mapAuthError } from "./auth-errors";

describe("mapAuthError", () => {
  it("maps an already-registered user (by code and by message)", () => {
    expect(mapAuthError({ code: "user_already_exists" }).key).toBe(
      "userAlreadyRegistered",
    );
    expect(
      mapAuthError({ message: "User already registered" }).key,
    ).toBe("userAlreadyRegistered");
  });

  it("maps weak/short password and extracts the minimum length", () => {
    const info = mapAuthError({
      message: "Password should be at least 8 characters",
    });
    expect(info.key).toBe("passwordTooShort");
    expect(info.params).toEqual({ min: 8 });
    expect(
      mapAuthError({ code: "weak_password", message: "Password should be at least 10 characters." }).params,
    ).toEqual({ min: 10 });
  });

  it("a missing character class is not called 'too short'", () => {
    // A 12-character password refused for its character classes was told to be
    // "at least 8 characters".
    const info = mapAuthError({
      code: "weak_password",
      message:
        "Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.",
    });
    expect(info.key).toBe("passwordRules");
    expect(mapAuthError({ code: "weak_password" }).key).toBe("passwordRules");
  });

  it("names the wait of the per-address throttle, and only of that one", () => {
    const perAddress = mapAuthError({
      code: "over_email_send_rate_limit",
      status: 429,
      message: "For security purposes, you can only request this after 37 seconds.",
    });
    expect(perAddress).toEqual({ key: "rateLimited", retryAfterSeconds: 37 });
    // The project-wide e-mail limit: nothing was sent, no wait is promised.
    const global = mapAuthError({ code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" });
    expect(global).toEqual({ key: "rateLimited" });
  });

  it("maps invalid credentials and invalid email", () => {
    expect(mapAuthError({ code: "invalid_credentials" }).key).toBe(
      "invalidCredentials",
    );
    expect(
      mapAuthError({ message: "Unable to validate email address: invalid format" }).key,
    ).toBe("invalidEmail");
  });

  it("maps an unconfirmed e-mail (Confirm email ON in production) by code and by message", () => {
    expect(mapAuthError({ code: "email_not_confirmed", status: 400 }).key).toBe(
      "emailNotConfirmed",
    );
    expect(mapAuthError({ message: "Email not confirmed" }).key).toBe(
      "emailNotConfirmed",
    );
  });

  it("falls back to generic for unknown / empty errors", () => {
    expect(mapAuthError({ message: "kaboom" }).key).toBe("generic");
    expect(mapAuthError(null).key).toBe("generic");
    expect(mapAuthError(undefined).key).toBe("generic");
  });

  it("detects rate limiting by status 429", () => {
    expect(mapAuthError({ status: 429, message: "too many" }).key).toBe(
      "rateLimited",
    );
  });
});
