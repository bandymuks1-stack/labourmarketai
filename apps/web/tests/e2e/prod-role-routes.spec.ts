import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Locator, type Page } from "./prod-walk";
import { COMMON_ROUTES, EMPLOYER_ROUTES } from "./prod-walk-routes";

/**
 * PRODUCTION ROLE ROUTES — owner programme 2026-10-12 §7: every main role can
 * sign in, understand what it can do, and reach its working surfaces.
 *
 * Runs only inside `.github/workflows/prod-qa-walk.yml` (spec=role-routes) with
 * the minted synthetic cast. Read-only: it opens pages, it never submits.
 * Each route is a SOFT check, so one run reports every broken surface instead
 * of stopping at the first.
 *
 * A route FAILS when: the response is 4xx/5xx, the branded not-found page renders
 * (it has a <main> with text, so the content checks alone passed a missing page —
 * audit 2026-10-18), the person is bounced to sign-in, the error boundary
 * renders, or the page shows no main content.
 */
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1";
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
// The budget scales with the routes an actor opens: a healthy owner pass was
// ~250 s for 28 routes (2026-10-22), so a flat 300 s cut the 27th route of a
// merely slow run. Slow surfaces stay visible by name (SLOW in the log).
test.describe.configure({ retries: 0 });

// The route lists are shared with the ux-metrics walk (one copy: ./prod-walk-routes).
const COMMON = COMMON_ROUTES;
const EMPLOYER = EMPLOYER_ROUTES;

const CAST: readonly { slot: string; role: string; routes: readonly string[] }[] = [
  { slot: "worker", role: "worker", routes: COMMON },
  { slot: "worker2", role: "worker (second)", routes: COMMON },
  { slot: "owner", role: "company owner", routes: [...COMMON, ...EMPLOYER] },
  { slot: "manager", role: "manager", routes: [...COMMON, ...EMPLOYER] },
  { slot: "agency", role: "agency", routes: [...COMMON, ...EMPLOYER] },
];

/** Per-route timing of the LAST check (ms): time to first byte of the
 *  document and the whole navigation. Logged so a slow route is a number in
 *  the run log, not a guess (owner 2026-10-15: the manager's /reports took
 *  >45 s once, two minutes after a deploy). */
const lastTiming: { ttfb: number | null; total: number } = { ttfb: null, total: 0 };

async function check(page: Page, route: string): Promise<string | null> {
  const started = Date.now();
  const res = await page.goto(route, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch((e: Error) => e);
  lastTiming.total = Date.now() - started;
  lastTiming.ttfb = null;
  if (res instanceof Error) return `navigation failed: ${res.message.split("\n")[0]}`;
  const timing = res?.request().timing();
  if (timing && timing.responseStart > 0) lastTiming.ttfb = Math.round(timing.responseStart);
  if (res && res.status() >= 400) return `HTTP ${res.status()}`;
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  if (/\/auth\/(login|sign-?in)/.test(page.url())) return `bounced to sign-in (${new URL(page.url()).pathname})`;
  if (await page.getByTestId("error-boundary-message").isVisible().catch(() => false)) return "error boundary rendered";
  if (await page.getByTestId("global-error-message").isVisible().catch(() => false)) return "global error rendered";
  if (await page.getByTestId("branded-not-found").isVisible().catch(() => false)) return "not found (404 page)";
  // The home IS the chat: its proof is the composer, not a <main> text block.
  // A role redirect lands there too, with a ?notice= that explains why.
  if (new URL(page.url()).pathname.replace(/\/$/, "") === "/lt/dashboard") {
    const composer = page.getByTestId("composer-input");
    return (await composer.waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false)) ? null : "chat composer missing";
  }
  const main = page.locator("main").first();
  if (!(await main.isVisible().catch(() => false))) return "no main content";
  if ((await main.innerText().catch(() => "")).trim().length < 20) return "main content is empty";
  return null;
}

