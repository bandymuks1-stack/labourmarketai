import { randomBytes } from "node:crypto";

import { test, expect, type BrowserContext, type Page } from "./prod-walk";
import { qaApi } from "./prod-qa-api";
import { QA_REGISTRATION_ADDRESS, assertSyntheticAddress, imapConfigured, nextUid, waitForMailLink } from "./prod-qa-imap";
import { pickProfessionAndProveReload } from "./onboarding-profession-reload";

/**
 * PRODUCTION — ONE REAL SIGN-UP THROUGH THE FORM, END TO END (function
 * register 1.1; FN-1.12, 2026-12-08).
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=signup-form),
 * dispatch only, never in the rotation. Every other production walk signs in
 * to an account the owner created; this is the ONE walk that creates an
 * account, so each dispatch is the owner's own decision. Its address is the
 * registration walks' own `qa.registration@labourmarket.ai` (an owner-made
 * alias of the read-only QA mailbox); `qa.invited@` and its rows are not
 * touched. Before it the owner stores ONE synthetic partner referral for that
 * address (`prod-qa-invited-provision.yml`, provision-registration-referral) —
 * no account. The workflow runs `scripts/prod-qa-signup-form.ts --precheck`
 * before the walk (stops when an account with the address already exists) and
 * `--cleanup` after it, pass or fail.
 *
 *   S-1  /en/auth/signup on a 390 px phone: the form takes the synthetic
 *        address and a random password and answers "check your e-mail";
 *   S-2  the ONE confirmation mail arrives in the QA mailbox (read-only) and
 *        its link, opened in the same browser, lands on onboarding; the
 *        address is now proven, so the person's own invitation list shows
 *        exactly one join_platform invitation — the synthetic referral;
 *   S-3  onboarding as a person who wants work: a registry profession is
 *        picked and SURVIVES A RELOAD (still listed, still in the draft), then
 *        name and country; it ends on the dashboard and the profession is
 *        stored on the worker;
 *   S-4  the worker profile opens for the new worker;
 *   S-5  the invitation is linked to the person exactly once: accepted (by
 *        onboarding, or here on the network page when it is still pending),
 *        no longer pending, and a second accept answers `already_accepted`;
 *   S-6  sign out (the dashboard sends the visitor to sign-in), then sign in
 *        again with the password: the invitation is STILL accepted once —
 *        nothing pending, a further accept answers `already_accepted`.
 *
 * Clean-up: the acceptance writes append-only audit rows, so the account is
 * never deleted by a script. The person's own session requests and confirms
 * the deletion through the two privacy functions the privacy page calls
 * (the sign-in above is fresh); the platform's erasure runner removes it after
 * the grace period. `--cleanup` marks it synthetic, bans it and fails the job
 * when the confirmation is missing.
 *
 * No discoverability consent, no journal entry and no company role. Analytics
 * stays refused (the walk's default consent seed). The password is random per
 * run, held only in memory and never printed; the mailed link carries a
 * one-time code, so its URL is never put in an error.
 */
