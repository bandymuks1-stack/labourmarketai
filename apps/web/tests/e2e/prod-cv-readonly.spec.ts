import { existsSync } from "node:fs";
import { resolve } from "node:path";

import lt from "../../messages/lt.json";
import { formatUtcDate } from "../../lib/time/display";
import relationshipTypes from "../../messages/lt/relationship-types.json";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";

/**
 * PRODUCTION CV · READ ONLY (issue #3354). The one professional history as a
 * signed-in person sees it in a real browser, with NOTHING written.
 *
 * Cast (`lib/testing/prod-qa-guard.ts`, all synthetic):
 *   worker  qa.worker+multiw — weeks of recorded and confirmed work
 *   owner   owns "QA-SYNTHETIC Alfa" — leadership on the personal CV, and the
 *           company history page
 *
 * READ ONLY, ENFORCED. Every context aborts any request to the site that is not
 * GET / HEAD / OPTIONS before it leaves the browser, so no server action, form
 * or API write can run; each step reports how many it stopped. The steps log
 * states, booleans and counts only — never a figure, a name or a date; the walk
 * log is a public artefact.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (dispatch `cv-readonly`).
 */
const ALFA = "QA-SYNTHETIC Alfa";
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["worker", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 240_000, retries: 0 });
test.use({ actionTimeout: 30_000, channel: "chrome" });

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** A signed-in context that cannot write: non-read requests to the site are aborted. */
async function readOnly(browser: Browser, slot: string): Promise<{ ctx: BrowserContext; page: Page; stopped: () => number }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  let stopped = 0;
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const sameSite = new URL(req.url()).host === new URL(process.env.E2E_BASE_URL ?? req.url()).host;
    if (sameSite && !READ_METHODS.has(req.method())) {
      stopped += 1;
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  return { ctx, page: await ctx.newPage(), stopped: () => stopped };
}

/** The page content, never the hidden streaming copy (see prod-profile-cv-history.spec.ts). */
const inMain = (page: Page): Locator => page.getByRole("main");

async function livingCv(page: Page): Promise<Locator> {
  await page.goto("/lt/cv?tab=experience");
  const main = inMain(page);
  await expect(main.locator("h1").first()).toBeVisible({ timeout: 30_000 });
  await expect(main.getByTestId("cv-skills")).toBeVisible({ timeout: 30_000 });
  return main;
}

// #4021: the same upper total can hide different overlap decisions. Check
// both ends and the excluded hours, never logging a person's actual figures.
async function readTotal(row: Locator, upper: "data-hours" | "data-total-hours") {
  if ((await row.count()) === 0) return null;
  expect(await row.isVisible(), "experience figure is hidden").toBe(true);
  const hours = async (attr: string) => {
    const raw = await row.getAttribute(attr);
    const n = raw?.trim() ? Number(raw) : NaN;
    expect(Number.isFinite(n) && n >= 0, "missing or invalid experience figure").toBe(true);
    return n;
  };
  const max = await hours(upper);
  const min = (await row.getAttribute("data-range-min")) === "" ? null : await hours("data-range-min");
  expect(min === null || min < max, "invalid experience range").toBe(true);
  if (upper === "data-hours") {
    const overlap = await hours("data-may-overlap-hours");
    expect(Math.abs(max - (min ?? max) - overlap) < 0.005, "overlap and range differ").toBe(true);
  }
  return {
    min, max,
    journal: await hours("data-journal-hours"),
    organization: await hours("data-organization-hours"),
    excluded: await hours("data-not-counted-hours"),
  };
}

type Total = Awaited<ReturnType<typeof readTotal>>;

function sameTotal(a: Total, b: Total) {
  if (!a || !b) return a === b;
  return a.min === b.min && a.max === b.max && a.journal === b.journal &&
    a.organization === b.organization && a.excluded === b.excluded;
}

