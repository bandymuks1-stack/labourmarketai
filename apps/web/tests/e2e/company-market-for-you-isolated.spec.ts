import { test, expect, type Browser, type Page } from "@playwright/test";

import {
  BASE,
  isolatedStack,
  lit,
  onboard,
  publishNeed,
  setUpCompany,
  signUp,
  sql,
  stackMailLink,
  verifyCompanyAsLocalAdmin,
} from "./isolated-web-a-helpers";

/**
 * THE MARKET FOR YOU (owner priority 2026-12-14) — on the throwaway local
 * stack (every migration replayed, synthetic data): a client company posts a
 * need; a second company opens ITS OWN HOME and, without searching, sees that
 * open order under "Orders you could take"; one click on "Offer our company"
 * opens the existing offer form with THAT need already chosen; it offers.
 * Screens at 1280 and 390 px; no sideways scroll.
 */

const B = BASE;
const RUN = Date.now().toString(36);
const CO = `mfy-co-${RUN}@example.test`, SUB = `mfy-sub-${RUN}@example.test`, ADM = `mfy-adm-${RUN}@example.test`;
const ROLE = `Facade installer ${RUN}`;
const s: Record<string, string> = {};
let co: Page, sub: Page;

async function shot(p: Page, name: string) {
  for (const [wd, h] of [[1280, 900], [390, 844]] as const) {
    await p.setViewportSize({ width: wd, height: h });
    await p.waitForTimeout(300);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    expect(sw, `${name} @${wd}: no sideways scroll`).toBeLessThanOrEqual(wd + 1);
  }
  await p.setViewportSize({ width: 1280, height: 900 });
}
async function fresh(browser: Browser): Promise<Page> {
  return (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
}
async function verifyEmail(page: Page, address: string) {
  await page.goto(`${B}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((u) => !u.pathname.includes("/auth/callback"), { timeout: 60_000 });
}

test.describe.configure({ mode: "serial" });
test.skip(!isolatedStack(), "isolated local stack only");

test("0. a verified client company posts a need; a second company registers", async ({ browser }) => {
  co = await fresh(browser);
  await signUp(co, B, CO); await onboard(co, "hire", "Market Client Owner"); await setUpCompany(co, `Market Client ${RUN}`);
  await verifyEmail(co, CO);
  await publishNeed(co, B, ROLE, "LT");
  await verifyCompanyAsLocalAdmin(CO, ADM);
  s.need = sql<{ id: string }>(`select id from public.customer_requests where role_or_work_type=${lit(ROLE)} or title=${lit(ROLE)} limit 1`)[0]!.id;
  sub = await fresh(browser);
  await signUp(sub, B, SUB); await onboard(sub, "hire", "Market Contractor Owner"); await setUpCompany(sub, `Market Contractor ${RUN}`);
  await verifyEmail(sub, SUB);
});

test("1. the second company's home shows the market: the open order and the partners block", async () => {
  await sub.goto(`${B}/en/dashboard/company`); await sub.waitForLoadState("networkidle").catch(() => {});
  const market = sub.getByTestId("company-market-for-you");
  await expect(market).toBeVisible({ timeout: 30_000 });
  await expect(market.getByTestId("company-market-orders")).toBeVisible();
  await expect(market.getByTestId("company-market-orders-summary")).toBeVisible();
  // The partners block is there with an honest state (a list or "none yet"), never an error.
  await expect(market.getByTestId("company-market-partners")).toBeVisible();
  await expect(market.getByTestId("company-market-partners-unreadable")).toHaveCount(0);
  const door = market.locator(`a[data-testid="company-market-order-offer"][href*="need=${s.need}"]`);
  await expect(door, "the client's open need is offered on the home").toBeVisible({ timeout: 30_000 });
  // No client is named on the home.
  await expect(market).not.toContainText(`Market Client ${RUN}`);
  await shot(sub, "mfy-1-home");
});

test("2. one click opens the offer form on that need; the company offers itself", async () => {
  await sub.getByTestId("company-market-for-you").locator(`a[data-testid="company-market-order-offer"][href*="need=${s.need}"]`).click();
  await sub.waitForURL(/\/en\/dashboard\/services\?need=/, { timeout: 30_000 });
  const select = sub.locator('[data-testid^="team-offer-demand-"]').first();
  await expect(select).toBeVisible({ timeout: 30_000 });
  await expect(select).toHaveValue(s.need);
  await shot(sub, "mfy-2-offer-form");
  await sub.locator('[data-testid^="team-offer-submit-"]').first().click();
  await expect(sub.locator('[data-testid^="team-offer-sent-"]').first()).toBeVisible({ timeout: 30_000 });
  const n = sql<{ n: number }>(`select count(*)::int as n from public.team_demand_offers where request_id = ${lit(s.need)}`)[0]!.n;
  expect(n, "exactly one offer was recorded").toBe(1);
});

test("3. back on the home, the order is no longer offered twice", async () => {
  await sub.goto(`${B}/en/dashboard/company`); await sub.waitForLoadState("networkidle").catch(() => {});
  const market = sub.getByTestId("company-market-for-you");
  await expect(market).toBeVisible({ timeout: 30_000 });
  await expect(market.locator(`a[data-testid="company-market-order-offer"][href*="need=${s.need}"]`)).toHaveCount(0);
  await expect(market.getByTestId("company-market-orders-summary")).toContainText(/already offered/);
});