const ADDRESS = QA_REGISTRATION_ADDRESS;
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const ENABLED = process.env.PROD_QA_WALK === "1" && process.env.PROD_QA_SIGNUP_WALK === "1" && imapConfigured();
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with spec=signup-form and the QA mailbox secrets");
// One mail (up to 3 min) plus the form, the link, onboarding, the profile, the
// network page and a second sign-in.
test.describe.configure({ mode: "serial", timeout: 420_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const PHONE = { width: 390, height: 844 };
const NAME = "QA-SYNTHETIC Sign-up walk";
// Anyone can send mail TO the synthetic address, so only an HTTPS link to this
// site or to its auth project is ever followed.
const TRUSTED_HOSTS = [process.env.E2E_BASE_URL, process.env.PROD_QA_SUPABASE_URL]
  .filter((v): v is string => Boolean(v))
  .map((v) => new URL(v).host);
const CONFIRM_LINK = (u: string) => {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  return url.protocol === "https:" && TRUSTED_HOSTS.includes(url.host) && /verify|callback|token/.test(u);
};
const password = () => `Qa-${randomBytes(18).toString("base64url")}!9`;

/**
 * The browser's own session token — refused unless it is the synthetic
 * person's and was issued by the production auth project. Never printed.
 */
async function sessionToken(ctx: BrowserContext): Promise<string> {
  const raw = (await ctx.cookies())
    .filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
    .map((c) => c.value)
    .join("");
  if (!raw) throw new Error("the browser holds no session");
  const b64 = raw.startsWith("base64-") ? raw.slice(7) : raw;
  const token = (JSON.parse(Buffer.from(b64.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { access_token?: string })
    .access_token;
  if (!token) throw new Error("the browser session carries no access token");
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string; iss?: string };
  const issuer = process.env.PROD_QA_SUPABASE_URL ? `${new URL(process.env.PROD_QA_SUPABASE_URL).origin}/` : "";
  if ((claims.email ?? "").toLowerCase() !== ADDRESS || !issuer || !(claims.iss ?? "").startsWith(issuer)) {
    throw new Error("refused: the browser session is not the synthetic person's production session");
  }
  return token;
}

function subOf(token: string): string {
  return (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub: string }).sub;
}

async function pendingJoinPlatform(token: string): Promise<{ ids: string[]; unverified: boolean }> {
  const r = await qaApi("/rest/v1/rpc/list_invitations_for_me_v1", token, { method: "POST", body: {} });
  expect(r.status, "my invitations answered").toBe(200);
  const body = (await r.json()) as { items?: { id: string; invitation_type: string }[]; email_unverified?: boolean };
  return {
    ids: (body.items ?? []).filter((i) => i.invitation_type === "join_platform").map((i) => i.id),
    unverified: body.email_unverified === true,
  };
}

async function acceptById(token: string, id: string): Promise<string> {
  const r = await qaApi("/rest/v1/rpc/accept_invitation_by_id_v2", token, { method: "POST", body: { p_invitation_id: id } });
  expect(r.status, "accepting answered").toBe(200);
  return String(((await r.json()) as { outcome?: string }).outcome ?? "");
}

async function noSidewaysScroll(page: Page, where: string): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `${where} is wider than the phone`).toBeLessThanOrEqual(inner + 1);
}

/** The person's own deletion, through the two functions the privacy page
 *  calls. Acts only on the synthetic person's own fresh session. */
async function confirmOwnDeletion(token: string): Promise<"confirmed" | "reauth_required" | "failed"> {
  const submitted = await qaApi("/rest/v1/rpc/submit_privacy_request_v1", token, {
    method: "POST",
    body: { p_request_type: "account_deletion", p_note: `QA-SYNTHETIC sign-up walk clean-up (${RUN})` },
  });
  if (submitted.status !== 200 && !/too_many_open/.test(await submitted.text())) return "failed";
  const confirmed = await qaApi("/rest/v1/rpc/privacy_confirm_account_deletion_v1", token, { method: "POST", body: {} });
  if (confirmed.status !== 200) return "failed";
  const body = (await confirmed.json()) as { ok?: boolean; error?: string };
  return body.ok ? "confirmed" : body.error === "reauth_required" ? "reauth_required" : "failed";
}

