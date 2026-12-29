import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Frame, type Locator, type Page, type Route } from "./prod-walk";
import { closeOpenSyntheticNeedsOrFail } from "./prod-synthetic-needs";

import { bearerOf, qaApi, subOf } from "./prod-qa-api";
import { ORGANIZATION_PLAN_KEY } from "../../lib/billing/plans";
import { PAID_SERVICES_TERMS } from "../../lib/billing/paid-terms-core";
import lt from "../../messages/lt.json";
import { PROD_QA_MANAGER_EMAIL, PROD_QA_OWNER_EMAIL } from "../../lib/testing/prod-qa-guard";
import { chooseDemandCountryIfEmpty } from "./demand-country";

/**
 * PRODUCTION BILLING IN STRIPE TEST MODE — owner area 13 (Payments). Every step
 * is what a person does in Chrome; every assertion is what that person sees
 * after a fresh load.
 *
 * DISPATCHED ONLY AFTER THE OWNER ARMS STRIPE TEST MODE
 * (`ops/vps/lm-stripe-arm.sh test`) with a QA-SYNTHETIC organization in
 * BILLING_PILOT_ORGANIZATION_IDS. Unarmed, step 0 FAILS with `billing_not_armed`
 * — a skipped walk is not proof. Armed in LIVE mode, step 0 aborts with
 * `live_mode_refused` before any checkout click; no card is ever entered unless
 * the hosted page is proven to be a Stripe TEST session (`proveStripeTestMode`:
 * the `cs_test_` session in the URL AND Stripe's own test badge).
 *
 * Registry processes walked (owner area 13):
 *   7.4  Stripe test checkout / portal / refresh / webhook — the armed chain end to end
 *   7.2  The original, pre-sale FREE organization retains its existing open-need capacity
 *   7.15 Subscription checkout for the one approved paid plan — Stripe Checkout, billing address
 *   7.16 Webhook signature verification and test/live mode check — the plan appears only via the webhook
 *   7.17 No double charge — a second checkout for the same organization is refused
 *   7.3 / 7.22 The named START plan and working need creation; the new-organization ceiling is walked in isolation
 *   7.18 Payment confirmation and cancellation change the organization's rights
 *   7.21 Billing portal — opens for the payer, cancellation inside the portal
 *   7.19 Refunds — MANUAL (Stripe Dashboard), annotated, never automated here
 *
 * Cast (`lib/testing/prod-qa-guard.ts`, all synthetic):
 *   owner    qa.owner+multiw   — owns "QA-SYNTHETIC Alfa": the PAYER (default pilot organization)
 *   manager  qa.manager+multiw — owns "QA-SYNTHETIC Gama": the OTHER organization
 *   worker   qa.worker+multiw  — an employee of Alfa without billing authority
 * `PROD_QA_BILLING_ORG=gama` swaps payer and other organization when the owner
 * put Gama (not Alfa) in the pilot list. Nothing else is configurable.
 *
 * Idempotent: every need carries the run id and is closed by the walk; step 0
 * closes the needs earlier runs left open and cancels a subscription an
 * earlier failed run left behind (through the same portal a person uses).
 * Failure messages carry states and counts only — never another company's
 * data, never a session, key, card or customer id.
 *
 * Evidence: each step pushes `test.info().annotations` of type `evidence`
 * (statuses, counts, hosts — no ids, no secrets); the workflow's JSON result
 * carries them, so the run artefact is the per-process proof.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const SUPA = process.env.PROD_QA_SUPABASE_URL ?? "";
const ANON = process.env.PROD_QA_ANON_KEY ?? "";
const ALFA = "QA-SYNTHETIC Alfa";
const GAMA = "QA-SYNTHETIC Gama";
const BILLING_ORG = (process.env.PROD_QA_BILLING_ORG ?? "alfa").trim().toLowerCase();
const PAYER =
  BILLING_ORG === "gama"
    ? { slot: "manager", org: GAMA, email: PROD_QA_MANAGER_EMAIL }
    : { slot: "owner", org: ALFA, email: PROD_QA_OWNER_EMAIL };
const OTHER = BILLING_ORG === "gama" ? { slot: "owner", org: ALFA } : { slot: "manager", org: GAMA };
const NEED_LABEL = "QA-SYNTHETIC apmokėjimo patikra";
const NOTE = `QA-SYNTHETIC ${RUN}`;
// The account page names a plan by its localized catalog name (planBoundary.plans.*),
// never by its raw key; this walk runs on /lt, so it expects the lt name.
const PLAN_NAME = lt.planBoundary.plans[ORGANIZATION_PLAN_KEY];
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" &&
  SUPA !== "" &&
  ANON !== "" &&
  ["worker", "manager", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
// retries: 0 — a retried payment step would be a second checkout.
test.describe.configure({ mode: "serial", timeout: 300_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

/** The only two Stripe hosts this walk may ever be on. */
const STRIPE_CHECKOUT_HOST = "checkout.stripe.com";
const STRIPE_PORTAL_HOST = "billing.stripe.com";
// Only a direct child frame of the proven TEST Checkout document may use this origin.
const STRIPE_PAYMENT_FRAME_ORIGIN = "https://js.stripe.com";
/** Stripe's documented always-succeeds TEST card. No other card number is in this file. */
const STRIPE_TEST_CARD = "4242 4242 4242 4242";
const APP_HOST = new URL(process.env.E2E_BASE_URL ?? "https://labourmarket.ai").hostname;
/** Subscription states in which the order button is withheld (lib/billing/checkout-operations-core.ts). */
const HOLDS_SUBSCRIPTION = ["active", "trialing", "past_due", "unpaid", "incomplete"];
const POLL_MS = 90_000;

function evidence(description: string): void {
  test.info().annotations.push({ type: "evidence", description });
}

/**
 * A synthetic person's context. Stripe's hosted pages follow the browser
 * language; the payment contexts use English so the walk reads Stripe's own
 * words ("Test mode", "Cancel plan") — the app keeps `/lt/` from the path.
 */
async function as(browser: Browser, slot: string, locale = "lt-LT"): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale });
  return { ctx, page: await ctx.newPage() };
}

