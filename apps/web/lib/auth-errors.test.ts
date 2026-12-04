import { describe, expect, it } from "vitest";
import { authErrorMessage, forgotPasswordOutcome, mapAuthError, signupThrottleOutcome } from "./auth-errors";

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

  it("a missing character class is not called 'too short', and names the classes the server listed", () => {
    // A 12-character password refused for its character classes was told to be
    // "at least 8 characters".
    const info = mapAuthError({
      code: "weak_password",
      reasons: ["characters"],
      message:
        "Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.",
    });
    expect(info.key).toBe("passwordRules");
    expect(info.passwordClasses).toEqual(["lower", "upper", "digit"]);
  });

  describe("reads each set GoTrue joins with ', ' as one requirement", () => {
    const LOWER = "abcdefghijklmnopqrstuvwxyz";
    const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const DIGITS = "0123456789";
    // GoTrue's symbol set, as sent: it holds a comma of its own ("<>?,./").
    const SYMBOLS = String.raw`!@#$%^&*()_+-=[]{};'\:"|<>?,./` + "`~";
    const refusal = (...sets: string[]) =>
      mapAuthError({
        code: "weak_password",
        reasons: ["characters"],
        message: `Password should contain at least one character of each: ${sets.join(", ")}.`,
      }).passwordClasses;

    it("letters_digits: both alphabets in ONE set ask for one letter of either case", () => {
      expect(refusal(LOWER + UPPER, DIGITS)).toEqual(["letter", "digit"]);
    });

    it("lower_upper_letters_digits: separate sets ask for each case", () => {
      expect(refusal(LOWER, UPPER, DIGITS)).toEqual(["lower", "upper", "digit"]);
    });

    it("with symbols: the comma inside the symbol set does not break the reading", () => {
      expect(refusal(LOWER, UPPER, DIGITS, SYMBOLS)).toEqual(["lower", "upper", "digit", "symbol"]);
      expect(refusal(LOWER + UPPER, DIGITS, SYMBOLS)).toEqual(["letter", "digit", "symbol"]);
    });
  });

  it("length and classes refused together name both", () => {
    const info = mapAuthError({
      code: "weak_password",
      reasons: ["length", "characters"],
      message:
        "Password should be at least 10 characters. Password should contain at least one character of each: 0123456789.",
    });
    expect(info).toEqual({ key: "passwordRulesWithLength", params: { min: 10 }, passwordClasses: ["digit"] });
  });

  it("a breached password and an unreadable weak refusal promise no rule", () => {
    expect(
      mapAuthError({
        code: "weak_password",
        reasons: ["pwned"],
        message: "Password is known to be weak and easy to guess, please choose a different one.",
      }).key,
    ).toBe("passwordPwned");
    expect(mapAuthError({ code: "weak_password" })).toEqual({ key: "passwordWeak" });
  });

  it("authErrorMessage localizes the classes the server named", () => {
    const dict: Record<string, string> = {
      passwordClassLower: "lower",
      passwordClassUpper: "UPPER",
      passwordClassLetter: "letter",
      passwordClassDigit: "digit",
      passwordClassSymbol: "symbol",
    };
    const t = (key: string, params?: Record<string, string | number>) =>
      dict[key] ?? `${key}:${JSON.stringify(params ?? {})}`;
    expect(authErrorMessage(t, { key: "passwordRules", passwordClasses: ["upper", "digit"] })).toBe(
      'passwordRules:{"classes":"UPPER, digit"}',
    );
    expect(authErrorMessage(t, { key: "passwordRules", passwordClasses: ["letter", "digit"] })).toBe(
      'passwordRules:{"classes":"letter, digit"}',
    );
    expect(authErrorMessage(t, { key: "passwordTooShort", params: { min: 8 } })).toBe('passwordTooShort:{"min":8}');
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

  it("forgot-password: EVERY rate limit shows the 'sent' screen (no account-existence oracle)", () => {
    const perAddress = mapAuthError({
      code: "over_email_send_rate_limit",
      status: 429,
      message: "For security purposes, you can only request this after 37 seconds.",
    });
    const projectWide = mapAuthError({ code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" });
    expect(forgotPasswordOutcome(perAddress)).toEqual({ kind: "sent" });
    expect(forgotPasswordOutcome(projectWide)).toEqual({ kind: "sent" });
    expect(forgotPasswordOutcome(mapAuthError({ status: 429, message: "too many" }))).toEqual({ kind: "sent" });
    expect(forgotPasswordOutcome(mapAuthError({ code: "email_address_invalid" }))).toEqual({
      kind: "error",
      key: "invalidEmail",
    });
    expect(forgotPasswordOutcome(mapAuthError({ message: "kaboom" }))).toEqual({ kind: "error", key: "generic" });
  });

  it("sign-up: the per-address throttle switches to check-your-email with the server's wait", () => {
    const perAddress = mapAuthError({
      code: "over_email_send_rate_limit",
      status: 429,
      message: "For security purposes, you can only request this after 42 seconds.",
    });
    expect(signupThrottleOutcome(perAddress)).toEqual({ kind: "check_email", cooldownSeconds: 42 });
    // The project-wide limit sent nothing: it stays an error.
    expect(signupThrottleOutcome(mapAuthError({ code: "over_email_send_rate_limit", message: "email rate limit exceeded" }))).toBeNull();
    expect(signupThrottleOutcome(mapAuthError({ code: "user_already_exists" }))).toBeNull();
  });
});
