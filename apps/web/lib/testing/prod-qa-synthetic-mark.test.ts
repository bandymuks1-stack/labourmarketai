import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { isQaSyntheticMarked, syntheticMarkRefusal, type AdminUserReader } from "./prod-qa-synthetic-mark";

/**
 * An EXISTING account at a QA address is acted on (provisioned, revoked, signed
 * in to) only when it carries app_metadata.qa_synthetic = true (independent
 * review 2026-12-08: someone may register a QA address through the public form
 * before the owner provisions it). Fail closed, never modify it.
 */
const WEB = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

function reader(result: Awaited<ReturnType<AdminUserReader["auth"]["admin"]["getUserById"]>> | Error) {
  const getUserById = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { admin: { auth: { admin: { getUserById } } } as AdminUserReader, getUserById };
}

describe("isQaSyntheticMarked", () => {
  it("accepts only the boolean true", () => {
    expect(isQaSyntheticMarked({ qa_synthetic: true })).toBe(true);
    for (const v of [false, "true", 1, null, undefined, {}]) expect(isQaSyntheticMarked({ qa_synthetic: v })).toBe(false);
    expect(isQaSyntheticMarked({})).toBe(false);
    expect(isQaSyntheticMarked(null)).toBe(false);
    expect(isQaSyntheticMarked(undefined)).toBe(false);
  });
});

describe("syntheticMarkRefusal (reads only, fails closed)", () => {
  const ID = "12345678-aaaa-bbbb-cccc-1234567890ab";

  it("passes a marked account", async () => {
    const { admin } = reader({ data: { user: { app_metadata: { qa_synthetic: true } } }, error: null });
    expect(await syntheticMarkRefusal(admin, ID)).toBeNull();
  });

  it("refuses an unmarked account (e.g. registered through the public form)", async () => {
    const { admin } = reader({ data: { user: { app_metadata: { provider: "email" } } }, error: null });
    const r = await syntheticMarkRefusal(admin, ID);
    expect(r).toMatch(/does NOT carry app_metadata\.qa_synthetic = true/);
    expect(r).toMatch(/nothing was changed/);
    expect(r).not.toContain(ID); // short prefix only
  });

  it("refuses a string mark", async () => {
    const { admin } = reader({ data: { user: { app_metadata: { qa_synthetic: "true" } } }, error: null });
    expect(await syntheticMarkRefusal(admin, ID)).not.toBeNull();
  });

  it("refuses when the account cannot be read (error, no user, throw)", async () => {
    for (const r of [
      reader({ data: null, error: { message: "boom" } }),
      reader({ data: { user: null }, error: null }),
      reader(new Error("network")),
    ]) {
      expect(await syntheticMarkRefusal(r.admin, ID)).toMatch(/could not be read; refusing|could not be read \(.*\); refusing/);
    }
  });

  it("only reads: the reader exposes getUserById and nothing else is called", async () => {
    const { admin, getUserById } = reader({ data: { user: { app_metadata: {} } }, error: null });
    await syntheticMarkRefusal(admin, ID);
    expect(getUserById).toHaveBeenCalledTimes(1);
    expect(getUserById).toHaveBeenCalledWith(ID);
  });
});

describe("every script that acts on an existing QA account checks the mark first", () => {
  /** The refusal must sit after the lookup and before the first write/sign-in. */
  function pinOrder(rel: string, firstAction: RegExp): void {
    const src = read(rel);
    expect(src, rel).toMatch(/import \{ syntheticMarkRefusal \} from "\.\.\/lib\/testing\/prod-qa-synthetic-mark";/);
    const lookup = src.indexOf("await findAuthUserByEmail(admin, target.email)");
    const check = src.indexOf("await syntheticMarkRefusal(admin, existing.id)");
    const action = src.search(firstAction);
    expect(lookup, rel).toBeGreaterThan(-1);
    expect(check, rel).toBeGreaterThan(lookup);
    expect(action, rel).toBeGreaterThan(check);
    // The check is unconditional on the account existing (not limited to one branch or identity).
    // Anchored at both ends: only comments may sit between the lookup and the check, so the
    // check cannot be wrapped in another condition.
    expect(src.slice(lookup, check), rel).toMatch(
      /^await findAuthUserByEmail\(admin, target\.email\);\s*(\/\/[^\n]*\s*)*if \(existing\) \{\s*const refusal = $/,
    );
    // A refusal stops the script.
    expect(src.slice(check, check + 160), rel).toMatch(/if \(refusal\)\s*(\{\s*fail\(refusal\);\s*return;|return fail\(refusal\))/);
  }

  it("session mint: before any magic link is generated", () => {
    pinOrder("scripts/prod-qa-mint-session.ts", /generateLink\(/);
  });

  it("session mint: the minted session's own account is re-checked before the file is written", () => {
    const src = read("scripts/prod-qa-mint-session.ts");
    const verify = src.indexOf("anon.auth.verifyOtp(");
    const recheck = src.indexOf("const sessionUser = sess.session.user;");
    const write = src.indexOf("writeFileSync(out.path");
    expect(verify).toBeGreaterThan(-1);
    expect(recheck).toBeGreaterThan(verify);
    expect(write).toBeGreaterThan(recheck);
    const block = src.slice(recheck, write);
    expect(block).toMatch(/\?\.qa_synthetic !== true \|\|\s*\(existing !== null && sessionUser\.id !== existing\.id\)/);
    expect(block).toMatch(/\) \{\s*fail\([\s\S]*?\);\s*return;\s*\}/);
  });

  it("owner provisioning: before revoke, the already-provisioned branch and the Living CV completion", () => {
    pinOrder("scripts/prod-qa-provision.ts", /if \(revoke\) \{/);
    const src = read("scripts/prod-qa-provision.ts");
    const check = src.indexOf("await syntheticMarkRefusal(admin, existing.id)");
    expect(src.indexOf("updateUserById(existing.id")).toBeGreaterThan(check);
    expect(src.indexOf("await markLivingCvOnboarded(admin, existing.id)")).toBeGreaterThan(check);
  });

  it("invited provisioning: before revoke, the referral and any reuse", () => {
    pinOrder("scripts/prod-qa-invited.ts", /if \(revoke\) \{/);
    const src = read("scripts/prod-qa-invited.ts");
    const check = src.indexOf("await syntheticMarkRefusal(admin, existing.id)");
    expect(src.indexOf('admin.rpc("receive_external_referral_v1"')).toBeGreaterThan(check);
  });
});
