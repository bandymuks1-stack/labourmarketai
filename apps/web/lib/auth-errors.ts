/**
 * Maps a Supabase auth error to a localized message key under the `auth.errors`
 * i18n namespace, so login / signup / reset-password all surface specific,
 * friendly messages instead of a generic "failed". Pure + framework-free so it
 * is unit-testable; the caller resolves the key with next-intl:
 *
 *   const info = mapAuthError(err);
 *   setError(t(info.key, info.params));
 *
 * Matches on Supabase's stable `code` first, then falls back to message text
 * (older SDKs / edge cases don't always set `code`).
 */
export type AuthErrorInfo = {
  key:
    | "userAlreadyRegistered"
    | "passwordTooShort"
    | "passwordRules"
    | "invalidCredentials"
    | "invalidEmail"
    | "emailNotConfirmed"
    | "rateLimited"
    | "generic";
  params?: Record<string, string | number>;
  /** Only for `rateLimited` when the auth server named the wait itself: the
   *  PER-ADDRESS throttle ("you can only request this after N seconds"), which
   *  means a mail already went to this address less than a minute ago. Absent
   *  for the project-wide e-mail limit, where nothing was sent. */
  retryAfterSeconds?: number;
};

const DEFAULT_MIN_PASSWORD = 8;

function read(error: unknown): { code: string; message: string; status?: number } {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown; status?: unknown };
    return {
      code: typeof e.code === "string" ? e.code.toLowerCase() : "",
      message: typeof e.message === "string" ? e.message : "",
      status: typeof e.status === "number" ? e.status : undefined,
    };
  }
  if (typeof error === "string") return { code: "", message: error };
  return { code: "", message: "" };
}

export function mapAuthError(error: unknown): AuthErrorInfo {
  const { code, message, status } = read(error);
  const msg = message.toLowerCase();

  if (code === "user_already_exists" || /already registered|already been registered/.test(msg)) {
    return { key: "userAlreadyRegistered" };
  }

  // Length is one refusal; a missing character class is another. GoTrue sends
  // both as `weak_password`, and reading every one as "too short" told a
  // person with a 12-character password to make it at least 8 characters.
  const lengthMatch = msg.match(/at least (\d+) characters/);
  if (lengthMatch || /password.*too short/.test(msg)) {
    const min = lengthMatch ? Number(lengthMatch[1]) : DEFAULT_MIN_PASSWORD;
    return { key: "passwordTooShort", params: { min } };
  }
  if (code === "weak_password" || /should contain at least one character/.test(msg)) {
    return { key: "passwordRules" };
  }

  if (code === "invalid_credentials" || /invalid login credentials|invalid credentials/.test(msg)) {
    return { key: "invalidCredentials" };
  }

  // "Confirm email" is ON in production (2026-09-02): a password login before
  // the link was opened is refused with this code. The form pairs the message
  // with a "send a new link" action instead of a dead end.
  if (code === "email_not_confirmed" || /email not confirmed/.test(msg)) {
    return { key: "emailNotConfirmed" };
  }

  if (
    code === "email_address_invalid" ||
    code === "validation_failed" ||
    /unable to validate email|invalid email|email.*invalid/.test(msg)
  ) {
    return { key: "invalidEmail" };
  }

  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    status === 429 ||
    /rate limit|only request this after/.test(msg)
  ) {
    const wait = msg.match(/only request this after (\d+) seconds?/);
    return wait ? { key: "rateLimited", retryAfterSeconds: Number(wait[1]) } : { key: "rateLimited" };
  }

  return { key: "generic" };
}
