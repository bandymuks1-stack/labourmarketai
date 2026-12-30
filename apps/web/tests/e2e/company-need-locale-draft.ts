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
  test.describe("a native recovery click before scripts load", () => {
    test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });

    test("the first login HTML keeps only this request's public choices, including on the way back", async ({ page }) => {
      const login = "/lt/auth/login";
      const forgot = "/lt/auth/forgot-password";
      const safe = "/lt/company-need?number_of_workers=5&engagement=subcontracting";
      const second = "/lt/company-need?number_of_workers=26";
      const suffix = (value: string) => "?next=" + encodeURIComponent(value);
      const link = page.getByTestId("login-recover-link");
      await page.goto(login + suffix(safe + "&description=private-note"));
      await expect(link).toHaveAttribute("href", forgot + suffix(safe));
      await link.click();
      await expect(page).toHaveURL(url => url.pathname + url.search === forgot + suffix(safe));
      await expect(page.locator('form a[href*="/auth/login"]')).toHaveAttribute("href", login + suffix(safe));

      await page.goto(login + suffix(second));
      await expect(link).toHaveAttribute("href", forgot + suffix(second));
      for (const query of ["", suffix(safe) + "&next=duplicate", suffix(safe) + "&error=other", suffix("/en/company-need"), suffix("https://example.org")]) {
        await page.goto(login + query);
        await expect(link).toHaveAttribute("href", forgot);
      }
    });
  });

  test("both login recovery links retain only the public selections on an unsubmitted return", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/lt/company-need${query}`);
    const form = page.getByTestId("company-need-form");
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    // The form shows its requirements before sending anything. Keep the
    // visual indicators in sync with native validation, including optional fields.
    await expect(form.locator("header")).toContainText("(*)");
    const marked = form.locator("label").filter({ has: page.getByText("*", { exact: true }) });
    await expect(marked).toHaveCount(5);
    await expect(marked.locator(":required")).toHaveCount(5);
    await expect(form.locator(":required")).toHaveCount(5);
    const email = form.locator('[autocomplete="email"]');
    await email.fill("synthetic@invalid");
    await expect(form.locator('[name=contact_email]:invalid')).toHaveCount(1);
    await email.fill("synthetic+request@example.com");
    await expect(form.locator('[name=contact_email]:valid')).toHaveCount(1);
    await form.locator('[name=number_of_workers]').fill("8");
    await form.locator("[name=description]").fill("Example private note");
    await page.getByTestId("need-bridge-login").click();
    const safe = "/lt/company-need?number_of_workers=8&engagement=subcontracting&from=companies_need_subcontracting";
    const forgot = `/lt/auth/forgot-password?next=${encodeURIComponent(safe)}`;
    const links = page.locator('a[href*="/auth/forgot-password"]');
    await expect(links).toHaveCount(1);
    for (const link of await links.all()) await expect(link).toHaveAttribute("href", forgot);
    await page.getByTestId("login-recover-link").click();
    const login = `/lt/auth/login?next=${encodeURIComponent(safe)}`;
    const back = page.locator('form a[href*="/auth/login"]');
    await expect(back).toHaveAttribute("href", login);
    await back.click();
    await expect(page).toHaveURL((url) => url.pathname + url.search === login);
  });

  test("a private draft survives reload only in this tab until discarded", async ({ page }) => {
    await page.goto(from);
    const form = page.getByTestId("company-need-form");
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    const description = form.locator("[name=description]");
    const text = "Private note ".repeat(120);
    await description.fill(text);
    await form.locator("summary").click();
    const duration = form.locator("[name=expected_duration]");
    await duration.fill("Private timing");
    await page.getByTestId("need-bridge-signup").click();
    await page.waitForURL(/\/en\/auth\/signup\?next=/);
    const destination = new URL(page.url()).searchParams.get("next")!;
    expect(destination).toMatch(/^\/en\/company-need\?engagement=subcontracting&from=companies_need_subcontracting&draft=[a-f0-9-]{36}$/);
    await page.goto(destination + "&country=SE");
    await expect(form.locator("[name=country]")).toHaveValue("SE");
    await expect(description).toHaveValue("");
    await page.goto(destination);
    await expect(description).toHaveValue(text);
    await expect(duration).toBeVisible();
    await expect(duration).toHaveValue("Private timing");
    await description.fill("Edited note");
    await page.reload();
    await expect(description).toHaveValue("Edited note");
    await expect(duration).toHaveValue("Private timing");
    await chooseLithuanian(page);
    await page.getByTestId("locale-discard-yes").click();
    await expect(page).toHaveURL(url => url.pathname === "/lt/company-need");
    await expect(description).toHaveValue("");
    await page.goto(destination);
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    await expect(description).toHaveValue("");
  });

  test("blocked storage lets the person stay with their text", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "sessionStorage", {
      get() { throw new DOMException("Storage denied", "SecurityError"); },
    }));
    await page.goto(from);
    const form = page.getByTestId("company-need-form");
    await expect(form.locator("[name=engagement_model]")).toHaveValue("subcontracting");
    await form.locator("[name=description]").fill("Private note");
    await page.getByTestId("need-bridge-login").click();
    const bar = page.getByTestId("need-draft-unavailable");
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Stay on this form" }).click();
    await expect(form.locator("[name=description]")).toHaveValue("Private note");
    await expect(page.getByTestId("need-bridge-login")).toBeFocused();
  });

  for (const width of [375, 1280]) {
    test.describe(`company-need language selection at ${width}px`, () => {
      test.use({ viewport: { width, height: 812 } });

      test("changing language on login keeps the public choices through forgot password and back", async ({ page }) => {
        const selected = "?number_of_workers=12&engagement=subcontracting";
        const start = encodeURIComponent(`/en/company-need${selected}`);
        const next = encodeURIComponent(`/lt/company-need${selected}`);
        await page.goto(`/en/auth/login?next=${start}`);
        await chooseLithuanian(page);
        const login = `/lt/auth/login?next=${next}`;
        await expect(page).toHaveURL((url) => url.pathname + url.search === login);
        await page.getByTestId("login-recover-link").click();
        await expect(page).toHaveURL((url) => url.pathname + url.search === `/lt/auth/forgot-password?next=${next}`);
        await page.locator('form a[href*="/auth/login"]').click();
        await expect(page).toHaveURL((url) => url.pathname + url.search === login);
      });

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
