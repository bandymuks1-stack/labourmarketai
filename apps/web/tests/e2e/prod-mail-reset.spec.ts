import { randomBytes } from "node:crypto";

import { test, expect, type Browser, type Page } from "./prod-walk";

import { qaAppOrigin } from "./prod-qa-api";
import { assertSyntheticAddress, imapConfigured, nextUid, waitForMailLink } from "./prod-qa-imap";

/**
 * PRODUCTION — A FORGOTTEN PASSWORD, PROVEN BY THE MAIL THAT REALLY ARRIVES
 * (function 1.3, journey J-16; owner decision D-4 option A, 2026-11-01).
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=mail-reset), on the
 * selected desktop or touch viewport, for ONE synthetic address whose mail lands in the owner's
 * synthetic QA mailbox. The mailbox is read through `prod-qa-imap.ts`
 * (read-only EXAMINE + BODY.PEEK, synthetic addresses only).
 *
 *   R-1  forgot password → the reset mail arrives in the QA mailbox → its link
 *        opens the new-password form → a fresh random password is saved →
 *        that password signs in;
 *   R-2  a second reset (after the auth mail cool-down) sets another random
 *        password: the R-1 password is now refused by auth, the new one works.
 *
 * The passwords are random per run, held only in memory and never printed.
 * Nothing else about the account changes — except that this passwordless
 * synthetic account keeps the last random password, which nobody knows.
 *
 * The address is the registration walks' own `qa.registration@` (FN-1.12,
 * 2026-12-08), an owner-made alias of the QA mailbox without a plus tag (the
 * mailbox host refuses plus addresses; owner D-4 result 2026-11-02). It moved
 * off `qa.invited@`, whose account and rows are left as they are. Run this walk
 * after the owner's provision-registration and BEFORE spec=invited-worker, whose
 * clean-up erases that account. That account has no role yet, so after the
 * reset the site may land it on onboarding instead of the dashboard.
 */
const ADDRESS = process.env.PROD_QA_MAIL_ADDRESS ?? "qa.registration@labourmarket.ai";
const ENABLED = process.env.PROD_QA_WALK === "1" && imapConfigured() && Boolean(process.env.PROD_QA_SUPABASE_URL);
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with the QA mailbox secrets (owner D-4)");
// Two mails, each up to 3 min, plus the 65 s cool-down between them.
test.describe.configure({ mode: "serial", timeout: 420_000, retries: 0 });
test.use({ actionTimeout: 30_000, trace: "off", video: "off", screenshot: "off" });

// Anyone can send mail TO the synthetic address, so only a link to this site or
// to its auth project is ever followed.
const TRUSTED_HOSTS = [process.env.E2E_BASE_URL, process.env.PROD_QA_SUPABASE_URL]
  .filter((v): v is string => Boolean(v))
  .map((v) => new URL(v).host);
const RESET_LINK = (u: string) => {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  // HTTPS only: a plain-http link is never followed, whatever its host.
  return url.protocol === "https:" && TRUSTED_HOSTS.includes(url.host) && /verify|callback|recovery|reset-password|token/.test(u);
};
const password = () => `Qa-${randomBytes(18).toString("base64url")}!9`;

async function resetPage(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ locale: "lt-LT" });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

async function signIn(page: Page, secret: string): Promise<number> {
  await page.goto("/lt/auth/login");
  let addressFilled = true;
  try {
    await page.locator('input[name="email"]').fill(ADDRESS);
  } catch {
    addressFilled = false;
  }
  if (!addressFilled) throw new Error("the sign-in email field could not be filled (details withheld: they repeat the address)");
  // A failed fill repeats the typed value in Playwright's call log, and walk
  // errors land in public artefacts: replace it with an error that keeps
  // neither the message nor the cause.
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
  return (await answer).status();
}

