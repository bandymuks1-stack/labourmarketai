import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, firstVisit, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";
import { closeOpenSyntheticNeedsOrFail } from "./prod-synthetic-needs";

import { FIRST_VISIT_CAMPAIGN, refuseOnFirstVisit } from "./first-visit-consent";
import { bearerOf, qaApi } from "./prod-qa-api";
import { chooseDemandCountryIfEmpty } from "./demand-country";
import { watchNeedSubmit } from "./need-submit-trail";
import { pickProfessionAndProveReload } from "./onboarding-profession-reload";

/**
 * PRODUCTION — A BRAND-NEW WORKER AND A BRAND-NEW COMPANY, FROM ONBOARDING TO
 * THE FIRST USEFUL ACTION (owner decision 2026-10-26, "AKTYVAVIMO KLIŪČIŲ
 * ŠALINIMAS"). Every other synthetic identity is long onboarded, so none of
 * them can walk the path a real new person walks.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=fresh-activation),
 * signed in to the two fresh accounts the OWNER created
 * (`prod-qa-fresh-provision.yml`); the walk never creates an account.
 *
 *   worker  (390 px phone): onboarding keeps its place across reload, a
 *           language switch and Back; the country list scrolls without
 *           breaking the wizard; nothing personal is kept in the browser;
 *           then the first journal entry, saved once, and the Living CV.
 *   company (1280 px, then the phone): onboarding, the company, "describe a
 *           need", the saved need visible where the company lands — then the
 *           need is closed again (cleanup).
 *
 * Isolation: every name and text carries the documented fixture marker
 * (`lib/qa/synthetic-fixture.ts`), so the shared readers keep it out of real
 * people's boards, scouting and market views; posting a need notifies nobody.
 *
 * The accounts are single-use for onboarding: once onboarded, a re-run logs
 * `[fresh] onboarding already done` and proves only the later steps.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" && ["freshworker", "freshcompany"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with the owner-created fresh accounts");
// Independent tests (two different accounts): a worker failure must not skip
// the company (run 40377600874 never reached it). Production walks still run
// one at a time (one worker, #2824).
test.describe.configure({ mode: "default", timeout: 300_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const DRAFT_KEY = "lm.onboarding.draft.v1";
const WORKER_NAME = "QA-SYNTHETIC Naujas darbuotojas";
const COMPANY_PERSON = "QA-SYNTHETIC Naujos įmonės atstovas";
const COMPANY_NAME = "QA-SYNTHETIC Delta (testinis subjektas)";
const ENTRY = `[QA-SYNTHETIC] Šiandien sumūrijau 6 m² sienos, 7 val. (${RUN})`;
const NEED_ROLE = `QA-SYNTHETIC mūrininkas ${RUN}`;
const NEED_TEXT = "[QA-SYNTHETIC] Testinis poreikis: 2 mūrininkai objektui Vilniuje, nuo kito mėnesio.";

const inMain = (page: Page): Locator => page.getByRole("main");


/** The signed-in synthetic identity's own auth user id (from its own token). */
function subOf(slot: string): string {
  const token = bearerOf(slot);
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).sub as string;
}

/** A number as the CV prints it ("14" or "14,5"). */
const num = (s: string): number => Number(s.replace(",", "."));

/**
 * The worker's OWN journal facts, read with its own token (RLS: own rows):
 * entries, recorded hours (fragment_time) and recorded square metres.
 */