for (const actor of CAST) {
  test(`${actor.role}: every working surface opens`, async ({ browser }) => {
    test.setTimeout(actor.routes.length * 20_000); // 28 routes -> 560 s, 15 -> 300 s
    test.skip(!existsSync(state(actor.slot)), `no session for ${actor.slot}`);
    const ctx = await browser.newContext({ storageState: state(actor.slot), locale: "lt-LT" });
    const page = await ctx.newPage();
    const failures: string[] = [];
    for (const route of actor.routes) {
      const problem = await check(page, route);
      // A redirect to another surface with a notice is a role decision, not a
      // failure — it is recorded so the report shows where each role lands.
      const landed = new URL(page.url()).pathname + new URL(page.url()).search;
      console.info(
        `[role-routes] ${actor.slot} ${route} -> ${landed} ttfb_ms=${lastTiming.ttfb ?? "?"} nav_ms=${lastTiming.total}${lastTiming.total > 20_000 ? " SLOW" : ""} ${problem ? "FAIL " + problem : "ok"}`,
      );
      if (problem) failures.push(`${route}: ${problem}`);
      expect.soft(problem, `${actor.role} ${route}`).toBeNull();
    }
    await ctx.close();
    expect(failures, failures.join("\n")).toEqual([]);
  });
}

const SCOUTING = "/lt/dashboard/company/scouting";
const PRODUCTION_ORIGIN = "https://labourmarket.ai";
const SCOUTING_TIMEOUT = 30_000;

/** Keep authenticated Playwright call logs, DOM and actual URLs out of the public report. */
async function scoutingCheck<T>(message: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    throw new Error(message);
  }
}

async function inScoutingWorkspace(page: Page, workspace: string | RegExp, walk: () => Promise<void>) {
  const chip = page.getByTestId("workspace-chip").getByRole("button");
  const menu = page.getByTestId("workspace-chip-menu");
  const options = menu.getByRole("button");
  const openSwitcher = async () => {
    await page.goto("/lt/dashboard", { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT });
    // A first click can precede hydration. Retry just the read-only menu open.
    await expect(async () => {
      if (!(await menu.isVisible())) await chip.click({ timeout: 3_000 });
      await expect(menu).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: SCOUTING_TIMEOUT });
  };
  const titleOf = (title: string | RegExp) => options.and(menu.getByTitle(title, { exact: true }));

  await scoutingCheck("QA fixture blocked: the workspace switcher did not open", openSwitcher);
  const target = titleOf(workspace);
  await scoutingCheck("QA fixture blocked: expected exactly one enrolled scouting workspace", async () => {
    expect(await target.count()).toBe(1);
  });
  const alreadySelected = await scoutingCheck("QA fixture blocked: the enrolled workspace was unreadable", () =>
    target.getAttribute("aria-current", { timeout: SCOUTING_TIMEOUT }),
  );
  if (alreadySelected === "true") {
    await walk();
    return;
  }
  const previous = await scoutingCheck("QA fixture blocked: the current workspace was unreadable", () =>
    options.and(menu.locator('button[aria-current="true"]')).getAttribute("title", { timeout: SCOUTING_TIMEOUT }),
  );
  // A UI switch can persist on the QA identity. Switch only when the previous
  // selection is a QA workspace or personal space and can safely be restored.
  if (!previous || !/^(?:Asmeninė erdvė$|QA-SYNTHETIC )/.test(previous)) {
    throw new Error("QA fixture blocked: the previous workspace is outside the restorable QA scope");
  }

  try {
    await scoutingCheck("QA fixture blocked: the enrolled scouting workspace could not be selected", async () => {
      await target.click({ timeout: SCOUTING_TIMEOUT });
      await expect(chip).toHaveAttribute("title", workspace, { timeout: SCOUTING_TIMEOUT });
      await expect(menu).toBeHidden({ timeout: SCOUTING_TIMEOUT });
    });
    await walk();
  } finally {
    await scoutingCheck("QA workspace restoration failed", async () => {
      await openSwitcher();
      const restore = titleOf(previous);
      if ((await restore.getAttribute("aria-current", { timeout: SCOUTING_TIMEOUT })) !== "true") {
        await restore.click({ timeout: SCOUTING_TIMEOUT });
        await expect(chip).toHaveAttribute("title", previous, { timeout: SCOUTING_TIMEOUT });
        await expect(menu).toBeHidden({ timeout: SCOUTING_TIMEOUT });
      }
    });
  }
}

const scoutingTest = test.extend({ trace: "off", video: "off", screenshot: "off" });

