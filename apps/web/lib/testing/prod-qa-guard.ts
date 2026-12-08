import {
  PRODUCTION_PROJECT_REF,
  decodeJwtClaims,
  keyProjectRef,
  redactKey,
} from "./local-supabase-guard";

/**
 * THE PRODUCTION QA IDENTITY GUARD — the mirror image of the local one.
 *
 * `local-supabase-guard.ts` refuses to touch anything that is not the local
 * stack. That guard is deliberately absolute and **is not weakened here**: the
 * owner's authorisation was explicit that Auth, RLS and service-role protections
 * must not be loosened. So this is a SEPARATE, NARROWER guard on a different
 * axis, and both stay fail-closed:
 *
 *   local-supabase-guard   → the target must be the LOCAL stack.
 *   prod-qa-guard (this)   → the target must be PRODUCTION **and** the identity
 *                            must be exactly the one allowlisted synthetic QA
 *                            account.
 *
 * Sharing code between them was considered and rejected. A single "flexible"
 * helper with a mode flag is one edit away from minting a production session
 * for an arbitrary email, and that edit would look innocuous in review. Two
 * small guards that each refuse everything outside their one job cannot be
 * merged into that mistake by accident. This is the rare case where duplication
 * is the safety property.
 *
 * WHAT THIS GUARD DOES NOT DO
 *  - It is not an endpoint. Nothing in the app imports it; it exists for
 *    scripts run from a developer machine or CI. There is no route, no server
 *    action and no public surface that can reach it.
 *  - It never creates an identity. Provisioning the account is an owner action
 *    (`scripts/prod-qa-provision.ts` refuses to run without an explicit
 *    acknowledgement flag and is documented as owner-run).
 *  - It never accepts a password. The QA session is minted through a
 *    magic-link OTP, so no password for this account exists to leak.
 */

/** Refusal code — grep-able, and the only thing printed on refusal. */
export const QA_REFUSAL_CODE = "REFUSED_NON_QA_PRODUCTION_IDENTITY";

export class ProdQaGuardError extends Error {
  constructor(reason: string) {
    super(`${QA_REFUSAL_CODE}: ${reason}`);
    this.name = "ProdQaGuardError";
  }
}

/**
 * THE ALLOWLISTED SYNTHETIC IDENTITIES.
 *
 * Hard-coded on purpose. If this were an environment variable, the allowlist
 * would be whatever the caller's shell happened to say, which is not an
 * allowlist. Widening it is a code change, in a diff, in a PR — which is
 * exactly the review surface an identity with production access deserves.
 *
 * `+` addressing keeps each unmistakably synthetic and routable to a real
 * mailbox the owner controls, without inventing a domain.
 *
 * 2026-09-28 (owner decision: production-walk the COMPANY and AGENCY chains
 * and two-person messaging): the three `+multiw` identities are added back
 * BESIDE the worker. They were provisioned 2026-08-06 for the closed #1042
 * and already exist in production marked `app_metadata.qa_synthetic`, named
 * "(test)", owning only the "QA-SYNTHETIC … (testinis subjektas)"
 * organizations. A minted session is the account's own ordinary session —
 * nothing here grants a permission the account does not already have.
 */
export const PROD_QA_WORKER_EMAIL = "qa.worker+goal3@labourmarket.ai" as const;
export const PROD_QA_OWNER_EMAIL = "qa.owner+multiw@labourmarket.ai" as const;
export const PROD_QA_MANAGER_EMAIL = "qa.manager+multiw@labourmarket.ai" as const;
export const PROD_QA_SECOND_WORKER_EMAIL = "qa.worker+multiw@labourmarket.ai" as const;
/** Owner decision 2026-09-30: the synthetic AGENCY identity, to walk
 *  Agency → Calendar. Synthetic QA only; it changes no real user's rights. */
export const PROD_QA_AGENCY_EMAIL = "qa.agency+multiw@labourmarket.ai" as const;