async function ownJournalFacts(): Promise<{ entries: number; hours: number; m2: number }> {
  const token = bearerOf("freshworker");
  const w = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(subOf("freshworker"))}`, token);
  expect(w.status, "own worker row answered").toBe(200);
  const [worker] = (await w.json()) as { id: string }[];
  const r = await qaApi(
    `/rest/v1/journal_entries?select=id,journal_entry_metrics(metric_slug,value_numeric,unit_slug)&worker_id=eq.${worker.id}`,
    token,
  );
  expect(r.status, "own journal entries answered").toBe(200);
  const rows = (await r.json()) as { journal_entry_metrics: { metric_slug: string; value_numeric: number | null; unit_slug: string | null }[] }[];
  let hours = 0;
  let m2 = 0;
  for (const e of rows) {
    for (const m of e.journal_entry_metrics ?? []) {
      if (m.metric_slug === "fragment_time" && m.unit_slug === "hours") hours += Number(m.value_numeric ?? 0);
      if (m.metric_slug === "quantity" && m.unit_slug === "square_meters") m2 += Number(m.value_numeric ?? 0);
    }
  }
  return { entries: rows.length, hours, m2 };
}

async function open(browser: Browser, slot: string, viewport: { width: number; height: number }, mobile: boolean): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    storageState: state(slot),
    locale: "lt-LT",
    viewport,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  return { ctx, page: await ctx.newPage() };
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
}

async function onStep2(page: Page): Promise<boolean> {
  return page.getByTestId("onboarding-display-name").isVisible().catch(() => false);
}

/** The wizard's draft: under the per-account key (`<DRAFT_KEY>:<opaque hash>`)
 *  in localStorage since 2026-12-04 (registration continuity). One account
 *  per context here, so the one key with that prefix is this account's. */
async function readDraft(page: Page): Promise<string | null> {
  return page.evaluate((prefix) => {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix)) return window.localStorage.getItem(key);
    }
    return null;
  }, `${DRAFT_KEY}:`);
}

async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  console.info(`[fresh] ${where}: scrollWidth=${scroll} innerWidth=${inner}`);
  expect(scroll, `${where} is wider than the viewport`).toBeLessThanOrEqual(inner + 1);
}

/** Pick a country through the searchable list (the language on screen is LT). */
async function pickCountry(page: Page, query: string, name: RegExp): Promise<void> {
  await page.getByTestId("onboarding-country").click();
  // The list's own search box (its testid is generated, so it is found inside the field).
  await page.getByTestId("onboarding-country-field").locator('input:not([type="hidden"])').first().fill(query);
  await page.getByRole("option", { name }).first().click();
}

/** Arrive at the wizard from the place a new person arrives (everyone lands on /en). */
async function arriveAtOnboarding(page: Page): Promise<boolean> {
  await page.goto("/en/dashboard");
  await settle(page);
  const fresh = /\/onboarding/.test(new URL(page.url()).pathname);
  console.info(`[fresh] landed on ${new URL(page.url()).pathname} — ${fresh ? "onboarding" : "onboarding already done"}`);
  return fresh;
}

/**
 * The real first visit (owner P0 2026-11-03): every other context of this walk
 * is a returning browser with a seeded refusal, so without this test no
 * production walk ever met the banner on the sign-up page. A browser that has
 * never been here opens /lt/auth/signup with a campaign in the URL, finds the
 * banner below the form, refuses it, and nothing analytics-related is stored
 * before or after. Signed out, and the form is NEVER submitted: production
 * accounts are owner-created only (owner decision 2026-10-28) — the full
 * sign-up after refusing is walked in signup-isolated.spec.ts.
 */
for (const viewport of [{ width: 360, height: 740 }, PHONE]) {
  test(`first visit at ${viewport.width}x${viewport.height}: the sign-up page's consent banner is refused, nothing is stored`, async ({ browser }) => {
    const ctx = await browser.newContext(firstVisit({ locale: "lt-LT", viewport, isMobile: true, hasTouch: true }));
    try {
      const page = await ctx.newPage();
      await page.goto(`/lt/auth/signup?${FIRST_VISIT_CAMPAIGN}`);
      await refuseOnFirstVisit(page);
      const cookies = (await ctx.cookies()).map((c) => c.name);
      console.info(`[fresh] first visit ${viewport.width}px: refused; cookies=${cookies.join(",") || "-"}`);
      expect(cookies.filter((n) => /^(_ga|_gid|_gcl|_fbp|_hj|lm[._-]?attr|lm[._-]?funnel)/i.test(n)), "no analytics cookie").toEqual([]);
    } finally {
      await ctx.close();
    }
  });
}