test.describe("scouting first action", () => {
  scoutingTest("empty scouting opens the hiring form and the agency shared-needs view", async ({ browser, baseURL }) => {
    test.setTimeout(360_000);
    if (baseURL !== PRODUCTION_ORIGIN) {
      throw new Error("The scouting production walk requires the canonical production origin");
    }
    const fixtures = [
      { slot: "owner", workspace: /^QA-SYNTHETIC Beta(?: \(testinis subjektas\))?$/, door: "scouting-no-demands-cta" },
      { slot: "agency", workspace: "QA-SYNTHETIC Agentūra", door: "scouting-no-demands-partners" },
    ] as const;

    for (const fixture of fixtures) {
      await test.step(`${fixture.slot} opens the next working surface`, async () => {
        if (!existsSync(state(fixture.slot))) {
          throw new Error("QA fixture blocked: the existing QA session is missing");
        }
        const ctx = await scoutingCheck("QA fixture blocked: the existing QA session could not be opened", () =>
          browser.newContext({ storageState: state(fixture.slot), locale: "lt-LT" }),
        );
        try {
          const page = await scoutingCheck("The scouting browser page could not be opened", () => ctx.newPage());
          await inScoutingWorkspace(page, fixture.workspace, async () => {
            await scoutingCheck("The scouting page did not open in the selected QA workspace", async () => {
              const res = await page.goto(SCOUTING, { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT });
              const url = new URL(page.url());
              expect(res?.ok() && url.origin === PRODUCTION_ORIGIN && url.pathname === SCOUTING).toBe(true);
            });
            const main = page.getByRole("main");
            const needRows = await scoutingCheck("The scouting need list could not be read", () =>
              main.locator('nav a[href*="/dashboard/company/scouting?request="]').count(),
            );
            if (needRows > 0) {
              throw new Error("QA fixture blocked: the scouting workspace now has needs");
            }
            const door = main.getByRole("link").and(main.getByTestId(fixture.door));
            await scoutingCheck("The expected empty scouting action was missing or could not be clicked", async () => {
              if (fixture.slot === "owner") {
                await expect(door).toHaveAttribute("data-need-door", "company_scouting_empty", { timeout: SCOUTING_TIMEOUT });
              }
              await door.click({ timeout: SCOUTING_TIMEOUT });
            });

            if (fixture.slot === "owner") {
              await scoutingCheck("The scouting action did not open the editable hiring form", async () => {
                await page.waitForURL(
                  (url) => url.origin === PRODUCTION_ORIGIN && url.pathname === "/lt/dashboard/company/needs" && url.hash === "#demand-intake",
                  { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT },
                );
                const intake = main.getByTestId("demand-intake-section");
                const heading = intake.getByRole("heading", { name: "Ieškoti darbuotojo ar komandos", exact: true });
                await expect(heading).toBeVisible({ timeout: SCOUTING_TIMEOUT });
                const description = intake.getByTestId("demand-form").getByTestId("demand-description");
                await expect(description).toBeVisible({ timeout: SCOUTING_TIMEOUT });
                await expect(description).toBeEditable({ timeout: SCOUTING_TIMEOUT });
              });
            } else {
              await scoutingCheck("The scouting action did not open the agency's shared-needs view", async () => {
                await page.waitForURL(
                  (url) => url.origin === PRODUCTION_ORIGIN && url.pathname === "/lt/dashboard/company/partners",
                  { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT },
                );
                const shared = main.getByTestId("company-partners").getByTestId("agency-bridge-shared");
                const heading = shared.getByRole("heading", { name: "Jums pasidalinti poreikiai", exact: true });
                await expect(heading).toBeVisible({ timeout: SCOUTING_TIMEOUT });
              });
            }
          });
        } finally {
          await scoutingCheck("The scouting browser context could not be closed", () => ctx.close());
        }
      });
    }
  });
});

const SURFACE_TIMEOUT = 15_000;
const DASHBOARD = "/lt/dashboard";
const COMPANY = "/lt/dashboard/company";
const EDUCATION = "/lt/dashboard/company/education";

type SurfaceSlot = "worker" | "worker2" | "owner" | "agency";

