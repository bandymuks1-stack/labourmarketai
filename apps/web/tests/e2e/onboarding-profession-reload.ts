import { expect, type Page } from "@playwright/test";

/**
 * THE PROFESSION SURVIVES A RELOAD (FN-1.12). Shared by the production
 * onboarding walks (fresh activation, sign-up through the form).
 *
 * On onboarding step 2 the person types part of a trade, picks a REGISTRY
 * suggestion (a catalogue slug — the only kind the draft may keep), and the
 * page is reloaded. Afterwards:
 *   - the chosen-professions list still shows the pick;
 *   - the wizard's draft (`<DRAFT_KEY>:<per-account hash>` in localStorage)
 *     lists exactly that slug among its professions;
 *   - the draft still holds nothing personal (never the typed name).
 *
 * Fails, never skips: a missing suggestion or a lost pick is the defect this
 * check exists to catch. Returns the picked slug.
 */
export const ONBOARDING_DRAFT_KEY = "lm.onboarding.draft.v1";

export async function readOnboardingDraft(page: Page): Promise<Record<string, unknown> | null> {
  const raw = await page.evaluate((prefix) => {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix)) return window.localStorage.getItem(key);
    }
    return null;
  }, `${ONBOARDING_DRAFT_KEY}:`);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

export async function pickProfessionAndProveReload(
  page: Page,
  query: string,
  opts: { readonly forbiddenInDraft: string; readonly onStep2: () => Promise<boolean> },
): Promise<string> {
  const input = page.getByTestId("onboarding-profession-input");
  await expect(input, "the profession field is on step 2").toBeVisible();
  await input.fill(query);
  const suggestion = page.getByTestId("onboarding-profession-suggestions").getByRole("button").first();
  await expect(suggestion, `the registry suggests a trade for "${query}"`).toBeVisible({ timeout: 15_000 });
  const testId = (await suggestion.getAttribute("data-testid")) ?? "";
  const slug = testId.replace(/^onboarding-profession-suggestion-/, "");
  expect(slug, "the suggestion is a registry profession").toMatch(/^[a-z0-9_-]+$/);
  const label = ((await suggestion.textContent()) ?? "").trim();
  expect(label, "the suggestion has a visible name").not.toBe("");
  await suggestion.click();
  const chosen = page.getByTestId("onboarding-profession-chosen");
  await expect(chosen, "the pick is listed").toContainText(label);

  // The draft is written by an effect: wait until it carries the pick.
  await expect
    .poll(async () => ((await readOnboardingDraft(page))?.professions as unknown) ?? null, {
      message: "the draft keeps the picked profession",
      timeout: 10_000,
    })
    .toContain(slug);

  await page.reload();
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  expect(await opts.onStep2(), "the reload kept the person on step 2").toBe(true);
  await expect(chosen, "the profession survives the reload").toContainText(label, { timeout: 15_000 });
  const draft = await readOnboardingDraft(page);
  expect(draft?.professions, "the draft still lists the profession after the reload").toContain(slug);
  expect(JSON.stringify(draft ?? {}), "the draft holds nothing personal").not.toContain(opts.forbiddenInDraft);
  return slug;
}