test("R-1 (2.26). the worker's Living CV and Work in numbers show one history, read only", async ({ browser }) => {
  const { ctx, page, stopped } = await readOnly(browser, "worker");
  await page.goto("/lt/dashboard/work-in-numbers?period=all");
  await expect(inMain(page).getByTestId("wi-experience")).toBeVisible({ timeout: 30_000 });
  const total = inMain(page).getByTestId("wi-experience-total");
  const wi = await readTotal(total, "data-hours");
  const cv = await livingCv(page);
  const cvTotal = cv.getByTestId("cv-professional-experience-total");
  const shown = await readTotal(cvTotal, "data-total-hours");
  const same = sameTotal(wi, shown);
  console.info(`[cv-readonly] worker: living CV and work-in-numbers agree=${same}`);
  expect(same, "one history: the Living CV and Work in numbers show the same total").toBe(true);
  console.info(`[cv-readonly] worker: total present=${!!wi} range exercised=${wi?.min != null}`);
  // This fixture has journal work. A personal history must open without a job, place or approval filter.
  try {
    const all = cv.getByTestId("cv-recorded-hours").getByRole("link").filter({ visible: true }).first();
    const origin = new URL(page.url()).origin;
    const allRecords = (url: URL) => {
      const q = url.searchParams;
      return url.origin === origin && !url.username && !url.password &&
        ["/dashboard/journal", "/lt/dashboard/journal"].includes(url.pathname) &&
        q.get("review") === "recorded" && Boolean(q.get("to")) &&
        q.size === 2;
    };
    if (!allRecords(new URL((await all.getAttribute("href")) ?? "", page.url()))) throw Error();
    await all.click();
    await page.waitForURL(allRecords, { timeout: 30_000 });
    await inMain(page).locator("#journal-focused-records").getByTestId("journal-day-group").first()
      .waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    // Playwright call logs may include private link text or query parameters.
    throw new Error("The worker could not open all recorded days from the Living CV");
  }
  console.info(`[cv-readonly] worker: writes stopped=${stopped()}`);
  await ctx.close();
});

