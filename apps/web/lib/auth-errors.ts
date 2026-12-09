/**
 * Maps a Supabase auth error to a localized message key under the `auth.errors`
 * i18n namespace, so login / signup / reset-password all surface specific,
 * friendly messages instead of a generic "failed". Pure + framework-free so it
 * is unit-testable; the caller resolves the key with next-intl:
 *
 *   const info = mapAuthError(err);
 *   setError(authErrorMessage(t, info));
 *
 * Matches on Supabase's stable `code` first, then falls back to message text
 * (older SDKs / edge cases don't always set `code`).
 */
export type AuthErrorInfo = {
  key:
    | "userAlreadyRegistered"
    | "passwordTooShort"
    | "passwordRules"
    | "passwordRulesWithLength"
    | "passwordPwned"
    | "passwordWeak"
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
  /** Only for `passwordRules` / `passwordRulesWithLength`: the character
   *  classes the auth server itself listed as required. Localized and joined
   *  into the `{classes}` param by `authErrorMessage`. */
  passwordClasses?: PasswordClass[];
};

/** `letter` = one letter of either case (GoTrue's "letters_digits" setting
 *  sends both alphabets as ONE set). */
export type PasswordClass = "lower" | "upper" | "letter" | "digit" | "symbol";

/** The `auth.errors` key naming each character class (static, so the
 *  key-resolution guard sees every one). */
export const PASSWORD_CLASS_KEY = {
  lower: "passwordClassLower",
  upper: "passwordClassUpper",
  letter: "passwordClassLetter",
  digit: "passwordClassDigit",
  symbol: "passwordClassSymbol",
} as const satisfies Record<PasswordClass, string>;

const DEFAULT_MIN_PASSWORD = 8;

type ReadError = { code: string; message: string; status?: number; reasons: string[] };

function read(error: unknown): ReadError {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown; status?: unknown; reasons?: unknown };
    return {
      code: typeof e.code === "string" ? e.code.toLowerCase() : "",
      message: typeof e.message === "string" ? e.message : "",
      status: typeof e.status === "number" ? e.status : undefined,
      // supabase-js AuthWeakPasswordError: ["length" | "characters" | "pwned"]
      reasons: Array.isArray(e.reasons)
        ? e.reasons.filter((r): r is string => typeof r === "string").map((r) => r.toLowerCase())
        : [],
    };
  }
  if (typeof error === "string") return { code: "", message: error, reasons: [] };
  return { code: "", message: "", reasons: [] };
}

/**
 * The character classes GoTrue lists in its refusal: "Password should contain
 * at least one character of each: abcdefghijklmnopqrstuvwxyz,
 * ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789, !@#$%^&*()_+-=[]{};'\:"|<>?,./`~."
 * Read from the server's own words, so the person is asked for exactly what
 * the live setting requires — never a fixed list.
 *
 * GoTrue joins its required sets with ", ". Each set is ONE requirement: the
 * "letters_digits" setting sends both alphabets as a single set
 * (`abc…xyzABC…XYZ`), which asks for one letter of either case, not one of
 * each. The symbol set itself holds a comma (`<>?,./`) but never ", ", and a
 * stray split of it still reads as "symbol", so the split is safe.
 */
function requiredClasses(message: string): PasswordClass[] {
  const at = message.toLowerCase().indexOf("at least one character of each:");
  if (at < 0) return [];
  const list = message.slice(at + "at least one character of each:".length);
  const found: PasswordClass[] = [];
  const add = (c: PasswordClass) => {
    if (!found.includes(c)) found.push(c);
  };
  for (const set of list.split(", ")) {
    const lower = set.includes("abcdefghijklmnopqrstuvwxyz");
    const upper = set.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    if (lower && upper) add("letter");
    else if (lower) add("lower");
    else if (upper) add("upper");
    if (set.includes("0123456789")) add("digit");
    if (/[!@#$%^&*]/.test(set)) add("symbol");
  }
  return found;
}

function weakPassword({ code, message, reasons }: ReadError): AuthErrorInfo | null {
  const msg = message.toLowerCase();
  const lengthMatch = msg.match(/at least (\d+) characters/);
  const tooShort = Boolean(lengthMatch) || /password.*too short/.test(msg) || reasons.includes("length");
  const classes = requiredClasses(message);
  const pwned = reasons.includes("pwned") || /known to be weak|easy to guess|pwned|data breach/.test(msg);
  const weak = code === "weak_password" || reasons.length > 0 || classes.length > 0;
  if (!tooShort && !weak && !pwned) return null;

  const min = lengthMatch ? Number(lengthMatch[1]) : DEFAULT_MIN_PASSWORD;
  if (tooShort && classes.length > 0) {
    return { key: "passwordRulesWithLength", params: { min }, passwordClasses: classes };
  }
  if (tooShort) return { key: "passwordTooShort", params: { min } };
  if (classes.length > 0) return { key: "passwordRules", passwordClasses: classes };
  if (pwned) return { key: "passwordPwned" };
  // Refused as weak without words we can read: say so, promise no rule.
  return { key: "passwordWeak" };
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * The one way a form turns an `AuthErrorInfo` into text: `t` is the
 * `auth.errors` translator. Adds the localized `{classes}` list when the
 * server named required character classes.
 */
export function authErrorMessage(t: Translate, info: AuthErrorInfo): string {
  if (info.passwordClasses && info.passwordClasses.length > 0) {
    const classes = info.passwordClasses.map((c) => t(PASSWORD_CLASS_KEY[c])).join(", ");
    return t(info.key, { ...info.params, classes });
  }
  return t(info.key, info.params);
}

export function mapAuthError(error: unknown): AuthErrorInfo {
  const parsed = read(error);
  const { code, message, status } = parsed;
  const msg = message.toLowerCase();

  if (code === "user_already_exists" || /already registered|already been registered/.test(msg)) {
    return { key: "userAlreadyRegistered" };
  }

  // Length is one refusal; a missing character class is another; a breached
  // password a third. GoTrue sends all of them as `weak_password` (with
  // `reasons`), and reading every one as "too short" told a person with a
  // 12-character password to make it at least 8 characters.
  const weak = weakPassword(parsed);
  if (weak) return weak;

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

/**
 * What the forgot-password form shows for a failed request. EVERY rate limit
 * shows the same "sent" screen as a send: the project-wide e-mail limit is
 * reached only by addresses that have an account, so a distinct message for it
 * would tell a stranger whether an address is registered. An invalid address
 * is named; anything else is the form's generic failure.
 */
export function forgotPasswordOutcome(
  info: AuthErrorInfo,
): { kind: "sent" } | { kind: "error"; key: "invalidEmail" | "generic" } {
  if (info.key === "rateLimited") return { kind: "sent" };
  if (info.key === "invalidEmail") return { kind: "error", key: "invalidEmail" };
  return { kind: "error", key: "generic" };
}

/**
 * Sign-up refused by the PER-ADDRESS throttle (the server named the wait): a
 * mail went to this address under a minute ago, but not necessarily from this
 * submit's destination (another return path, another browser), so the form
 * does NOT claim it sent a link for this one. It says a link went out moments
 * ago and shows the server's wait. Any other refusal is not a throttle and
 * returns null.
 */
export function signupThrottleOutcome(
  info: AuthErrorInfo,
): { kind: "throttled"; cooldownSeconds: number } | null {
  if (info.key === "rateLimited" && info.retryAfterSeconds) {
    return { kind: "throttled", cooldownSeconds: info.retryAfterSeconds };
  }
  return null;
}