/** forgot password → mail → link → new password saved. Returns the mail's delay. */
async function resetTo(page: Page, secret: string): Promise<number> {
  const since = await nextUid();
  await page.goto("/lt/auth/forgot-password");
  let addressFilled = true;
  try {
    await page.locator('input[type="email"][name="email"]').fill(ADDRESS);
  } catch {
    addressFilled = false;
  }
  if (!addressFilled) throw new Error("the reset email field could not be filled (details withheld: they repeat the address)");
  await page.locator('form button[type="submit"]').first().click();
  const mail = await waitForMailLink(ADDRESS, since, RESET_LINK);
  // The link carries a live recovery token, and a Playwright navigation error
  // repeats the URL in its message and call log, which the walk publishes as
  // an artefact. Replace any such error with one that keeps neither.
  const origin = qaAppOrigin();
  const resetForm = (url: URL) => url.origin === origin && url.pathname === "/lt/auth/reset-password";
  let opened = true;
  try {
    await page.goto(mail.link);
    // The direct link opens the form. The recovery template first requires
    // an explicit confirmation on our own site, just as in isolated S-6b.
    await page.waitForURL(
      (url) => resetForm(url) || (url.origin === origin && url.pathname === "/lt/auth/forgot-password"),
      { timeout: 60_000 },
    );
    if (!resetForm(new URL(page.url()))) {
      const confirm = page
        .locator('form[data-recovery-confirm][method="post"][action="/lt/auth/callback"]')
        .getByRole("button");
      await confirm.waitFor({ state: "visible" });
      if (await page.locator('input[name="confirm_password"]').count()) throw new Error("Unexpected password field");
      const [posted] = await Promise.all([
        page.waitForResponse((response) =>
          response.url() === origin + "/lt/auth/callback" && response.request().method() === "POST",
        ),
        confirm.click(),
      ]);
      if (posted.status() !== 303) throw new Error("Recovery confirmation failed");
      await page.waitForURL(resetForm, { timeout: 60_000 });
    }
  } catch {
    opened = false;
  }
  if (!opened) throw new Error("the reset link did not open the new-password form (URL withheld: it carries a token)");
  // The form page's own URL may still carry the recovery session, so its
  // errors are withheld the same way.
  let saved = true;
  try {
    await page.locator('input[name="password"]').fill(secret);
    await page.locator('input[name="confirm_password"]').fill(secret);
    await page.locator('form button[type="submit"]').first().click();
    await page.waitForURL(/\/lt\/(auth\/login|dashboard|onboarding)/, { timeout: 60_000 });
  } catch {
    saved = false;
  }
  if (!saved) throw new Error("the new password was not saved (details withheld: the page URL may carry a token)");
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, "the page after the reset is wider than the selected screen").toBeLessThanOrEqual(inner + 1);
  await page.goto("/lt/auth/logout");
  return mail.seconds;
}

let first = "";

test("R-1 (1.3). forgot password: the mail arrives, its link sets a new password that signs in", async ({ browser }) => {
  assertSyntheticAddress(ADDRESS);
  const { page, close } = await resetPage(browser);
  try {
    first = password();
    const seconds = await resetTo(page, first);
    console.info(`[mail-reset] R-1 reset mail arrived after ~${seconds} s`);
    expect(await signIn(page, first), "the new password signs in").toBe(200);
    await page.goto("/lt/auth/logout");
  } finally {
    await close();
  }
});

test("R-2 (1.3). a second reset: the earlier password is refused, the new one works", async ({ browser }) => {
  test.skip(!first, "R-1 did not set a password");
  // Auth refuses a second recovery mail to the same person inside 60 s.
  await new Promise((ok) => setTimeout(ok, 65_000));
  const { page, close } = await resetPage(browser);
  try {
    const second = password();
    const seconds = await resetTo(page, second);
    console.info(`[mail-reset] R-2 reset mail arrived after ~${seconds} s`);
    expect(await signIn(page, first), "the earlier password is refused by auth").toBe(400);
    expect(await signIn(page, second), "the new password signs in").toBe(200);
    await page.goto("/lt/auth/logout");
  } finally {
    await close();
  }
});
