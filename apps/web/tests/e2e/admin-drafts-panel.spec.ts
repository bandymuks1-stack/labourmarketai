/**
 * Local credentialed smoke for the pilot admin panel.
 *
 * Uses the standard minted session (the local test account). On a
 * fresh prod DB the test user is NOT yet superadmin (the grant
 * script hasn't been applied), so this spec asserts the NEGATIVE
 * case: /dashboard/admin redirects to /dashboard. After the owner
 * runs `pnpm admin:grant-superadmin --email <…> --apply
 * --i-understand-this-mutates-production`, the same spec can be
 * re-run with E2E_EXPECT_ADMIN=1 to flip to the positive assertion.
 */
import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";

const STORAGE_STATE = join(__dirname, ".storage-state.json");

test.skip(
  !existsSync(STORAGE_STATE),
  `Storage state ${STORAGE_STATE} missing — run scripts/e2e-mint-session.ts first.`,
);

test.use({ storageState: STORAGE_STATE });

test("non-superadmin is redirected away from /dashboard/admin", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_EXPECT_ADMIN === "1",
    "Owner is granted admin — run without E2E_EXPECT_ADMIN to verify the negative path.",
  );

  test.setTimeout(60_000);
  await page.goto("/lt/dashboard/admin", { waitUntil: "networkidle" });

  // Server-side redirect should have rewritten the URL to /lt/dashboard
  // BEFORE any admin content rendered.
  await expect(page).toHaveURL(/\/lt\/dashboard(?!\/admin)/);
  // Admin testid never reaches the DOM (the redirect happens server-
  // side, so no flash-of-admin-content).
  expect(
    await page.getByTestId("admin-dashboard").count(),
    "admin content must NOT render for non-superadmin",
  ).toBe(0);
});

test("superadmin opens drafts from the demand category", async ({ page }) => {
  test.skip(
    process.env.E2E_EXPECT_ADMIN !== "1",
    "Set E2E_EXPECT_ADMIN=1 after granting the test user superadmin to run this branch.",
  );

  test.setTimeout(60_000);
  await page.goto("/lt/dashboard/admin", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/lt\/dashboard\/admin/);
  await expect(page.getByTestId("admin-dashboard")).toBeVisible();
  await expect(page.getByTestId("admin-pilot-drafts")).toHaveCount(0);
  await page.getByTestId("admin-area-demand").click();
  await expect(page).toHaveURL(/\/lt\/dashboard\/admin\?area=demand$/);
  await expect(page.getByTestId("admin-pilot-drafts")).toHaveCount(0);
  await page.getByTestId("admin-area-functions").locator('a[href="/lt/dashboard/admin?view=draft-demand"]').click();
  await expect(page).toHaveURL(/\/lt\/dashboard\/admin\?view=draft-demand$/);
  await expect(page.getByTestId("admin-drafts-summary")).toBeVisible();
  await expect(page.getByTestId("admin-recent-users")).toHaveCount(0);
  await page.getByTestId("admin-function-back").click();
  await expect(page).toHaveURL(/\/lt\/dashboard\/admin\?area=demand$/);
});

test("superadmin bookmarks route to the selected operator function", async ({ page }) => {
  test.skip(process.env.E2E_EXPECT_ADMIN !== "1", "Requires an existing admitted operator session.");
  test.setTimeout(60_000);
  const cases = [
    ["request-review", "request-review", "admin-request-review"],
    ["admin-recent-users", "people", "admin-recent-users"],
    ["admin-privacy-requests-heading", "privacy", "admin-privacy-requests"],
  ] as const;
  for (const [anchor, view, testId] of cases) {
    await page.goto(`/lt/dashboard/admin#${anchor}`);
    await expect(page).toHaveURL(new RegExp(`/dashboard/admin\\?view=${view}#${anchor}$`));
    await expect(page.locator(`#${anchor}`)).toBeVisible();
    await expect(page.getByTestId(testId)).toBeVisible();
    await expect(page.getByTestId("admin-control-areas")).toHaveCount(0);
  }
});
