/**
 * The ONE client-side password rule, shared by the sign-up form and the
 * reset-password form. Pure, so both forms and the tests read the same rule.
 *
 * Only the LENGTH is checked here. Nothing in the repository records which
 * character classes the production auth server requires (a Supabase dashboard
 * setting), and a pre-check stricter than the server would refuse passwords
 * the server accepts. Any further requirement is the server's to name: its
 * `weak_password` answer is read by `lib/auth-errors.ts` and shown in the
 * person's language, listing exactly the classes the server listed.
 */
export const MIN_PASSWORD = 8;

export type PasswordRuleProblem = "short";

export function passwordRuleProblem(password: string): PasswordRuleProblem | null {
  if (password.length < MIN_PASSWORD) return "short";
  return null;
}

/** The `auth.signup` message key that names each problem. */
export const PASSWORD_PROBLEM_KEY = {
  short: "error_password_short",
} as const satisfies Record<PasswordRuleProblem, string>;