const readOnlyTest = test.extend<{ slot: SurfaceSlot; surface: Page }>({
  slot: ["worker", { option: true }],
  trace: "off",
  screenshot: "off",
  video: "off",
  surface: async ({ browser, baseURL, slot }, use, info) => {
    info.setTimeout(60_000);
    if (baseURL !== PRODUCTION_ORIGIN) throw new Error("The new role surface checks require the canonical production origin");
    if (!existsSync(state(slot))) throw new Error("QA fixture blocked: the expected synthetic session is missing");
    const context = await scoutingCheck("The read-only QA context could not be opened", () =>
      browser.newContext({ baseURL, storageState: state(slot), locale: "lt-LT", serviceWorkers: "block" }),
    );
    try {
      await context.route("**/*", (route) =>
        /^(GET|HEAD|OPTIONS)$/.test(route.request().method()) ? route.continue() : route.abort("blockedbyclient"),
      );
      const page = await scoutingCheck("The read-only QA page could not be opened", () => context.newPage());
      await use(page);
    } finally {
      await scoutingCheck("The read-only QA context could not be closed", () => context.close());
    }
  },
});

async function visible(locator: Locator, message: string): Promise<void> {
  await scoutingCheck(message, () => locator.waitFor({ state: "visible", timeout: SURFACE_TIMEOUT }));
}

async function openSurface(page: Page, path: string, marker: string): Promise<void> {
  await scoutingCheck("The expected signed-in route did not open", async () => {
    const response = await page.goto(path, { waitUntil: "domcontentloaded", timeout: SURFACE_TIMEOUT });
    const wanted = new URL(path, PRODUCTION_ORIGIN);
    const opened = new URL(page.url());
    if (!response?.ok() || opened.origin !== wanted.origin || opened.pathname !== wanted.pathname) throw new Error();
  });
  await visible(page.getByTestId(marker).first(), "The expected signed-in surface was not visible");
}

async function follow(page: Page, link: Locator, path: string, marker: Locator, matches?: (url: URL) => boolean): Promise<void> {
  await scoutingCheck("The read-only link did not open its expected destination", async () => {
    const address = new URL((await link.getAttribute("href", { timeout: SURFACE_TIMEOUT })) ?? "", PRODUCTION_ORIGIN);
    const isDestination = (url: URL) =>
      url.origin === PRODUCTION_ORIGIN && url.pathname === path && (matches?.(url) ?? true);
    if (!isDestination(address)) throw new Error();
    await link.click({ timeout: SURFACE_TIMEOUT });
    await page.waitForURL(isDestination, { waitUntil: "domcontentloaded", timeout: SURFACE_TIMEOUT });
  });
  await visible(marker, "The linked destination did not show the expected content");
}

async function requireCurrentWorkspace(page: Page, workspace: RegExp): Promise<void> {
  await openSurface(page, DASHBOARD, "workspace-chip");
  const currentTitle = await scoutingCheck("The current QA workspace could not be read", () =>
    page.getByTestId("workspace-chip").evaluate((chip) =>
      chip.querySelector("button")?.title ?? chip.getAttribute("title")?.split(": ").at(-1) ?? null),
  );
  test.skip(!currentTitle || !workspace.test(currentTitle), "NOT VERIFIED: the required synthetic workspace is not active");
}