/** Make `orgName` the active workspace through the real header chip. */
async function useWorkspace(page: Page, orgName: string): Promise<void> {
  await page.goto("/lt/dashboard/company/people");
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  const menu = page.getByTestId("workspace-chip-menu");
  await menu.locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

interface BillingView {
  readonly state: string;
  readonly status: string;
  readonly section: Locator;
}

/** Open /lt/dashboard/account fresh, unfold "Your plan", read the billing section's states. */
async function openAccount(page: Page, organizationId?: string): Promise<BillingView> {
  const query = organizationId ? `?org=${encodeURIComponent(organizationId)}` : "";
  await page.goto(`/lt/dashboard/account${query}`);
  const fold = page.getByTestId("account-plan-fold");
  await expect(fold).toBeVisible({ timeout: 30_000 });
  if ((await fold.getAttribute("open")) === null) await fold.locator("summary").first().click();
  const section = page.getByTestId("account-billing-status");
  await expect(section).toBeVisible({ timeout: 30_000 });
  return {
    state: (await section.getAttribute("data-billing-state")) ?? "unknown",
    status: (await section.getAttribute("data-subscription-status")) ?? "unknown",
    section,
  };
}

/** The START order button (rendered `test-checkout-${planKey}`); BUSINESS /
 *  PREMIUM buttons may sit next to it once their price slots are set. */
function orderButton(page: Page): Locator {
  return page.getByTestId("account-billing-order").getByTestId("test-checkout-company_pilot");
}

/** OI-188: the order stays disabled until the Paid Services Terms and the
 *  business-buyer declaration are ticked — what a person does before paying. */
async function acceptPaidTerms(page: Page): Promise<void> {
  const order = page.getByTestId("account-billing-order");
  await order.getByTestId("paid-terms-accept-company_pilot").check();
  await order.getByTestId("paid-terms-business-company_pilot").check();
  await expect(orderButton(page)).toBeEnabled();
}

/**
 * Reload the account page until `want(status)` holds or POLL_MS passes. Where
 * the page itself offers "Refresh billing status" (only while it is waiting on
 * the provider) the walk presses it, as a person would. Returns the last view.
 */
async function pollAccount(page: Page, want: (status: string) => boolean, allowRefresh = true): Promise<BillingView> {
  const deadline = Date.now() + POLL_MS;
  let view = await openAccount(page);
  while (!want(view.status) && Date.now() < deadline) {
    const refresh = page.getByTestId("billing-refresh-button");
    if (allowRefresh && await refresh.isVisible().catch(() => false)) {
      await refresh.click();
      await expect(page.getByTestId("billing-refresh-status")).not.toBeEmpty({ timeout: 25_000 }).catch(() => undefined);
    }
    await page.waitForTimeout(5_000);
    view = await openAccount(page);
  }
  return view;
}

/** The open-needs usage line on the demand form: used / limit / remaining, or null when not shown. */
async function readUsage(page: Page): Promise<{ used: number; limit: number; atLimit: boolean } | null> {
  await page.goto("/lt/dashboard/company/needs?audience=need#demand-intake");
  await expect(page.getByTestId("demand-form")).toBeVisible({ timeout: 30_000 });
  const usage = page.getByTestId("demand-open-need-usage");
  if (!(await usage.isVisible().catch(() => false))) return null;
  const nums = ((await usage.innerText()).match(/\d+/g) ?? []).map(Number);
  return { used: nums[0] ?? -1, limit: nums[1] ?? -1, atLimit: (await usage.getAttribute("data-at-limit")) === "true" };
}

/** Post one run-tagged need through the canonical demand intake. */
async function createNeed(page: Page, n: number, phase = "paid"): Promise<"done" | "limit"> {
  await page.goto("/lt/dashboard/company/needs?audience=need#demand-intake");
  await page.getByTestId("demand-role").fill(`${NEED_LABEL} ${RUN} ${phase} #${n}`);
  await page.getByTestId("demand-description").fill(`${NOTE}: synthetic need for the production billing walk, 1 person.`);
  await page.getByTestId("demand-next").click();
  const size = page.getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("1");
  await chooseDemandCountryIfEmpty(page);
  await page.getByTestId("demand-next").click();
  await page.getByTestId("demand-create").click();
  const done = page.getByTestId("demand-done");
  const limit = page.getByTestId("demand-open-need-limit");
  await expect(done.or(limit)).toBeVisible({ timeout: 30_000 });
  return (await limit.isVisible()) ? "limit" : "done";
}

function needLinks(page: Page, text: string): Locator {
  return page.locator('a[href*="/dashboard/company/scouting?request="]', { hasText: text });
}

function requestIdOf(href: string | null): string {
  return /request=([0-9a-f-]{36})/.exec(href ?? "")?.[1] ?? "";
}

/** Close one need through the scouting page's own lifecycle control. */
async function closeNeed(page: Page, requestId: string): Promise<"closed" | "already-closed"> {
  await page.goto(`/lt/dashboard/company/scouting?request=${requestId}`);
  const controls = page.getByTestId("demand-lifecycle-controls").first();
  const unstructured = page.getByTestId("scouting-not-structured").first();
  await expect(controls.or(unstructured).first()).toBeVisible({ timeout: 30_000 });
  if (await controls.isVisible()) {
    if ((await controls.getAttribute("data-demand-status")) === "closed") return "already-closed";
    await controls.getByTestId("demand-close").click();
    await expect(controls).toHaveAttribute("data-demand-status", "closed", { timeout: 30_000 });
    return "closed";
  }
  // A need that names no trade: the scouting page draws its lifecycle controls
  // only for a structured need, so it is closed where the product offers that
  // for every submitted need — the chat workspace's candidates result
  // (`?result=candidates&demand=`, `company.close-demand`).
  await page.goto(`/lt/dashboard?result=candidates&demand=${requestId}`);
  const close = page.getByTestId("candidates-close-demand").filter({ visible: true }).first();
  const reopen = page.getByTestId("candidates-reopen-demand").filter({ visible: true }).first();
  await expect(close.or(reopen).first(), "the need's own close/reopen action").toBeVisible({ timeout: 60_000 });
  if (await reopen.isVisible()) return "already-closed";
  await close.click();
  const error = page.getByTestId("candidates-close-demand-error").first();
  await expect(reopen.or(error).first()).toBeVisible({ timeout: 30_000 });
  if (await error.isVisible()) throw new Error(`close refused: ${(await error.innerText()).slice(0, 120)}`);
  return "closed";
}

/** Close every need of this walk whose title carries `text`; returns [seen, closed]. */
async function closeNeedsMatching(page: Page, text: string): Promise<[number, number]> {
  await page.goto("/lt/dashboard/company/scouting");
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const ids = new Set<string>();
  for (const a of await needLinks(page, text).all()) {
    const id = requestIdOf(await a.getAttribute("href"));
    if (id) ids.add(id);
  }
  let closed = 0;
  for (const id of [...ids].slice(0, 10)) {
    if ((await closeNeed(page, id)) === "closed") closed += 1;
  }
  return [ids.size, closed];
}

/**
 * THE TEST-MODE PROOF. Throws unless the page is on the expected Stripe host,
 * the hosted session is a TEST one (`cs_test_` checkout session /
 * `session/test_` portal session — Stripe's own prefixes; a live session reads
 * `cs_live_` / `session/live_`) and, on Checkout, Stripe shows its test badge.
 * Called before ANY card field is touched.
 */
function onStripeHost(url: URL, host: string): boolean {
  return url.origin === "https://" + host && !url.username && !url.password;
}

function isTestPortalEntry(raw: unknown): raw is string {
  if (typeof raw !== "string" || !URL.canParse(raw)) return false;
  const url = new URL(raw);
  if (!onStripeHost(url, STRIPE_PORTAL_HOST) || raw !== url.href || url.hash) return false;
  if (url.pathname === "/p/session") return /^\?secret=test_[A-Za-z0-9_-]+$/.test(url.search);
  return !url.search && /^\/(?:p\/)?session\/test_[A-Za-z0-9_-]+\/?$/.test(url.pathname);
}

async function proveStripeTestMode(page: Page, kind: "checkout" | "portal", verifiedPortalDocument?: string): Promise<void> {
  const url = new URL(page.url());
  if (kind === "checkout") {
    expect(onStripeHost(url, STRIPE_CHECKOUT_HOST) && /^\/c\/pay\/cs_test_[a-zA-Z0-9]+$/.test(url.pathname), "verified TEST Checkout origin and path").toBe(true);
    expect(url.hostname, "the order button opened Stripe Checkout").toBe(STRIPE_CHECKOUT_HOST);
    expect(url.pathname, "live_mode_refused: the Checkout session is not a TEST session").toMatch(/\/cs_test_/);
    await expect(
      page.getByText(/^\s*(test mode|sandbox)\s*$/i).first(),
      "live_mode_refused: Stripe Checkout does not show its TEST MODE badge",
    ).toBeVisible({ timeout: 30_000 });
    evidence(`7.15 checkout host=${url.hostname} session=cs_test_ badge=test-mode`);
  } else {
    expect(url.hostname, "the manage button opened the Stripe customer portal").toBe(STRIPE_PORTAL_HOST);
    expect(onStripeHost(url, STRIPE_PORTAL_HOST), "the portal stayed on the pinned HTTPS origin").toBe(true);
    expect(isTestPortalEntry(url.href) && url.href === verifiedPortalDocument, "the current portal still has the issued TEST entry").toBe(true);
    if (url.pathname !== "/p/session") {
      expect(url.pathname, "live_mode_refused: the portal session is not a TEST session").toMatch(/\/session\/test_/);
    }
    const badge = await page
      .getByText(/^\s*(test mode|sandbox)\s*$/i)
      .first()
      .isVisible()
      .catch(() => false);
    evidence(`7.21 portal host=${url.hostname} session=test_ badge=${badge ? "test-mode" : "not-rendered"}`);
  }
}

/**
 * Pay on Stripe Checkout with the TEST card. The test-mode proof is the first
 * statement — no card field is touched before it passes (guard-pinned:
 * lib/guards/prod-billing-walk-safety.test.ts).
 */
async function payWithTestCard(page: Page): Promise<void> {
  await proveStripeTestMode(page, "checkout");
  const checkoutDocument = await page.evaluateHandle(() => document);
  const legacyCard = page.locator("#cardNumber");
  const legacyChoice = page.getByRole("button", { name: /^card$/i }).or(page.getByRole("radio", { name: /^card$/i })).first();
  let paymentFrame: Frame | undefined;
  await expect.poll(async () => {
    const matches: Frame[] = [];
    for (const frame of page.frames()) {
      if (frame.parentFrame() !== page.mainFrame() || new URL(frame.url(), page.url()).origin !== STRIPE_PAYMENT_FRAME_ORIGIN) continue;
      if (await frame.locator("#paymentForm-businessNameInput").isVisible()) matches.push(frame);
    }
    const legacy = await legacyCard.isVisible() || await legacyChoice.isVisible();
    if (matches.length + Number(legacy) !== 1) return false;
    paymentFrame = matches[0];
    return true;
  }, { message: "one supported Stripe checkout form", timeout: 30_000 }).toBe(true);
  const form: Page | Frame = paymentFrame ?? page;
  // An ElementHandle belongs to one document. A locator alone can retry on a
  // replacement document after iframe navigation. Bind each field before use.
  const doc = paymentFrame ? await paymentFrame.evaluateHandle(() => document) : checkoutDocument;
  const expectedOrigin = paymentFrame ? STRIPE_PAYMENT_FRAME_ORIGIN : "https://" + STRIPE_CHECKOUT_HOST;
  if (await doc.evaluate(d => d.location.origin) !== expectedOrigin) throw new Error("Unexpected payment document");
  const pinned = async (target: Locator, document = doc) => {
    const element = await target.elementHandle();
    if (!element || !await element.evaluate((e, d) => e.ownerDocument === d, document)) throw new Error("Payment document changed");
    return element;
  };
  const fillIfShown = async (selector: string, value: string) => {
    const field = form.locator(selector);
    if (await field.isVisible()) await (await pinned(field)).fill(value);
  };
  const email = page.locator("#email");
  if (await email.isVisible()) {
    await proveStripeTestMode(page, "checkout");
    const emailField = await pinned(email, checkoutDocument);
    if ((await emailField.inputValue()) === "") await emailField.fill(PAYER.email);
  }
  const card = paymentFrame ? form.locator("#payment-numberInput") : legacyCard;
  if (paymentFrame) {
    await (await pinned(form.locator("#paymentForm-businessNameInput"))).fill(PAYER.org);
    if (!(await card.isVisible())) await (await pinned(form.getByText("Card", { exact: true }))).click();
  } else if (!(await card.isVisible())) {
    await legacyChoice.click();
  }
  await expect(card, "Stripe Checkout shows the card form").toBeVisible({ timeout: 30_000 });
  await proveStripeTestMode(page, "checkout");
  if (paymentFrame) expect(new URL(paymentFrame.url()).origin === STRIPE_PAYMENT_FRAME_ORIGIN, "trusted Stripe payment frame").toBe(true);
  await (await pinned(card)).fill(STRIPE_TEST_CARD);
  const yy = String((new Date().getUTCFullYear() + 3) % 100).padStart(2, "0");
  await (await pinned(form.locator(paymentFrame ? "#payment-expiryInput" : "#cardExpiry"))).fill(`12 / ${yy}`);
  await (await pinned(form.locator(paymentFrame ? "#payment-cvcInput" : "#cardCvc"))).fill("123");
  await fillIfShown(paymentFrame ? "#billingAddress-nameInput" : "#billingName", "QA-SYNTHETIC Walk");
  const country = form.locator(paymentFrame ? "#billingAddress-countryInput" : "#billingCountry");
  if (await country.isVisible().catch(() => false)) await (await pinned(country)).selectOption("LT");
  await expect(country, "the TEST buyer bills in Lithuania").toHaveValue("LT");
  const manual = form.getByRole("button", { name: /enter address manually/i });
  if (await manual.isVisible().catch(() => false)) await (await pinned(manual)).click();
  await fillIfShown(paymentFrame ? "#billingAddress-addressLine1Input" : "#billingAddressLine1", "Gedimino pr. 1");
  await fillIfShown(paymentFrame ? "#billingAddress-localityInput" : "#billingLocality", "Vilnius");
  await fillIfShown(paymentFrame ? "#billingAddress-postalCodeInput" : "#billingPostalCode", "01103");
  if (paymentFrame) {
    const optIn = form.locator("#payment-linkOptInInput");
    if (await optIn.isVisible()) {
      await (await pinned(optIn)).uncheck();
      await expect(optIn).not.toBeChecked();
    }
  }
  await proveTestTotal(page);
  if (paymentFrame) {
    expect(new URL(paymentFrame.url()).origin === STRIPE_PAYMENT_FRAME_ORIGIN, "trusted Stripe payment frame").toBe(true);
    await (await pinned(form.getByRole("button", { name: "Pay and subscribe", exact: true }))).click();
  } else {
    await page.locator('button[type="submit"]').first().click();
  }
}

/** English Stripe TEST Checkout, Lithuanian billing address, START billed immediately. */
async function proveTestTotal(page: Page): Promise<void> {
  const due = page.getByText(/^(?:total|amount) due today$/i).filter({ visible: true });
  await expect(due, "vat_total_unexpected: exactly one current amount due must be visible").toHaveCount(1);
  // Only the visible label's own row is authoritative, even if a different subtotal or future invoice is visible.
  await expect(due.locator(".."), "vat_total_unexpected: START in Lithuania must charge EUR 114.95 today").toHaveText(
    /^\s*(?:total|amount) due today\s*(?:€\s*114\.95|114\.95\s*€)\s*$/i,
    { useInnerText: true, timeout: 15_000 },
  );
  evidence("7.15 LT START payable today EUR 114.95");
}

/**
 * Cancel the payer's subscription inside the Stripe TEST portal and come back.
 * Returns what the portal said: cancelled now, or scheduled for period end
 * (the portal configuration decides; the app is not asked).
 */
async function cancelInPortal(page: Page): Promise<"immediately" | "at_period_end" | "unknown"> {
  await requirePayerStart(page);
  // The ?org= view is read-only. Open the management view in this same selected workspace.
  const managerView = await openTestManager(page);
  await expect(managerView.section.getByTestId("account-billing-plan")).toHaveAttribute("data-plan-key", ORGANIZATION_PLAN_KEY);
  let entry: string | undefined;
  await page.route(url => url.pathname === "/api/billing/portal", async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const body = await response.json().catch(() => null);
    if (!response.ok() || body?.ok !== true || body.testMode !== true || !isTestPortalEntry(body.url)) {
      await route.fulfill({ status: 409, json: { ok: false, reason: "walk_refused_not_test_mode" } });
      return;
    }
    entry = body.url;
    await route.fulfill({ response });
  }, { times: 1 });
  const [landing] = await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 60_000 }),
    managerView.section.getByTestId("billing-organization-portal-open").click(),
  ]).catch(() => { throw new Error("TEST portal navigation failed"); });
  if (!landing?.ok() || !entry) throw new Error("Missing verified TEST portal navigation");
  const request = landing.request();
  expect(!request.redirectedFrom() && request.frame() === page.mainFrame() && request.isNavigationRequest() &&
    request.url() === entry && landing.url() === entry, "portal navigation used the exact issued TEST entry").toBe(true);
  const portalDocument = await page.evaluateHandle(() => document);
  await proveStripeTestMode(page, "portal", entry);
  const portalControl = async (locator: Locator) => {
    const control = await locator.elementHandle();
    if (!control || !await control.evaluate((e, doc) => e.ownerDocument === doc, portalDocument)) {
      throw new Error("Portal document changed before the action");
    }
    return control;
  };
  const cancelName = /^\s*cancel (plan|subscription)\s*$/i;
  const openControl = page.getByRole("link", { name: cancelName }).or(page.getByRole("button", { name: cancelName })).first();
  const plans = page.getByText("Active plans", { exact: true });
  await expect(openControl.or(plans).first()).toBeVisible({ timeout: 30_000 });
  if (!(await openControl.isVisible())) {
    await expect(plans).toBeVisible();
    const name = "LabourMarket.ai — Organization";
    const active = page.locator("section, [role=region], div").filter({ has: plans })
      .filter({ has: page.getByText(name, { exact: true }) })
      .filter({ hasNot: page.getByText("History", { exact: true }) }).last();
    const plan = active.getByText(name, { exact: true }).filter({ visible: true });
    await expect(plan, "one synthetic organization plan on the portal overview").toHaveCount(1);
    await (await portalControl(plan)).click();
    await expect(page.getByText("Upcoming payment", { exact: true })).toBeVisible();
    await expect(page.getByText(name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  }
  await expect(openControl, "the portal offers cancellation (portal configuration)").toBeVisible({ timeout: 30_000 });
  const open = await portalControl(openControl);
  await open.click();
  const confirm = page.getByRole("button", { name: cancelName }).first();
  await expect(confirm, "the portal asks to confirm the cancellation").toBeVisible({ timeout: 30_000 });
  await (await portalControl(confirm)).click();
  // An optional cancellation-reason survey: a person may skip it.
  const skip = page.getByRole("button", { name: /^\s*(skip|no thanks)\s*$/i }).first();
  if (await skip.isVisible({ timeout: 5_000 }).catch(() => false)) await (await portalControl(skip)).click();
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const text = await page.locator("body").innerText();
  const mode = /cancels on|will be cancel+ed|renew (plan|subscription)/i.test(text)
    ? "at_period_end"
    : /cancel+ed|no (active )?subscriptions?/i.test(text)
      ? "immediately"
      : "unknown";
  // Back to the product through the portal's own return link (the return_url
  // the portal route set); a direct load of the same URL when Stripe hides it.
  const back = page.locator('a[href*="billing=portal_return"]').first();
  if (await back.isVisible().catch(() => false)) await (await portalControl(back)).click();
  else await page.goto("/lt/dashboard/account?billing=portal_return");
  await page.waitForURL((u) => u.hostname === APP_HOST && /\/dashboard\/account/.test(u.pathname), { timeout: 60_000 });
  return mode;
}

let cancelMode: "immediately" | "at_period_end" | "unknown" | "not-run" = "not-run";
// A previous receipt or a free trial is not evidence that this run paid.
// Keep numbers only in the serial worker, never in the evidence or test output.
let priorInvoices: Set<string> | null = null;

// ?org= proves the active billing subject but intentionally hides invoices and
// portal controls. Recheck the server-resolved payer on the management response.
async function openTestManager(page: Page): Promise<BillingView> {
  const manager = await openAccount(page);
  expect(manager.state).toBe("stripe_test");
  const org = await manager.section.getAttribute("data-test-billing-manager");
  expect(Boolean(payerOrganizationId) && org === payerOrganizationId, "same synthetic organization with billing authority").toBe(true);
  return manager;
}

async function visibleReceipts(page: Page) {
  const panel = page.getByTestId("account-billing-invoices");
  const state = await panel.getAttribute("data-invoices-state");
  if (state === "no_customer") return [];
  expect(state, "the payer's invoice list is available").toBe("list");
  return panel.getByTestId("account-billing-invoice").evaluateAll((rows) =>
    rows.map((row) => ({
      number: row.querySelector("p")?.lastChild?.textContent?.trim() ?? "",
      status: row.getAttribute("data-invoice-status"),
      money: Array.from(row.querySelectorAll("dd")).slice(2, 5)
        .map(cell => (cell.textContent ?? "").replace(/[\s\u200e\u200f]/g, "")),
      visible: row.getClientRects().length > 0,
    })),
  );
}

async function verifyPaidReceipt(page: Page) {
  if (!priorInvoices) throw new Error("Missing pre-payment receipt baseline");
  const prior = priorInvoices;
  await expect.poll(async () => {
    const current = await openAccount(page, payerOrganizationId);
    expect(current.state).toBe("stripe_test");
    if (current.status !== "active") return false;
    const manager = await openTestManager(page);
    if (manager.status !== "active") return false;
    const plan = manager.section.getByTestId("account-billing-plan");
    await expect(plan).toHaveAttribute("data-plan-key", ORGANIZATION_PLAN_KEY);
    const receipts = await visibleReceipts(page);
    const fresh = receipts.filter(row => row.visible && row.status === "paid" && row.number &&
      !prior.has(row.number) && row.money.length === 3);
    return fresh.length === 1 && fresh[0].money.every((text, idx) => {
      const expected = ["95.00", "19.95", "114.95"][idx];
      const normalized = text.replace(",", ".");
      return normalized === "€" + expected || normalized === expected + "€";
    });
  }, { message: "one new paid START invoice with net, VAT and gross totals must be visible", timeout: POLL_MS,
    intervals: [1500, 3000, 5000] }).toBe(true);
  evidence("7.20 new paid START invoice EUR 95.00 + 19.95 = 114.95 in exact TEST workspace");
}

let paidStatus = "";
let payerOrganizationId = "";

/** Both named synthetic organizations existed before public sales. Refuse a replaced fixture. */
async function existingPayerOrganization(): Promise<string> {
  const token = bearerOf(PAYER.slot);
  const self = await qaApi("/auth/v1/user", token);
  expect(self.status).toBe(200);
  expect((await self.json()).email === PAYER.email, "the payer is the expected synthetic owner").toBe(true);
  const response = await qaApi(
    `/rest/v1/organizations?select=id,created_at&owner_profile_id=eq.${subOf(token)}&display_name=eq.${encodeURIComponent(PAYER.org + " (testinis subjektas)")}`,
    token,
  );
  expect(response.status).toBe(200);
  const rows = await response.json() as { id: string; created_at: string }[];
  expect(rows.length, "exactly one matching organization of the signed-in owner").toBe(1);
  const row = rows[0]!;
  // Dec 9 introduced the future public-sale cutoff; it must never be backdated (G-8 step 9).
  // The new-organization one-need limit has its own server-verified S10 in billing-isolated.
  expect(Date.parse(row.created_at) < Date.UTC(2026, 11, 9), "requires the original pre-sale organization").toBe(true);
  expect(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(row.id), "canonical organization id").toBe(true);
  return row.id;
}

/** Select the exact allowlisted id instead of a similarly named workspace. A named
 * account view renders billing only when the server also resolved that active subject. */
async function selectTestPayerWorkspace(page: Page): Promise<void> {
  if (!payerOrganizationId) throw new Error("Missing verified synthetic payer organization");
  await page.goto("/lt/dashboard/company/people");
  const button = page.getByTestId("workspace-chip").filter({ visible: true }).getByRole("button").first();
  await button.click();
  const option = page.getByTestId("workspace-chip-menu").getByTestId(`workspace-option-${payerOrganizationId}`);
  await expect(option).toBeVisible();
  if (await option.getAttribute("aria-current") !== "true") {
    await option.click();
    await expect(button).toContainText(PAYER.org);
    await expect(button).not.toHaveAttribute("aria-busy", "true");
  } else {
    await button.click();
  }
  const exact = await openAccount(page, payerOrganizationId);
  expect(exact.state, "the current session resolves the exact named organization in TEST").toBe("stripe_test");
}

async function requirePayerStart(page: Page): Promise<void> {
  const view = await openAccount(page, payerOrganizationId);
  expect(view.state).toBe("stripe_test");
  expect(["active", "trialing"]).toContain(view.status);
  const plan = view.section.getByTestId("account-billing-plan");
  await expect(plan).toHaveAttribute("data-plan-key", ORGANIZATION_PLAN_KEY);
  await expect(plan).toContainText(PLAN_NAME);
}

async function proveExistingFreePlan(page: Page, phase: string): Promise<void> {
  const scoped = await openAccount(page, payerOrganizationId);
  expect(scoped.state).toBe("stripe_test");
  await expect(scoped.section.getByTestId("account-billing-effective-plan")).toHaveAttribute("data-plan-key", "free_organization");
  expect(await readUsage(page), "this pre-sale FREE organization has no open-need ceiling").toBeNull();
  const marker = `${NEED_LABEL} ${RUN} ${phase}`;
  let created = 0;
  try {
    expect(await createNeed(page, 1, phase)).toBe("done");
    created++;
    expect(await createNeed(page, 2, phase)).toBe("done");
    created++;
  } finally {
    const [seen, closed] = await closeNeedsMatching(page, marker);
    expect(seen, "all created needs were found for cleanup").toBeGreaterThanOrEqual(created);
    expect(closed, "all matching QA needs were closed").toBe(seen);
  }
  evidence("7.2 pre-sale FREE organization: two needs accepted");
}

test("0 (7.4). precondition: the pilot organization has billing armed in Stripe TEST mode — never live", async ({ browser }) => {
  test.setTimeout(420_000);
  expect(["alfa", "gama"], "PROD_QA_BILLING_ORG names a QA-SYNTHETIC organization").toContain(BILLING_ORG);
  const { ctx, page } = await as(browser, PAYER.slot, "en-US");
  payerOrganizationId = await existingPayerOrganization();
  await selectTestPayerWorkspace(page);
  let view = await openAccount(page);
  evidence(`7.4 precondition billing_state=${view.state} subscription_status=${view.status}`);
  // LIVE: abort before anything can be clicked. This walk never pays for real.
  expect(view.state, "live_mode_refused: production billing is in LIVE mode; this walk runs only in TEST mode").not.toBe(
    "stripe_live",
  );
  expect(
    view.state,
    `billing_not_armed: the pilot organization reads billing as '${view.state}' (owner: ops/vps/lm-stripe-arm.sh test with this organization in the pilot list)`,
  ).toBe("stripe_test");

  // A subscription an earlier failed run left behind: cancel it through the
  // same portal a person uses, so this run starts from the free plan.
  if (HOLDS_SUBSCRIPTION.includes(view.status)) {
    const portal = page.getByTestId("account-billing-status").getByTestId("billing-organization-portal-open");
    expect(
      await portal.isVisible().catch(() => false),
      `leftover_subscription: status=${view.status} and no portal to cancel it`,
    ).toBe(true);
    const mode = await cancelInPortal(page);
    view = await pollAccount(page, (s) => !HOLDS_SUBSCRIPTION.includes(s));
    evidence(`7.18 leftover subscription cancelled portal_mode=${mode} status_after=${view.status}`);
    expect(
      HOLDS_SUBSCRIPTION.includes(view.status),
      `leftover_subscription: status=${view.status} after the portal (portal_mode=${mode}; a period-end cancellation must be ended in the Stripe TEST Dashboard by the owner)`,
    ).toBe(false);
  }
  await expect(
    orderButton(page),
    "billing_not_armed: the Organization plan order button is absent for the pilot organization's owner",
  ).toBeVisible({ timeout: 30_000 });

  const [seen, closed] = await closeNeedsMatching(page, NEED_LABEL);
  evidence(`cleanup leftover run needs seen=${seen} closed=${closed}`);
  await ctx.close();
});

test("1 (7.2). free state: the pre-sale organization can order and keeps its open-need capacity", async ({ browser }) => {
  const { ctx, page } = await as(browser, PAYER.slot);
  await selectTestPayerWorkspace(page);
  const view = await openAccount(page);
  expect(view.state).toBe("stripe_test");
  expect(HOLDS_SUBSCRIPTION, "the organization holds no subscription").not.toContain(view.status);
  await expect(page.getByTestId("account-billing-plan"), "no paid plan is shown").toHaveCount(0);
  await expect(orderButton(page)).toBeVisible();
  const chargedToday = await page.getByTestId("billing-charged-today").isVisible().catch(() => false);
  evidence(`7.2 free status=${view.status} order_button=visible charged_today_notice=${chargedToday ? "shown(trial off)" : "hidden(trial on)"}`);

  await proveExistingFreePlan(page, "before-order");
  await ctx.close();
});

test("2 (7.15). the owner orders the Organization plan and pays in Stripe TEST Checkout with the 4242 card", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ctx, page } = await as(browser, PAYER.slot, "en-US");
  await selectTestPayerWorkspace(page);
  const view = await openTestManager(page);
  expect(view.state, "live_mode_refused: billing is not in TEST mode").toBe("stripe_test");

  priorInvoices = new Set((await visibleReceipts(page)).map(r => r.number));

  // The checkout answer is checked BEFORE the browser may follow it: a session
  // that is not a TEST one is replaced by a refusal, so Stripe is never opened.
  let checkout = "not-called";
  await page.route("**/api/billing/test-checkout", async (route: Route) => {
    const submitted = route.request().postDataJSON();
    expect(submitted).toMatchObject({
      planKey: ORGANIZATION_PLAN_KEY, acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true,
    });
    const res = await route.fetch({ postData: { ...submitted, requireTestMode: true }, maxRedirects: 0 });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; testMode?: boolean; reason?: string; trialDays?: number | null; reused?: boolean };
    let host = "";
    try {
      host = new URL(body.url ?? "").hostname;
    } catch {
      host = "";
    }
    const isTest = body.ok === true && body.testMode === true && host === STRIPE_CHECKOUT_HOST && /\/cs_test_/.test(body.url ?? "") &&
      body.trialDays === null && body.reused === false &&
      /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_[a-zA-Z0-9]+(?:[?#]|$)/.test(body.url ?? "");
    checkout = body.ok ? (isTest ? "test-session" : "refused-not-test") : `refused:${body.reason ?? "unknown"}`;
    if (!isTest) {
      await route.fulfill({ status: 409, json: { ok: false, reason: body.ok ? "walk_refused_not_test_mode" : (body.reason ?? "error") } });
      return;
    }
    await route.fulfill({ response: res });
  });
  await acceptPaidTerms(page);
  await orderButton(page).click();
  await page.waitForURL((u) => u.hostname === STRIPE_CHECKOUT_HOST, { timeout: 60_000 }).catch(() => undefined);
  evidence(`7.15 checkout route answer=${checkout}`);
  expect(checkout, "the checkout route answered with a Stripe TEST session").toBe("test-session");

  await payWithTestCard(page);
  await page.waitForURL((u) => u.hostname === APP_HOST && /\/dashboard\/account/.test(u.pathname), { timeout: 120_000 });
  const back = new URL(page.url());
  expect(back.searchParams.get("billing"), "Stripe returned to the TEST success URL").toBe("test_success");
  await expect(page.getByTestId("account-billing-return")).toHaveAttribute("data-return", "test_success", { timeout: 30_000 });
  evidence(`7.15 paid with the Stripe test card; returned to ${back.pathname} billing=test_success`);
  await ctx.close();
});

