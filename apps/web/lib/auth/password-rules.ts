/**
 * The ONE client-side password rule, shared by the sign-up form and the
 * reset-password form. Before this the reset form checked the length only, so
 * a new password the sign-up form would refuse went to the auth server and
 * came back as an unexplained failure. Pure, so both forms and the tests read
 * the same rule.
 */
export const MIN_PASSWORD = 8;

export type PasswordRuleProblem = "short" | "uppercase" | "number" | "special";

export function passwordRuleProblem(password: string): PasswordRuleProblem | null {
  if (password.length < MIN_PASSWORD) return "short";
  if (!/[A-Z]/.test(password)) return "uppercase";
  if (!/[0-9]/.test(password)) return "number";
  if (!/[^A-Za-z0-9]/.test(password)) return "special";
  return null;
}

/** The `auth.signup` message key that names each problem. */
export const PASSWORD_PROBLEM_KEY = {
  short: "error_password_short",
  uppercase: "error_password_uppercase",
  number: "error_password_number",
  special: "error_password_special",
} as const satisfies Record<PasswordRuleProblem, string>;
