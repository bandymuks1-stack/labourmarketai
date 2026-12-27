import { expect, test } from "@playwright/test";

const values = {
  w_profession: "carpenter",
  w_available_from: "2027-01-03",
  w_accommodation: "needs_accommodation",
  w_transport: "needs_pickup",
  w_languages: "lt, en",
  n_profession: "carpenter",
  n_country: "LT",
  n_start_date: "2027-01-05",
  n_accommodation: "not_provided",
  n_transport_provided: "yes",
  n_languages: "lt",
  n_accepts_non_english: "no",
};

/** Called from country-readiness-public.spec.ts, which the secret-free `e2e-smoke` job already runs. */
export function matchPreviewRetainsInputsTests(): void {
  for (const width of [390, 1440]) {
    test("match preview retains the submitted comparison at " + width + "px", async ({ page, baseURL }) => {
      test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "isolated local app");
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/lt/match-preview");
      const form = page.getByTestId("match-preview-form");
      const result = page.getByTestId("match-preview-result");
      const submit = form.getByRole("button", { name: "Peržiūrėti atitikimą" });
      for (const [name, value] of Object.entries(values)) {
        const field = form.locator('[name="' + name + '"]');
        if (await field.evaluate((el) => el instanceof HTMLSelectElement)) await field.selectOption(value);
        else await field.fill(value);
      }

      await submit.click();
      await expect(result).toContainText("4 iš 5");
      for (const [name, value] of Object.entries(values)) {
        await expect(form.locator('[name="' + name + '"]')).toHaveValue(value);
      }
      const accommodation = result.getByRole("listitem").filter({ hasText: "Reikia apgyvendinimo" });
      await expect(accommodation).toContainText("Darbuotojas");
      await expect(accommodation).toContainText("Įmonės poreikis");
      await expect(accommodation).toContainText("Nesuteikiamas");
      await expect(result).toContainText("Stalius");
      await expect(result).not.toContainText("worker needs accommodation");
      await result.getByRole("link", { name: "Apgyvendinimas" }).click();
      const provision = form.locator('[name="n_accommodation"]');
      await expect(provision).toBeFocused();
      await provision.selectOption("provided_free");
      await expect(result).toHaveCount(0);

      // Change the facts after submitting but before the action can answer.
      let release!: () => void;
      const hold = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/lt/match-preview*", async (route) => {
        if (route.request().method() === "POST") await hold;
        await route.continue();
      });
      try {
        const started = page.waitForRequest((req) => req.method() === "POST" && req.url().includes("/lt/match-preview"));
        await submit.click();
        await started;
        await form.locator('[name="n_country"]').fill("DE");
      } finally {
        release();
      }
      await expect(submit).toBeEnabled();
      await expect(result).toHaveCount(0);
      await submit.click();
      await expect(result).toContainText("5 iš 5");
      await expect(result).not.toContainText("Kliūtys");
      await expect(provision).toHaveValue("provided_free");
      await expect(form.locator('[name="n_country"]')).toHaveValue("DE");

      await form.locator('[name="w_languages"]').fill("lt");
      const requiredLanguages = form.locator('[name="n_languages"]');
      await requiredLanguages.fill("de");
      await form.locator('[name="n_accepts_non_english"]').selectOption("yes");
      await submit.click();
      await expect(result).toContainText("4 iš 5");
      await expect(result).toContainText("Darbuotojas nenurodė nė vienos reikalaujamos kalbos, tačiau įmonė priima ir nekalbančius angliškai.");
      await requiredLanguages.fill("");
      await submit.click();
      await expect(result).toContainText("5 iš 5");
      await expect(result).toContainText("Įmonė nekelia kalbos reikalavimų.");
    });
  }

  test.describe("native match preview", () => {
    test.use({ javaScriptEnabled: false });

    test("restores eleven controls after an invalid country and scores the corrected POST", async ({ page, baseURL }) => {
      test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "isolated local app");
      await page.goto("/lt/match-preview");
      const form = page.getByTestId("match-preview-form");
      const result = page.getByTestId("match-preview-result");
      const answers = { ...values, w_accommodation: "has_own_accommodation", n_accommodation: "provided_free", n_country: "L" };
      for (const [name, value] of Object.entries(answers)) {
        const field = form.locator('[name="' + name + '"]');
        if (await field.evaluate((el) => el instanceof HTMLSelectElement)) await field.selectOption(value);
        else await field.fill(value);
      }

      const url = page.url();
      async function submitDocument() {
        const [response] = await Promise.all([
          page.waitForResponse((response) => {
            const request = response.request();
            return response.url() === url && request.method() === "POST" && request.isNavigationRequest()
              && request.frame() === page.mainFrame();
          }),
          form.getByTestId("match-preview-submit").click(),
        ]);
        expect(response.ok()).toBe(true);
        expect(response.headers()["content-type"]).toContain("text/html");
      }

      await submitDocument();
      await expect(result).toBeVisible();
      await expect(result).toHaveText("Užpildykite darbuotojo ir poreikio laukus.");
      await expect(result.getByRole("listitem")).toHaveCount(0);
      for (const [name, value] of Object.entries(answers)) {
        await expect(form.locator('[name="' + name + '"]')).toHaveValue(name === "n_country" ? "" : value);
      }

      const country = form.locator('[name="n_country"]');
      await country.fill("LT");
      await submitDocument();
      await expect(result).toContainText("5 iš 5");
      await expect(result.getByRole("listitem")).toHaveCount(5);
      await expect(country).toHaveValue("LT");
    });
  });
}