/**
 * Owner decision 2026-10-26 ("AKTYVAVIMO KLIŪČIŲ ŠALINIMAS"): ONE fresh
 * synthetic worker and ONE fresh synthetic company, to prove the real path
 * from a brand-new account through onboarding to the first useful action
 * (journal entry / saved need). Every other identity above is already
 * onboarded, so none of them can walk that path.
 *
 * These two are created ONLY by the owner (`prod-qa-fresh-provision.yml`,
 * dispatched by the owner, or `scripts/prod-qa-provision.ts` run by hand).
 * The walk never creates them: `prod-qa-mint-session.ts` refuses a fresh
 * identity whose account does not exist yet, and `prod-qa-walk.yml` mints
 * them without the provision step.
 */
export const PROD_QA_FRESH_WORKER_EMAIL = "qa.freshworker+act2@labourmarket.ai" as const;
/**
 * The company the fresh-activation walk signs in to. act2 is onboarded (2026-11-10), so owner
 * decision 2026-11-30 approved ONE new synthetic company, act3, for the new-employer sign-up
 * check. act2 stays allowlisted so revoke still reaches it.
 */
export const PROD_QA_FRESH_COMPANY_EMAIL = "qa.freshcompany+act3@labourmarket.ai" as const;
export const PROD_QA_FRESH_COMPANY_ACT2_EMAIL = "qa.freshcompany+act2@labourmarket.ai" as const;

/**
 * The first fresh pair (act1, created 2026-10-26) is onboarded now, so it can no
 * longer walk a new account's path; owner decision 2026-11-10 approved the act2
 * pair above for that. act1 stays allowlisted: the buyer-workspace walk uses the
 * act1 worker as its non-buyer, and revoke must still reach both accounts.
 */
export const PROD_QA_FRESH_WORKER_ACT1_EMAIL = "qa.freshworker+act1@labourmarket.ai" as const;
export const PROD_QA_FRESH_COMPANY_ACT1_EMAIL = "qa.freshcompany+act1@labourmarket.ai" as const;

/**
 * Owner decision 2026-10-26 ("6.4 PIRKĖJO TESTO LEIDIMAS"): ONE synthetic
 * buyer (customer role) for the buyer-workspace test — no existing synthetic
 * identity holds the customer role, and adding it to one would change that
 * account's active role for every other walk. Created by the owner only, with
 * the customer role in its sign-up metadata (the ordinary profile trigger
 * writes it; no privileged grant).
 */
export const PROD_QA_BUYER_EMAIL = "qa.buyer+act1@labourmarket.ai" as const;

/**
 * Owner decision 2026-10-28 ("P0 E2E, ONBOARDING IR UX/UI"): ONE synthetic
 * INVITED worker. The owner's `prod-qa-invited-provision.yml` first stores a
 * synthetic partner referral addressed to it (marked `QA-SYNTHETIC-…`), then
 * creates the account — confirmed, passwordless, no role — so the walk proves
 * the path a real referred person takes when they register WITHOUT the link.
 *
 * A plain address without a plus tag: the mailbox host refuses plus addresses
 * (owner D-4 result 2026-11-02, 550 user unknown), and the walk must read the
 * verification mail in the QA mailbox.
 *
 * SEPARATE ADDRESS PER MAIL WALK (owner decision 2026-12-08). Until then the
 * invited-worker, mail-reset and signup-form walks shared `qa.invited@`, and
 * each broke the others: revoke bans it, the invited walk's erasure deletes
 * it, the sign-up walk needs it absent, and an account holding immutable audit
 * rows can never be purged. Each walk now has its OWN address, one constant
 * here, never shared. Rotating a walk to a new cycle is a one-line change of
 * its constant (a reviewed diff) plus a mailbox alias the owner adds on the
 * mail host; a retired cycle account stays as it is (audit history is never
 * changed) and leaves this allowlist, so nothing can act on it again.
 *
 * The invited-worker cycle: `qa.invited2@`, referral `QA-SYNTHETIC-invited-mbx3`
 * (scripts/prod-qa-invited.ts). Cycle 1 was `qa.invited@` (mbx1/mbx2), retired.
 * The alert-mail and digest walks sign in to this same invited account
 * (storage slot `invited`) and follow its cycle.
 */
