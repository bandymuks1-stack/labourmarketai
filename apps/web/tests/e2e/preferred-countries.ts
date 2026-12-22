import type { Locator } from "@playwright/test";

/** Sets the work card's list of countries to exactly `codes` ("LT, NO"; "" empties it). */
export async function setPreferredCountries(
  form: Locator,
  codes: string,
): Promise<void> {
  const want = codes
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const chosen = form.locator('[data-testid^="work-card-country-remove-"]');
  while ((await chosen.count()) > 0) await chosen.first().click();
  for (const code of want)
    await form.getByTestId("work-card-country-add").selectOption(code);
}
