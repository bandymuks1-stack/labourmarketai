import { expect, test, type Page } from "@playwright/test";

const query = "?engagement=subcontracting&from=companies_need_subcontracting";
const from = `/en/company-need${query}`;
const to = `/lt/company-need${query}`;

async function chooseLithuanian(page: Page) {
  await page.locator("header button[aria-haspopup=menu]").filter({ hasText: "Language" }).first().click();
  await page.getByTestId("locale-switcher-menu").getByRole("menuitem", { name: "Lietuvių" }).click();
}

/** Registered by translated-page-survives.spec.ts, which the e2e-smoke check runs. */
export function companyNeedLocaleDraftTests(): void {
  for (const width of [375, 1280]) {
    test.describe(`company-need language selection at ${width}px`, () => {
      test.use({ viewport: { width, height: 812 } });

      test("cancel retains edits and consent to discard follows the same locale link", async ({ page }) => {
        await page.goto(from);
        const form = page.getByTestId("company-need-form");
        const company = form.locator("[name=company_name]");
        await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
        await company.fill("Example QA company");
        const cookieBefore = (await page.context().cookies()).find(({ name }) => name === "NEXT_LOCALE")?.value;
        await chooseLithuanian(page);
        const prompt = page.getByTestId("locale-discard");
        await expect(prompt).toContainText("Changing the language will clear your entries. Change language?");
        await expect(prompt.getByRole("button", { name: "Change and clear" })).toBeVisible();
        await expect(page).toHaveURL((url) => url.pathname + url.search === from);
        expect((await page.context().cookies()).find(({ name }) => name === "NEXT_LOCALE")?.value).toBe(cookieBefore);
        await prompt.getByRole("button", { name: "Stay on this form" }).click();
        await expect(company).toHaveValue("Example QA company");
        const language = page.getByTestId("locale-switcher-menu").getByRole("menuitem", { name: "Lietuvių" });
        await expect(language).toBeFocused();
        await language.press("Enter");
        await page.getByTestId("locale-discard-yes").click();
        await expect(page).toHaveURL((url) => url.pathname + url.search === to);
        await expect(company).toHaveValue("");
        await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
        await expect(page.getByTestId("company-need-result")).toHaveCount(0);
      });

      test("an unchanged query prefill switches directly", async ({ page }) => {
        await page.goto(from);
        const engagement = page.getByTestId("company-need-form").locator("[name=engagement_model]");
        await expect(engagement).toHaveValue("subcontracting");
        await chooseLithuanian(page);
        await expect(page).toHaveURL((url) => url.pathname + url.search === to);
        await expect(engagement).toHaveValue("subcontracting");
      });
    });
  }

  test("the question is asked in Lithuanian too, and the way back to English works", async ({ page }) => {
    await page.goto(to);
    const form = page.getByTestId("company-need-form");
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    await form.locator("[name=company_name]").fill("Example QA company");
    await page.locator("header button[aria-haspopup=menu]").filter({ hasText: "Kalba" }).first().click();
    await page.getByTestId("locale-switcher-menu").getByRole("menuitem", { name: "English" }).click();
    await expect(page.getByTestId("locale-discard")).toContainText("Pakeitus kalbą įvesti duomenys dings. Ar keisti kalbą?");
    await page.getByTestId("locale-discard-yes").click();
    await expect(page).toHaveURL((url) => url.pathname + url.search === from);
    await expect(form.locator("[name=company_name]")).toHaveValue("");
  });

  test("a partially typed native date also asks before clearing", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "This exercises Chromium's segmented date input.");
    await page.goto(from);
    const form = page.getByTestId("company-need-form");
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    const date = form.locator("input[name=start_date]");
    await date.press("ArrowUp");
    await expect(date).toHaveValue("");
    expect(await date.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true);
    await chooseLithuanian(page);
    await page.getByRole("button", { name: "Stay on this form" }).click();
    await expect(page).toHaveURL((url) => url.pathname + url.search === from);
    expect(await date.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true);
  });
}