readOnlyTest.describe("institution and company surfaces", () => {
  readOnlyTest.use({ slot: "owner" });

  readOnlyTest("#4081 institution searches and picks a named recognition requirement", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC Beta(?: \(testinis subjektas\))?$/);
    await openSurface(page, EDUCATION, "company-education");
    const link = page.locator('a[href*="/dashboard/company/education?"][href*="view=recognition"]');
    await follow(page, link, EDUCATION, page.getByTestId("education-back"), (url) => url.searchParams.get("view") === "recognition");
    const form = page.getByTestId("record-recognition");
    test.skip(!(await form.isVisible()), "NOT VERIFIED: the institution has no available recognition form or existing learner");
    const kind = form.getByTestId("recognition-requirement-kind");
    const search = form.getByTestId("recognition-requirement-search");
    const choices = form.getByTestId("recognition-requirement-key").locator('option[value]:not([value=""])');
    await scoutingCheck("The recognition catalogue did not filter and restore named profession choices", async () => {
      await kind.selectOption("profession", { timeout: SURFACE_TIMEOUT });
      await search.fill("zz-qa-no-such-requirement-4081", { timeout: SURFACE_TIMEOUT });
      await form.getByTestId("recognition-requirement-no-match").waitFor({ state: "visible", timeout: SURFACE_TIMEOUT });
      if (await choices.count()) throw new Error();
      await search.clear({ timeout: SURFACE_TIMEOUT });
      const named = await choices.first().evaluate((element: HTMLOptionElement) => ({
        index: element.index,
        localized: Boolean(element.label.trim()) && element.label !== element.value,
      }), undefined, { timeout: SURFACE_TIMEOUT });
      if (!named.localized) throw new Error();
      await form.getByTestId("recognition-requirement-key").selectOption({ index: named.index }, { timeout: SURFACE_TIMEOUT });
    });
  });

  readOnlyTest("#4082 company market shows healthy order and partner entry points", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC (?:Alfa|Beta)(?: \(testinis subjektas\))?$/);
    await openSurface(page, COMPANY, "company-market-for-you");
    const market = page.getByTestId("company-market-for-you");
    await visible(market.getByTestId("company-market-orders-summary"), "The company order market did not show a readable summary");
    await visible(market.getByTestId("company-market-partners-summary"), "The company partner market did not show a readable summary");
    await visible(market.getByTestId("company-market-partners-all"), "The company partner market did not have a service request link");
    await follow(page, market.getByTestId("company-market-orders-all"), DASHBOARD + "/services", page.getByTestId("services-page"));
  });

  readOnlyTest("#4086 an existing synthetic need offers a prepared shortlist before save", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC (?:Alfa|Beta)(?: \(testinis subjektas\))?$/);
    await openSurface(page, SCOUTING, "scouting-privacy-note");
    const need = page.getByRole("main").locator('nav a[href*="/dashboard/company/scouting?request="]')
      .filter({ hasText: /QA-SYNTHETIC/ }).first();
    test.skip(!(await need.isVisible()), "NOT VERIFIED: no open synthetic scouting need in the active workspace");
    await follow(page, need, SCOUTING, page.getByTestId("scouting-privacy-note"), (url) => Boolean(url.searchParams.get("request")));
    const panel = page.getByTestId("prepared-shortlist");
    const proposed = await panel.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!proposed, "NOT VERIFIED: the existing synthetic need did not yield an eligible prepared shortlist");
    await visible(panel.getByTestId("prepared-shortlist-rows").getByRole("listitem").first(), "The prepared shortlist had no candidate row");
    await scoutingCheck("The prepared shortlist did not offer an enabled save control", () =>
      expect(panel.getByTestId("prepared-shortlist-confirm")).toBeEnabled({ timeout: SURFACE_TIMEOUT }),
    );
  });
});

readOnlyTest.describe("agency surface", () => {
  readOnlyTest.use({ slot: "agency" });

  readOnlyTest("#4084 agency home shows needs, pipeline and earnings with a working map link", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC Agentūra$/);
    const card = page.getByTestId("agency-business");
    for (const section of ["next", "needs", "pipeline", "earnings"]) {
      const block = card.getByTestId("agency-business-" + section);
      await visible(block, "The agency business home is missing its " + section + " section");
      if (await block.getByRole("status").isVisible()) throw new Error("The agency business home could not read " + section);
    }
    await follow(page, card.getByTestId("agency-business-needs-map"), DASHBOARD + "/market-map", page.getByTestId("market-map-page-header"));
  });
});