test("fresh worker: onboarding keeps its place, then the first journal entry reaches the Living CV", async ({ browser }) => {
  const { ctx, page } = await open(browser, "freshworker", PHONE, true);
  try {
    const firstRun = await arriveAtOnboarding(page);
    if (firstRun) {
      const t0 = Date.now();
      await page.getByTestId("onboarding-intent-work").click();
      await page.getByTestId("onboarding-intents-continue").click();
      await expect(page.getByTestId("onboarding-display-name")).toBeVisible();
      // Step 2 opens at its own top: the name field is on screen.
      await expect(page.getByTestId("onboarding-display-name")).toBeInViewport();
      await page.getByTestId("onboarding-display-name").fill(WORKER_NAME);

      // Nothing personal in the browser: the draft carries step, intents, country and the
      // catalogue professions (registry slugs) — never the name.
      const draft = await readDraft(page);
      console.info(`[fresh] draft keys=${draft ? Object.keys(JSON.parse(draft)).sort().join(",") : "(none)"}`);
      expect(draft, "the wizard keeps a draft").not.toBeNull();
      expect(draft ?? "").not.toContain("QA-SYNTHETIC");
      const parsedDraft = JSON.parse(draft ?? "{}") as Record<string, unknown>;
      expect(Object.keys(parsedDraft).sort()).toEqual(["country", "intents", "professions", "savedAt", "step"]);
      // savedAt is the epoch-ms moment the draft was written (the 30-day expiry reads it).
      expect(typeof parsedDraft.savedAt, "savedAt is a number").toBe("number");
      const savedAt = parsedDraft.savedAt as number;
      expect(Number.isFinite(savedAt) && savedAt > 0 && savedAt <= Date.now() + 60_000, "savedAt is a valid timestamp").toBe(true);
      expect(Date.now() - savedAt, "savedAt is recent").toBeLessThan(60 * 60 * 1000);

      // Reload — the place is kept.
      await page.reload();
      await settle(page);
      expect(await onStep2(page), "reload sent the person back to step 1").toBe(true);

      // Language switch — the place is kept.
      await page.goto("/lt/onboarding");
      await settle(page);
      expect(await onStep2(page), "the language switch sent the person back to step 1").toBe(true);

      // Back — the place is kept.
      await page.goBack();
      await settle(page);
      expect(await onStep2(page), "Back sent the person back to step 1").toBe(true);
      await page.goto("/lt/onboarding");
      await settle(page);

      // The country list scrolls to its end without the page reloading (pull to refresh).
      await page.evaluate(() => ((window as unknown as { __lmFresh?: number }).__lmFresh = 1));
      await page.getByTestId("onboarding-country").click();
      const list = page.getByRole("listbox").first();
      await expect(list).toBeVisible();
      expect(await list.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe("contain");
      const box = await list.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 1200);
        for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -2400);
      }
      const survived = await page.evaluate(() => (window as unknown as { __lmFresh?: number }).__lmFresh === 1);
      console.info(`[fresh] country list scrolled; page survived=${survived}`);
      expect(survived, "scrolling the country list reloaded the page").toBe(true);
      await page.keyboard.press("Escape");
      expect(await onStep2(page)).toBe(true);

      // FN-1.12: the profession is REQUIRED here and must survive a reload
      // (picked, reloaded, still listed and still in the draft).
      const slug = await pickProfessionAndProveReload(page, "Mūrinink", {
        forbiddenInDraft: "QA-SYNTHETIC",
        onStep2: () => onStep2(page),
      });
      console.info(`[fresh] profession ${slug} kept across a reload`);
      // The name is never in the draft, so it is typed again after the reload.
      await page.getByTestId("onboarding-display-name").fill(WORKER_NAME);
      await pickCountry(page, "Liet", /^Lietuva$/);
      await expectNoSidewaysScroll(page, "onboarding step 2 (390)");
      await page.getByTestId("onboarding-submit").click();
      await page.waitForURL((u) => !/\/onboarding/.test(u.pathname), { timeout: 60_000 });
      await settle(page);
      console.info(`[fresh] worker onboarding done in ${Math.round((Date.now() - t0) / 1000)} s → ${new URL(page.url()).pathname}`);
      expect(await readDraft(page), "the draft is forgotten after onboarding").toBeNull();
    }

    // Home: what does a brand-new worker get asked first?
    await page.goto("/lt/dashboard");
    await settle(page);
    await expectNoSidewaysScroll(page, "worker home (390)");
    // The one gold action leads to the first journal entry — not the profession again.
    const primary = inMain(page).getByTestId("today-next-cta").first();
    const primaryHref = (await primary.getAttribute("href").catch(() => null)) ?? "(none)";
    const secondaryDim = (await inMain(page).getByTestId("today-next-secondary").first().getAttribute("data-dim").catch(() => null)) ?? "(none)";
    console.info(`[fresh] worker home gold action href=${primaryHref} secondary=${secondaryDim}`);
    // Only a worker with NO entry yet is led to the first one (evidence first);
    // a re-run meets the worker this walk already gave an entry.
    if (firstRun) {
      expect(primaryHref, "a new worker's gold action is not the first journal entry").toMatch(/\/dashboard\/journal$/);
    }

    // The first journal entry — saved with ONE "Save".
    await page.goto("/lt/dashboard/journal");
    await settle(page);
    await inMain(page).getByTestId("journal-quick-record-text").fill(ENTRY);
    await inMain(page).getByTestId("journal-quick-record-understand").click();
    await expect(inMain(page).getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
    let presses = 0;
    const labels: string[] = [];
    const done = inMain(page).getByTestId("worklog-done");
    const failed = inMain(page).getByTestId("worklog-error").or(inMain(page).getByTestId("worklog-blocked"));
    for (const id of ["worklog-save", "worklog-confirm"]) {
      if (await done.isVisible().catch(() => false)) break;
      const button = inMain(page).getByTestId(id);
      if (await button.isVisible().catch(() => false)) {
        labels.push((await button.innerText()).trim());
        await button.click();
        presses += 1;
        await expect(done.or(failed).or(inMain(page).getByTestId("worklog-confirm"))).toBeVisible({ timeout: 30_000 });
      }
    }
    await expect(done.or(failed)).toBeVisible({ timeout: 30_000 });
    expect(await failed.isVisible(), "the journal entry was refused").toBe(false);
    // "Save" is said once — on the press that writes (the first press opens the review).
    const saveWords = labels.filter((l) => /išsaugoti/i.test(l)).length;
    console.info(`[fresh] journal entry saved with ${presses} press(es); presses labelled "Išsaugoti"=${saveWords}`);
    expect(saveWords, "the first entry asks for 'Išsaugoti' more than once").toBe(1);

    // After the first entry: a way to the Living CV, and a reason to come back.
    const cvLink = done.getByTestId("worklog-living-cv-link");
    const hasCvLink = await cvLink.isVisible().catch(() => false);
    const comeBack = await done.getByTestId("worklog-come-back").isVisible().catch(() => false);
    console.info(`[fresh] save confirmation: Living CV link=${hasCvLink} come-back line=${comeBack}`);
    expect(hasCvLink, "the save confirmation names the Living CV").toBe(true);
    expect(comeBack, "the save confirmation gives no next step").toBe(true);

    await cvLink.click();
    await page.waitForURL(/\/cv/, { timeout: 30_000 });
    await settle(page);
    // The Living CV prints RECORDED work as figures, not the entry's words:
    // the recorded-hours line (same rule as work-in-numbers) and the facts
    // paragraph (deriveProfessionalFacts, from one timed entry on). Run
    // 40386354213 looked for the words and missed "14 val." over two entries.
    const recorded = page.getByTestId("cv-recorded-hours").filter({ visible: true }).first();
    const facts = page.getByTestId("cv-professional-facts").filter({ visible: true }).first();
    const recordedText = (await recorded.innerText().catch(() => "")).replace(/\s+/g, " ");
    const hoursShown = /\d/.test(recordedText) && !/^\D*0\D*$/.test(recordedText);
    const factsShown = await facts.isVisible().catch(() => false);
    console.info(`[fresh] Living CV: recorded-hours line has hours=${hoursShown} facts paragraph=${factsShown}`);
    expect(hoursShown || factsShown, "the Living CV shows no recorded work after the first entry").toBe(true);

    // EXACT figures against the worker's own journal rows: the CV's recorded
    // hours equal the entries' recorded time, and NONE of it is shown as
    // confirmed (nobody has confirmed these entries).
    const db = await ownJournalFacts();
    const m = /Užfiksuota darbo: ([\d.,]+) val\..*patvirtinta ([\d.,]+) val/.exec(recordedText);
    console.info(
      `[fresh] DB: entries=${db.entries} hours=${db.hours} m2=${db.m2} | CV: recorded=${m?.[1] ?? "?"} confirmed=${m?.[2] ?? "?"}`,
    );
    expect(m, "the Living CV's recorded-hours line is not in the expected shape").not.toBeNull();
    expect(num(m![1]), "the Living CV's recorded hours differ from the journal's recorded time").toBe(db.hours);
    expect(num(m![2]), "unconfirmed work is shown as confirmed on the Living CV").toBe(0);
    await expectNoSidewaysScroll(page, "Living CV (390)");

    // Saved ONCE: the journal holds exactly one entry of this run (no double write).
    await page.goto("/lt/dashboard/journal");
    await settle(page);
    // Each entry prints its own words once, in one paragraph (journal/page.tsx).
    const ofThisRun = await inMain(page).locator("p.whitespace-pre-wrap", { hasText: RUN }).count();
    console.info(`[fresh] journal entries of this run=${ofThisRun}`);
    expect(ofThisRun, "the first entry was written more than once (or not at all)").toBe(1);

    // #4088 "START HERE": shown to a person who named one trade and holds fewer than three skills.
    // The account is single-use: after earlier runs it may be past that, and then the block is rightly
    // gone. Its own rows decide which it is, so a missing block is never excused by a guess.
    const own = await qaApi(
      `/rest/v1/workers?select=worker_professions(professions(slug)),worker_skills(skill_id)&profile_id=eq.${encodeURIComponent(subOf("freshworker"))}`,
      bearerOf("freshworker"),
    );
    expect(own.status, "the worker's own trades and skills answered").toBe(200);
    const [me] = (await own.json()) as { worker_professions: { professions: { slug: string } | null }[]; worker_skills: unknown[] }[];
    const trades = (me?.worker_professions ?? []).map((r) => r.professions?.slug ?? null);
    if (firstRun) {
      expect(me, "first onboarding must persist the worker").toBeDefined();
      expect(trades, "the one selected profession, and no other, must survive first onboarding").toEqual(["mason"]);
    }
    const isNew = trades.length === 1 && trades[0] === "mason" && (me?.worker_skills ?? []).length < 3;
    if (!isNew) {
      test.info().annotations.push({ type: "NOT VERIFIED", description: "#4088: the saved profile does not match the single-mason test fixture" });
      console.info(`[fresh] #4088 start here: NOT VERIFIED (trades=${trades.length} skills=${(me?.worker_skills ?? []).length}; needs one trade and fewer than 3 skills)`);
    } else {
      const openMasonJobs = async (): Promise<number> => {
        const r = await qaApi(
          `/rest/v1/public_vacancies?select=id&profession_slug=eq.mason&is_active=eq.true&or=(expires_at.is.null,expires_at.gt.${encodeURIComponent(new Date().toISOString())})&limit=1`,
          bearerOf("freshworker"),
          { prefer: "count=exact" },
        );
        expect([200, 206], "the trade's open jobs answered").toContain(r.status);
        const total = Number((r.headers.get("content-range") ?? "").split("/")[1] || NaN);
        expect(Number.isInteger(total), "the trade's open jobs are counted").toBe(true);
        return total;
      };
      const start = page.getByTestId("home-start").filter({ visible: true }).first();
      // The same trade's jobs, counted straight from the market before and after the page read it. A count
      // that moved meanwhile proves nothing about the page, so it is read again: only a
      // page that keeps saying another number than a market at rest is wrong.
      let before = -1;
      let after = -2;
      let shown = -3;
      for (let i = 0; i < 4 && !(before === after && shown === before); i += 1) {
        before = await openMasonJobs();
        await page.goto("/lt/dashboard");
        await settle(page);
        await expect(start, "the home does not show a new worker where to start").toBeVisible({ timeout: 30_000 });
        const line = ((await start.getByTestId("home-start-jobs").locator("p").first().textContent()) ?? "").trim();
        after = await openMasonJobs();
        const said = /^Šiuo metu mūrininkas: (\d[\d\s]*) (?:atviras darbas|atviri darbai|atviro darbo|atvirų darbų)$/iu.exec(line);
        const none = /^Šiuo metu darbų profesijai „mūrininkas“ neskelbiama\.$/iu.test(line);
        expect(said !== null || none, "Start here does not say how many jobs the chosen trade has").toBe(true);
        shown = none ? 0 : Number(said![1]!.replace(/\s/g, ""));
      }
      expect(after, "the trade's open jobs kept changing while the page was read").toBe(before);
      await expect(start, "Start here speaks about another trade than the one picked at onboarding").toHaveAttribute("data-profession", "mason");
      expect(shown, "Start here counts other than the market holds").toBe(before);
      await expect(start.getByTestId("home-start-source"), "Start here does not name the source of its counts").toBeVisible();
      await expectNoSidewaysScroll(page, "home with Start here (390)");
      await start.getByTestId("home-start-change-trade").click();
      await page.waitForURL((u) => u.pathname === "/lt/dashboard/profile" && u.hash === "#profile-edit", { timeout: 30_000 });
      await expect(page.getByTestId("profile-edit-disclosure").filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
      // Said only now: the count, its source and the way on have all been proven.
      console.info("[fresh] #4088 start here: VERIFIED");
    }
  } finally {
    await ctx.close();
  }
});