test("3 (7.16, 7.18, 7.17). the webhook activates the plan; a second checkout is refused", async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await as(browser, PAYER.slot);
  await selectTestPayerWorkspace(page);
  // Wait for delivery itself; the account refresh can reconcile the subscription separately.
  const view = await pollAccount(page, (s) => s === "active" || s === "trialing", false);
  evidence(`7.16/7.18 after webhook status=${view.status} within<=${POLL_MS / 1000}s`);
  expect(["active", "trialing"], `webhook_not_arrived: status=${view.status} after ${POLL_MS / 1000}s`).toContain(view.status);
  expect(view.status, "a trial is not a paid START purchase").toBe("active");
  await verifyPaidReceipt(page);
  paidStatus = view.status;
  await expect(page.getByTestId("account-billing-plan"), "the paid plan is named").toContainText(PLAN_NAME);
  await expect(page.getByTestId("account-billing-order"), "no second order button while subscribed").toHaveCount(0);
  await expect(page.getByTestId("account-billing-status").getByTestId("billing-organization-portal-open"), "the payer can manage the subscription").toBeVisible();

  // 7.17 — the route itself refuses a second subscription for this organization
  // (admission reads only; no Stripe session is created on refusal).
  await requirePayerStart(page);
  const res = await page.request.post("/api/billing/test-checkout", {
    maxRedirects: 0,
    data: { planKey: ORGANIZATION_PLAN_KEY, acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true, requireTestMode: true },
  });
  const body = (await res.json()) as { ok: boolean; reason: string; testMode: boolean };
  expect(res.status()).toBe(409);
  expect(body.testMode).toBe(true);
  evidence(`7.17 second checkout http=${res.status()} ok=${body.ok} reason=${body.reason ?? "-"}`);
  expect(body.ok, "a second checkout for the subscribed organization is refused").toBe(false);
  expect(body.reason).toBe("subscription_exists");
  await ctx.close();
});