export const PROD_QA_INVITED_EMAIL = "qa.invited2@labourmarket.ai" as const;

/**
 * The mail-reset walk (function 1.3, owner D-4): ONE long-lived account,
 * created once by the owner (`prod-qa-fresh-provision.yml`, who=mailreset),
 * confirmed, passwordless, no role. Never revoked or erased by another walk;
 * only `who=mailreset action=revoke` reaches it.
 */
export const PROD_QA_MAIL_RESET_EMAIL = "qa.reset1@labourmarket.ai" as const;

/**
 * The sign-up walk (function 1.1): the address the walk itself signs up
 * through the real form and deletes again (`scripts/prod-qa-signup-form.ts`).
 * NEVER provisioned by the owner's tooling (`prod-qa-provision.ts` refuses it)
 * and, as an existing-only identity, never minted unless the account exists.
 * Cycle 1; when a clean-up could not delete the account (it is then banned and
 * kept), the next cycle is `qa.signup2@` with its own mailbox alias.
 */
export const PROD_QA_SIGNUP_EMAIL = "qa.signup1@labourmarket.ai" as const;

/** The plain (no plus tag) addresses delivered into the QA mailbox — exactly
 *  one per mail walk, compared by equality. */
export const PROD_QA_MAILBOX_ADDRESSES: readonly string[] = [
  PROD_QA_INVITED_EMAIL,
  PROD_QA_MAIL_RESET_EMAIL,
  PROD_QA_SIGNUP_EMAIL,
];

/**
 * Coordinator order 2026-11-23 (owner-approved grant): ONE synthetic READ-ONLY account for the
 * owner's de-identified Living CV screens (`prod-living-cv-screens`). The owner's side creates it
 * and grants it a read-only membership in the two organizations; the walk only mints a session
 * for it and never creates or changes it.
 */
export const PROD_QA_LIVING_CV_EMAIL = "qa.livingcv+read1@labourmarket.ai" as const;

/** The existing-only identities — minted only if the account already exists
 *  (owner-created, or for sign-up the walk's own account), never created by a mint. */
export const PROD_QA_FRESH_IDENTITIES: readonly string[] = [
  PROD_QA_FRESH_WORKER_EMAIL,
  PROD_QA_FRESH_COMPANY_EMAIL,
  PROD_QA_FRESH_COMPANY_ACT2_EMAIL,
  PROD_QA_FRESH_WORKER_ACT1_EMAIL,
  PROD_QA_FRESH_COMPANY_ACT1_EMAIL,
  PROD_QA_BUYER_EMAIL,
  PROD_QA_INVITED_EMAIL,
  PROD_QA_MAIL_RESET_EMAIL,
  PROD_QA_SIGNUP_EMAIL,
  PROD_QA_LIVING_CV_EMAIL,
];

/** Every allowlisted synthetic identity — equality-matched, never by prefix
 *  or pattern. */
export const PROD_QA_IDENTITIES: readonly string[] = [
  PROD_QA_WORKER_EMAIL,
  PROD_QA_OWNER_EMAIL,
  PROD_QA_MANAGER_EMAIL,
  PROD_QA_SECOND_WORKER_EMAIL,
  PROD_QA_AGENCY_EMAIL,
  ...PROD_QA_FRESH_IDENTITIES,
];

export const PRODUCTION_ORIGIN = `https://${PRODUCTION_PROJECT_REF}.supabase.co`;