test("fresh company: onboarding, the company, a described need, visible where the company lands — then closed", async ({ browser }) => {
  const { ctx, page } = await open(browser, "freshcompany", DESKTOP, false);
  let needUrl = "";
  try {
    if (await arriveAtOnboarding(page)) {
      const t0 = Date.now();
      await page.getByTestId("onboarding-intent-hire").click();
      await page.getByTestId("onboarding-intents-continue").click();
      await expect(page.getByTestId("onboarding-display-name")).toBeVisible();
      await page.getByTestId("onboarding-display-name").fill(COMPANY_PERSON);
      await pickCountry(page, "Lith", /^Lithuania$/);
      await page.getByTestId("onboarding-submit").click();
      await page.waitForURL((u) => !/\/onboarding/.test(u.pathname), { timeout: 60_000 });
      await settle(page);
      console.info(`[fresh] company onboarding done in ${Math.round((Date.now() - t0) / 1000)} s → ${new URL(page.url()).pathname}`);
    }

    // The company itself (a new account may land on the setup form or need to reach it).
    let clicks = 0;
    if (!(await page.getByTestId("company-setup-form").isVisible().catch(() => false))) {
      await page.goto("/lt/dashboard/start/company");
      await settle(page);
    }
    const form = page.getByTestId("company-setup-form");
    if (await form.isVisible().catch(() => false)) {
      const legal = page.getByTestId("company-setup-legal-name");
      if (!(await legal.inputValue()).trim()) {
        await legal.fill(COMPANY_NAME);
        await page.getByTestId("company-setup-country").selectOption("LT");
      }
      await page.getByTestId("company-setup-save-draft").click();
      await expect(page.getByTestId("company-setup-next")).toBeVisible({ timeout: 30_000 });
    } else {
      console.info("[fresh] company already set up");
    }

    // "Describe a need" is the first door after the company is saved.
    const door = page.getByTestId("company-setup-describe-need");
    const doorShown = await door.isVisible().catch(() => false);
    console.info(`[fresh] setup offers "describe a need": ${doorShown}`);
    if (doorShown) {
      await door.click();
      clicks += 1;
    } else {
      await page.goto("/lt/dashboard/company/needs?audience=need#demand-intake");
    }
    await settle(page);
    await inMain(page).getByTestId("demand-role").fill(NEED_ROLE);
    await inMain(page).getByTestId("demand-description").fill(NEED_TEXT);
    await inMain(page).getByTestId("demand-next").click();
    clicks += 1;
    const size = inMain(page).getByTestId("demand-team-size");
    if (await size.isVisible().catch(() => false)) await size.fill("2");
    await chooseDemandCountryIfEmpty(page);
    await inMain(page).getByTestId("demand-next").click();
    clicks += 1;
    const trail = watchNeedSubmit(page);
    await inMain(page).getByTestId("demand-create").click();
    clicks += 1;
    const saved = inMain(page).getByTestId("demand-done");
    const limit = inMain(page).getByTestId("demand-open-need-limit");
    await expect(saved.or(limit))
      .toBeVisible({ timeout: 30_000 })
      .catch(async (e: unknown) => {
        console.info(`[fresh] need not confirmed: ${await trail.report()}`);
        throw e;
      });
    trail.stop();
    expect(await limit.isVisible(), "a brand-new company was refused its first need").toBe(false);
    console.info(`[fresh] need saved; clicks from saved company to saved need=${clicks}`);
    expect(doorShown, "setup does not offer 'describe a need'").toBe(true);

    // The saved need is visible where the company lands — desktop, then the phone.
    await page.goto("/lt/dashboard/company");
    await settle(page);
    const onHome = inMain(page).getByText(NEED_ROLE).first();
    const visibleOnHome = await onHome.isVisible().catch(() => false);
    console.info(`[fresh] saved need visible on the company home (1280): ${visibleOnHome}`);
    // The home row names the need; its link reads "open need", not the need's
    // name — so the link is found inside the row that names it.
    const link = inMain(page)
      .getByTestId("company-home-need")
      .filter({ hasText: NEED_ROLE })
      .first()
      .getByTestId("company-home-need-open");
    needUrl = (await link.getAttribute("href").catch(() => null)) ?? "";
    expect(visibleOnHome, "the saved need is not visible on the company home").toBe(true);

    // FREE first need: no plan limit stood in the way (asserted above); the
    // usage line, when shown, is logged as it reads.
    // WORKER SEARCH for this need: the candidates room opens for it.
    const requestId = /request=([0-9a-f-]{36})/.exec(needUrl)?.[1] ?? "";
    expect(requestId, "the saved need links to its candidates room").not.toBe("");
    await page.goto(`/lt/dashboard/company/scouting?request=${requestId}`);
    await settle(page);
    const room = inMain(page).getByTestId("demand-lifecycle-controls").or(inMain(page).getByTestId("scouting-not-structured")).first();
    await expect(room, "the candidates room for the new need does not open").toBeVisible({ timeout: 30_000 });
    const candidates = await inMain(page).locator('[data-testid^="scout-candidate-"]').count();
    console.info(`[fresh] scouting for the new need: open, candidates listed=${candidates}`);

    // ROLE: the new account is the company's OWNER (its own membership row).
    const token = bearerOf("freshcompany");
    const mem = await qaApi(
      `/rest/v1/company_memberships?select=role,status&profile_id=eq.${encodeURIComponent(subOf("freshcompany"))}`,
      token,
    );
    expect(mem.status, "own membership answered").toBe(200);
    const memberships = (await mem.json()) as { role: string; status: string }[];
    console.info(`[fresh] company memberships: ${memberships.map((x) => `${x.role}/${x.status}`).join(",") || "(none)"}`);
    expect(memberships.some((x) => x.role === "owner" && x.status === "active"), "the new company account is not its active owner").toBe(true);

    // PERMISSION: a company owner is not a platform admin.
    await page.goto("/lt/dashboard/admin");
    await settle(page);
    const adminPath = new URL(page.url()).pathname;
    console.info(`[fresh] admin area as the company owner -> ${adminPath}`);
    expect(adminPath, "a company owner reached the admin area").not.toMatch(/\/dashboard\/admin/);

    const phone = await open(browser, "freshcompany", PHONE, true);
    try {
      await phone.page.goto("/lt/dashboard/company");
      await settle(phone.page);
      const onPhone = await inMain(phone.page).getByText(NEED_ROLE).first().isVisible().catch(() => false);
      console.info(`[fresh] saved need visible on the company home (390): ${onPhone}`);
      await expectNoSidewaysScroll(phone.page, "company home (390)");
      expect(onPhone, "the saved need is not visible on the phone").toBe(true);
    } finally {
      await phone.ctx.close();
    }
  } finally {
    // Cleanup: close this run's need through the product's own control.
    try {
      if (!needUrl) {
        await page.goto("/lt/dashboard/company/scouting");
        await settle(page);
        const a = page.locator('a[href*="/dashboard/company/scouting?request="]', { hasText: NEED_ROLE }).first();
        needUrl = (await a.getAttribute("href").catch(() => null)) ?? "";
      }
      const id = /request=([0-9a-f-]{36})/.exec(needUrl)?.[1] ?? "";
      if (id) {
        await page.goto(`/lt/dashboard/company/scouting?request=${id}`);
        await settle(page);
        const controls = inMain(page).getByTestId("demand-lifecycle-controls").first();
        let closed = false;
        if (await controls.isVisible().catch(() => false)) {
          if ((await controls.getAttribute("data-demand-status")) !== "closed") {
            await controls.getByTestId("demand-close").click();
          }
          await expect(controls).toHaveAttribute("data-demand-status", "closed", { timeout: 30_000 });
          closed = true;
        } else {
          // A need that names no trade is closed from the candidates result.
          await page.goto(`/lt/dashboard?result=candidates&demand=${id}`);
          await settle(page);
          const close = inMain(page).getByTestId("candidates-close-demand").filter({ visible: true }).first();
          if (await close.isVisible().catch(() => false)) {
            await close.click();
            await expect(inMain(page).getByTestId("candidates-reopen-demand").filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
            closed = true;
          }
        }
        console.info(`[fresh] cleanup: this run's need closed=${closed}`);
      } else {
        console.info("[fresh] cleanup: no need of this run found");
      }
    } finally {
      await ctx.close();
    }
  }
});

// Owner order 2026-11-22: no synthetic need this walk posted — or an earlier
// run left — stays open on the market, even when a step above failed
// (tests/e2e/prod-synthetic-needs.ts; the workflow sweeps again in always()).
test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeOpenSyntheticNeedsOrFail("fresh-activation");
});