test("4 (7.3, 7.22). the pre-sale organization holds START and can create and close two needs", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ctx, page } = await as(browser, PAYER.slot);
  await selectTestPayerWorkspace(page);
  await requirePayerStart(page);
  const usage = await readUsage(page);
  expect(usage, "the paid plan has no open-need ceiling, so no usage line is shown").toBeNull();
  const outcomes = [await createNeed(page, 1), await createNeed(page, 2)];
  evidence(`7.22 paid open-needs usage_line=hidden creates=${outcomes.join(",")}`);
  expect(outcomes, "both run needs were accepted while START was active").toEqual(["done", "done"]);
  const [seen, closed] = await closeNeedsMatching(page, `${NEED_LABEL} ${RUN} paid`);
  evidence(`cleanup run needs seen=${seen} closed=${closed}`);
  expect(seen, "both run needs are listed").toBe(2);
  expect(closed, "both run needs were closed").toBe(2);
  await ctx.close();
});

test("5 (7.18). persistence: a new browser context still shows the plan active", async ({ browser }) => {
  const { ctx, page } = await as(browser, PAYER.slot);
  await selectTestPayerWorkspace(page);
  const view = await openAccount(page);
  evidence(`7.18 fresh context status=${view.status}`);
  expect(view.status, "the subscription persists").toBe(paidStatus || "active");
  await expect(page.getByTestId("account-billing-plan")).toContainText(PLAN_NAME);
  await ctx.close();
});

