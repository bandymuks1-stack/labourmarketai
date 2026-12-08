/**
 * THE SYNTHETIC MARK OF AN EXISTING ACCOUNT (independent review 2026-12-08).
 *
 * The hard-coded QA allowlist proves an ADDRESS is a QA address. It does
 * not prove that the account found at that address was made by the QA tooling:
 * anyone can register `qa.reset1@labourmarket.ai` through the public sign-up
 * form before the owner provisions it. Provisioning, revoking and minting a
 * session for such an account would then act on someone else's account.
 *
 * So every script that acts on an EXISTING account at a QA address first reads
 * the account and refuses — fail closed, changing nothing — unless it carries
 * `app_metadata.qa_synthetic = true`. `app_metadata` is writable only with the
 * service role, never by the account holder, so a squatter cannot set it.
 */
export interface AdminUserReader {
  auth: {
    admin: {
      getUserById: (id: string) => Promise<{
        data: { user: { app_metadata?: Record<string, unknown> | null } | null } | null;
        error: { message: string } | null;
      }>;
    };
  };
}

/** True only for the exact boolean `true` — never a truthy string or number. */
export function isQaSyntheticMarked(appMetadata: Record<string, unknown> | null | undefined): boolean {
  return appMetadata?.qa_synthetic === true;
}

/**
 * `null` when the existing account carries the synthetic mark; otherwise the
 * refusal message. An unreadable account is refused as well (fail closed).
 * Reads only; never modifies the account.
 */
export async function syntheticMarkRefusal(admin: AdminUserReader, id: string): Promise<string | null> {
  const short = `${id.slice(0, 8)}…`;
  let user: { app_metadata?: Record<string, unknown> | null } | null = null;
  try {
    const { data, error } = await admin.auth.admin.getUserById(id);
    if (error || !data?.user) {
      return `the existing account (id=${short}) could not be read (${error?.message ?? "no user"}); refusing, nothing was changed.`;
    }
    user = data.user;
  } catch {
    return `the existing account (id=${short}) could not be read; refusing, nothing was changed.`;
  }
  if (!isQaSyntheticMarked(user.app_metadata)) {
    return (
      `the existing account at this QA address (id=${short}) does NOT carry app_metadata.qa_synthetic = true, ` +
      "so it was not made by the QA tooling. Refusing: it is not provisioned, revoked, marked or signed in to, and nothing was changed. The owner decides."
    );
  }
  return null;
}
