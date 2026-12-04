import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import {
  BASE,
  PASSWORD,
  isolatedStack,
  lit,
  onboard,
  onboardInvited,
  setUpCompany,
  signUp,
  sql,
  userId,
} from "./isolated-web-a-helpers";

/**
 * TEMPORARY DIAGNOSTIC (fix/cc/cr0a-team-invite-flake) — NOT FOR MERGE.
 * Repeats "create a team, invite person 1, invite person 2" on the people page
 * with a timeline of the team card's state and the server-action / RSC traffic,
 * to see why the second invite sometimes shows neither a link nor the address
 * field (CR-0a, subcontractor-chain CR-0a, teams-projects T-3).
 */

test.skip(!isolatedStack(), "local stack only");
test.describe.configure({ mode: "serial" });
test.setTimeout(1_500_000);

const BASE_RUN = Date.now().toString(36);
const ITER = 12;

const s = { coOrgId: "" };
const contexts: BrowserContext[] = [];
async function fresh(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  return ctx.newPage();
}
test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => {});
});
function local(link: string): string {
  const u = new URL(link);
  return `${BASE}${u.pathname}${u.search}`;
}

async function joinCompanyByLink(browser: Browser, co: Page, address: string, name: string): Promise<void> {
  await co.goto(`${BASE}/en/dashboard/network?invite=1&type=join_organization&org=${s.coOrgId}#network-invite`);
  const panel = co.getByTestId("invite-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId("invite-mode-link").click();
  await panel.getByTestId("invite-name").fill(name);
  await panel.getByTestId("invite-submit").click();
  const copy = panel.getByTestId("invite-copy-link").first();
  await expect(copy).toBeVisible({ timeout: 30_000 });
  const raw = await copy.getAttribute("data-invite-link");
  const w = await fresh(browser);
  await w.goto(local(raw!));
  await w.getByTestId("invite-register").click();
  await w.waitForURL(/\/en\/auth\/signup/, { timeout: 30_000 });
  await w.locator('input[type="email"]').fill(address);
  await w.locator('input[name="password"]').fill(PASSWORD);
  const confirm = w.locator('input[name="confirm_password"]');
  if (await confirm.count()) await confirm.fill(PASSWORD);
  await w.locator('form button[type="submit"]').click();
  await w.waitForURL(/\/en\/(onboarding|invite|dashboard)/, { timeout: 60_000 });
  if (/\/onboarding/.test(w.url())) await onboardInvited(w, name);
  await w.waitForURL(/\/en\/(dashboard|invite)/, { timeout: 60_000 });
  if (/\/invite\//.test(w.url())) {
    const accept = w.getByTestId("invite-accept");
    if (await accept.isVisible().catch(() => false)) await accept.click();
  }
  const id = await userId(address);
  await expect
    .poll(
      () =>
        sql<{ n: number }>(
          `select count(*)::int as n from public.engagement_contexts
            where profile_id = ${lit(id)} and organization_id = ${lit(s.coOrgId)}
              and relationship_slug = 'employee' and status = 'active'`,
        )[0]?.n ?? 0,
      { timeout: 30_000 },
    )
    .toBe(1);
}

// In-page timeline of the team card: one line each time its state changes.
const PROBE = () => {
  const w = window as unknown as { __diag: string[]; __diagLast: string };
  w.__diag = [];
  w.__diagLast = "";
  const t0 = performance.now();
  setInterval(() => {
    const panel = document.querySelector('[data-testid="team-brigades-panel"]') as HTMLElement | null;
    const inputs = document.querySelectorAll('[data-testid^="team-invite-email-"]');
    const input = inputs[0] as HTMLElement | undefined;
    const code = document.querySelector('[data-testid="team-invite-link"] code');
    const msg = document.querySelector('[data-testid="team-brigades-msg"]');
    const btn = document.querySelector('[data-testid^="team-invite-member-"]') as HTMLButtonElement | null;
    const sel = document.querySelector('select[id^="team-add-"]') as HTMLSelectElement | null;
    let hiddenBy = "";
    for (let el: HTMLElement | null = panel; el; el = el.parentElement) {
      if (getComputedStyle(el).display === "none") {
        hiddenBy = `${el.tagName}#${el.id}.${el.getAttribute("data-testid") ?? ""}`;
        break;
      }
    }
    const state = [
      `panels=${document.querySelectorAll('[data-testid="team-brigades-panel"]').length}`,
      `hiddenBy=${hiddenBy}`,
      `skeleton=${document.querySelectorAll('[data-testid="dashboard-section-loading"]').length}`,
      `inputs=${inputs.length}`,
      `inputRects=${input ? input.getClientRects().length : -1}`,
      `link=${code ? (code.textContent ?? "").slice(-12) : ""}`,
      `msg=${msg ? (msg.textContent ?? "").slice(0, 40) : ""}`,
      `btnDisabled=${btn ? btn.disabled : "none"}`,
      `selects=${document.querySelectorAll('select[id^="team-add-"]').length}`,
      `sel=${sel ? sel.value.slice(0, 8) : ""}`,
      `url=${location.pathname}${location.search}${location.hash}`,
    ].join(" ");
    if (state !== w.__diagLast) {
      w.__diagLast = state;
      w.__diag.push(`${Math.round(performance.now() - t0)}ms ${state}`);
    }
  }, 50);
};

for (let k = 0; k < 8; k++) {
const RUN = `${BASE_RUN}k${k}`;
const mail = (who: string) => `diag.${who}.${RUN}@local.test`;
const CO = mail("company");
const W1 = mail("one");
const W2 = mail("two");
const W1_NAME = `Synthetic Diag One ${RUN}`;
const W2_NAME = `Synthetic Diag Two ${RUN}`;
test(`DIAG ${k}. create a team and invite two people, repeatedly`, async ({ browser }) => {
  const co = await fresh(browser);
  await signUp(co, BASE, CO);
  await onboard(co, "hire", `Synthetic Diag Owner ${RUN}`);
  await setUpCompany(co, `QA-SYNTHETIC Diag Co ${RUN}`);
  const coId = await userId(CO);
  s.coOrgId = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(coId)} and organization_type <> 'team'`,
  )[0]!.id;
  await joinCompanyByLink(browser, co, W1, W1_NAME);
  await joinCompanyByLink(browser, co, W2, W2_NAME);

  await co.addInitScript(PROBE);
  const net: string[] = [];
  const t0 = Date.now();
  const stamp = () => `${Date.now() - t0}ms`;
  co.on("request", (r) => {
    const h = r.headers();
    if (r.method() === "POST" && h["next-action"]) net.push(`${stamp()} -> action ${h["next-action"].slice(0, 10)}`);
    else if (h["rsc"]) net.push(`${stamp()} -> rsc ${r.url().replace(BASE, "").slice(0, 80)}`);
  });
  co.on("requestfinished", async (r) => {
    const h = r.headers();
    if (h["next-action"] || h["rsc"]) {
      const resp = await r.response().catch(() => null);
      net.push(`${stamp()} <- ${h["next-action"] ? "action" : "rsc"} ${resp?.status() ?? "?"} ${r.url().replace(BASE, "").slice(0, 60)}`);
    }
  });
  co.on("requestfailed", (r) => net.push(`${stamp()} xx ${r.method()} ${r.url().replace(BASE, "").slice(0, 60)} ${r.failure()?.errorText}`));
  co.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") net.push(`${stamp()} console.${m.type()} ${m.text().slice(0, 300)}`);
  });
  co.on("pageerror", (e) => net.push(`${stamp()} pageerror ${String(e).slice(0, 300)}`));

  const failures: string[] = [];
  for (let i = 0; i < ITER; i++) {
    net.length = 0;
    const team = `QA-SYNTHETIC diag crew ${RUN} ${i}`;
    await co.goto(`${BASE}/en/dashboard/company/people`);
    await expect(co.getByTestId("team-brigades-panel")).toBeVisible({ timeout: 30_000 });
    await co.getByTestId("team-create-name").fill(team);
    await co.getByTestId("team-create-submit").click();
    await expect(co.locator('[data-testid^="team-brigade-"]', { hasText: team })).toBeVisible({ timeout: 30_000 });
    const teamId = sql<{ id: string }>(
      `select id from public.organizations where display_name = ${lit(team)} and organization_type = 'team'`,
    )[0]!.id;
    let previous = "";
    for (const [name, address] of [
      [W1_NAME, W1],
      [W2_NAME, W2],
    ] as const) {
      const step = `iter ${i} ${name === W1_NAME ? "first" : "second"}`;
      const pick = co.locator(`[id="team-add-${teamId}"]`);
      await expect(pick).toBeVisible({ timeout: 30_000 });
      const label = (await pick.locator("option").allInnerTexts()).find((o) => o.includes(name))!;
      await pick.selectOption({ label });
      const add = co.getByTestId(`team-invite-member-${teamId}`);
      await add.click();
      const code = co.getByTestId("team-invite-link").locator("code");
      const typed = co.getByTestId(`team-invite-email-${teamId}`);
      const fresher = async () => {
        if ((await code.count()) === 0) return "";
        const text = (await code.first().innerText().catch(() => "")).trim();
        return text && text !== previous ? text : "";
      };
      const answered = await expect
        .poll(async () => (await fresher()) !== "" || (await typed.isVisible().catch(() => false)), { timeout: 30_000 })
        .toBe(true)
        .then(() => true)
        .catch(() => false);
      if (!answered) {
        const timeline = await co.evaluate(() => (window as unknown as { __diag: string[] }).__diag ?? []);
        const report = [`FAIL ${step}`, "timeline:", ...timeline.slice(-60), "network:", ...net.slice(-60)].join("\n  ");
        console.log(report);
        failures.push(step);
        break;
      }
      if ((await fresher()) === "") {
        await typed.fill(address);
        await add.click();
      }
      let link = "";
      const got = await expect
        .poll(async () => (link = await fresher()), { timeout: 30_000 })
        .not.toBe("")
        .then(() => true)
        .catch(() => false);
      if (!got) {
        const timeline = await co.evaluate(() => (window as unknown as { __diag: string[] }).__diag ?? []);
        console.log([`FAIL-LINK ${step}`, ...timeline.slice(-60), "network:", ...net.slice(-60)].join("\n  "));
        failures.push(`${step} (link)`);
        break;
      }
      previous = link;
      console.log(`ok ${step}`);
      if (i === 0 && name === W2_NAME) {
        const timeline = await co.evaluate(() => (window as unknown as { __diag: string[] }).__diag ?? []);
        console.log(["PASS-SAMPLE iter 0", ...timeline.slice(-40), "network:", ...net.slice(-40)].join(" || "));
      }
    }
  }
  console.log(`DIAG SUMMARY: ${failures.length} of ${ITER} iterations failed: ${failures.join(", ")}`);
  void failures;
});
}
