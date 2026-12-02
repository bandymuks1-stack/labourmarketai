import { test, expect, type Page } from "@playwright/test";

/**
 * D-13 — A WORKER MUST BE ABLE TO SEE WHICH PAST DAYS THEY HAVE FILLED.
 *
 * The tester's primary calendar request was a calendar that shows which days
 * are filled. Three separate defects stood between them and that, and none of
 * them broke a single existing test:
 *
 *  1. THE READ ASKED THE WRONG COLUMN. The projection places an entry on its
 *     own `work_date`, but the query bounded on `created_at`. Logging Monday's
 *     shift on Friday is normal, and "I am filling in last month now" is what
 *     the Work Journal invites — so an entry worked in June and typed in August
 *     was never READ while looking at June. The day rendered empty. Nothing
 *     errored; the row simply was not in the result set.
 *  2. THE TWO SURFACES DISAGREED ABOUT THE DAY. The calendar moved to
 *     `work_date` while the journal page still grouped by `created_at`, so the
 *     journal's own "open in calendar" link pointed at a day the calendar had
 *     just moved the entry off.
 *  3. A COUNT CANNOT ANSWER THE QUESTION. A day with one booking and a day with
 *     one journal entry both rendered "1".
 *
 * WHY THIS SPEC IS SHAPED LIKE THIS. Every one of those could stay green under
 * a test that asserts a route renders, a key exists, or a component is mounted.
 * So this drives the real journey — write an entry for a real past day, then go
 * looking for it the way a person would — and asserts what the person must be
 * able to SEE.
 *
 * THE DATE IS DELIBERATELY TWO MONTHS BACK. One month back is not enough to
 * prove defect 1: a month grid runs Monday-to-Sunday across 6 weeks, so last
 * month's grid usually still overlaps today, and the old `created_at` bound
 * would have caught the row by accident. Two months back puts today outside the
 * visible range entirely, so the entry can ONLY appear if the read asks about
 * the day worked.
 *
 * Local stack only; skips cleanly without it.
 */
const HAS_TEST_SUPABASE = !!process.env.SUPABASE_TEST_URL;
const WORKER = { email: "dev.worker@local.test", password: "password" };

async function loginAsWorker(page: Page): Promise<void> {
  await page.goto("/lt/auth/login");
  await page.locator('input[type="email"]').fill(WORKER.email);
  await page.locator('input[type="password"]').fill(WORKER.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
}

/** The 15th of the month two months before today, as a plain UTC day. */
function pastWorkDay(): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 15));
  return d.toISOString().slice(0, 10);
}

const composer = (page: Page) => page.getByPlaceholder(/Parašyk/i).first();
const dateField = (page: Page) => page.locator('input[type="date"]').first();

async function saveThroughConfirm(page: Page): Promise<void> {
  // preview -> explicit confirm: "Toliau" shows "Patvirtinti įrašą?", and
  // "Išsaugoti" commits (the first button saves nothing, so it no longer
  // says "Išsaugoti" — activation audit fix #5). Never auto-confirm in
  // product code; the test simply performs both human steps.
  //
  // It WAITS FOR EACH STEP instead of sleeping a fixed 2 s. The old loop
  // read "no confirm prompt after 2 s" as "already saved" and stopped, so on
  // a loaded machine (the prompt arriving at 2.5 s) nothing was committed and
  // the read-back later failed as if the entry had been lost (isolated run
  // 2026-10-16: no row in journal_entries for that marker).
  const next = () => page.getByRole("button", { name: /^Toliau$/ }).last();
  const save = () => page.getByRole("button", { name: /^Išsaugoti$/ }).last();
  const confirmStep = page.getByText(/Patvirtinti įrašą/i);
  const done = page.locator('[data-testid="worklog-done"]');
  await next().click();
  await expect(confirmStep.or(done).first()).toBeVisible({ timeout: 30_000 });
  if (!(await done.isVisible())) await save().click();
  await expect(done, "the work-log save never reached its saved state").toBeVisible({
    timeout: 30_000,
  });
}