test("6 (7.21, 7.15). other people never see or act on this organization's billing", async ({ browser }) => {
  // The worker: an employee without billing authority, in their own workspace.
  {
    const { ctx, page } = await as(browser, "worker");
    const view = await openAccount(page);
    await expect(page.getByTestId("account-billing-plan"), "the worker sees no organization plan").toHaveCount(0);
    await expect(page.getByTestId("billing-portal-open"), "the worker gets no payer portal").toHaveCount(0);
    await expect(page.getByTestId("billing-organization-portal-open"), "the worker gets no organization portal").toHaveCount(0);
    await expect(page.getByTestId("account-billing-order"), "the worker gets no order button").toHaveCount(0);
    const portal = (await (await page.request.post("/api/billing/portal")).json().catch(() => ({}))) as { ok?: boolean; reason?: string };
    const orderResponse = await page.request.post("/api/billing/test-checkout", {
      maxRedirects: 0, data: { planKey: ORGANIZATION_PLAN_KEY, requireTestMode: true },
    });
    const order = await orderResponse.json() as { ok: boolean; reason: string; testMode?: boolean };
    expect(portal.ok, "the portal route refuses the worker").toBe(false);
    expect(["no_billing_customer", "not_billing_manager"]).toContain(portal.reason);
    expect(order.ok, "the checkout route refuses the worker").toBe(false);
    if (view.state === "disabled") {
      expect(orderResponse.status()).toBe(412);
      expect(order.reason).toBe("test_mode_required");
      evidence("7.21 worker checkout stopped at the pilot boundary; checkout authority was not exercised in this workspace");
    } else {
      expect(view.state).toBe("stripe_test");
      expect(order.testMode).toBe(true);
      expect(orderResponse.status()).toBe(403);
      expect(["not_eligible", "not_organization_member"]).toContain(order.reason);
    }
    // RLS: the worker's own token reads zero billing rows (owner-or-admin policy).
    const rows = await qaApi("/rest/v1/billing_subscriptions?select=status", bearerOf("worker"));
    expect(rows.status, "the worker RLS read succeeded").toBe(200);
    const visible = ((await rows.json()) as unknown[]).length;
    expect(visible, "the worker reads no billing subscription row").toBe(0);
    evidence(
      `7.21 worker billing_state=${view.state} status=${view.status} portal=${portal.reason ?? "refused"} checkout=${order.reason ?? "refused"} rls_rows=${visible} (http ${rows.status})`,
    );
    await ctx.close();
  }
  // The other organization's owner, in their own organization.
  {
    const { ctx, page } = await as(browser, OTHER.slot);
    await useWorkspace(page, OTHER.org);
    const view = await openAccount(page);
    expect(["active", "trialing"], "the other organization does not inherit the paid plan").not.toContain(view.status);
    await expect(page.getByTestId("account-billing-plan"), "the other organization shows no paid plan").toHaveCount(0);
    evidence(`7.21 other organization billing_state=${view.state} status=${view.status} plan=hidden`);
    await ctx.close();
  }
});