test("R-2 (2.26). the owner's own CV: leadership is a role without hours; no worker's hours are the owner's", async ({ browser }) => {
  const { ctx, page, stopped } = await readOnly(browser, "owner");
  const cv = await livingCv(page);
  const leadership = cv.getByTestId("organizations-leadership");
  const shown = (await leadership.count()) > 0;
  const rows = shown ? await leadership.getByTestId("organizations-leadership-row").count() : 0;
  console.info(`[cv-readonly] owner: leadership shown=${shown} rows=${rows}`);
  expect(shown, "the owner of QA-SYNTHETIC Alfa sees their leadership on their CV").toBe(true);
  expect(rows).toBeGreaterThan(0);
  // 2026-12-25: 52 archived and three live organizations with distinct
  // synthetic names and recorded owner engagements. Do not equate history
  // with administrative links. No organization name or identifier is logged.
  const history = cv.getByTestId("cv-work-history").getByTestId("cv-history-node");
  const historyMatches = await history.evaluateAll((nodes, ownerLabel) => {
    const names = new Set<string>();
    for (const n of nodes) {
      if (!n.getClientRects().length || !n.id.startsWith("cv-history-")) continue;
      const title = n.querySelector("a")?.textContent?.trim();
      const role = n.querySelector("span.font-display + span")?.textContent?.split(" · ")[0]?.trim();
      if (title?.startsWith("QA-SYNTHETIC") && role === ownerLabel) names.add(title);
    }
    return names.size >= 55;
  }, relationshipTypes.owner);
  console.info(`[cv-readonly] owner: recorded owner history complete=${historyMatches}`);
  expect(historyMatches, "the owner history includes the archived fixture organizations").toBe(true);
  // A membership-only role appears in a different section. It never grants
  // an organization management link, even when the period is undated.
  const roles = cv.getByTestId("cv-organizations-roles").getByTestId("cv-organization-role");
  expect(await roles.getByRole("link").count(), "history is not a workspace grant").toBe(0);
  // #4231: checking that an empty list contains no links would also pass
  // if the read dropped every former role. This fixture was a manager for
  // part of one UTC day and has no current membership in that organization.
  const formerOrg = "QA-SYNTHETIC Gama (testinis subjektas)";
  let formerShown = false;
  let inactive = false;
  try {
    const former = roles.filter({ hasText: formerOrg, visible: true });
    expect(await former.count(), "one visible ended membership in the role list").toBe(1);
    await former.scrollIntoViewIfNeeded();
    const month = formatUtcDate("2026-12-24", "lt", { month: "short", year: "numeric" });
    expect(month !== null, "the synthetic role has a documented month").toBe(true);
    formerShown = await former.evaluate((row, expected) => {
      const clean = (s: string) => s.replace(/\s+/g, " ").trim();
      const parts = Array.from(row.querySelectorAll<HTMLElement>(":scope > span"));
      return row.getAttribute("data-kind") === "organization" && row.getAttribute("data-level") === "recorded" &&
        clean((row as HTMLElement).innerText) === clean(expected) && parts.length === 4 &&
        parts.every((part) => {
          const rect = part.getBoundingClientRect();
          const style = getComputedStyle(part);
          return style.visibility === "visible" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
            rect.left >= -1 && rect.right <= document.documentElement.clientWidth + 1 &&
            rect.top >= -1 && rect.bottom <= window.innerHeight + 1;
        });
    }, `${formerOrg} · Vadovas · ${month} – ${month} · Organizacijos įrašai`);
    inactive = (await leadership.getByText(formerOrg, { exact: false }).count()) === 0;
  } catch {
    // Playwright locator errors may contain the matched text or a DOM excerpt.
    throw new Error("could not read exactly one visible former leadership record");
  }
  console.info(`[cv-readonly] owner: former role shown=${formerShown} outside current leadership=${inactive}`);
  expect(formerShown, "recorded manager, both dates and source fit the viewport, with no hours").toBe(true);
  expect(inactive, "a past appointment is absent from current leadership").toBe(true);
  // A role carries no hours: no hour figure inside the leadership block.
  const hourText = /\b\d+(?:[.,]\d+)?\s*(h|val\.?)\b/i;
  expect(hourText.test(await leadership.innerText()), "leadership rows carry no hours").toBe(false);
  // The owner's total (if any) is the owner's own recorded work: it equals Work in numbers,
  // which reads the owner's own entries only.
  const cvTotal = cv.getByTestId("cv-professional-experience-total");
  const cvHours = await readTotal(cvTotal, "data-total-hours");
  await page.goto("/lt/dashboard/work-in-numbers?period=all");
  await expect(inMain(page).getByTestId("wi-experience")).toBeVisible({ timeout: 30_000 });
  const wiTotal = inMain(page).getByTestId("wi-experience-total");
  const wiHours = await readTotal(wiTotal, "data-hours");
  const agree = sameTotal(cvHours, wiHours);
  console.info(`[cv-readonly] owner: own total on CV and work-in-numbers agree=${agree}`);
  expect(agree, "the owner's CV total is the owner's own recorded work").toBe(true);
  console.info(`[cv-readonly] owner: writes stopped=${stopped()}`);
  await ctx.close();
});