export interface ProdQaTargetInput {
  readonly url: string | undefined;
  readonly email: string | undefined;
  /** Optional — validated when present. Never logged. */
  readonly serviceKey?: string;
  readonly anonKey?: string;
}

export interface ProdQaTarget {
  readonly origin: string;
  readonly projectRef: string;
  readonly email: string;
}

/**
 * Supabase's CURRENT opaque key formats: `sb_secret_…` (service) and
 * `sb_publishable_…` (anon). Unlike the legacy JWTs they carry no `ref`
 * claim, so the key itself cannot be bound to a project here. That binding is
 * already enforced where it matters: the target origin must be EXACTLY the
 * production project (check 1 above), and the key is only ever sent to that
 * origin — a key for another project simply fails to authenticate. The shape
 * is matched strictly and by role, so a service key cannot stand in for the
 * anon key (or the reverse), and nothing else is widened.
 */
function isCurrentFormatKey(label: "service" | "anon", key: string): boolean {
  const pattern =
    label === "service" ? /^sb_secret_[A-Za-z0-9_-]{16,}$/ : /^sb_publishable_[A-Za-z0-9_-]{16,}$/;
  return pattern.test(key);
}

/**
 * Assert this is the production project AND the one synthetic QA identity, or
 * throw. Every check below is independently sufficient to refuse.
 */
export function assertProdQaTarget(input: ProdQaTargetInput): ProdQaTarget {
  const { url, email, serviceKey, anonKey } = input;

  if (!url) {
    throw new ProdQaGuardError(
      "no Supabase URL was supplied. This helper never guesses a target.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ProdQaGuardError(`the Supabase URL is not parseable: ${url}`);
  }

  // 1. Production, and only production. A loopback target here means the caller
  //    reached for the wrong script — `e2e-mint-session.ts` is the local one.
  if (parsed.origin !== PRODUCTION_ORIGIN) {
    throw new ProdQaGuardError(
      `target origin ${parsed.origin} is not the production project ` +
        `(${PRODUCTION_ORIGIN}). For local work use e2e-mint-session.ts.`,
    );
  }

  // 2. The identity must be EXACTLY one of the allowlisted synthetic accounts.
  //    Compared case-insensitively after trimming, and never by prefix or
  //    pattern — "starts with qa." would let `qa.anything@` through.
  const normalised = (email ?? "").trim().toLowerCase();
  if (!normalised) {
    throw new ProdQaGuardError("no identity was supplied.");
  }
  if (!PROD_QA_IDENTITIES.includes(normalised)) {
    throw new ProdQaGuardError(
      `"${normalised}" is not the allowlisted synthetic QA identity. ` +
        "This helper can only ever act for a single, code-reviewed account; " +
        "it must never be pointed at a real user.",
    );
  }

  // 3. Any supplied key must belong to THIS project. A key for another project
  //    reaching a production script is a misconfiguration worth stopping on.
  for (const [label, key] of [
    ["service", serviceKey],
    ["anon", anonKey],
  ] as const) {
    if (!key) continue;
    const ref = keyProjectRef(key);
    if (ref && ref !== PRODUCTION_PROJECT_REF) {
      throw new ProdQaGuardError(
        `the ${label} key belongs to project "${ref}", not ` +
          `"${PRODUCTION_PROJECT_REF}" (${redactKey(key)}).`,
      );
    }
    if (!decodeJwtClaims(key) && !isCurrentFormatKey(label, key)) {
      throw new ProdQaGuardError(
        `the ${label} key is not a decodable Supabase key (${redactKey(key)}).`,
      );
    }
  }

  return {
    origin: parsed.origin,
    projectRef: PRODUCTION_PROJECT_REF,
    email: normalised,
  };
}

/** Human-readable target line. Contains no key material, ever. */
export function describeProdQaTarget(t: ProdQaTarget): string {
  return `production QA target: origin=${t.origin} projectRef=${t.projectRef} identity=${t.email}`;
}