test("7 (7.21, 7.18). the payer cancels in the Stripe TEST portal; the rights follow", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ctx, page } = await as(browser, PAYER.slot, "en-US");
  await selectTestPayerWorkspace(page);
  const before = await openAccount(page);
  expect(before.state).toBe("stripe_test");
  expect(["active", "trialing"], "a subscription to cancel").toContain(before.status);
  cancelMode = await cancelInPortal(page);
  await expect(page.getByTestId("account-billing-return")).toHaveAttribute("data-return", "portal_return", { timeout: 30_000 });
  evidence(`7.21 portal cancellation portal_mode=${cancelMode}`);

  if (cancelMode === "at_period_end") {
    const view = await openAccount(page);
    await expect.poll(async () => {
      const current = await openAccount(page, payerOrganizationId);
      return current.state === "stripe_test" && ["active", "trialing"].includes(current.status) &&
        await current.section.getByTestId("account-billing-ends-on").isVisible();
    }, { timeout: POLL_MS }).toBe(true);
    evidence(`7.18 period-end cancellation: status=${view.status}; the scheduled end is visible`);
    test.info().annotations.push({
      type: "manual",
      description: "7.18 portal is configured to cancel at period end: the owner ends the TEST subscription immediately in the Stripe Dashboard before the next run",
    });
    expect(["active", "trialing"]).toContain(view.status);
    await ctx.close();
    return;
  }

  // Cancelled now: the row turns `cancelled`, the organization is FREE again.
  const view = await pollAccount(page, (s) => !HOLDS_SUBSCRIPTION.includes(s));
  evidence(`7.18 after cancellation status=${view.status}`);
  expect(HOLDS_SUBSCRIPTION, `cancellation_not_synced: status=${view.status} after ${POLL_MS / 1000}s`).not.toContain(view.status);
  await expect(page.getByTestId("account-billing-plan"), "no paid plan after cancellation").toHaveCount(0);
  await expect(orderButton(page), "the order button returns").toBeVisible();
  await proveExistingFreePlan(page, "after-cancellation");
  await ctx.close();
});

