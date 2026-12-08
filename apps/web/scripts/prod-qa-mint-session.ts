/**
 * Mint a Playwright session for the ONE synthetic production QA account.
 *
 * Local/CI only. This is a script, not an endpoint — nothing in the app
 * imports it, there is no route and no server action that can reach it, so
 * there is no "general production session-mint" surface anywhere. It can only
 * ever act for `qa.worker+goal3@labourmarket.ai`; `lib/testing/prod-qa-guard.ts`
 * refuses every other identity, and widening that allowlist is a code change in
 * a reviewable diff.
 *
 *   PROD_QA_SUPABASE_URL=https://<ref>.supabase.co \
 *   PROD_QA_ANON_KEY=<anon key> \
 *   PROD_QA_SERVICE_ROLE_KEY=<service-role key> \
 *   pnpm -C apps/web exec tsx scripts/prod-qa-mint-session.ts
 *
 * Writes `tests/e2e/.storage-state.prod-qa.json` — GITIGNORED, and it holds a
 * real session token, so it must never be committed, attached to a report or
 * included in a trace that leaves the machine.
 *
 * "Gitignored" is PROVEN, not assumed: the output name goes through the same
 * #1842 guards the local mint uses (`lib/testing/e2e-storage-target.ts` — a
 * bare filename, then `git check-ignore` on the exact resolved target), and
 * both run BEFORE `generateLink`. A refusal (REFUSED_UNSAFE_E2E_STORAGE_TARGET)
 * therefore never has a live production token in hand.
 *
 * NO PASSWORD IS INVOLVED. The account is passwordless; this uses the same
 * magic-link OTP path `e2e-mint-session.ts` uses locally, so no credential for
 * this identity exists to be typed, stored or leaked.
 *
 * WHY NOT EXTEND `e2e-mint-session.ts`. That script is fail-closed to the LOCAL
 * stack, and that guard is load-bearing — it is what stops a stray env var from
 * minting a session against the cloud. Adding a production mode to it would
 * turn an absolute refusal into a conditional one. Two narrow scripts that each
 * refuse everything outside their one job cannot be collapsed into that mistake
 * by an innocent-looking edit.
 */
