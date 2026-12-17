import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { db, dbOk, HAS_LOCAL_STACK } from "./market-map-db-state";

/**
 * W6 slice 3C — the POSITIVE admin proof: the moderator queue actually
 * renders in its new home.
 *
 * `w6-experience-domain.spec.ts` proves the NEGATIVE side (a worker and an
 * employer never reach the queue) with the ordinary fixture sessions. That
 * was the whole of slice 3B's admin coverage, and it leaves the interesting
 * half unproven: that moving the queue off its own route and onto BAND 2d of
 * the existing `/dashboard/admin` control room did not simply lose it.
 *
 * HOW THE ADMIN IS PROVISIONED, and why it is out-of-band. The platform's P0
 * `trg_profiles_admin_grant_guard` strips a self-assigned `profiles.active_role
 * = 'admin'` — nobody self-promotes, which is the correct rule and the same
 * one the SQL domain proof ran into. A real admin exists through
 * `profile_roles`, so that is what this spec writes, with the service role,
 * on the LOCAL stack only — and it removes the grant again in `afterAll`
 * whether the test passed or failed. The session itself is NOT re-minted:
 * the cookie carries no role, `is_admin()` reads the database per request, so
 * the existing employer storage state becomes an admin session the moment the
 * row exists. That is worth stating because it is also the security property
 * — authorization is never the cookie.
 *
 * Gated behind W6_ADMIN_PROOF=1 so an ordinary suite run does not mutate
 * roles in a shared local database as a side effect.
 */
const COMPANY_STATE = join(__dirname, ".storage-state.company.json");
const HAS_SESSION = existsSync(COMPANY_STATE);
/** The fixture profile temporarily granted the moderator role. */
const ACTOR = "aaaaaaaa-0000-0000-0000-000000000002";

test.skip(
  !HAS_SESSION || !HAS_LOCAL_STACK || process.env.W6_ADMIN_PROOF !== "1",
  "admin proof only: set W6_ADMIN_PROOF=1 with the local stack up",
);

test.use({ storageState: HAS_SESSION ? COMPANY_STATE : undefined });
test.setTimeout(120_000);

test.beforeAll(async () => {
  await dbOk("POST", "profile_roles", [{ profile_id: ACTOR, role: "admin" }]);
});

test.afterAll(async () => {
  // Always give the role back, including after a failure — a test that leaves
  // an admin behind in the local database is a trap for the next run.
  await db("DELETE", `profile_roles?profile_id=eq.${ACTOR}&role=eq.admin`);
});

test("each moderator card opens only its queue, with a stable address and a way back", async ({ page }) => {
  const home = "/lt/dashboard/admin";
  const cases = [
    ["experience-disputes", "experience-dispute-queue"],
    ["experience-responses", "experience-response-queue"],
    ["experience-records", "experience-moderation-queue"],
  ] as const;
  await page.goto(home);
  await expect(page.getByTestId("admin-control-areas")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("admin-attention")).toHaveCount(0);
  await expect(page.getByTestId("admin-privacy-requests")).toHaveCount(0);
  for (const [view, testId] of cases) {
    const card = page.getByTestId("admin-experience-queue-links").locator(`a[data-card-id="${view}"]`);
    const title = (await card.innerText()).trim();
    await card.click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/admin\\?view=${view}$`));
    await expect(page.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(`${title} · LabourMarket.ai`);
    await expect(page.getByTestId(testId)).toBeVisible();
    for (const [other, id] of cases) {
      if (other !== view) await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await expect(page.getByTestId("admin-attention")).toHaveCount(0);
    await expect(page.getByTestId("admin-control-areas")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId(testId)).toBeVisible();
    await page.getByTestId("admin-experience-back").click();
    await expect(page.getByTestId("admin-experience-queue-links")).toBeVisible();
  }
  const gone = await page.goto(`${home}/experience-moderation`);
  expect(gone?.status()).toBe(404);
});

test("all three moderator cards fit at 320px without horizontal rail scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/lt/dashboard/admin");
  const rail = page.getByTestId("admin-experience-queue-links");
  const cards = rail.locator("a[data-rail-card]");
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });
  const track = rail.locator('[data-rail-part="track"]');
  await expect.poll(() => track.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("all administration choices are on the first phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  for (const locale of ["lt", "pl"]) {
    await page.goto(`/${locale}/dashboard/admin`);
    const areas = page.getByTestId("admin-control-areas").getByRole("link");
    const queues = page.getByTestId("admin-experience-queue-links").getByRole("link");
    await expect(areas).toHaveCount(8);
    await expect(queues).toHaveCount(3);
    for (const link of [...await areas.all(), ...await queues.all(), page.getByTestId("admin-context-exit")]) {
      await expect(link).toBeInViewport({ ratio: 1 });
      const bounds = await link.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
    }
  }
});

test("no score, no stars anywhere on the moderator surface", async ({ page }) => {
  await page.goto("/lt/dashboard/admin?view=experience-disputes");
  await expect(page.getByTestId("experience-dispute-queue")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("text=/★|⭐|☆/")).toHaveCount(0);
  // Structural, not lexical — the product's honest "this is NOT a rating"
  // copy would flag itself under a word search.
  const ratingSurfaces = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll("[data-testid]"));
    return els
      .map((e) => e.getAttribute("data-testid") ?? "")
      .filter((id) => /score|rating|ovr|stars/i.test(id)).length;
  });
  expect(ratingSurfaces).toBe(0);
});
