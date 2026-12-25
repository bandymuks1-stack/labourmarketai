import { expect, type Page } from "@playwright/test";

/**
 * Open one view of the education home (`learners` / `programs` /
 * `recognition`) through its in-page link, and prove the ORGANIZATION
 * CONTEXT, not just that a query string is present (PR #4014).
 *
 * The link keeps the workspace it was made in (`?view=…&org=<id>`), so the
 * href is parsed instead of matched by its ending (query order is not a
 * contract). It asserts, on the link and again on the page it opened:
 * - the education pathname;
 * - exactly the requested `view`;
 * - exactly ONE `org`, and when the journey knows its institution
 *   (`expectedOrg`), that it is that organization.
 *
 * `requireOrg: false` is for the production walks, which may run on a build
 * from before the workspace binding: the view is still proven, and an `org`,
 * when present, must still be a single one (and the expected one, if given).
 */
export async function openEducationView(
  page: Page,
  view: "learners" | "programs" | "recognition",
  opts: { expectedOrg?: string; requireOrg?: boolean; tap?: boolean } = {},
): Promise<string | null> {
  const requireOrg = opts.requireOrg ?? true;
  const link = page.locator(`a[href*="/dashboard/company/education?"][href*="view=${view}"]`);
  await expect(link).toHaveCount(1, { timeout: 30_000 });
  const href = await link.getAttribute("href");
  expect(href, `the ${view} link has an address`).toBeTruthy();
  const made = new URL(href!, "https://link.test");
  expect(made.pathname).toMatch(/\/dashboard\/company\/education$/);
  expect(made.searchParams.getAll("view")).toEqual([view]);
  const orgs = made.searchParams.getAll("org");
  if (requireOrg) expect(orgs, `the ${view} link names the institution it was made for`).toHaveLength(1);
  else expect(orgs.length).toBeLessThanOrEqual(1);
  if (opts.expectedOrg && orgs.length > 0) expect(orgs[0]).toBe(opts.expectedOrg);
  if (opts.expectedOrg && requireOrg) expect(orgs).toEqual([opts.expectedOrg]);

  if (opts.tap) await link.tap();
  else await link.click();
  await page.waitForURL((u) => u.searchParams.get("view") === view, { timeout: 30_000 });
  const opened = new URL(page.url());
  expect(opened.pathname).toMatch(/\/dashboard\/company\/education$/);
  expect(opened.searchParams.getAll("view")).toEqual([view]);
  expect(opened.searchParams.getAll("org"), "the page opened for the same institution").toEqual(orgs);
  return orgs[0] ?? null;
}

/**
 * Prove an organization page address (a link's href or the page's URL) is
 * bound to EXACTLY the expected organization (PR #4014): the pathname, the
 * single `view`, a single `org` equal to `org`, and no other parameters.
 * Query order is not a contract, so the address is parsed instead of
 * matched by its ending.
 */
export function expectOrgBoundAddress(address: string, path: RegExp, view: string, org: string, what: string): void {
  const url = new URL(address, "https://link.test");
  expect(url.pathname, what).toMatch(path);
  expect([...url.searchParams.keys()].sort(), `${what}: only the view and the organization`).toEqual(["org", "view"]);
  expect(url.searchParams.getAll("view"), what).toEqual([view]);
  expect(url.searchParams.getAll("org"), `${what} names the organization it was made for`).toEqual([org]);
}

/** Wait for the page to open `view`, then prove it is bound to `org` ({@link expectOrgBoundAddress}). */
export async function expectOrgBoundPage(page: Page, path: RegExp, view: string, org: string, what: string): Promise<void> {
  await page.waitForURL((u) => path.test(u.pathname) && u.searchParams.get("view") === view, { timeout: 30_000 });
  expectOrgBoundAddress(page.url(), path, view, org, what);
}