test.describe("Calendar — a past journal day is visible and reachable", () => {
  test.skip(!HAS_TEST_SUPABASE, "Needs the local Supabase stack (pnpm e2e:local).");
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("an entry logged for a past day is findable on the calendar and opens with its real content", async ({
    page,
  }) => {
    const workDay = pastWorkDay();
    const site = "Peleniskiai";
    const marker = `E2E-CAL-${Date.now()}`;

    await loginAsWorker(page);

    // ── record work FOR A PAST DAY (chat is the journal's only intake) ──────
    // Opened by ASKING, which is the path that carries the engagement context
    // the save needs. Arriving on `?intent=log-work` renders the same fields
    // but the first run of this spec produced no row at all from it — so the
    // journey is driven the way the working intake spec drives it, rather than
    // asserting against a flow that looks right and saves nothing.
    const record = async (text: string) => {
      await page.goto("/lt/dashboard");
      await composer(page).fill("Užpildyk darbo žurnalą");
      await composer(page).press("Enter");
      await expect(dateField(page)).toBeVisible({ timeout: 30_000 });
      await dateField(page).fill(workDay);
      await page.locator('input[type="text"]').first().fill(site);
      await page.locator("textarea").first().fill(text);
      await saveThroughConfirm(page);
    };
    const otherMarker = `E2E-KITAS-${Date.now()}`;
    await record(`Betonavau pamatus. ${marker}`);
    await record(`Tvarkiau įrankius. ${otherMarker}`);

    // ── the month the work HAPPENED in — today is outside this grid ─────────
    await page.goto(`/lt/dashboard/planning?view=month&date=${workDay}`);
    // Scoped to <main>. The page streams in through a hidden `<div id="S:n">`
    // that Next.js swaps into place; for that moment a second, hidden copy of
    // the month section exists outside <main>, and an unscoped locator fails
    // strict mode at once (isolated run 2026-10-16). The person reads <main>;
    // so does the test.
    const main = page.getByRole("main");
    await expect(main.locator('[data-testid="planning-month"]')).toBeVisible();

    // THE REGRESSION, DIRECTLY: the day carries a JOURNAL mark, not merely a
    // count. Before the fix the entry was not even read for this range.
    await expect(
      main.locator(`[data-testid="planning-month-journal-${workDay}"]`),
    ).toBeVisible();

    // The legend is what makes the mark mean something to a reader.
    await expect(main.locator('[data-testid="planning-month-legend"]')).toBeVisible();

    // ── open the day and read what was recorded ─────────────────────────────
    await main.locator(`[data-testid="planning-month-cell-${workDay}"]`).click();
    await page.waitForURL(new RegExp(`view=day.*date=${workDay}`), { timeout: 30_000 });
    const dayView = page.locator('[data-testid="planning-day-view"]');
    await expect(dayView).toBeVisible();
    await expect(dayView).toContainText(marker);
    // The real site name — this is the follow-up read that used to name a
    // column that does not exist and silently returned nothing.
    await expect(dayView).toContainText(site);

    // ── the same day survives a reload ──────────────────────────────────────
    await page.reload();
    await expect(page.locator('[data-testid="planning-day-view"]')).toContainText(
      marker,
    );

    // ── and the journal agrees about WHICH DAY it was ───────────────────────
    // The journal grouped by `created_at` while the calendar used `work_date`,
    // so its own day chip pointed at today and its "open in calendar" link
    // landed on an empty day. Both surfaces resolve the day the same way now.
    //
    // The day chips became a real calendar (owner direction 2026-09-13), so
    // the same claim is now read off the calendar's own cell for that day:
    // the day is selected, and it carries records.
    await page.goto(`/lt/dashboard/journal?date=${workDay}`);
    await expect(page.getByText(marker, { exact: false })).toBeVisible({
      timeout: 30_000,
    });
    const dayCell = page.locator(
      `[data-testid="journal-calendar-day"][data-day="${workDay}"]`,
    );
    await expect(dayCell).toBeVisible();
    await expect(dayCell).toHaveAttribute("data-state", "selected");

    const dayGroup = main.getByTestId("journal-day-group");
    const entryCard = (text: string) => dayGroup.locator('[data-testid^="journal-entry-card-"]').filter({ hasText: text });
    await expect(entryCard(marker)).toBeVisible();
    await expect(entryCard(otherMarker)).toBeVisible();
    const entryId = (await entryCard(marker).getAttribute("data-testid"))?.replace("journal-entry-card-", "");
    expect(entryId).toBeTruthy();

    await page.goto(`/lt/dashboard/journal?date=${workDay}&entry=${entryId}#journal-focused-records`);
    await expect(main.locator("#journal-focused-records")).toBeVisible();
    await expect(entryCard(marker)).toBeVisible();
    await expect(main.getByText(otherMarker, { exact: false })).toHaveCount(0);

    const missing = "10000000-0000-0000-0000-000000000000";
    await page.goto(`/lt/dashboard/journal?date=${workDay}&entry=${missing}#journal-focused-records`);
    await expect(main.locator("#journal-focused-records")).toBeVisible();
    await expect(main.getByTestId("journal-day-group")).toHaveCount(0);
  });

  test("the forward-only agenda offers a way into past days", async ({ page }) => {
    // The agenda is forward-only by design, which left "which days have I
    // already filled?" unanswerable from it — the note about hidden past items
    // was a dead end rather than a door. (The month grid is the default view
    // since 2026-09-28; the agenda is one tap away.)
    await loginAsWorker(page);
    await page.goto("/lt/dashboard/planning");
    await expect(page.getByTestId("planning-view-month")).toHaveAttribute("aria-current", "true");
    await page.getByTestId("planning-view-agenda").click();
    await expect(page.getByTestId("planning-view-agenda")).toHaveAttribute("aria-current", "true");
    const link = page.getByRole("main").locator('[data-testid="planning-past-link"]');
    await expect(link).toBeVisible();

    // It is a real touch target, like every other control in this toolbar.
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await link.click();
    await page.waitForURL(/view=month/, { timeout: 30_000 });
    await expect(
      page.getByRole("main").locator('[data-testid="planning-month"]'),
    ).toBeVisible();
  });

  test("every calendar toolbar control meets the 44px touch minimum", async ({
    page,
  }) => {
    // An external tester measured these at 36px. Measured in a REAL browser at
    // the real widths, not read off the source — a class can be present and
    // still be overridden by whatever wins the cascade.
    await loginAsWorker(page);

    for (const width of [320, 360, 375, 390, 412]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/lt/dashboard/planning?view=month");
      // The browser measurement skips hidden controls.
      await expect(
        page.getByRole("main").locator('[data-testid="planning-views"]'),
      ).toBeVisible();

      const tooSmall = await page.evaluate(() => {
        const bad: string[] = [];
        const sel = [
          '[data-testid="planning-views"] a',
          '[data-testid="planning-date-nav"] a',
          '[data-testid="planning-date-nav"] button',
          '[data-testid="planning-date-nav"] input[type="date"]',
          '[data-testid="planning-filters"] a',
        ].join(",");
        for (const el of document.querySelectorAll(sel)) {
          if (!el.getClientRects().length) continue;
          const r = el.getBoundingClientRect();
          if (r.height < 44 || r.width < 44) {
            bad.push(
              `${el.getAttribute("data-testid") ?? el.tagName}:${r.width.toFixed(1)}x${r.height.toFixed(1)}`,
            );
          }
        }
        return bad;
      });
      expect(tooSmall, `controls under 44px at ${width}px`).toEqual([]);

      // The page must not scroll sideways at any of these widths either.
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
});
