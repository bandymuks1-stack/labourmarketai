import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { BASE, isolatedStack, onboard, signIn, signUp } from "./isolated-web-a-helpers";

/**
 * NO EXAMPLE PAY FIGURES (decision 0032, lane A 2026-11-22), on the THROWAWAY
 * local stack of .github/workflows/signup-isolated.yml. Synthetic person only.
 *
 *   P-1 the Living CV work card (/dashboard/profile): the salary fields show
 *       their labels and no "1500" / "2500";
 *   P-2 the chat's work-card form ("I can work from Monday" opens it): the
 *       same — at 390 and 1280 px, screenshots in the `journal-day-choice`
 *       artifact (pay-*.png);
 *   P-3 rates and prices (owner-approved number clean-up): the public project
 *       cost calculator's rate (its "rates" step), the services page's rate
 *       and the listings page's price are each opened and seen on screen, and
 *       carry no example sum; no placeholder anywhere on those screens names
 *       a sum of money.
 */

test.skip(!isolatedStack(), "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

const RUN = Date.now().toString(36);
const W = `pay-hint-${RUN}@example.test`;
const OUT = join(process.cwd(), "test-results", "journal-day-choice");
const SIZES = [
  { label: "390", width: 390, height: 844 },
  { label: "1280", width: 1280, height: 900 },
] as const;

async function noExampleFigures(page: Page, scope: ReturnType<Page["locator"]>, what: string): Promise<void> {
  const numbers = scope.locator('input[type="number"], input[data-number-input]');
  await expect(numbers.first(), `${what}: the salary fields are there`).toBeVisible({ timeout: 30_000 });
  const placeholders = await numbers.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).placeholder));
  for (const p of placeholders) expect(p, `${what}: no example figure`).not.toMatch(/^\d/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${what}: no sideways scroll`).toBeLessThanOrEqual(1);
}

test("P-0. a worker signs up", async ({ page }) => {
  await signUp(page, BASE, W);
  await onboard(page, "work", "Synthetic Pay Worker");
  await page.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
});

for (const size of SIZES) {
  test(`P-1/P-2 (${size.label}). the work card and the chat form show no example pay`, async ({ browser }) => {
    mkdirSync(OUT, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await signIn(page, BASE, W);

    // P-1 the Living CV work card. The editor sits inside the profile's
    // details disclosure, which opens when the hash names a section inside it
    // (the same address the opportunities page links to); at 390 px the bare
    // page keeps it folded.
    await page.goto(`${BASE}/en/dashboard/profile?tab=details#work-card-editor-section`);
    const toggle = page.getByTestId("work-card-editor-toggle").filter({ visible: true }).first();
    await expect(toggle, "P-1: the work card can be edited").toBeVisible({ timeout: 60_000 });
    await toggle.click();
    const editor = page.getByTestId("work-card-editor").filter({ visible: true }).first();
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await editor.locator('input[name="salary_min"]').scrollIntoViewIfNeeded();
    await noExampleFigures(page, editor, `${size.label} work card`);
    await page.screenshot({ path: join(OUT, `pay-work-card-${size.label}.png`) });

    // P-2 the chat's work-card form.
    await page.goto(`${BASE}/en/dashboard`);
    const input = page.getByTestId("composer-input").filter({ visible: true }).first();
    const send = page.getByTestId("composer-send").filter({ visible: true }).first();
    await expect(input).toBeVisible({ timeout: 120_000 });
    await expect(async () => {
      await input.fill("I can work from Monday");
      await expect(send).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await send.click();
    const salary = page.getByLabel("Salary from (€)").filter({ visible: true }).last();
    await expect(salary, "P-2: the chat opens the work-card form").toBeVisible({ timeout: 60_000 });
    // The chat's inline action form is a <div data-testid="inline-action-form-…">,
    // not a <form>.
    const form = page.locator('[data-testid^="inline-action-form-"]').filter({ has: salary }).last();
    await salary.scrollIntoViewIfNeeded();
    await noExampleFigures(page, form, `${size.label} chat work-card form`);
    await page.screenshot({ path: join(OUT, `pay-chat-form-${size.label}.png`) });
    await ctx.close();
  });
}

const MONEY = /(\d[\d\s.,]*\s*(€|eur\b|eur\/)|€\s*\d)/iu;

async function placeholders(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("input[placeholder], textarea[placeholder]")).map(
      (e) => (e as HTMLInputElement).placeholder,
    ),
  );
}

/** The field is on screen, holds no example sum, and the screen names no money anywhere. */
async function noExampleMoney(page: Page, field: ReturnType<Page["locator"]>, what: string): Promise<void> {
  await field.scrollIntoViewIfNeeded();
  await expect(field, `${what}: the field is on screen`).toBeVisible({ timeout: 30_000 });
  const own = (await field.getAttribute("placeholder")) ?? "";
  expect(own, `${what}: no example figure`).not.toMatch(/\d/);
  expect((await placeholders(page)).filter((p) => MONEY.test(p)), `${what}: no placeholder names money`).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${what}: no sideways scroll`).toBeLessThanOrEqual(1);
}

for (const size of SIZES) {
  test(`P-3 (${size.label}). rates and prices carry no example money`, async ({ browser }) => {
    mkdirSync(OUT, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();

    // The public calculator, signed out: the rate is on its "rates" step.
    await page.goto(`${BASE}/en/calculators/project-cost`);
    const calc = page.getByTestId("project-cost-calculator");
    await expect(calc).toBeVisible({ timeout: 60_000 });
    await expect(async () => {
      if (!(await calc.getByTestId("pcc-rate").isVisible())) await calc.getByTestId("pcc-next").click();
      await expect(calc.getByTestId("pcc-rate")).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await noExampleMoney(page, calc.getByTestId("pcc-rate"), `${size.label} calculator rate`);
    await page.screenshot({ path: join(OUT, `pay-calculator-${size.label}.png`) });

    await signIn(page, BASE, W);
    const main = page.getByRole("main");

    // The services page: the offering form opens on "add".
    await page.goto(`${BASE}/en/dashboard/services`);
    const services = main.getByTestId("service-offerings-section");
    await expect(services.getByTestId("service-offering-add"), "P-3: services can be added").toBeVisible({ timeout: 60_000 });
    await expect(async () => {
      if (!(await services.getByTestId("service-offering-rate").isVisible())) await services.getByTestId("service-offering-add").click();
      await expect(services.getByTestId("service-offering-rate")).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await noExampleMoney(page, services.getByTestId("service-offering-rate"), `${size.label} service rate`);
    await page.screenshot({ path: join(OUT, `pay-services-${size.label}.png`) });

    // The listings page: the listing form opens on "add"; the price is labelled "Price".
    await page.goto(`${BASE}/en/dashboard/listings?tab=mine`);
    await expect(main.getByTestId("listing-add"), "P-3: listings can be added").toBeVisible({ timeout: 60_000 });
    const price = main.getByLabel("Price", { exact: true }).filter({ visible: true }).first();
    await expect(async () => {
      if (!(await price.isVisible())) await main.getByTestId("listing-add").click();
      await expect(price).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await noExampleMoney(page, price, `${size.label} listing price`);
    await page.screenshot({ path: join(OUT, `pay-listings-${size.label}.png`) });
    await ctx.close();
  });
}