test("8 (7.18). payment failure → past_due grace: not automatable from the product UI", async () => {
  // WHY NOT HERE. A failing charge needs a charge attempt AFTER the card is
  // swapped. Stripe's attach-then-decline TEST card (4000 0000 0000 0341) can be
  // added in the portal, but the next charge is the renewal a month later; the
  // only ways to force it now are a Stripe test clock or advancing the invoice
  // in the Stripe Dashboard — owner tools, not the product. Using that card at
  // Checkout instead leaves an `incomplete` subscription row that blocks the
  // organization's next checkout (a real side effect on the pilot). The
  // past_due → grace → free rule itself is unit-proven in
  // lib/billing/entitlements-v1.test.ts and the webhook ordering tests.
  test.info().annotations.push({
    type: "not-automatable",
    description:
      "7.18 payment failure: needs a renewal charge (Stripe test clock / Dashboard invoice advance, owner-only); a declining card at Checkout would leave an incomplete row blocking the pilot's next checkout",
  });
  test.skip(true, "payment-failure path is an owner step in the Stripe TEST Dashboard (see annotation)");
});

test("9 (7.19). cleanup: subscription ended, run needs closed; refunds are a manual Dashboard step", async ({ browser }) => {
  const { ctx, page } = await as(browser, PAYER.slot);
  await selectTestPayerWorkspace(page);
  const view = await openAccount(page);
  const [seen, closed] = await closeNeedsMatching(page, `${NEED_LABEL} ${RUN}`);
  evidence(`cleanup final status=${view.status} cancel_mode=${cancelMode} run_needs_open_closed_now=${closed}/${seen}`);
  test.info().annotations.push({
    type: "manual",
    description:
      "7.19 refund of the TEST charge is done by the owner in the Stripe Dashboard (no refund control exists in the product UI)",
  });
  if (cancelMode !== "at_period_end") {
    expect(HOLDS_SUBSCRIPTION, `the walk's subscription is ended (status=${view.status})`).not.toContain(view.status);
  }
  await ctx.close();
});

// Owner order 2026-11-22: no synthetic need this walk posted — or an earlier
// run left — stays open on the market, even when a step above failed
// (tests/e2e/prod-synthetic-needs.ts; the workflow sweeps again in always()).
test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeOpenSyntheticNeedsOrFail("billing-test-mode");
});