import { join } from "node:path";
import { chmodSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { CANONICAL_HOST } from "../lib/domain/canonical";
import {
  PROD_QA_FRESH_IDENTITIES,
  PROD_QA_WORKER_EMAIL,
  ProdQaGuardError,
  assertProdQaTarget,
  describeProdQaTarget,
} from "../lib/testing/prod-qa-guard";
import { findAuthUserByEmail } from "../lib/testing/prod-qa-find-user";
import { syntheticMarkRefusal } from "../lib/testing/prod-qa-synthetic-mark";
import {
  STORAGE_TARGET_REFUSAL_CODE,
  UnsafeStorageTargetError,
  assertBareStorageFilename,
  assertIgnoredStorageTarget,
} from "../lib/testing/e2e-storage-target";

/**
 * One file per identity when `PROD_QA_STORAGE_SLOT` is set (a multi-actor walk
 * needs the owner AND the invited worker signed in at once). The slot is
 * `[a-z0-9-]{1,24}` only, so the name stays a bare filename — and it still goes
 * through the same bare-name + `git check-ignore` guards below, before any
 * token exists. Unset: the original single file.
 */
const SLOT = process.env.PROD_QA_STORAGE_SLOT;
if (SLOT !== undefined && !/^[a-z0-9-]{1,24}$/.test(SLOT)) {
  console.error("[prod-qa-mint] REFUSED: PROD_QA_STORAGE_SLOT must match [a-z0-9-]{1,24}");
  process.exit(1);
}
const OUT_FILENAME = ".storage-state.prod-qa.json";
const OUT_NAME = SLOT ? `.storage-state.prod-qa.${SLOT}.json` : OUT_FILENAME;

/**
 * The host the session cookie is scoped to — the CANONICAL apex.
 *
 * Deliberately NOT the legacy `app.` host: `lib/domain/canonical.ts` classifies
 * it as `LEGACY_APP_HOST` and `next.config.ts` permanently redirects it to the
 * apex. Scoping a cookie to a host that 301s would mint a session the browser
 * drops on the first hop.
 */
const APP_HOST = process.env.PROD_QA_APP_HOST ?? CANONICAL_HOST;

async function main(): Promise<void> {
  // STEP 1 — the output name, before anything else. A constant today; asserted
  // anyway so the guard, not review, is what keeps it a bare filename.
  const requested = assertBareStorageFilename(OUT_NAME);

  const url = process.env.PROD_QA_SUPABASE_URL;
  const anonKey = process.env.PROD_QA_ANON_KEY;
  const serviceKey = process.env.PROD_QA_SERVICE_ROLE_KEY;

  if (!anonKey || !serviceKey) {
    fail(
      "PROD_QA_ANON_KEY and PROD_QA_SERVICE_ROLE_KEY must both be set, through " +
        "your approved secret/environment path.",
    );
    return;
  }

  // STEP 2 — production, and only an allowlisted synthetic identity.
  // `PROD_QA_IDENTITY` only SELECTS among the hard-coded allowlist (the guard
  // below refuses anything else); absent, it is the original worker.
  let target;
  try {
    target = assertProdQaTarget({
      url,
      email: process.env.PROD_QA_IDENTITY ?? PROD_QA_WORKER_EMAIL,
      anonKey,
      serviceKey,
    });
  } catch (err) {
    if (err instanceof ProdQaGuardError) {
      fail(err.message);
      return;
    }
    throw err;
  }

  console.info(`[prod-qa-mint] ${describeProdQaTarget(target)}`);

  // STEP 3 — the target must be inside tests/e2e/ AND ignored by git, BEFORE
  // generateLink: after it, a refusal would be a refusal with a live
  // production token already minted.
  const out = assertIgnoredStorageTarget({
    filename: requested,
    e2eDir: join(process.cwd(), "tests", "e2e"),
  });
  console.info(`[prod-qa-mint] target ignored by ${out.ignoreRule}`);

  const admin = createClient(target.origin, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // A FRESH identity is created by the owner only (owner decision 2026-10-26).
  // A magic link for an address with no account could sign it up, so the mint
  // checks first and refuses — a walk can never be the thing that creates it.
  //
  // PROD_QA_MINT_EXISTING_ONLY=1 asks for the same refusal for ANY allowlisted
  // identity: the post-deploy smoke (post-deploy-smoke.yml) mints without the
  // provisioning step and must never be the thing that creates an account.
  const existingOnly = process.env.PROD_QA_MINT_EXISTING_ONLY === "1";
  const existing = await findAuthUserByEmail(admin, target.email);
  // An EXISTING account is signed in to only when it carries the synthetic mark
  // (app_metadata.qa_synthetic = true, service-role-only): someone who registered a
  // QA address through the public form first never gets a session minted here.
  if (existing) {
    const refusal = await syntheticMarkRefusal(admin, existing.id);
    if (refusal) {
      fail(refusal);
      return;
    }
  }
  if (existingOnly || PROD_QA_FRESH_IDENTITIES.includes(target.email)) {
    if (!existing) {
      fail(
        existingOnly
          ? `${target.email} does not exist. This run mints existing accounts only and never creates one.`
          : `${target.email} has not been created. Fresh identities are created by the ` +
              "owner only (prod-qa-fresh-provision.yml); the walk never creates an account.",
      );
      return;
    }
  }

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: target.email,
  });
  if (linkErr || !link?.properties?.email_otp) {
    fail(
      `generateLink failed: ${linkErr?.message ?? "no email_otp"}. ` +
        "Has the account been provisioned (scripts/prod-qa-provision.ts)?",
    );
    return;
  }

  const anon = createClient(target.origin, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: sess, error: vErr } = await anon.auth.verifyOtp({
    email: target.email,
    token: link.properties.email_otp,
    type: "magiclink",
  });
  if (vErr || !sess?.session) {
    fail(`verifyOtp failed: ${vErr?.message ?? "no session"}`);
    return;
  }

  // The session's OWN account is checked again before anything is written: the
  // magic link targets the address, not the id checked above, so an account
  // registered at the address after that lookup (or one the link just created
  // without the mark) never gets its session stored.
  const sessionUser = sess.session.user;
  if (
    (sessionUser.app_metadata as Record<string, unknown> | undefined)?.qa_synthetic !== true ||
    (existing !== null && sessionUser.id !== existing.id)
  ) {
    fail(
      "the session belongs to an account that is not the checked synthetic one (no app_metadata.qa_synthetic = true, " +
        "or a different account than the one looked up). Refusing: no session file is written and nothing was changed.",
    );
    return;
  }

  // @supabase/ssr stores the session as `sb-<ref>-auth-token`, value
  // `base64-` + base64url(JSON). Same formula as the local mint — the cookie
  // NAME comes from the Supabase host, the DOMAIN from the app host.
  const cookieName = `sb-${new URL(target.origin).host.split(".")[0]}-auth-token`;
  const value =
    "base64-" +
    Buffer.from(JSON.stringify(sess.session))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  const MAX = 3180;
  const base = {
    domain: APP_HOST,
    path: "/",
    expires: Math.floor(Date.now() / 1000) + 60 * 60,
    httpOnly: false,
    secure: true,
    sameSite: "Lax" as const,
  };
  const cookies =
    encodeURIComponent(value).length <= MAX
      ? [{ name: cookieName, value, ...base }]
      : chunk(value, 3000).map((part, i) => ({
          name: `${cookieName}.${i}`,
          value: part,
          ...base,
        }));

  // Proven contained and ignored in step 3, before the session existed.
  // Owner-only (0600): the file holds a live session.
  writeFileSync(out.path, JSON.stringify({ cookies, origins: [] }, null, 2), { mode: 0o600 });
  chmodSync(out.path, 0o600);

  // Metadata only — never the token.
  const user = sess.session.user;
  console.info(
    `[prod-qa-mint] minted for ${user.email} ` +
      `(id=${user.id.slice(0, 8)}…), ${cookies.length} cookie(s) → ${out.path}`,
  );
  console.info(
    "[prod-qa-mint] this file holds a REAL session. It is gitignored; do not " +
      "commit it, attach it to a report, or ship it inside a trace.",
  );
}

function chunk(s: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}

function fail(message: string): void {
  console.error(`\n[prod-qa-mint] REFUSED\n${message}\n`);
  process.exitCode = 1;
}

main().catch((err) => {
  if (err instanceof UnsafeStorageTargetError) {
    // Refused on the OUTPUT PATH, before generateLink: nothing to rotate.
    fail(
      `${err.message}\n${STORAGE_TARGET_REFUSAL_CODE} — no session was ` +
        "minted, no file was written and no token was printed.",
    );
    return;
  }
  console.error("[prod-qa-mint] FAILED:", (err as Error).message ?? String(err));
  process.exit(1);
});