readOnlyTest.describe("worker surfaces", () => {
  readOnlyTest("#4083 worker home shows named opportunities, matching skills and the next skill", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD, "today-screen");
    const focus = page.getByTestId("home-opportunity-focus");
    const named = focus.getByTestId("home-opportunity-named");
    const strengths = focus.getByTestId("home-opportunity-strengths");
    const unlock = focus.getByTestId("home-opportunity-unlock");
    const available = await focus.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the synthetic worker has no rendered opportunity focus");
    test.skip(!(await named.isVisible()) || !(await strengths.isVisible()) || !(await unlock.isVisible()),
      "NOT VERIFIED: the synthetic opportunities do not exhibit names, matching skills and a next skill together");
    await visible(named.getByRole("link").first(), "A named opportunity did not offer a link");
    await follow(page, unlock.getByTestId("home-opportunity-unlock-profile"), DASHBOARD + "/profile",
      page.locator("#capabilities"), (url) => url.hash === "#capabilities");
  });

  readOnlyTest("#4085 Living CV opens the market map from the profession's market reach", async ({ surface: page }) => {
    await openSurface(page, "/lt/cv", "cv-back-link");
    const reach = page.getByTestId("cv-market-reach");
    const available = await reach.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the synthetic CV has no readable profession market reach");
    await visible(reach.getByTestId("cv-market-reach-summary").or(reach.getByTestId("cv-market-reach-none")), "The CV market reach did not explain its job count");
    await follow(page, reach.getByTestId("cv-market-reach-map"), DASHBOARD + "/market-map", page.getByTestId("market-map-page-header"));
  });

  readOnlyTest("#4087 the next skill opens its named learning group on the profile", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD, "today-screen");
    const unlock = page.getByTestId("home-opportunity-unlock");
    const available = await unlock.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the synthetic worker has no next skill to learn");
    const learning = unlock.getByTestId("home-skill-learning");
    await visible(learning, "The next-skill area did not show a learning state");
    if (await learning.getByTestId("home-skill-learning-unknown").isVisible()) throw new Error("The next-skill learning groups could not be read");
    test.skip(await learning.getByTestId("home-skill-learning-none").isVisible(), "NOT VERIFIED: no learning group is open for the next skill");
    const group = learning.getByTestId("home-skill-learning-group").first();
    const cohort = await scoutingCheck("The learning group did not identify its cohort", () =>
      group.getAttribute("data-cohort", { timeout: SURFACE_TIMEOUT }),
    );
    if (!cohort || !/^[a-f0-9-]{36}$/i.test(cohort)) throw new Error("The learning group has an invalid cohort reference");
    await follow(page, group, DASHBOARD + "/profile", page.getByTestId("learner-cohort-" + cohort),
      (url) => url.searchParams.get("joinCohort") === cohort && url.hash === "#learner-cohort-" + cohort);
  });

  readOnlyTest("#4088 Start here offers the next step for a worker's current onboarding state", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD, "today-screen");
    const start = page.getByTestId("home-start");
    const available = await start.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the standard synthetic worker has no Start here block");
    if (await start.getByTestId("home-start-pick-form").isVisible()) {
      await scoutingCheck("The profession picker did not enable the next step after an unsaved choice", async () => {
        const picker = start.getByTestId("home-start-pick-select");
        const submit = start.getByTestId("home-start-pick-submit");
        await expect(submit).toBeDisabled({ timeout: SURFACE_TIMEOUT });
        await picker.selectOption({ index: 1 }, { timeout: SURFACE_TIMEOUT });
        await expect(submit).toBeEnabled({ timeout: SURFACE_TIMEOUT });
      });
      return;
    }
    await visible(start.getByTestId("home-start-jobs"), "Start here did not show the chosen profession's job count");
    await visible(start.getByTestId("home-start-source"), "Start here did not identify the source of the market counts");
    await follow(page, start.getByTestId("home-start-change-trade"), DASHBOARD + "/profile",
      page.getByTestId("profile-edit-disclosure"), (url) => url.hash === "#profile-edit");
  });
});

readOnlyTest.describe("learner surface", () => {
  readOnlyTest.use({ slot: "worker2" });

  readOnlyTest("#4081 the learner opens their Living CV from a current recognition", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD + "/documents", "own-recognitions");
    const recognitions = page.getByTestId("own-recognitions");
    if (await recognitions.getByTestId("own-recognitions-unavailable").isVisible()) throw new Error("The learner's recognitions could not be read");
    const next = recognitions.getByTestId("own-recognitions-cv-link");
    test.skip(!(await next.isVisible()), "NOT VERIFIED: the synthetic learner has no current skill or profession recognition");
    await visible(recognitions.getByTestId("own-recognitions-list").getByRole("listitem").first(), "The learner's recognition list had no row");
    await follow(page, next, "/lt/cv", page.locator("#cv-recognitions"),
      (url) => url.searchParams.get("tab") === "reviews" && url.hash === "#cv-recognitions");
  });
});
