/**
 * BEFORE AND AFTER THE SIGN-UP WALK (function register 1.1, FN-1.12) — run by
 * `.github/workflows/prod-qa-walk.yml` around
 * `tests/e2e/prod-signup-form.spec.ts`, which signs up ONE account through the
 * real form with the registration walks' synthetic address
 * `qa.registration@labourmarket.ai` (FN-1.12, 2026-12-08; it moved off
 * `qa.invited@`, whose account and rows are not touched).
 *
 *   --precheck  stops (exit 1) when an auth user with that address already
 *               exists: the walk must create its own account, and nothing
 *               here acts on one the owner provisioned for another walk.
 *               Prints the time; the workflow hands it to --cleanup as
 *               PROD_QA_SIGNUP_NOT_BEFORE.
 *   --cleanup   finds the account. It acts ONLY on one created at or after
 *               PROD_QA_SIGNUP_NOT_BEFORE that carries no owner provisioning
 *               mark. It NEVER deletes it: since FN-1.12 the walk accepts the
 *               synthetic referral, and the audit rows that records are
 *               append-only (a plain delete is refused by their guard, and
 *               audit history is never changed). The walk itself requests and
 *               confirms the account's deletion through the platform's own
 *               privacy functions; the erasure runner removes it after the
 *               grace period. Steps:
 *                 1. mark it `app_metadata.qa_synthetic = true`;
 *                 2. ban it (every session of it dies; nobody signs in again);
 *                 3. check that its deletion is confirmed
 *                    (`privacy_erasure_confirmations_v1`). Not confirmed, or
 *                    not readable, fails the job: the owner confirms that one
 *                    synthetic account's deletion through the existing privacy
 *                    path (written approval).
 *
 * No grant is widened for this: it uses only what the service role already
 * holds. Refuses every address but the one allowlisted identity and refuses
 * without `--i-understand-production`. Prints origin, address, counts and a
 * short id prefix only — never a key, token or link.
 */
import { appendFileSync } from "node:fs";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { PROD_QA_REGISTRATION_EMAIL, ProdQaGuardError, assertProdQaTarget, describeProdQaTarget } from "../lib/testing/prod-qa-guard";
import { findAuthUserByEmail } from "../lib/testing/prod-qa-find-user";

const ACK = "--i-understand-production";
const OWNER_STEP = "the owner confirms the deletion of that one synthetic account through the existing privacy path (written approval)";

function fail(message: string): void {
  console.error(`[prod-qa-signup-form] ${message}`);
  process.exitCode = 1;
}

/** Rows of `table` naming the account; null when the read was refused. */
async function count(admin: SupabaseClient, table: string, column: string, value: string): Promise<number | null> {
  const { count: n, error } = await admin.from(table).select(column, { count: "exact", head: true }).eq(column, value);
  return error ? null : (n ?? 0);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const precheck = argv.includes("--precheck");
  const cleanup = argv.includes("--cleanup");
  if (!argv.includes(ACK)) return fail(`refusing to touch production without ${ACK}.`);
  if (precheck === cleanup) return fail("exactly one of --precheck / --cleanup.");

  const serviceKey = process.env.PROD_QA_SERVICE_ROLE_KEY;
  if (!serviceKey) return fail("PROD_QA_SERVICE_ROLE_KEY is not set (approved secret path only).");
  let target;
  try {
    target = assertProdQaTarget({ url: process.env.PROD_QA_SUPABASE_URL, email: PROD_QA_REGISTRATION_EMAIL, serviceKey });
  } catch (err) {
    if (err instanceof ProdQaGuardError) return fail(err.message);
    throw err;
  }
  console.info(`[prod-qa-signup-form] ${describeProdQaTarget(target)}`);
  const admin = createClient(target.origin, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const existing = await findAuthUserByEmail(admin, target.email);

  if (precheck) {
    if (existing) {
      return fail(
        `an account with the synthetic address already exists (id=${existing.id.slice(0, 8)}…). The sign-up walk does not run and nothing was changed. ` +
          "A sign-up walk runs once per address: its account stays until the platform's erasure removes it.",
      );
    }
    const notBefore = new Date(Date.now() - 60_000).toISOString(); // one minute of clock slack
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `not_before=${notBefore}\n`);
    console.info(`[prod-qa-signup-form] PRECHECK OK: no account with the synthetic address (not_before=${notBefore}).`);
    return;
  }

  if (!existing) return console.info("[prod-qa-signup-form] CLEAN: the walk left no account (it did not get as far as creating one).");
  const id = existing.id;
  const short = `${id.slice(0, 8)}…`;
  const notBefore = Date.parse(process.env.PROD_QA_SIGNUP_NOT_BEFORE ?? "");
  const { data: got, error: getError } = await admin.auth.admin.getUserById(id);
  if (getError || !got.user) return fail(`the account could not be read (${getError?.message ?? "no user"}); nothing was changed.`);
  const createdAt = Date.parse(got.user.created_at);
  const mark = (got.user.app_metadata ?? {}) as Record<string, unknown>;
  if (!Number.isFinite(notBefore) || !Number.isFinite(createdAt) || createdAt < notBefore || mark.qa_provisioned_by === "owner") {
    return fail(`the account (id=${short}) was not created by this run; nothing was changed. The owner decides.`);
  }

  const marked = await admin.auth.admin.updateUserById(id, {
    app_metadata: { qa_synthetic: true, qa_purpose: "labourmarket.ai production E2E — sign-up through the form (register 1.1, FN-1.12)", qa_provisioned_by: "signup-form walk" },
  });
  if (marked.error) fail(`the account (id=${short}) could not be marked synthetic.`);
  const banned = await admin.auth.admin.updateUserById(id, { ban_duration: "876000h" });
  if (banned.error) fail(`the account (id=${short}) could not be banned; its sessions may still be alive.`);

  const confirmed = await count(admin, "privacy_erasure_confirmations_v1", "profile_id", id);
  if (confirmed === null) return fail(`the deletion confirmation of the account (id=${short}) is not readable here; ${OWNER_STEP}.`);
  if (confirmed < 1) return fail(`the walk did not confirm the deletion of its account (id=${short}); ${OWNER_STEP}.`);
  if (process.exitCode) return;
  console.info(
    `[prod-qa-signup-form] KEPT FOR ERASURE (id=${short}): marked synthetic, banned, deletion confirmed; ` +
      "the platform's erasure runner removes it after the grace period. Nothing was deleted here and no audit row was changed.",
  );
}

void main();