test("R-3 (3.27). company history: people link to their own page only on a confirmed link; a place opens its detail", async ({ browser }) => {
  const { ctx, page, stopped } = await readOnly(browser, "owner");
  // Workspace is chosen by URL (?org= is checked against the caller's own memberships),
  // not by the header chip, which would write the active workspace.
  await page.goto("/lt/dashboard/company/people");
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  const inAlfa = (await chip.innerText()).includes(ALFA);
  console.info(`[cv-readonly] company: active workspace is the synthetic company=${inAlfa}`);
  test.skip(!inAlfa, "the synthetic owner's active workspace is not the synthetic company; switching it would write");
  await page.goto("/lt/dashboard/company/history");
  await expect(inMain(page).getByTestId("company-history")).toBeVisible({ timeout: 30_000 });
  const places = inMain(page).getByTestId("company-work-history-place");
  const placeCount = await places.count();
  console.info(`[cv-readonly] company: places=${placeCount}`);
  if (placeCount > 0) {
    await places.first().click();
    await page.waitForURL(/[?&]place=/, { timeout: 30_000 });
    // The anchor every place tile links to (#company-place-detail).
    const detail = inMain(page).locator("#company-place-detail");
    const rendered = (await detail.count()) > 0;
    // Before #3359 is deployed the page did not render the detail; report, do not guess.
    console.info(`[cv-readonly] company: place detail rendered=${rendered}`);
    if (rendered) {
      const ownLinks = await detail.locator('a[href*="/dashboard/people/"]').count();
      console.info(`[cv-readonly] company: person-page links=${ownLinks}`);
    }
  }
  let organization: string;
  // Inspect the current option without picking a workspace or changing the session.
  // This ID must come from the active synthetic workspace, never from the link under test.
  try {
    await page.goto("/lt/dashboard/company/settings?cv=experience");
    const trigger = page.getByTestId("workspace-chip").getByRole("button", { expanded: false }).first();
    await trigger.click();
    const current = page.getByTestId("workspace-chip-menu").locator('button[aria-current="true"]');
    if (!(await current.innerText()).includes(ALFA)) throw Error();
    organization = (await current.getAttribute("data-testid"))?.replace(/^workspace-option-/, "") ?? "";
    if (!organization || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(organization)) throw Error();
    await page.keyboard.press("Escape");
    const all = inMain(page).getByTestId("org-living-journal-entries");
    const origin = new URL(page.url()).origin;
    const allRecords = (url: URL) => {
      const q = url.searchParams;
      return url.origin === origin && !url.username && !url.password &&
        ["/dashboard/reports", "/lt/dashboard/reports"].includes(url.pathname) &&
        q.get("view") === "journal" && q.get("journalWindow") === "all" &&
        q.get("org") === organization && q.size === 3;
    };
    if (!allRecords(new URL((await all.getAttribute("href")) ?? "", page.url()))) throw Error();
    await all.click();
    await page.waitForURL(allRecords, { timeout: 30_000 });
    await inMain(page).getByTestId("journal-window-table").waitFor({ state: "visible", timeout: 30_000 });
    if (!(await page.getByTestId("workspace-chip").first().innerText()).includes(ALFA)) throw Error();
  } catch {
    throw new Error("The company could not open its complete journal from the Living CV");
  }
  // This synthetic company has more projects than fit in the preview, both running
  // and completed. Check the visible number against the actual directory.
  try {
    await page.goto(`/lt/dashboard/company/history?org=${organization}`);
    const directory = inMain(page).getByTestId("company-work-history-projects-all");
    const total = Number((await directory.innerText()).replace(/[^0-9]/g, ""));
    const origin = new URL(page.url()).origin;
    const matches = (url: URL) => url.origin === origin && !url.username && !url.password &&
      ["/dashboard/projects", "/lt/dashboard/projects"].includes(url.pathname) &&
      url.searchParams.get("org") === organization && url.searchParams.get("status") === "all" &&
      url.searchParams.size === 2;
    if (!total || !matches(new URL(await directory.getAttribute("href") ?? "", page.url()))) throw Error();
    await directory.click();
    await page.waitForURL(matches, { timeout: 30_000 });
    await inMain(page).getByTestId("projects-status-filter").waitFor({ state: "visible" });
    const cards = inMain(page).getByTestId("project-map").getByTestId("project-stadium-link");
    await cards.first().waitFor({ state: "visible" });
    const links = (await cards.evaluateAll(nodes => nodes.map(a => (a as HTMLAnchorElement).href))).map(href => new URL(href));
    if (links.length !== total || new Set(links.map(p => p.pathname)).size !== total ||
        links.some(p => p.origin !== origin || p.searchParams.get("org") !== organization)) throw Error();
    const badges = cards.locator('[data-testid^="project-status-"]');
    const statuses = await badges.allTextContents();
    const done = statuses.indexOf(lt.projects.map.status.completed);
    if (done < 0 || !statuses.some(s => s !== lt.projects.map.status.completed)) throw Error();
    await badges.nth(done).click();
    const back = inMain(page).getByTestId("project-stadium").getByTestId("project-list-back");
    if (!matches(new URL(await back.getAttribute("href") ?? "", page.url()))) throw Error();
    await back.click();
    await page.waitForURL(matches, { timeout: 30_000 });
    await inMain(page).getByTestId("projects-status-filter").waitFor({ state: "visible" });
    if (await cards.count() !== total) throw Error();
  } catch {
    throw new Error("Company history did not open the same organization's full mixed-status project list");
  }
  console.info(`[cv-readonly] company: writes stopped=${stopped()}`);
  await ctx.close();
});