test("S-1..S-6 (1.1, FN-1.12). sign-up, one confirmation, onboarding keeps the profession, profile, sign out and in, the invitation accepted once", async ({ browser }) => {
  assertSyntheticAddress(ADDRESS);
  // The link's one-time code is bound to the browser that signed up, so the
  // whole walk is one context.
  const ctx = await browser.newContext({ locale: "en-GB", viewport: PHONE, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  // Held only in memory; never printed.
  const secret = password();
  let invitationId = "";
  try {
    const since = await nextUid();

    await test.step("S-1. the form takes the address and answers: check your e-mail", async () => {
      await page.goto("/en/auth/signup");
      await page.locator('input[name="email"]').fill(ADDRESS);
      // A failed fill repeats the typed value in Playwright's call log, and
      // walk errors land in public artefacts: keep neither message nor cause.
      let filled = true;
      try {
        await page.locator('input[name="password"]').fill(secret);
        await page.locator('input[name="confirm_password"]').fill(secret);
      } catch {
        filled = false;
      }
      if (!filled) throw new Error("the sign-up password fields could not be filled (details withheld: they repeat the password)");
      await page.locator('form button[type="submit"]').first().click();
      await expect(page.getByTestId("signup-check-email"), "the form says a confirmation mail was sent").toBeVisible({ timeout: 60_000 });
      await noSidewaysScroll(page, "the check-your-e-mail screen");
    });

    await test.step("S-2. the one confirmation mail arrives; its link opens onboarding and proves the address", async () => {
      const mail = await waitForMailLink(ADDRESS, since, CONFIRM_LINK);
      console.info(`[signup-form] confirmation mail after ${mail.seconds} s`);
      let opened = true;
      try {
        await page.goto(mail.link);
        await page.waitForURL(/\/(en|lt)\/onboarding/, { timeout: 60_000 });
      } catch {
        opened = false;
      }
      if (!opened) throw new Error("the confirmation link did not open onboarding (URL withheld: it carries a one-time code)");
      const token = await sessionToken(ctx);
      const mine = await pendingJoinPlatform(token);
      console.info(`[signup-form] after the confirmation: unverified=${mine.unverified} join_platform pending=${mine.ids.length}`);
      expect(mine.unverified, "the one confirmation proved the address").toBe(false);
      expect(
        mine.ids.length,
        "exactly one synthetic referral waits for the new person (the owner's provision-registration-referral)",
      ).toBe(1);
      invitationId = mine.ids[0];
    });

    let slug = "";
    await test.step("S-3. onboarding keeps the profession across a reload and ends on the dashboard", async () => {
      // A verified person with a platform referral starts on step 2: the role is not asked again.
      const intent = page.getByTestId("onboarding-intent-work");
      const name = page.getByTestId("onboarding-display-name");
      await expect(intent.or(name).first(), "onboarding opened on one of its steps").toBeVisible();
      const roleAsked = await intent.isVisible();
      console.info(`[signup-form] role question asked=${roleAsked}`);
      if (roleAsked) {
        await intent.click();
        await expect(intent).toHaveAttribute("aria-pressed", "true");
        await page.getByTestId("onboarding-intents-continue").click();
      }
      await expect(name).toBeVisible();
      slug = await pickProfessionAndProveReload(page, "Bricklay", {
        forbiddenInDraft: "QA-SYNTHETIC",
        onStep2: () => page.getByTestId("onboarding-display-name").isVisible().catch(() => false),
      });
      console.info(`[signup-form] profession ${slug} kept across a reload`);
      // The name is never in the draft, so it is typed after the reload.
      await page.getByTestId("onboarding-display-name").fill(NAME);
      await page.getByTestId("onboarding-country").click();
      await page.getByRole("option", { name: /^(Lithuania|Lietuva)$/ }).first().click();
      await page.getByTestId("onboarding-submit").click();
      await page.waitForURL(/\/(en|lt)\/dashboard(?:$|[/?#])/, { timeout: 60_000 });
      await expect(page.getByRole("main"), "the dashboard renders for the new worker").toBeVisible({ timeout: 30_000 });
      await noSidewaysScroll(page, "the first dashboard");

      // The profession was stored on the worker, not only kept in the browser.
      const token = await sessionToken(ctx);
      const w = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(subOf(token))}`, token);
      expect(w.status).toBe(200);
      const [worker] = (await w.json()) as { id: string }[];
      expect(worker, "the person has a worker row").toBeTruthy();
      const pr = await qaApi(`/rest/v1/professions?select=id&slug=eq.${encodeURIComponent(slug)}`, token);
      expect(pr.status).toBe(200);
      const [profession] = (await pr.json()) as { id: string }[];
      expect(profession, "the picked profession is a registry row").toBeTruthy();
      const wp = await qaApi(
        `/rest/v1/worker_professions?select=profession_id&worker_id=eq.${worker.id}&profession_id=eq.${profession.id}`,
        token,
      );
      expect(wp.status).toBe(200);
      expect(((await wp.json()) as unknown[]).length, "the profession picked before the reload is stored on the worker").toBe(1);
    });

    await test.step("S-4. the worker profile opens for the new worker", async () => {
      await page.goto("/en/dashboard/profile");
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
      expect(new URL(page.url()).pathname, "the profile is not sent back to onboarding").toMatch(/\/(en|lt)\/dashboard\/profile/);
      await expect(page.getByRole("main"), "the worker profile renders").toBeVisible({ timeout: 30_000 });
      await noSidewaysScroll(page, "the worker profile");
    });

    await test.step("S-5. the invitation is linked exactly once", async () => {
      const token = await sessionToken(ctx);
      if ((await pendingJoinPlatform(token)).ids.includes(invitationId)) {
        // Onboarding did not accept it: the person accepts it on the network page.
        await page.goto("/en/dashboard/network");
        await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
        const row = page.getByRole("main").getByTestId(`incoming-invitation-${invitationId}`);
        await expect(row, "the network page lists the invitation").toBeVisible({ timeout: 30_000 });
        await row.getByTestId(`incoming-invitation-accept-${invitationId}`).click();
        await expect(page.getByRole("main").getByTestId("incoming-invitations-notice")).toBeVisible({ timeout: 30_000 });
      }
      const after = await pendingJoinPlatform(token);
      console.info(`[signup-form] join_platform pending after accepting=${after.ids.length}`);
      expect(after.ids, "the invitation is no longer pending").not.toContain(invitationId);
      expect(await acceptById(token, invitationId), "an accepted invitation cannot be accepted again").toBe("already_accepted");
    });

    await test.step("S-6. sign out, sign in again: the invitation is still accepted once", async () => {
      await page.goto("/en/auth/logout");
      await page.waitForURL(/\/(en|lt)\/auth\/login/, { timeout: 30_000 });
      await page.goto("/en/dashboard");
      await page.waitForURL(/\/(en|lt)\/auth\/login/, { timeout: 30_000 });

      await page.locator('input[name="email"]').fill(ADDRESS);
      let filled = true;
      try {
        await page.locator('input[name="password"]').fill(secret);
      } catch {
        filled = false;
      }
      if (!filled) throw new Error("the sign-in password field could not be filled (details withheld: they repeat the password)");
      const answer = page.waitForResponse((r) => r.url().includes("/auth/v1/token") && r.request().method() === "POST", {
        timeout: 30_000,
      });
      await page.locator('form button[type="submit"]').first().click();
      expect((await answer).status(), "the sign-up password signs in again").toBe(200);
      await page.waitForURL(/\/(en|lt)\/dashboard(?:$|[/?#])/, { timeout: 60_000 });

      const token = await sessionToken(ctx);
      const again = await pendingJoinPlatform(token);
      expect(again.ids, "nothing is pending after signing in again").not.toContain(invitationId);
      expect(again.ids.length, "no other join_platform invitation appeared").toBe(0);
      expect(await acceptById(token, invitationId), "still accepted exactly once").toBe("already_accepted");
    });
  } finally {
    // The person's own deletion, pass or fail, with the freshest session the
    // browser holds; --cleanup checks it was confirmed.
    try {
      const outcome = await confirmOwnDeletion(await sessionToken(ctx));
      console.info(`[signup-form] clean-up: account deletion ${outcome}`);
    } catch {
      console.info("[signup-form] clean-up: no session to request the deletion with; --cleanup reports it");
    }
    await ctx.close();
  }
});
